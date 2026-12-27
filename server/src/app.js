'use strict';

const http = require('node:http');
const { createDatabase, redactSecrets } = require('./db');
const security = require('./security');
const supremes = require('./supremes');
const entitlements = require('./entitlements');
const catalog = require('./catalog');
const gm = require('./gm');
const gmPage = require('./gm_page');
const ledger = require('./ledger');
const payments = require('./payments');
const crypto = require('node:crypto');

const VERSION = '0.35.0';

const USERNAME_RE = /^[A-Za-z0-9_.-]{3,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CHARACTER_NAME_RE = /^[\p{L}\p{N} _.-]{2,24}$/u;
const ITEM_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SPECIES_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CURRENCY_RE = /^[a-z][a-z0-9_]{1,23}$/;
const WALLET_REASONS = new Set([
  'gameplay', 'quest', 'battle', 'shop', 'reward', 'refund', 'adjustment',
]);

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function badRequest(code, message) { return new ApiError(400, code, message); }
function unauthorized(code = 'unauthorized', message = 'Autenticação necessária.') {
  return new ApiError(401, code, message);
}
function notFound(what = 'Recurso') { return new ApiError(404, 'not_found', `${what} não encontrado.`); }

function nowIso() { return new Date().toISOString(); }

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireObject(body) {
  if (!isPlainObject(body)) throw badRequest('invalid_body', 'Corpo JSON inválido.');
  return body;
}

function deriveUsername(identifier) {
  let out = String(identifier || '').trim().toLowerCase().split('@')[0]
    .replace(/[^a-z0-9_.-]/g, '_').replace(/^[._-]+|[._-]+$/g, '');
  if (out.length > 24) out = out.slice(0, 24).replace(/[._-]+$/, '');
  while (out.length < 3) out = `${out}_prisma`.slice(0, 24);
  return out;
}

function validateUsername(username) {
  if (typeof username !== 'string' || !USERNAME_RE.test(username.trim())) {
    throw badRequest('invalid_username', 'Usuário deve ter 3–24 caracteres (letras, números, _ . -).');
  }
  return username.trim();
}

function validateEmail(email) {
  if (typeof email !== 'string' || email.trim().length > 254 || !EMAIL_RE.test(email.trim())) {
    throw badRequest('invalid_email', 'E-mail inválido.');
  }
  return email.trim().toLowerCase();
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw badRequest('invalid_password', 'Senha deve ter entre 8 e 128 caracteres.');
  }
  return password;
}

function validateIdempotencyKey(key) {
  if (key === undefined || key === null) return null;
  if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
    throw badRequest('invalid_idempotency_key', 'idempotency_key deve ter 8–128 caracteres.');
  }
  return key;
}

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    status: row.status,
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  };
}

function publicCharacter(row, { includeSaveState = true } = {}) {
  const character = {
    id: row.id,
    user_id: row.user_id,
    name: row.name,
    server_id: row.server_id || 'galatico',
    server_name: row.server_id === 'galatico' || !row.server_id ? 'Galático' : row.server_id,
    save_version: row.save_version,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (includeSaveState) {
    try { character.save_state = JSON.parse(row.save_state_json); } catch { character.save_state = {}; }
  }
  return character;
}

function publicTypemon(row) {
  let data = {};
  try { data = JSON.parse(row.data_json); } catch { data = {}; }
  return {
    id: row.id,
    character_id: row.character_id,
    species_id: row.species_id,
    nickname: row.nickname,
    level: row.level,
    xp: row.xp,
    shiny: row.shiny === 1,
    rank: row.rank || 'B',
    origin: row.origin || 'client_reported',
    verified: row.verified === 1,
    species: catalog.SPECIES[row.species_id] || null,
    data,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function publicReward(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    reward_type: row.reward_type,
    currency: row.currency,
    amount: row.amount,
    item_id: row.item_id,
    quantity: row.quantity,
    reason: row.reason,
    status: row.status,
    created_at: row.created_at,
    claimed_at: row.claimed_at,
    claimed_character_id: row.claimed_character_id,
  };
}

/** Limitador de taxa em memória, janela deslizante por chave (IP + ação). */
class RateLimiter {
  constructor() { this.hits = new Map(); }

  check(key, { max, windowMs }) {
    const now = Date.now();
    const recent = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      this.hits.set(key, recent);
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
      const err = new ApiError(429, 'rate_limited', 'Muitas tentativas. Aguarde e tente de novo.');
      err.retryAfterSeconds = retryAfterSeconds;
      throw err;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10000) { // poda simples para não crescer sem limite
      for (const [k, v] of this.hits) {
        if (v.every((t) => now - t >= windowMs)) this.hits.delete(k);
      }
    }
  }
}

function createApp(config) {
  const db = createDatabase(config);
  const rateLimiter = new RateLimiter();
  const startedAt = Date.now();
  // 0.26.0 métricas em memória (sem PII): contadores por rota-modelo,
  // erros e latência agregada. Lidas só pelo admin; reiniciam no deploy.
  const metrics = { requests: 0, errors: 0, total_ms: 0, max_ms: 0,
    by_route: {}, encounters_created: 0, capture_attempts: 0,
    captures_official: 0, supremes_claimed_official: 0 };
  function recordMetric(method, pathname, status, ms) {
    metrics.requests += 1;
    metrics.total_ms += ms;
    metrics.max_ms = Math.max(metrics.max_ms, ms);
    if (status >= 400) metrics.errors += 1;
    const model = pathname.replace(/\/[0-9a-f-]{36}(?=\/|$)/gi, '/:id');
    const key = `${method} ${model} ${status >= 500 ? '5xx' : status >= 400 ? '4xx' : '2xx'}`;
    metrics.by_route[key] = (metrics.by_route[key] || 0) + 1;
  }

  // ---------- persistência / domínio ----------

  async function audit(actorType, actorId, action, targetType, targetId, details, ip) {
    // details nunca deve conter senha, token ou hash — só metadados seguros.
    (await db.run(`INSERT INTO audit_events
      (id, actor_type, actor_id, action, target_type, target_id, details_json, ip, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [security.newId(), actorType, actorId || null, action,
        targetType || null, targetId || null,
        JSON.stringify(details || {}), ip || null, nowIso()]));
  }

  async function activeBan(userId) {
    return (await db.get(`SELECT * FROM bans
      WHERE user_id = ? AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY created_at DESC LIMIT 1`, [userId, nowIso()])) || null;
  }

  async function createSession(userId, ip, userAgent) {
    const token = security.generateToken();
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + config.tokenTtlSeconds * 1000).toISOString();
    (await db.run(`INSERT INTO sessions
      (id, user_id, token_hash, created_at, expires_at, last_seen_at, ip, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [security.newId(), userId, security.hashToken(token), createdAt, expiresAt,
        createdAt, ip || null, userAgent ? String(userAgent).slice(0, 200) : null]));
    return { token, expires_at: expiresAt };
  }

  async function authenticate(req) {
    const header = req.headers.authorization || '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) throw unauthorized();
    const session = (await db.get('SELECT * FROM sessions WHERE token_hash = ?', [security.hashToken(match[1].trim())]));
    if (!session || session.revoked_at || session.expires_at <= nowIso()) {
      throw unauthorized('invalid_token', 'Sessão inválida ou expirada. Faça login de novo.');
    }
    const user = (await db.get('SELECT * FROM users WHERE id = ?', [session.user_id]));
    if (!user) throw unauthorized('invalid_token', 'Sessão inválida ou expirada. Faça login de novo.');
    if ((await activeBan(user.id))) {
      throw new ApiError(403, 'account_banned', 'Conta banida. Fale com o suporte do jogo.');
    }
    (await db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [nowIso(), session.id]));
    return { user, session };
  }

  // ----- 0.33.0 GM/Concierge: RBAC + sessões admin + auditoria -----
  // Papéis/permissões em gm.js. Duas entradas: (1) utilizador admin com
  // senha scrypt -> sessão admin separada (8h, só hash guardado);
  // (2) ADMIN_TOKEN do ambiente como bootstrap owner (compatibilidade;
  // nunca no cliente/repo). Jogador nunca é admin por ter sessão normal.
  function gmActorView(actor) {
    return {
      id: actor.id, username: actor.name, role: actor.role,
      role_label: gm.ROLE_LABELS[actor.role] || actor.role,
      bootstrap: Boolean(actor.bootstrap),
      permissions: gm.permissionsFor(actor.role),
    };
  }

  async function adminBootstrapAvailable() {
    if (config.adminToken) return true;
    const row = await db.get(
      "SELECT COUNT(*) AS n FROM admin_users WHERE status = 'active'", []);
    return Number(row.n) > 0;
  }

  async function authenticateAdmin(req) {
    const provided = req.headers['x-admin-token'];
    if (provided !== undefined && provided !== '') {
      if (!config.adminToken) {
        throw new ApiError(503, 'admin_disabled',
          'Bootstrap desativado (TYPEMON_ADMIN_TOKEN não definido).');
      }
      if (security.secretEquals(provided, config.adminToken)) {
        return { id: null, name: 'owner-bootstrap', role: 'owner', bootstrap: true, session_id: null };
      }
      throw unauthorized('invalid_admin_token', 'Token de administração inválido.');
    }
    const header = req.headers.authorization || '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (match) {
      const session = await db.get('SELECT * FROM admin_sessions WHERE token_hash = ?',
        [security.hashToken(match[1].trim())]);
      if (session && !session.revoked_at && session.expires_at > nowIso()) {
        let role = session.role;
        if (session.admin_user_id) {
          const adminUser = await db.get('SELECT * FROM admin_users WHERE id = ?',
            [session.admin_user_id]);
          if (!adminUser || adminUser.status !== 'active') {
            throw unauthorized('admin_disabled_user', 'Conta admin desativada.');
          }
          role = adminUser.role; // papel fresco: despromoção vale já
        }
        await db.run('UPDATE admin_sessions SET last_seen_at = ? WHERE id = ?',
          [nowIso(), session.id]);
        return {
          id: session.admin_user_id, name: session.username, role,
          bootstrap: !session.admin_user_id, session_id: session.id,
        };
      }
      throw unauthorized('invalid_admin_session', 'Sessão admin inválida ou expirada.');
    }
    if (!(await adminBootstrapAvailable())) {
      throw new ApiError(503, 'admin_disabled',
        'Área de administração desativada (sem TYPEMON_ADMIN_TOKEN nem utilizadores admin).');
    }
    throw unauthorized('admin_auth_required', 'Login admin necessário.');
  }

  /**
   * Auditoria GM append-only com hash-chain (gm_audit_log). Deve ser
   * chamada dentro da transação da mutação (junta-se a ela) para a
   * ação e o registo serem atómicos. Sem endpoint de apagar/alterar.
   * before/after são resumos seguros — nunca senhas/tokens/PII extra.
   */
  async function gmAudit(actor, action, targetType, targetId, options = {}, ip = null) {
    return db.transaction(async () => {
      await db.run(`INSERT OR IGNORE INTO gm_audit_head (id, last_seq, last_hash)
        VALUES (1, 0, 'GENESIS')`, []);
      const head = await db.get('SELECT * FROM gm_audit_head WHERE id = 1', []);
      const seq = Number(head.last_seq) + 1;
      const prevHash = head.last_hash;
      const createdAt = nowIso();
      const before = options.before || {};
      const after = options.after || {};
      const details = options.details || {};
      const reason = String(options.reason || '').slice(0, 500);
      const canonical = JSON.stringify([seq, actor.id || null, actor.name, actor.role,
        action, targetType || null, targetId || null, reason, before, after,
        details, ip || null, createdAt]);
      const entryHash = crypto.createHash('sha256')
        .update(`${prevHash}|${canonical}`, 'utf8').digest('hex');
      const id = security.newId();
      await db.run(`INSERT INTO gm_audit_log
        (id, seq, actor_id, actor_name, actor_role, action, target_type, target_id,
         reason, before_json, after_json, details_json, ip, prev_hash, entry_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, seq, actor.id || null, actor.name, actor.role, action,
        targetType || null, targetId || null, reason, JSON.stringify(before),
        JSON.stringify(after), JSON.stringify(details), ip || null,
        prevHash, entryHash, createdAt]);
      await db.run('UPDATE gm_audit_head SET last_seq = ?, last_hash = ? WHERE id = 1',
        [seq, entryHash]);
      await audit('admin', actor.id, action, targetType, targetId,
        { actor_name: actor.name, actor_role: actor.role, reason,
          gm_seq: seq, gm_hash: entryHash.slice(0, 16), ...details }, ip);
      return { id, seq, entry_hash: entryHash };
    });
  }

  async function requireAdmin(req, permission, ip) {
    const actor = await authenticateAdmin(req);
    const clientIp = ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    rateLimiter.check(`admin:${actor.name}:${clientIp}`,
      req.method === 'GET' ? { max: 600, windowMs: 60 * 1000 }
        : { max: 180, windowMs: 60 * 1000 });
    if (permission && !gm.hasPermission(actor.role, permission)) {
      await gmAudit(actor, 'admin.permission_denied', 'permission', permission,
        { reason: 'papel sem permissão', details: { method: req.method } }, ip);
      throw new ApiError(403, 'forbidden',
        `Papel ${actor.role} não tem a permissão ${permission}.`);
    }
    return actor;
  }

  // Ações GM destrutivas/económicas: motivo + confirmação explícita.
  function requireReasonConfirm(body) {
    requireObject(body || {});
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (!reason) {
      throw badRequest('reason_required', 'Motivo é obrigatório (fica na auditoria GM).');
    }
    if (body.confirm !== true) {
      throw badRequest('confirm_required', 'Envie confirm: true para confirmar a ação GM.');
    }
    return reason;
  }

  async function ownedCharacter(userId, characterId) {
    const row = (await db.get('SELECT * FROM characters WHERE id = ? AND user_id = ?', [characterId, userId]));
    // 404 (não 403) para não revelar personagens de outros jogadores.
    if (!row) throw notFound('Personagem');
    return row;
  }

  async function walletBalance(characterId, currency) {
    const row = (await db.get(`SELECT COALESCE(SUM(amount), 0) AS balance
      FROM wallet_ledger WHERE character_id = ? AND currency = ?`, [characterId, currency]));
    return row.balance;
  }

  // ---------- 0.34.0 Ledger Prisma (dupla entrada) ----------
  // wallet_ledger continua a ser o saldo rápido do personagem; cada
  // movimento espelha-se aqui em dupla entrada (débitos = créditos)
  // com conta do sistema contrapartida (emissão/recompensas/escrow/
  // tesouraria/queima). Reconciliação prova: soma ledger = saldos.
  async function ensureLedgerAccount(accountKey, currency, characterId) {
    const kind = accountKey.startsWith('char:')
      ? 'character'
      : (ledger.SYSTEM_ACCOUNTS.find((a) => a.key === accountKey) || {}).kind || 'system';
    await db.run(`INSERT OR IGNORE INTO ledger_accounts
      (account_key, currency, kind, character_id, created_at)
      VALUES (?, ?, ?, ?, ?)`,
    [accountKey, currency, kind, characterId || null, nowIso()]);
  }

  async function ledgerAccountBalance(accountKey, currency) {
    const row = await db.get(`SELECT COALESCE(SUM(credit - debit), 0) AS balance
      FROM ledger_entries WHERE account_key = ? AND currency = ?`,
    [accountKey, currency]);
    return Number(row.balance) || 0;
  }

  /**
   * Posta uma transação balanceada. Dentro de transação do chamador.
   * Idempotente por idempotency_key; conta de personagem nunca fica
   * negativa (anti-duplicação/anti-saldo-negativo transacional).
   */
  async function postLedgerTransaction(options) {
    const entries = (options.entries || []).map((entry) => ({
      account: entry.account,
      character_id: entry.character_id || null,
      currency: entry.currency || 'prismas',
      debit: entry.debit || 0,
      credit: entry.credit || 0,
    }));
    try {
      ledger.validateBalancedEntries(entries);
    } catch (err) {
      throw new ApiError(422, 'ledger_unbalanced', err.message);
    }
    const totalPrismas = entries
      .filter((e) => e.currency === 'prismas')
      .reduce((sum, e) => sum + e.debit, 0);
    if (totalPrismas > ledger.LEDGER_LIMITS.maxSingleTransactionPrismas) {
      throw new ApiError(422, 'ledger_limit',
        'Transação acima do limite do ledger Prisma.');
    }
    if (options.idempotencyKey) {
      const existing = await db.get(
        'SELECT * FROM ledger_transactions WHERE idempotency_key = ?',
        [options.idempotencyKey]);
      if (existing) return { transaction: existing, duplicate: true };
    }
    // Anti-saldo-negativo: saldo final de cada conta de personagem.
    const deltas = new Map();
    for (const entry of entries) {
      if (!entry.account.startsWith('char:')) continue;
      const key = `${entry.account}|${entry.currency}`;
      deltas.set(key, (deltas.get(key) || 0) + entry.credit - entry.debit);
    }
    for (const [key, delta] of deltas) {
      const [account, currency] = key.split('|');
      const balance = await ledgerAccountBalance(account, currency);
      if (balance + delta < 0) {
        throw new ApiError(422, 'insufficient_balance', 'Saldo insuficiente.');
      }
    }
    const tx = {
      id: security.newId(),
      kind: options.kind || 'adjustment',
      reason: options.reason || '',
      idempotency_key: options.idempotencyKey || null,
      reference_type: options.referenceType || null,
      reference_id: options.referenceId || null,
      actor_type: options.actorType || 'system',
      actor_id: options.actorId || null,
      metadata_json: JSON.stringify(options.metadata || {}),
      created_at: nowIso(),
    };
    await db.run(`INSERT INTO ledger_transactions
      (id, kind, reason, idempotency_key, reference_type, reference_id,
       actor_type, actor_id, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [tx.id, tx.kind, tx.reason, tx.idempotency_key, tx.reference_type,
      tx.reference_id, tx.actor_type, tx.actor_id, tx.metadata_json,
      tx.created_at]);
    for (const entry of entries) {
      await ensureLedgerAccount(entry.account, entry.currency, entry.character_id);
      await db.run(`INSERT INTO ledger_entries
        (id, transaction_id, account_key, character_id, currency,
         debit, credit, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [security.newId(), tx.id, entry.account, entry.character_id,
        entry.currency, entry.debit, entry.credit, tx.created_at]);
    }
    return { transaction: tx, duplicate: false };
  }

  /** Escrow ativo esperado: lances de leilão + escrows de trocas. */
  async function activeEscrowTotal() {
    const bids = await db.get(`SELECT COALESCE(SUM(escrow_amount), 0) AS total
      FROM auction_bids WHERE status = 'active'`);
    const trades = await db.get(`SELECT COALESCE(SUM(initiator_escrow
      + target_escrow), 0) AS total FROM trades
      WHERE status IN ('proposed', 'accepted')`);
    return (Number(bids.total) || 0) + (Number(trades.total) || 0);
  }

  /**
   * Abertura/migração do ledger (0.34.0): saldos existentes entram
   * como emissão→personagem, taxas históricas emissão→tesouraria e
   * escrow ativo emissão→escrow, só pela DIFERENÇA para o ledger
   * atual. Reexecutar é no-op; nunca perde nem duplica saldo.
   */
  async function migrateLedgerOpening(actorName = 'system') {
    return db.transaction(async () => {
      const summary = { characters: 0, character_openings: 0,
        treasury_opening: 0, escrow_opening: 0 };
      const groups = await db.all(`SELECT character_id, currency,
        COALESCE(SUM(amount), 0) AS balance FROM wallet_ledger
        GROUP BY character_id, currency`);
      for (const group of groups) {
        summary.characters += 1;
        const account = ledger.characterAccount(group.character_id);
        const current = await ledgerAccountBalance(account, group.currency);
        const diff = (Number(group.balance) || 0) - current;
        if (diff === 0) continue;
        const amount = Math.abs(diff);
        await postLedgerTransaction({
          kind: 'opening', reason: 'ledger_opening',
          idempotencyKey: `opening:${group.character_id}:${group.currency}:${current}->${group.balance}`,
          referenceType: 'character', referenceId: group.character_id,
          actorType: 'system', actorId: actorName,
          metadata: { wallet_balance: Number(group.balance) || 0, ledger_before: current },
          entries: diff > 0
            ? [{ account: 'sys:issuance', currency: group.currency, debit: amount },
              { account, character_id: group.character_id, currency: group.currency, credit: amount }]
            : [{ account, character_id: group.character_id, currency: group.currency, debit: amount },
              { account: 'sys:issuance', currency: group.currency, credit: amount }],
        });
        summary.character_openings += 1;
      }
      const treasuryLegacy = await db.get(`SELECT COALESCE(SUM(amount), 0) AS total
        FROM treasury_ledger WHERE currency = 'prismas'`);
      const treasuryCurrent = await ledgerAccountBalance('sys:treasury_fees', 'prismas');
      // Tesouraria também recebe VIP por Prismas/reembolsos (fora do
      // treasury_ledger legado): abertura só corrige falta histórica,
      // nunca retira receita já registada no ledger.
      const treasuryDiff = (Number(treasuryLegacy.total) || 0) - treasuryCurrent;
      if (treasuryDiff > 0) {
        await postLedgerTransaction({
          kind: 'opening', reason: 'ledger_opening_treasury',
          idempotencyKey: `opening:treasury:${treasuryCurrent}->${treasuryLegacy.total}`,
          actorType: 'system', actorId: actorName,
          entries: [
            { account: 'sys:issuance', debit: treasuryDiff },
            { account: 'sys:treasury_fees', credit: treasuryDiff },
          ],
        });
        summary.treasury_opening = treasuryDiff;
      }
      const escrowExpected = await activeEscrowTotal();
      const escrowCurrent = await ledgerAccountBalance('sys:escrow', 'prismas');
      const escrowDiff = escrowExpected - escrowCurrent;
      if (escrowDiff !== 0) {
        const amount = Math.abs(escrowDiff);
        await postLedgerTransaction({
          kind: 'opening', reason: 'ledger_opening_escrow',
          idempotencyKey: `opening:escrow:${escrowCurrent}->${escrowExpected}`,
          actorType: 'system', actorId: actorName,
          entries: escrowDiff > 0
            ? [{ account: 'sys:issuance', debit: amount },
              { account: 'sys:escrow', credit: amount }]
            : [{ account: 'sys:escrow', debit: amount },
              { account: 'sys:issuance', credit: amount }],
        });
        summary.escrow_opening = escrowDiff;
      }
      return summary;
    });
  }

  /** Reconciliação completa: divergências nomeadas, nunca escondidas. */
  async function reconcileLedger() {
    const divergences = [];
    const unbalanced = await db.all(`SELECT transaction_id, currency,
      SUM(debit) AS debits, SUM(credit) AS credits FROM ledger_entries
      GROUP BY transaction_id, currency HAVING SUM(debit) <> SUM(credit)`);
    for (const row of unbalanced) {
      divergences.push({ type: 'unbalanced_transaction',
        transaction_id: row.transaction_id, currency: row.currency,
        debits: Number(row.debits), credits: Number(row.credits) });
    }
    const walletGroups = await db.all(`SELECT character_id, currency,
      COALESCE(SUM(amount), 0) AS balance FROM wallet_ledger
      GROUP BY character_id, currency`);
    const seen = new Set();
    for (const group of walletGroups) {
      seen.add(`${group.character_id}|${group.currency}`);
      const ledgerBalance = await ledgerAccountBalance(
        ledger.characterAccount(group.character_id), group.currency);
      if (ledgerBalance !== (Number(group.balance) || 0)) {
        divergences.push({ type: 'character_balance',
          character_id: group.character_id, currency: group.currency,
          wallet_balance: Number(group.balance) || 0,
          ledger_balance: ledgerBalance,
          diff: ledgerBalance - (Number(group.balance) || 0) });
      }
    }
    const ledgerChars = await db.all(`SELECT character_id, currency,
      COALESCE(SUM(credit - debit), 0) AS balance FROM ledger_entries
      WHERE character_id IS NOT NULL GROUP BY character_id, currency`);
    for (const row of ledgerChars) {
      if (!seen.has(`${row.character_id}|${row.currency}`)
        && Number(row.balance) !== 0) {
        divergences.push({ type: 'character_balance',
          character_id: row.character_id, currency: row.currency,
          wallet_balance: 0, ledger_balance: Number(row.balance),
          diff: Number(row.balance) });
      }
    }
    const escrowLedger = await ledgerAccountBalance('sys:escrow', 'prismas');
    const escrowActive = await activeEscrowTotal();
    if (escrowLedger !== escrowActive) {
      divergences.push({ type: 'escrow', ledger_balance: escrowLedger,
        active_escrow: escrowActive, diff: escrowLedger - escrowActive });
    }
    const treasuryLedger = await ledgerAccountBalance('sys:treasury_fees', 'prismas');
    const treasuryLegacyRow = await db.get(`SELECT COALESCE(SUM(amount), 0) AS total
      FROM treasury_ledger WHERE currency = 'prismas'`);
    const treasuryLegacy = Number(treasuryLegacyRow.total) || 0;
    // Taxas no ledger têm de igualar o treasury_ledger legado; o
    // saldo total da tesouraria pode ficar negativo por reembolso
    // mock aprovado sem receita prévia (passivo registado, não erro
    // de reconciliação).
    const feeRow = await db.get(`SELECT COALESCE(SUM(e.credit - e.debit), 0)
        AS total FROM ledger_entries e
      JOIN ledger_transactions tx ON tx.id = e.transaction_id
      WHERE e.account_key = 'sys:treasury_fees' AND e.currency = 'prismas'
        AND tx.kind IN ('auction_fee', 'market_fee', 'opening')`);
    const feeLedger = Number(feeRow.total) || 0;
    if (feeLedger !== treasuryLegacy) {
      divergences.push({ type: 'treasury_fees_mismatch',
        ledger_fees: feeLedger, legacy_fees: treasuryLegacy,
        diff: feeLedger - treasuryLegacy });
    }
    const accounts = [];
    for (const sys of ledger.SYSTEM_ACCOUNTS) {
      for (const currency of ['prismas', 'moedas']) {
        const balance = await ledgerAccountBalance(sys.key, currency);
        if (balance !== 0 || currency === 'prismas') {
          accounts.push({ account: sys.key, name: sys.name, currency,
            balance,
            brl_reference_cents: currency === 'prismas'
              ? balance * ledger.PRISMA_BRL_REFERENCE_CENTS : null });
        }
      }
    }
    const totals = await db.get(`SELECT COALESCE(SUM(debit), 0) AS debits,
      COALESCE(SUM(credit), 0) AS credits, COUNT(*) AS entries
      FROM ledger_entries`);
    const txCount = await db.get(
      'SELECT COUNT(*) AS n FROM ledger_transactions');
    return {
      ok: divergences.length === 0,
      divergences,
      accounts,
      characters_checked: walletGroups.length,
      transactions: Number(txCount.n) || 0,
      entries: Number(totals.entries) || 0,
      total_debits: Number(totals.debits) || 0,
      total_credits: Number(totals.credits) || 0,
      escrow: { ledger_balance: escrowLedger, active_escrow: escrowActive },
      treasury: { ledger_balance: treasuryLedger, legacy_fees: treasuryLegacy,
        brl_reference_cents: treasuryLedger * ledger.PRISMA_BRL_REFERENCE_CENTS },
      prisma_brl_reference_cents: ledger.PRISMA_BRL_REFERENCE_CENTS,
      payments_enabled: false,
      note: 'Prismas virtuais; BRL é referência contabilística '
        + '(1 Prisma = R$ 1,00), sem resgate em dinheiro.',
    };
  }

  /** Aplica lançamento na carteira. Deve ser chamado dentro de transação. */
  async function applyWalletDelta(characterId, currency, amount, reason, idempotencyKey) {
    if (idempotencyKey) {
      const existing = (await db.get(`SELECT * FROM wallet_ledger
        WHERE character_id = ? AND idempotency_key = ?`, [characterId, idempotencyKey]));
      if (existing) {
        return { entry: existing, balance: (await walletBalance(characterId, existing.currency)), duplicate: true };
      }
    }
    const balance = (await walletBalance(characterId, currency)) + amount;
    if (balance < 0) {
      throw new ApiError(422, 'insufficient_balance', 'Saldo insuficiente.');
    }
    const entry = {
      id: security.newId(),
      character_id: characterId,
      currency,
      amount,
      balance_after: balance,
      reason,
      idempotency_key: idempotencyKey || null,
      created_at: nowIso(),
    };
    (await db.run(`INSERT INTO wallet_ledger
      (id, character_id, currency, amount, balance_after, reason, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [entry.id, entry.character_id, entry.currency, entry.amount,
        entry.balance_after, entry.reason, entry.idempotency_key, entry.created_at]));
    // Abertura preguiçosa por personagem/moeda: se a carteira legada
    // ainda não estava no ledger (banco pré-0.34 sem migração de
    // arranque), a diferença entra como emissão antes do movimento.
    {
      const walletBefore = balance - amount;
      const ledgerBefore = await ledgerAccountBalance(
        ledger.characterAccount(characterId), currency);
      const openingDiff = walletBefore - ledgerBefore;
      if (openingDiff !== 0) {
        const openingAmount = Math.abs(openingDiff);
        const charAcct = ledger.characterAccount(characterId);
        await postLedgerTransaction({
          kind: 'opening', reason: 'ledger_opening_lazy',
          idempotencyKey: `opening:${characterId}:${currency}:${ledgerBefore}->${walletBefore}`,
          referenceType: 'character', referenceId: characterId,
          entries: openingDiff > 0
            ? [{ account: 'sys:issuance', currency, debit: openingAmount },
              { account: charAcct, character_id: characterId, currency, credit: openingAmount }]
            : [{ account: charAcct, character_id: characterId, currency, debit: openingAmount },
              { account: 'sys:issuance', currency, credit: openingAmount }],
        });
      }
    }
    // 0.34.0 dupla entrada: contrapartida do sistema por razão
    // (escrow fecha leilão/Market/trocas; recompensas/VIP/queima).
    const counterparty = ledger.counterpartyAccount(reason, amount);
    const charAccount = ledger.characterAccount(characterId);
    const magnitude = Math.abs(amount);
    await postLedgerTransaction({
      kind: reason, reason,
      idempotencyKey: `wallet:${entry.id}`,
      referenceType: 'wallet_ledger', referenceId: entry.id,
      metadata: { character_id: characterId, currency, amount,
        balance_after: balance, wallet_idempotency_key: idempotencyKey || null },
      entries: amount > 0
        ? [{ account: counterparty, currency, debit: magnitude },
          { account: charAccount, character_id: characterId, currency, credit: magnitude }]
        : [{ account: charAccount, character_id: characterId, currency, debit: magnitude },
          { account: counterparty, currency, credit: magnitude }],
    });
    return { entry, balance, duplicate: false };
  }

  /** Aplica delta de inventário. Deve ser chamado dentro de transação. */
  async function applyInventoryDelta(characterId, itemId, delta) {
    const row = (await db.get('SELECT quantity FROM inventory WHERE character_id = ? AND item_id = ?', [characterId, itemId]));
    const quantity = (row ? row.quantity : 0) + delta;
    if (quantity < 0) {
      throw new ApiError(422, 'insufficient_items', 'Quantidade insuficiente no inventário.');
    }
    (await db.run(`INSERT INTO inventory (character_id, item_id, quantity, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (character_id, item_id)
      DO UPDATE SET quantity = excluded.quantity, updated_at = excluded.updated_at`, [characterId, itemId, quantity, nowIso()]));
    return quantity;
  }

  async function flagSuspicious(userId, characterId, flagType, details) {
    (await db.run(`INSERT INTO flags
      (id, user_id, character_id, flag_type, severity, details_json, created_by, created_at)
      VALUES (?, ?, ?, ?, 'medium', ?, 'system', ?)`, [security.newId(), userId, characterId || null, flagType,
        JSON.stringify(details || {}), nowIso()]));
  }

  async function idempotentResponse(userId, scope, key) {
    if (!key) return null;
    const row = (await db.get(`SELECT response_json FROM idempotency_keys
      WHERE user_id = ? AND scope = ? AND key = ?`, [userId, scope, key]));
    return row ? JSON.parse(row.response_json) : null;
  }

  async function storeIdempotentResponse(userId, scope, key, response) {
    if (!key) return;
    (await db.run(`INSERT OR IGNORE INTO idempotency_keys
      (user_id, scope, key, response_json, created_at) VALUES (?, ?, ?, ?, ?)`, [userId, scope, key, JSON.stringify(response), nowIso()]));
  }

  // ---------- supremos + leilão (0.9.0) ----------

  const auctionFeePercent = () => {
    const value = config.limits && config.limits.auctionFeePercent;
    return Number.isFinite(value) && value >= 0 && value < 100 ? value : 5;
  };
  const maxAuctionPrice = () => (config.limits && config.limits.maxAuctionPrice) || 10000000;

  function parseJsonSafe(text, fallback) {
    try { return JSON.parse(text); } catch { return fallback; }
  }

  // Snapshots/specs vindos do cliente nunca guardam segredos.
  function sanitizeSnapshot(value, fieldName) {
    if (value === undefined || value === null) return {};
    if (!isPlainObject(value)) throw badRequest(`invalid_${fieldName}`, `${fieldName} deve ser um objeto JSON.`);
    const text = JSON.stringify(value);
    if (text.length > 8192) throw badRequest(`invalid_${fieldName}`, `${fieldName} demasiado grande.`);
    const walk = (node) => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (!isPlainObject(node)) return;
      for (const [key, child] of Object.entries(node)) {
        if (/password|passwd|token|secret|authorization/i.test(key)) {
          throw badRequest(`invalid_${fieldName}`, `${fieldName} não pode conter segredos.`);
        }
        walk(child);
      }
    };
    walk(value);
    return JSON.parse(text);
  }

  async function notify(userId, characterId, type, message, details) {
    if (!userId) return;
    (await db.run(`INSERT INTO notifications
      (id, user_id, character_id, type, message, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, [security.newId(), userId, characterId || null, type, message || '',
        JSON.stringify(details || {}), nowIso()]));
  }

  async function usernameOf(userId) {
    if (!userId) return null;
    const row = (await db.get('SELECT username FROM users WHERE id = ?', [userId]));
    return row ? row.username : null;
  }

  function registryView(variant, row) {
    const claimed = row ? row.claimed_count : 0;
    const total = row ? row.supply_limit : variant.supply_limit;
    return {
      variant_key: variant.variant_key,
      species_id: variant.species_id,
      class: variant.class,
      rank: variant.rank,
      shiny: variant.shiny,
      tier: variant.tier,
      captured: claimed,
      claimed_count: claimed,
      remaining: Math.max(0, total - claimed),
      total,
      supply_limit: total,
    };
  }

  function registryRowView(row) {
    return registryView({
      variant_key: row.variant_key,
      species_id: row.species_id,
      class: row.class_name,
      rank: row.rank,
      shiny: row.shiny === 1,
      tier: row.tier,
      supply_limit: row.supply_limit,
    }, row);
  }

  /** Exemplar supremo. Dono vê tudo; terceiros só proveniência pública. */
  async function publicSupreme(row, viewerUserId) {
    const registry = (await db.get('SELECT * FROM supreme_registry WHERE variant_key = ?', [row.variant_key]));
    const total = registry ? registry.supply_limit : row.serial;
    const isOwner = viewerUserId && row.owner_user_id === viewerUserId;
    const base = {
      id: row.id,
      instance_key: row.instance_key,
      variant_key: row.variant_key,
      species_id: row.species_id,
      class: row.class_name,
      rank: row.rank,
      shiny: row.shiny === 1,
      tier: row.tier,
      serial: row.serial,
      serial_label: supremes.serialLabel(row.serial, total),
      supply_limit: total,
      status: row.status,
      gm_state: row.gm_state || (await (async () => {
        const st = await db.get(
          'SELECT state FROM gm_supreme_state WHERE instance_id = ?', [row.id]);
        return st ? st.state : 'owned';
      })()),
      owner_username: (await usernameOf(row.owner_user_id)),
      is_owner: Boolean(isOwner),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    if (isOwner) {
      base.owner_user_id = row.owner_user_id;
      base.owner_character_id = row.owner_character_id;
      base.specs = parseJsonSafe(row.specs_json, {});
      base.history = parseJsonSafe(row.history_json, []);
    }
    return base;
  }

  function appendSupremeHistory(row, entry) {
    const history = parseJsonSafe(row.history_json, []);
    history.push({ at: nowIso(), ...entry });
    return JSON.stringify(history);
  }

  async function auctionHistory(auctionId, actorUserId, eventType, details) {
    (await db.run(`INSERT INTO auction_history
      (id, auction_id, actor_user_id, event_type, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`, [security.newId(), auctionId, actorUserId || null, eventType,
        JSON.stringify(details || {}), nowIso()]));
  }

  async function publicAuction(row, viewerUserId) {
    const bidCount = (await db.get(
      "SELECT COUNT(*) AS n FROM auction_bids WHERE auction_id = ? AND bid_type = 'bid'", [row.id])).n;
    const isSeller = Boolean(viewerUserId && row.seller_user_id === viewerUserId);
    const isHighestBidder = Boolean(viewerUserId && row.highest_bidder_user_id === viewerUserId);
    const isWinner = Boolean(viewerUserId && row.winner_user_id === viewerUserId);
    const view = {
      id: row.id,
      asset_type: row.asset_type,
      snapshot: parseJsonSafe(row.snapshot_json, {}),
      currency: row.currency,
      starting_price: row.starting_price,
      current_price: row.current_price,
      buy_now_price: row.buy_now_price,
      status: row.status,
      bid_count: bidCount,
      seller_username: (await usernameOf(row.seller_user_id)),
      highest_bidder_username: (await usernameOf(row.highest_bidder_user_id)),
      winner_username: (await usernameOf(row.winner_user_id)),
      is_seller: isSeller,
      is_highest_bidder: isHighestBidder,
      is_winner: isWinner,
      final_price: row.final_price,
      fee_amount: row.fee_amount,
      seller_proceeds: row.seller_proceeds,
      fee_percent: auctionFeePercent(),
      extensions: row.extensions || 0,
      starts_at: row.starts_at,
      ends_at: row.ends_at,
      settled_at: row.settled_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    // IDs de personagens só para as partes envolvidas.
    if (isSeller) view.seller_character_id = row.seller_character_id;
    if (isHighestBidder) view.highest_bidder_character_id = row.highest_bidder_character_id;
    if (isWinner) view.winner_character_id = row.winner_character_id;
    if (row.supreme_instance_id) view.supreme_instance_id = row.supreme_instance_id;
    if (row.typemon_id) view.typemon_id = row.typemon_id;
    if (row.item_id) { view.item_id = row.item_id; view.quantity = row.quantity; }
    return view;
  }

  async function publicBid(row, viewerUserId) {
    return {
      id: row.id,
      auction_id: row.auction_id,
      bidder_username: (await usernameOf(row.bidder_user_id)),
      is_mine: Boolean(viewerUserId && row.bidder_user_id === viewerUserId),
      amount: row.amount,
      bid_type: row.bid_type,
      status: row.status,
      escrow_amount: row.escrow_amount,
      created_at: row.created_at,
    };
  }

  function feeFor(price) {
    return Math.floor((price * auctionFeePercent()) / 100);
  }

  /** Taxa 5% -> tesouraria. Dentro de transação; idempotente por leilão. */
  async function creditTreasuryFee(auction, price) {
    const fee = feeFor(price);
    if (fee > 0) {
      (await db.run(`INSERT OR IGNORE INTO treasury_ledger
        (id, currency, amount, reason, auction_id, idempotency_key, created_at)
        VALUES (?, 'prismas', ?, 'auction_fee', ?, ?, ?)`, [security.newId(), fee, auction.id, `auction:${auction.id}:fee`, nowIso()]));
      // 0.34.0: taxa 5% registada em dupla entrada escrow→tesouraria.
      await postLedgerTransaction({
        kind: 'auction_fee', reason: 'auction_fee',
        idempotencyKey: `ledger:auction:${auction.id}:fee`,
        referenceType: 'auction', referenceId: auction.id,
        metadata: { price, fee_percent: auctionFeePercent() },
        entries: [
          { account: 'sys:escrow', debit: fee },
          { account: 'sys:treasury_fees', credit: fee },
        ],
      });
    }
    return fee;
  }

  /** Devolve o ativo ao vendedor (cancelamento/expiração sem lances). Em transação. */
  async function releaseAuctionAsset(auction) {
    if (auction.asset_type === 'supreme' && auction.supreme_instance_id) {
      (await db.run(`UPDATE supreme_instances SET status = 'owned', updated_at = ?
        WHERE id = ? AND status = 'listed'`, [nowIso(), auction.supreme_instance_id]));
    } else if (auction.asset_type === 'item' && auction.item_id) {
      (await applyInventoryDelta(auction.seller_character_id, auction.item_id, auction.quantity));
    }
    // typemon nunca saiu do personagem do vendedor: nada a devolver.
  }

  /** Transfere o ativo ao comprador. Em transação; não cria exemplar novo. */
  async function transferAuctionAsset(auction, buyerUserId, buyerCharacterId, price) {
    if (auction.asset_type === 'supreme' && auction.supreme_instance_id) {
      const instance = (await db.get('SELECT * FROM supreme_instances WHERE id = ?', [auction.supreme_instance_id]));
      if (!instance) throw new ApiError(409, 'asset_unavailable', 'Exemplar já não existe.');
      const historyJson = appendSupremeHistory(instance, {
        event: 'auction_sale',
        auction_id: auction.id,
        price,
        from_user_id: instance.owner_user_id,
        from_username: (await usernameOf(instance.owner_user_id)),
        to_user_id: buyerUserId,
        to_username: (await usernameOf(buyerUserId)),
        to_character_id: buyerCharacterId,
      });
      (await db.run(`UPDATE supreme_instances
        SET owner_user_id = ?, owner_character_id = ?, status = 'owned',
            history_json = ?, updated_at = ?
        WHERE id = ?`, [buyerUserId, buyerCharacterId, historyJson, nowIso(), instance.id]));
    } else if (auction.asset_type === 'typemon' && auction.typemon_id) {
      const result = (await db.run(
        'UPDATE typemon_instances SET character_id = ?, updated_at = ? WHERE id = ?', [buyerCharacterId, nowIso(), auction.typemon_id]));
      if (result.changes === 0) throw new ApiError(409, 'asset_unavailable', 'Typemon já não existe.');
    } else if (auction.asset_type === 'item' && auction.item_id) {
      (await applyInventoryDelta(buyerCharacterId, auction.item_id, auction.quantity));
    }
  }

  /**
   * Liquida um leilão vendido (buy-now já debitou o comprador; expiração
   * usa o escrow do lance vencedor). Credita vendedor - taxa, transfere
   * ativo, marca sold. Deve correr em transação e só uma vez: a transição
   * condicional de status é a guarda.
   */
  async function settleSoldAuction(auction, buyerUserId, buyerCharacterId, price, ip) {
    const fee = feeFor(price);
    const proceeds = price - fee;
    const updated = (await db.run(`UPDATE auctions
      SET status = 'sold', winner_user_id = ?, winner_character_id = ?,
          final_price = ?, fee_amount = ?, seller_proceeds = ?,
          settled_at = ?, updated_at = ?
      WHERE id = ? AND status = 'active'`, [buyerUserId, buyerCharacterId, price, fee, proceeds,
        nowIso(), nowIso(), auction.id]));
    if (updated.changes === 0) {
      throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
    }
    if (proceeds > 0) {
      (await applyWalletDelta(auction.seller_character_id, 'prismas', proceeds,
        'auction_sale', `auction:${auction.id}:seller-proceeds`));
    }
    (await creditTreasuryFee(auction, price));
    (await transferAuctionAsset(auction, buyerUserId, buyerCharacterId, price));
    (await auctionHistory(auction.id, buyerUserId, 'sold',
      { price, fee_amount: fee, seller_proceeds: proceeds }));
    (await notify(auction.seller_user_id, auction.seller_character_id, 'auction_sold',
      `Leilão vendido por ${price} Prismas (taxa ${fee}, líquido ${proceeds}).`,
      { auction_id: auction.id, price, fee_amount: fee, seller_proceeds: proceeds }));
    (await notify(buyerUserId, buyerCharacterId, 'auction_won',
      `Venceu o leilão por ${price} Prismas.`, { auction_id: auction.id, price }));
    (await audit('system', buyerUserId, 'auction.settle', 'auction', auction.id,
      { price, fee_amount: fee, seller_proceeds: proceeds, seller_user_id: auction.seller_user_id }, ip));
    return (await db.get('SELECT * FROM auctions WHERE id = ?', [auction.id]));
  }

  /** Reembolsa o lance ativo atual (outbid / buy-now de terceiro). Em transação. */
  async function refundActiveBid(auction) {
    if (!auction.highest_bid_id) return null;
    const bid = (await db.get('SELECT * FROM auction_bids WHERE id = ?', [auction.highest_bid_id]));
    if (!bid || bid.status !== 'active') return null;
    if (bid.escrow_amount > 0) {
      (await applyWalletDelta(bid.bidder_character_id, 'prismas', bid.escrow_amount,
        'auction_refund', `auction:${auction.id}:bid:${bid.id}:refund`));
    }
    (await db.run("UPDATE auction_bids SET status = 'outbid', updated_at = ? WHERE id = ?", [nowIso(), bid.id]));
    (await auctionHistory(auction.id, bid.bidder_user_id, 'bid_refunded',
      { bid_id: bid.id, amount: bid.amount }));
    (await notify(bid.bidder_user_id, bid.bidder_character_id, 'auction_outbid',
      `O seu lance de ${bid.amount} Prismas foi ultrapassado e reembolsado.`,
      { auction_id: auction.id, amount: bid.amount }));
    return bid;
  }

  /**
   * Liquidação preguiçosa e segura de leilões expirados: chamada no início
   * das rotas de leilão. Cada leilão numa transação própria; repetir é
   * no-op porque o status já não é 'active' e os créditos têm chaves de
   * idempotência determinísticas. Banimento posterior não trava a
   * liquidação (escrow/ativo não ficam presos).
   */
  async function settleExpiredAuctions(ip) {
    const expired = (await db.all(
      "SELECT id FROM auctions WHERE status = 'active' AND ends_at <= ? ORDER BY ends_at LIMIT 100", [nowIso()]));
    for (const { id } of expired) {
      try {
        (await db.transaction(async () => {
          const auction = (await db.get('SELECT * FROM auctions WHERE id = ?', [id]));
          if (!auction || auction.status !== 'active' || auction.ends_at > nowIso()) return;
          if (!auction.highest_bid_id) {
            const updated = (await db.run(`UPDATE auctions
              SET status = 'expired', settled_at = ?, updated_at = ?
              WHERE id = ? AND status = 'active'`, [nowIso(), nowIso(), id]));
            if (updated.changes === 0) return;
            (await releaseAuctionAsset(auction));
            (await auctionHistory(id, null, 'expired_no_bids', {}));
            (await notify(auction.seller_user_id, auction.seller_character_id, 'auction_expired',
              'Leilão terminou sem lances; o ativo foi devolvido.', { auction_id: id }));
            (await audit('system', null, 'auction.expire', 'auction', id, {}, ip));
            return;
          }
          const bid = (await db.get('SELECT * FROM auction_bids WHERE id = ?', [auction.highest_bid_id]));
          if (!bid || bid.status !== 'active') return;
          (await db.run("UPDATE auction_bids SET status = 'won', updated_at = ? WHERE id = ?", [nowIso(), bid.id]));
          // Escrow já debitado no lance: não debitar o vencedor outra vez.
          (await settleSoldAuction(auction, bid.bidder_user_id, bid.bidder_character_id, bid.amount, ip));
        }));
      } catch (err) {
        if (config.logger) config.logger(`auction settle ${id} falhou: ${err && err.message}`);
      }
    }
  }

  async function activeAuctionForSupreme(instanceId) {
    return (await db.get(
      "SELECT * FROM auctions WHERE supreme_instance_id = ? AND status = 'active'", [instanceId])) || null;
  }

  async function activeAuctionForTypemon(typemonId) {
    return (await db.get(
      "SELECT * FROM auctions WHERE typemon_id = ? AND status = 'active'", [typemonId])) || null;
  }

  // ---------- rotas ----------

  async function handleRegister(req, body, ip) {
    rateLimiter.check(`register:${ip}`, config.rateLimits.register);
    requireObject(body);
    // E-mail digitado no campo usuário (foto real) é aceito: derivamos o usuário.
    let rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
    let rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
    let derivedUsername = false;
    if (EMAIL_RE.test(rawUsername)) {
      if (!rawEmail) rawEmail = rawUsername;
      rawUsername = deriveUsername(rawUsername); derivedUsername = true;
    } else if (!rawUsername && EMAIL_RE.test(rawEmail)) {
      rawUsername = deriveUsername(rawEmail); derivedUsername = true;
    }
    let username = validateUsername(rawUsername);
    const email = validateEmail(rawEmail);
    if (derivedUsername && (await db.get('SELECT id FROM users WHERE lower(username) = lower(?)', [username]))
      && !(await db.get('SELECT id FROM users WHERE lower(email) = lower(?)', [email]))) {
      const base = username.slice(0, 20);
      let suffix = 2;
      while ((await db.get('SELECT id FROM users WHERE lower(username) = lower(?)', [`${base}${suffix}`])) && suffix < 100) suffix += 1;
      username = `${base}${suffix}`;
    }
    const password = validatePassword(body.password);
    const passwordHash = await security.hashPassword(password);
    const user = {
      id: security.newId(), username, email,
      status: 'active', created_at: nowIso(), last_login_at: null,
    };
    try {
      (await db.transaction(async () => {
        (await db.run(`INSERT INTO users
          (id, username, email, password_hash, status, created_at, updated_at, last_login_at)
          VALUES (?, ?, ?, ?, 'active', ?, ?, NULL)`, [user.id, username, email, passwordHash, user.created_at, user.created_at]));
        (await audit('user', user.id, 'auth.register', 'user', user.id, {}, ip));
      }));
    } catch (err) {
      if (/UNIQUE constraint/i.test(err.message)) {
        // Genérico de propósito: não diz se foi usuário ou e-mail.
        throw new ApiError(409, 'account_exists', 'Já existe uma conta com esses dados.');
      }
      throw err;
    }
    const session = (await createSession(user.id, ip, req.headers['user-agent']));
    return { status: 201, body: { user: publicUser(user), token: session.token, expires_at: session.expires_at } };
  }

  async function handleLogin(req, body, ip) {
    rateLimiter.check(`login:${ip}`, config.rateLimits.login);
    requireObject(body);
    const identifier = body.identifier || body.username || body.email;
    if (typeof identifier !== 'string' || !identifier.trim()
      || typeof body.password !== 'string' || !body.password) {
      throw unauthorized('invalid_credentials', 'Usuário/e-mail ou senha incorretos.');
    }
    const user = (await db.get(
      'SELECT * FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?) LIMIT 1', [identifier.trim(), identifier.trim().toLowerCase()]));
    // Verifica contra hash descartável se não existe: mesmo tempo, mesmo erro.
    const storedHash = user ? user.password_hash : await security.dummyPasswordHash();
    const passwordOk = await security.verifyPassword(body.password, storedHash);
    if (!user || !passwordOk) {
      (await audit('system', user ? user.id : null, 'auth.login_failed', 'user',
        user ? user.id : null, {}, ip));
      throw unauthorized('invalid_credentials', 'Usuário/e-mail ou senha incorretos.');
    }
    if ((await activeBan(user.id))) {
      (await audit('system', user.id, 'auth.login_blocked_banned', 'user', user.id, {}, ip));
      throw new ApiError(403, 'account_banned', 'Conta banida. Fale com o suporte do jogo.');
    }
    const session = (await createSession(user.id, ip, req.headers['user-agent']));
    (await db.run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', [nowIso(), nowIso(), user.id]));
    (await audit('user', user.id, 'auth.login', 'user', user.id, {}, ip));
    const fresh = (await db.get('SELECT * FROM users WHERE id = ?', [user.id]));
    return { status: 200, body: { user: publicUser(fresh), token: session.token, expires_at: session.expires_at } };
  }

  async function handleLogout(req, ip, { all = false } = {}) {
    const { user, session } = (await authenticate(req));
    if (all) {
      (await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [nowIso(), user.id]));
    } else {
      (await db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [nowIso(), session.id]));
    }
    (await audit('user', user.id, all ? 'auth.logout_all' : 'auth.logout', 'user', user.id, {}, ip));
    return { status: 200, body: { ok: true } };
  }

  async function handleChangePassword(req, body, ip) {
    const { user, session } = (await authenticate(req));
    requireObject(body);
    const newPassword = validatePassword(body.new_password);
    const ok = typeof body.current_password === 'string'
      && await security.verifyPassword(body.current_password, user.password_hash);
    if (!ok) throw unauthorized('invalid_credentials', 'Senha atual incorreta.');
    const passwordHash = await security.hashPassword(newPassword);
    (await db.transaction(async () => {
      (await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [passwordHash, nowIso(), user.id]));
      // Revoga as outras sessões; mantém a atual.
      (await db.run(`UPDATE sessions SET revoked_at = ?
        WHERE user_id = ? AND id <> ? AND revoked_at IS NULL`, [nowIso(), user.id, session.id]));
      (await audit('user', user.id, 'auth.change_password', 'user', user.id, {}, ip));
    }));
    return { status: 200, body: { ok: true } };
  }

  async function handleCreateCharacter(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    if (typeof body.name !== 'string' || !CHARACTER_NAME_RE.test(body.name.trim())) {
      throw badRequest('invalid_character_name', 'Nome do personagem deve ter 2–24 caracteres.');
    }
    const saveState = body.save_state === undefined ? {} : body.save_state;
    if (!isPlainObject(saveState)) throw badRequest('invalid_save_state', 'save_state deve ser um objeto JSON.');
    const count = (await db.get('SELECT COUNT(*) AS n FROM characters WHERE user_id = ?', [user.id])).n;
    if (count >= config.limits.maxCharactersPerUser) {
      throw new ApiError(422, 'character_limit', 'Limite de personagens atingido.');
    }
    const row = {
      id: security.newId(), user_id: user.id, name: body.name.trim(), server_id: 'galatico',
      save_state_json: JSON.stringify(saveState), save_version: 1,
      created_at: nowIso(), updated_at: nowIso(),
    };
    try {
      (await db.transaction(async () => {
        (await db.run(`INSERT INTO characters
          (id, user_id, name, server_id, save_state_json, save_version, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 1, ?, ?)`, [row.id, row.user_id, row.name, row.server_id, row.save_state_json, row.created_at, row.updated_at]));
        (await audit('user', user.id, 'character.create', 'character', row.id, { name: row.name }, ip));
      }));
    } catch (err) {
      if (/UNIQUE constraint/i.test(err.message)) {
        throw new ApiError(409, 'character_name_taken', 'Você já tem um personagem com esse nome.');
      }
      throw err;
    }
    return { status: 201, body: { character: publicCharacter(row) } };
  }

  async function handleUpdateSaveState(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    const saveState = body.save_state !== undefined ? body.save_state : body.state;
    if (!isPlainObject(saveState)) throw badRequest('invalid_save_state', 'save_state deve ser um objeto JSON.');
    if (body.expected_version !== undefined
      && body.expected_version !== character.save_version) {
      (await audit('user', user.id, 'character.save_version_conflict', 'character', character.id,
        { expected: body.expected_version, current: character.save_version }, ip));
      throw new ApiError(409, 'version_conflict',
        'Save desatualizado (outra sessão salvou antes). Recarregue o personagem.',
        { current_version: character.save_version });
    }
    const updated = (await db.transaction(async () => {
      (await db.run(`UPDATE characters
        SET save_state_json = ?, save_version = save_version + 1, updated_at = ?
        WHERE id = ? AND user_id = ?`, [JSON.stringify(saveState), nowIso(), character.id, user.id]));
      (await audit('user', user.id, 'character.save_state', 'character', character.id,
        { save_version: character.save_version + 1 }, ip));
      return (await db.get('SELECT * FROM characters WHERE id = ?', [character.id]));
    }));
    return { status: 200, body: { character: publicCharacter(updated) } };
  }

  async function handleRenameCharacter(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    if (typeof body.name !== 'string' || !CHARACTER_NAME_RE.test(body.name.trim())) {
      throw badRequest('invalid_character_name', 'Nome do personagem deve ter 2–24 caracteres.');
    }
    try {
      (await db.run('UPDATE characters SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?', [body.name.trim(), nowIso(), character.id, user.id]));
    } catch (err) {
      if (/UNIQUE constraint/i.test(err.message)) {
        throw new ApiError(409, 'character_name_taken', 'Você já tem um personagem com esse nome.');
      }
      throw err;
    }
    (await audit('user', user.id, 'character.rename', 'character', character.id, {}, ip));
    const updated = (await db.get('SELECT * FROM characters WHERE id = ?', [character.id]));
    return { status: 200, body: { character: publicCharacter(updated) } };
  }

  function validateTypemonFields(body, { partial = false } = {}) {
    const fields = {};
    if (!partial || body.species_id !== undefined) {
      if (typeof body.species_id !== 'string' || !catalog.SPECIES[body.species_id]) {
        throw badRequest('unknown_species', 'Espécie fora do catálogo oficial (180 espécies).');
      }
      fields.species_id = body.species_id;
    }
    if (body.rank !== undefined) {
      if (!catalog.RANKS.includes(body.rank)) {
        throw badRequest('invalid_rank', 'rank deve ser D, C, B, A, S, SS ou SSS.');
      }
      fields.rank = body.rank;
    }
    if (body.nickname !== undefined) {
      if (body.nickname !== null
        && (typeof body.nickname !== 'string' || body.nickname.length > 24)) {
        throw badRequest('invalid_nickname', 'nickname deve ter até 24 caracteres.');
      }
      fields.nickname = body.nickname;
    }
    if (body.level !== undefined) {
      if (!Number.isInteger(body.level) || body.level < 1 || body.level > 100) {
        throw badRequest('invalid_level', 'level deve ser inteiro entre 1 e 100.');
      }
      fields.level = body.level;
    }
    if (body.xp !== undefined) {
      if (!Number.isInteger(body.xp) || body.xp < 0 || body.xp > 100000000) {
        throw badRequest('invalid_xp', 'xp inválido.');
      }
      fields.xp = body.xp;
    }
    if (body.shiny !== undefined) fields.shiny = body.shiny ? 1 : 0;
    if (body.data !== undefined) {
      // Só metadados cosméticos: stats/rank/shiny forjados em data são ignorados.
      if (!isPlainObject(body.data)) throw badRequest('invalid_data', 'data deve ser um objeto JSON.');
      const clean = {};
      if (typeof body.data.favorite === 'boolean') clean.favorite = body.data.favorite;
      if (typeof body.data.note === 'string') clean.note = body.data.note.slice(0, 120);
      fields.data_json = JSON.stringify(clean);
    }
    return fields;
  }

  // Registo reportado pelo cliente (captura local): entra NÃO verificado.
  // Só encontros rolados pelo servidor criam Typemon verificado — e só
  // verificados entram em Market/leilão/trocas (anti-forja de economia).
  async function handleCreateTypemon(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    rateLimiter.check(`typemon-create:${user.id}`, { max: 60, windowMs: 60 * 60 * 1000 });
    const fields = validateTypemonFields(body);
    const rank = fields.rank ?? 'B';
    if (rank === 'SSS' || (fields.shiny === 1 && (rank === 'SS' || rank === 'SSS'))) {
      // Raridade extrema reportada sem encontro oficial: registar + flag.
      (await flagSuspicious(user.id, character.id, 'unverified_rare_claim',
        { species_id: fields.species_id, rank, shiny: fields.shiny === 1 }));
    }
    const row = {
      id: security.newId(), character_id: character.id,
      species_id: fields.species_id, nickname: fields.nickname ?? null,
      level: fields.level ?? 1, xp: fields.xp ?? 0, shiny: fields.shiny ?? 0,
      rank, origin: 'client_reported', verified: 0,
      data_json: fields.data_json ?? '{}', created_at: nowIso(), updated_at: nowIso(),
    };
    (await db.transaction(async () => {
      (await db.run(`INSERT INTO typemon_instances
        (id, character_id, species_id, nickname, level, xp, shiny, data_json, created_at, updated_at, rank, origin, verified)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [row.id, row.character_id, row.species_id, row.nickname, row.level,
          row.xp, row.shiny, row.data_json, row.created_at, row.updated_at, row.rank, row.origin, row.verified]));
      (await audit('user', user.id, 'typemon.create', 'typemon', row.id,
        { character_id: character.id, species_id: row.species_id, rank, verified: false }, ip));
    }));
    return { status: 201, body: { typemon: publicTypemon(row) } };
  }

  async function handleUpdateTypemon(req, characterId, typemonId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    const existing = (await db.get(
      'SELECT * FROM typemon_instances WHERE id = ? AND character_id = ?', [typemonId, character.id]));
    if (!existing) throw notFound('Typemon');
    if ((await activeAuctionForTypemon(typemonId))) {
      throw new ApiError(409, 'typemon_listed',
        'Typemon está em leilão ativo e não pode ser alterado.');
    }
    requireObject(body);
    const fields = validateTypemonFields(body, { partial: true });
    // Espécie/rank/shiny são identidade oficial: nunca mudam por PATCH.
    delete fields.species_id; delete fields.rank; delete fields.shiny;
    if (fields.level !== undefined && fields.level > existing.level + 5) {
      (await flagSuspicious(user.id, character.id, 'level_jump',
        { typemon_id: typemonId, from: existing.level, to: fields.level }));
      throw new ApiError(422, 'level_jump', 'Nível não pode saltar mais de 5 de uma vez.');
    }
    const merged = { ...existing, ...fields, updated_at: nowIso() };
    (await db.transaction(async () => {
      (await db.run(`UPDATE typemon_instances
        SET nickname = ?, level = ?, xp = ?, shiny = ?, data_json = ?, updated_at = ?
        WHERE id = ? AND character_id = ?`, [merged.nickname, merged.level, merged.xp, merged.shiny,
          merged.data_json, merged.updated_at, typemonId, character.id]));
      (await audit('user', user.id, 'typemon.update', 'typemon', typemonId,
        { character_id: character.id }, ip));
    }));
    return { status: 200, body: { typemon: publicTypemon(merged) } };
  }

  async function handleInventoryDelta(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    if (typeof body.item_id !== 'string' || !ITEM_ID_RE.test(body.item_id)) {
      throw badRequest('invalid_item_id', 'item_id inválido.');
    }
    if (!Number.isInteger(body.delta) || body.delta === 0) {
      throw badRequest('invalid_delta', 'delta deve ser inteiro diferente de zero.');
    }
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    const scope = `inventory:${character.id}`;
    const previous = (await idempotentResponse(user.id, scope, idempotencyKey));
    if (previous) return { status: 200, body: { ...previous, duplicate: true } };

    if (body.delta > 0) {
      throw new ApiError(403, 'inventory_credit_forbidden',
        'Crédito de itens só pelo servidor (recompensa/Market/troca/importação).');
    }
    if (Math.abs(body.delta) > config.limits.maxInventoryDelta) {
      (await flagSuspicious(user.id, character.id, 'oversized_inventory_delta',
        { item_id: body.item_id, delta: body.delta }));
      (await audit('system', user.id, 'anti_cheat.oversized_inventory_delta', 'character',
        character.id, { item_id: body.item_id, delta: body.delta }, ip));
      throw new ApiError(422, 'delta_too_large', 'Quantidade fora do limite permitido.');
    }
    const result = (await db.transaction(async () => {
      const quantity = (await applyInventoryDelta(character.id, body.item_id, body.delta));
      const response = { item_id: body.item_id, quantity, duplicate: false };
      (await storeIdempotentResponse(user.id, scope, idempotencyKey, response));
      (await audit('user', user.id, 'inventory.delta', 'character', character.id,
        { item_id: body.item_id, delta: body.delta, quantity }, ip));
      return response;
    }));
    return { status: 200, body: result };
  }

  async function handleWalletDelta(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    const currency = body.currency === undefined ? 'prismas' : body.currency;
    if (typeof currency !== 'string' || !CURRENCY_RE.test(currency)) {
      throw badRequest('invalid_currency', 'currency inválida.');
    }
    const amount = body.amount !== undefined ? body.amount : body.delta;
    if (!Number.isInteger(amount) || amount === 0) {
      throw badRequest('invalid_amount', 'amount deve ser inteiro diferente de zero.');
    }
    const reason = body.reason === undefined ? 'gameplay' : body.reason;
    if (!WALLET_REASONS.has(reason)) {
      throw badRequest('invalid_reason', 'reason inválido.');
    }
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (amount > 0) {
      // Anti-forja: cliente nunca credita a própria carteira. Créditos
      // legítimos nascem no servidor (recompensa, leilão, Market, troca,
      // importação única, admin) com ledger + idempotência.
      (await flagSuspicious(user.id, character.id, 'wallet_credit_attempt', { currency, amount }));
      throw new ApiError(403, 'wallet_credit_forbidden',
        'Crédito de carteira só pelo servidor. Débitos (loja) continuam permitidos.');
    }
    if (Math.abs(amount) > config.limits.maxWalletDelta) {
      (await flagSuspicious(user.id, character.id, 'oversized_wallet_delta', { currency, amount }));
      (await audit('system', user.id, 'anti_cheat.oversized_wallet_delta', 'character',
        character.id, { currency, amount }, ip));
      throw new ApiError(422, 'delta_too_large', 'Valor fora do limite permitido.');
    }
    const result = (await db.transaction(async () => {
      const applied = (await applyWalletDelta(character.id, currency, amount, reason, idempotencyKey));
      (await audit('user', user.id, 'wallet.delta', 'character', character.id,
        { currency, amount, balance: applied.balance, duplicate: applied.duplicate }, ip));
      return {
        currency: applied.entry.currency,
        amount: applied.entry.amount,
        balance: applied.balance,
        entry_id: applied.entry.id,
        duplicate: applied.duplicate,
      };
    }));
    return { status: 200, body: result };
  }

  // ---------- TopIdle: recompensa por voto (0.23.0) ----------
  // Docs oficiais: https://topidle.com/integracao.html
  // Webhook POST assinado HMAC-SHA256 de "{timestamp}.{corpo cru}" com o
  // segredo do webhook; responder 2xx em 5s; eventId idempotente (409 se
  // já pago); vote.test valida sem creditar; jogador não encontrado
  // responde 404 SEM gravar o eventId (volta corrigido com o mesmo id).
  // Prêmio 100% virtual (Prismas virtuais + item), via rewards pendentes
  // reclamáveis no jogo — sem dinheiro real, sem condicionar o acesso.
  async function handleTopIdleWebhook(req, body, ip) {
    const topidle = config.topidle || {};
    if (!topidle.webhookSecret) {
      throw new ApiError(503, 'topidle_not_configured',
        'Recompensa TopIdle ainda não configurada neste servidor.');
    }
    const timestamp = String(req.headers['x-topidle-timestamp'] || '');
    const received = String(req.headers['x-topidle-signature'] || '');
    if (!/^\d+$/.test(timestamp) || !received.startsWith('sha256=')) {
      throw badRequest('topidle_bad_signature', 'Assinatura TopIdle em falta.');
    }
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
      throw badRequest('topidle_stale_event', 'Evento TopIdle velho demais.');
    }
    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(body || {});
    const expected = crypto.createHmac('sha256', topidle.webhookSecret)
      .update(`${timestamp}.${rawBody}`).digest('hex');
    const a = Buffer.from(received.slice(7), 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new ApiError(401, 'topidle_bad_signature', 'Assinatura TopIdle inválida.');
    }
    requireObject(body || {});
    if (body.type === 'vote.test') {
      return { status: 200, body: { ok: true, test: true } };
    }
    if (body.type !== 'vote.created') {
      throw badRequest('topidle_unknown_event', 'Tipo de evento TopIdle desconhecido.');
    }
    const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
    if (eventId.length < 4 || eventId.length > 128) {
      throw badRequest('topidle_bad_event', 'eventId inválido.');
    }
    if (topidle.gameId && body.gameId && String(body.gameId) !== String(topidle.gameId)) {
      throw new ApiError(403, 'topidle_wrong_game', 'Evento de outro jogo.');
    }
    const existing = await db.get(
      'SELECT event_id FROM topidle_vote_events WHERE event_id = ?', [eventId]);
    if (existing) {
      // Docs: 409 = "já processei", marca entregue sem pagar de novo.
      return { status: 409, body: { error: { code: 'already_processed',
        message: 'Este voto já foi recompensado.' } } };
    }
    // Resolver jogador: email (modo e-mail) ou playerIdentifier
    // (character_id exato do botão, username ou nome do personagem único).
    let user = null;
    let character = null;
    const identifier = typeof body.playerIdentifier === 'string'
      ? body.playerIdentifier.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email) {
      user = await db.get('SELECT * FROM users WHERE lower(email) = ?', [email]);
    } else if (identifier) {
      character = await db.get('SELECT * FROM characters WHERE id = ?', [identifier]);
      if (character) {
        user = await db.get('SELECT * FROM users WHERE id = ?', [character.user_id]);
      } else {
        user = await db.get('SELECT * FROM users WHERE lower(username) = ?',
          [identifier.toLowerCase()]);
        if (!user) {
          const matches = await db.all(
            'SELECT * FROM characters WHERE lower(name) = ?', [identifier.toLowerCase()]);
          if (matches.length > 1) {
            throw new ApiError(422, 'player_ambiguous',
              'Há mais de um personagem com esse nome; vote pelo botão dentro do jogo.');
          }
          if (matches.length === 1) {
            [character] = matches;
            user = await db.get('SELECT * FROM users WHERE id = ?', [character.user_id]);
          }
        }
      }
    }
    if (!user) {
      // 404 sem gravar o eventId: o jogador corrige e o voto volta.
      throw new ApiError(404, 'player_not_found',
        'Jogador não encontrado. Confira o identificador e vote pelo botão do jogo.');
    }
    if (await activeBan(user.id)) {
      throw new ApiError(403, 'account_banned', 'Conta banida.');
    }
    const rewardPrismas = Math.max(0, Math.min(50, Number(topidle.rewardPrismas) || 0));
    const rewardItem = typeof topidle.rewardItem === 'string' && ITEM_ID_RE.test(topidle.rewardItem)
      ? topidle.rewardItem : '';
    const rewardItemQty = Math.max(0, Math.min(10, Number(topidle.rewardItemQuantity) || 0));
    const identifierHash = crypto.createHash('sha256')
      .update(email || identifier).digest('hex');
    const result = await db.transaction(async () => {
      const again = await db.get(
        'SELECT event_id FROM topidle_vote_events WHERE event_id = ?', [eventId]);
      if (again) return { duplicate: true, rewardIds: [] };
      const rewardIds = [];
      const createdAt = nowIso();
      if (rewardPrismas > 0) {
        const rewardId = security.newId();
        await db.run(`INSERT INTO rewards
          (id, user_id, reward_type, currency, amount, item_id, quantity,
           reason, status, created_by, created_at, idempotency_key)
          VALUES (?, ?, 'currency', 'prismas', ?, NULL, NULL,
           'topidle_vote', 'pending', 'topidle', ?, ?)`,
          [rewardId, user.id, rewardPrismas, createdAt, `topidle:${eventId}:prismas`]);
        rewardIds.push(rewardId);
      }
      // 0.34.0 (Renan): voto também dá Catchboll Rara.
      {
        const ballRewardId = security.newId();
        await db.run(`INSERT INTO rewards
          (id, user_id, reward_type, currency, amount, item_id, quantity,
           reason, status, created_by, created_at, idempotency_key)
          VALUES (?, ?, 'item', NULL, NULL, ?, ?,
           'topidle_vote', 'pending', 'topidle', ?, ?)`,
          [ballRewardId, user.id, ledger.TOPIDLE_REWARD_BALL.item_id,
            ledger.TOPIDLE_REWARD_BALL.quantity, createdAt,
            `topidle:${eventId}:catchboll`]);
        rewardIds.push(ballRewardId);
      }
      if (rewardItem && rewardItemQty > 0) {
        const rewardId = security.newId();
        await db.run(`INSERT INTO rewards
          (id, user_id, reward_type, currency, amount, item_id, quantity,
           reason, status, created_by, created_at, idempotency_key)
          VALUES (?, ?, 'item', NULL, NULL, ?, ?,
           'topidle_vote', 'pending', 'topidle', ?, ?)`,
          [rewardId, user.id, rewardItem, rewardItemQty, createdAt,
            `topidle:${eventId}:item`]);
        rewardIds.push(rewardId);
      }
      await db.run(`INSERT INTO topidle_vote_events
        (event_id, game_id, user_id, character_id, identifier_hash,
         voted_at, next_vote_at, reward_ids_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [eventId, body.gameId ? String(body.gameId).slice(0, 128) : null,
          user.id, character ? character.id : null, identifierHash,
          typeof body.votedAt === 'string' ? body.votedAt.slice(0, 64) : null,
          typeof body.nextVoteAt === 'string' ? body.nextVoteAt.slice(0, 64) : null,
          JSON.stringify(rewardIds), createdAt]);
      await notify(user.id, character ? character.id : null, 'topidle_vote',
        `🗳 Obrigado pelo voto no TopIdle! Recompensa pronta a reclamar: `
        + `${rewardPrismas} Prismas virtuais`
        + (rewardItem ? ` + ${rewardItemQty}× ${rewardItem}` : '')
        + ` + ${ledger.TOPIDLE_REWARD_BALL.quantity}× Catchboll Rara` + '.',
        { event_id: eventId, reward_ids: rewardIds });
      await audit('system', user.id, 'topidle.vote_reward', 'user', user.id,
        { event_id: eventId, prismas: rewardPrismas, item: rewardItem || null,
          catchboll: ledger.TOPIDLE_REWARD_BALL }, ip);
      return { duplicate: false, rewardIds };
    });
    if (result.duplicate) {
      return { status: 409, body: { error: { code: 'already_processed',
        message: 'Este voto já foi recompensado.' } } };
    }
    return { status: 200, body: { ok: true, eventId,
      rewards: result.rewardIds, nextVoteAt: body.nextVoteAt || null } };
  }


  async function handleClaimReward(req, rewardId, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body || {});
    const reward = (await db.get('SELECT * FROM rewards WHERE id = ? AND user_id = ?', [rewardId, user.id]));
    if (!reward) throw notFound('Prêmio');
    if (reward.status === 'claimed') {
      // Idempotente: repetir o claim não credita de novo.
      return {
        status: 200,
        body: { reward: publicReward(reward), already_claimed: true },
      };
    }
    if (reward.status !== 'pending') {
      throw new ApiError(409, 'reward_unavailable', 'Prêmio não está disponível.');
    }
    if (typeof body.character_id !== 'string' || !body.character_id) {
      throw badRequest('invalid_character_id', 'Informe character_id para receber o prêmio.');
    }
    const character = (await ownedCharacter(user.id, body.character_id));
    const claimed = (await db.transaction(async () => {
      // Reconfere dentro da transação para o claim ser exatamente uma vez.
      const fresh = (await db.get('SELECT * FROM rewards WHERE id = ?', [reward.id]));
      if (fresh.status !== 'pending') return fresh;
      if (fresh.reward_type === 'currency') {
        (await applyWalletDelta(character.id, fresh.currency, fresh.amount, 'reward',
          `reward:${fresh.id}`));
      } else {
        (await applyInventoryDelta(character.id, fresh.item_id, fresh.quantity));
      }
      (await db.run(`UPDATE rewards
        SET status = 'claimed', claimed_at = ?, claimed_character_id = ?
        WHERE id = ?`, [nowIso(), character.id, fresh.id]));
      (await audit('user', user.id, 'reward.claim', 'reward', fresh.id,
        { character_id: character.id }, ip));
      return (await db.get('SELECT * FROM rewards WHERE id = ?', [fresh.id]));
    }));
    return {
      status: 200,
      body: { reward: publicReward(claimed), already_claimed: claimed.status === 'claimed' && reward.status !== 'pending' },
    };
  }

  // ---------- 0.34.0 recompensas presença/login/voto ----------
  // Server-authoritative e idempotentes: calendário de login de 30
  // dias acumulados (sem reset punitivo), marcos de presença ativa
  // anti-AFK e voto TopIdle com Catchboll. Dia = America/Sao_Paulo,
  // relógio sempre do servidor. Reclamações são por CONTA (trocar de
  // personagem não duplica); o personagem escolhido recebe.
  function rewardNowDate() {
    return new Date(config.rewardNowMs ? config.rewardNowMs() : Date.now());
  }

  function rewardTodayKey() {
    return ledger.rewardDayKey(rewardNowDate());
  }

  async function grantRewardBundle(user, character, reward, reason, claimKey) {
    const granted = { moedas: 0, prismas: 0, items: [], legendary: null };
    if (reward.moedas > 0) {
      await applyWalletDelta(character.id, 'moedas', reward.moedas,
        reason, `${claimKey}:moedas`);
      granted.moedas = reward.moedas;
    }
    if (reward.prismas > 0) {
      await applyWalletDelta(character.id, 'prismas', reward.prismas,
        reason, `${claimKey}:prismas`);
      granted.prismas = reward.prismas;
    }
    for (const item of reward.items || []) {
      await applyInventoryDelta(character.id, item.item_id, item.quantity);
      granted.items.push({ item_id: item.item_id, quantity: item.quantity });
    }
    return granted;
  }

  async function loginCalendarState(userId) {
    const claims = await db.all(`SELECT * FROM reward_claims
      WHERE user_id = ? AND claim_type = 'login' ORDER BY created_at, id`,
    [userId]);
    const total = claims.length;
    const today = rewardTodayKey();
    const claimedToday = claims.some((c) => c.claim_date === today);
    const completedCycles = Math.floor(total / 30);
    let cycle = completedCycles + 1;
    let progress = total % 30;
    // Fechou o dia 30 hoje: mostrar ciclo completo até amanhã.
    if (progress === 0 && total > 0 && claimedToday) {
      cycle = completedCycles;
      progress = 30;
    }
    const canClaim = !claimedToday;
    const nextDay = canClaim ? progress + 1 : null;
    const calendar = ledger.LOGIN_CALENDAR.map((entry) => ({
      day: entry.day, moedas: entry.moedas, prismas: entry.prismas,
      items: entry.items, legendary_rank_s: entry.legendary_rank_s,
      status: entry.day <= progress ? 'claimed'
        : (entry.day === nextDay ? 'available' : 'locked'),
    }));
    return {
      cycle, progress_days: progress, total_login_days: total,
      completed_cycles: completedCycles, claimed_today: claimedToday,
      can_claim_today: canClaim, next_day: nextDay,
      next_reward: nextDay ? ledger.loginRewardForDay(nextDay) : null,
      calendar,
      legendary_species_next: ledger.legendarySpeciesFor(
        progress === 30 ? cycle : cycle, rewardNowDate()),
      day_key: today, timezone: 'America/Sao_Paulo',
      rule: 'Contam dias de login acumulados (não precisam ser '
        + 'consecutivos; falhar um dia nunca reseta). Uma reclamação '
        + 'por dia por conta. Dia 30: 1 Lendário rank S + 10 Prismas.',
    };
  }

  async function presenceState(userId) {
    const today = rewardTodayKey();
    const activity = await db.get(`SELECT * FROM presence_activity
      WHERE user_id = ? AND day_key = ?`, [userId, today]);
    const activeSeconds = activity ? Number(activity.active_seconds) || 0 : 0;
    const claims = await db.all(`SELECT milestone FROM reward_claims
      WHERE user_id = ? AND claim_type = 'presence' AND claim_date = ?`,
    [userId, today]);
    const claimed = new Set(claims.map((c) => Number(c.milestone)));
    const milestones = ledger.PRESENCE_MILESTONES.map((m) => ({
      minutes: m.minutes, moedas: m.moedas, prismas: m.prismas,
      items: m.items,
      status: claimed.has(m.minutes) ? 'claimed'
        : (activeSeconds >= m.minutes * 60 ? 'available' : 'locked'),
      progress_seconds: Math.min(activeSeconds, m.minutes * 60),
      required_seconds: m.minutes * 60,
    }));
    return {
      day_key: today, timezone: 'America/Sao_Paulo',
      active_seconds: activeSeconds,
      active_minutes: Math.floor(activeSeconds / 60),
      daily_cap_minutes: ledger.PRESENCE_DAILY_CAP_MINUTES,
      heartbeat_count: activity ? Number(activity.heartbeat_count) || 0 : 0,
      interaction_count: activity ? Number(activity.interaction_count) || 0 : 0,
      milestones,
      rule: 'Presença ATIVA: heartbeat com interação no jogo (mover, '
        + 'batalhar, menus). App aberta/AFK não conta. Teto diário '
        + '240 min; uma reclamação por marco/dia/conta.',
    };
  }

  async function rewardsStatus(user, character) {
    const login = await loginCalendarState(user.id);
    const presence = await presenceState(user.id);
    const balances = {
      prismas: await walletBalance(character.id, 'prismas'),
      moedas: await walletBalance(character.id, 'moedas'),
    };
    const inventory = await db.all(`SELECT item_id, quantity FROM inventory
      WHERE character_id = ? AND quantity > 0 ORDER BY item_id`,
    [character.id]);
    const pendingVote = await db.get(`SELECT COUNT(*) AS n FROM rewards
      WHERE user_id = ? AND status = 'pending'`, [user.id]);
    return {
      character_id: character.id,
      server_time: rewardNowDate().toISOString(),
      day_key: rewardTodayKey(), timezone: 'America/Sao_Paulo',
      login, presence, balances, inventory,
      pending_rewards: Number(pendingVote.n) || 0,
      vote_reward: {
        prismas: (config.topidle && config.topidle.rewardPrismas) || 5,
        item: (config.topidle && config.topidle.rewardItem) || 'isca',
        item_quantity: (config.topidle && config.topidle.rewardItemQuantity) || 1,
        catchboll: ledger.TOPIDLE_REWARD_BALL,
        configured: Boolean(config.topidle && config.topidle.webhookSecret),
        note: 'Voto TopIdle confirmado: Prismas + Isca + Catchboll '
          + 'Rara, reclamáveis no jogo. Sem cadastro, nenhum URL é '
          + 'anunciado; votar nunca é preciso para jogar.',
      },
      vip_prisma: {
        product_id: 'vip_7', duration_days: 7,
        price_prismas: ledger.VIP_7_PRISMA_PRICE,
        balance_prismas: balances.prismas,
        affordable: balances.prismas >= ledger.VIP_7_PRISMA_PRICE,
        brl_reference: 'R$ 10,00',
        note: '10 Prismas virtuais ganhos no jogo = VIP 7 dias. '
          + 'Fundador só R$ 100 no checkout oficial futuro (sem '
          + 'compra por Prismas, sem dias grátis). Pagamentos '
          + 'reais desativados.',
      },
      payments_enabled: false,
    };
  }

  async function handleRewardsStatus(req, url) {
    const { user } = await authenticate(req);
    const character = await ownedCharacter(
      user.id, url.searchParams.get('character_id') || '');
    return { status: 200, body: await rewardsStatus(user, character) };
  }

  async function handleLoginClaim(req, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body || {});
    const character = await ownedCharacter(user.id, body.character_id || '');
    const result = await db.transaction(async () => {
      const state = await loginCalendarState(user.id);
      if (!state.can_claim_today) {
        throw new ApiError(409, 'login_already_claimed_today',
          'Prémio de login de hoje já reclamado. Volta amanhã '
          + '(America/Sao_Paulo) — falhar dias nunca reseta o ciclo.');
      }
      const day = state.next_day;
      const cycle = state.cycle;
      const reward = ledger.loginRewardForDay(day);
      const claimKey = `login:${user.id}:${cycle}:${day}`;
      const existing = await db.get(
        'SELECT * FROM reward_claims WHERE claim_key = ?', [claimKey]);
      if (existing) {
        return { duplicate: true, claim: existing };
      }
      const granted = await grantRewardBundle(
        user, character, reward, 'login_calendar', claimKey);
      if (reward.legendary_rank_s) {
        // Dia 30 (Renan): Lendário rank S server-side, espécie da
        // rotação do servidor, sem serial Supremo nem supply.
        const speciesId = ledger.legendarySpeciesFor(cycle, rewardNowDate());
        const typemonId = security.newId();
        const nowText = nowIso();
        await db.run(`INSERT INTO typemon_instances
          (id, character_id, species_id, nickname, level, xp, shiny,
           data_json, created_at, updated_at, rank, origin, verified)
          VALUES (?, ?, ?, NULL, ?, 0, 0, ?, ?, ?, ?, 'login_calendar_30', 1)`,
        [typemonId, character.id, speciesId, ledger.LEGENDARY_REWARD_LEVEL,
          JSON.stringify({ reward: 'login_day_30', cycle, rank: 'S' }),
          nowText, nowText, ledger.LEGENDARY_REWARD_RANK]);
        granted.legendary = {
          typemon_id: typemonId, species_id: speciesId,
          rank: ledger.LEGENDARY_REWARD_RANK,
          level: ledger.LEGENDARY_REWARD_LEVEL, shiny: false,
          supreme_serial: null,
        };
      }
      const claimId = security.newId();
      await db.run(`INSERT INTO reward_claims
        (id, user_id, character_id, claim_type, claim_key, cycle,
         day_number, milestone, claim_date, rewards_json, created_at)
        VALUES (?, ?, ?, 'login', ?, ?, ?, NULL, ?, ?, ?)`,
      [claimId, user.id, character.id, claimKey, cycle, day,
        rewardTodayKey(), JSON.stringify(granted), nowIso()]);
      await audit('user', user.id, 'reward.login_claim', 'character',
        character.id, { cycle, day, ...granted }, ip);
      await notify(user.id, character.id, 'login_reward',
        day === 30
          ? '🎉 30 dias de login! Lendário rank S + 10 Prismas '
            + '(dá para VIP 7 dias por Prismas) + Catchboll e moedas.'
          : `🎁 Login dia ${day}/30: ${ledger.rewardText(reward)}.`,
        { cycle, day });
      return { duplicate: false, cycle, day, granted };
    });
    return {
      status: result.duplicate ? 200 : 201,
      body: {
        ok: true, duplicate: result.duplicate,
        cycle: result.cycle, day: result.day, granted: result.granted,
        ...(await rewardsStatus(user, character)),
      },
    };
  }

  async function handlePresenceClaim(req, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body || {});
    const character = await ownedCharacter(user.id, body.character_id || '');
    const minutes = Number(body.minutes);
    const milestone = ledger.PRESENCE_MILESTONES
      .find((m) => m.minutes === minutes);
    if (!milestone) {
      throw badRequest('invalid_milestone',
        'Marco de presença deve ser 15, 30, 60, 120 ou 240 minutos.');
    }
    const result = await db.transaction(async () => {
      const state = await presenceState(user.id);
      const view = state.milestones.find((m) => m.minutes === minutes);
      if (view.status === 'claimed') {
        return { duplicate: true, granted: null };
      }
      if (view.status !== 'available') {
        throw new ApiError(409, 'presence_milestone_locked',
          `Marco de ${minutes} min ainda não atingido: presença ativa `
          + `hoje ${state.active_minutes} min (AFK não conta).`);
      }
      const claimKey = `presence:${user.id}:${rewardTodayKey()}:${minutes}`;
      const granted = await grantRewardBundle(
        user, character, milestone, 'presence_reward', claimKey);
      await db.run(`INSERT INTO reward_claims
        (id, user_id, character_id, claim_type, claim_key, cycle,
         day_number, milestone, claim_date, rewards_json, created_at)
        VALUES (?, ?, ?, 'presence', ?, 1, NULL, ?, ?, ?, ?)`,
      [security.newId(), user.id, character.id, claimKey, minutes,
        rewardTodayKey(), JSON.stringify(granted), nowIso()]);
      await audit('user', user.id, 'reward.presence_claim', 'character',
        character.id, { minutes, active_seconds: state.active_seconds,
          ...granted }, ip);
      await notify(user.id, character.id, 'presence_reward',
        `🎁 Presença ativa ${minutes} min: ${ledger.rewardText(milestone)}.`,
        { minutes });
      return { duplicate: false, granted };
    });
    return {
      status: result.duplicate ? 200 : 201,
      body: {
        ok: true, duplicate: result.duplicate, minutes,
        granted: result.granted,
        ...(await rewardsStatus(user, character)),
      },
    };
  }

  /**
   * VIP 7 dias por 10 Prismas virtuais (Renan 19:54). Débito no
   * ledger (personagem→tesouraria), renovação acumulativa,
   * idempotente. Fundador nunca por Prismas; R$ é só referência.
   */
  async function handleVipPrismaPurchase(req, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body || {});
    if (body.product_id && body.product_id !== 'vip_7') {
      throw new ApiError(403, 'founder_prisma_forbidden',
        'Só o VIP 7 dias se compra por Prismas (10). Fundador: só '
        + 'pagando R$ 100 quando o checkout oficial ativar.');
    }
    const character = await ownedCharacter(user.id, body.character_id || '');
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (!idempotencyKey) {
      throw badRequest('invalid_idempotency_key',
        'idempotency_key é obrigatória (8–128 caracteres).');
    }
    const grantKey = `vip-prisma:${user.id}:${idempotencyKey}`;
    const existing = await db.get(
      'SELECT * FROM entitlement_grants WHERE idempotency_key = ?', [grantKey]);
    if (existing) {
      return { status: 200, body: { ok: true, duplicate: true,
        product_id: 'vip_7', paid_prismas: ledger.VIP_7_PRISMA_PRICE,
        grant: publicGrant(existing),
        ...(await entitlementSummary(user.id, ip)),
        ...(await rewardsStatus(user, character)) } };
    }
    const result = await db.transaction(async () => {
      const raced = await db.get(
        'SELECT * FROM entitlement_grants WHERE idempotency_key = ?', [grantKey]);
      if (raced) return { duplicateGrant: raced };
      const applied = await applyWalletDelta(character.id, 'prismas',
        -ledger.VIP_7_PRISMA_PRICE, 'vip_prisma_purchase',
        `vip-prisma-wallet:${user.id}:${idempotencyKey}`);
      const now = rewardNowDate();
      const nowText = now.toISOString();
      const current = await db.get(
        'SELECT * FROM vip_entitlements WHERE user_id = ?', [user.id]);
      const stillActive = current && current.status === 'active'
        && Date.parse(current.expires_at) > now.getTime();
      const baseMs = stillActive ? Date.parse(current.expires_at) : now.getTime();
      const expiresAt = new Date(baseMs + 7 * 86400 * 1000).toISOString();
      const metadata = { paid_prismas: ledger.VIP_7_PRISMA_PRICE,
        brl_reference_cents: 1000, payments_enabled: false };
      if (current) {
        await db.run(`UPDATE vip_entitlements SET character_id = ?,
            product_id = 'vip_7', status = 'active', starts_at = ?,
            expires_at = ?, source = 'prisma_purchase', external_ref = ?,
            idempotency_key = ?, metadata_json = ?, updated_at = ?
          WHERE id = ?`, [character.id,
          stillActive ? current.starts_at : nowText, expiresAt, grantKey,
          grantKey, JSON.stringify(metadata), nowText, current.id]);
      } else {
        await db.run(`INSERT INTO vip_entitlements
          (id, user_id, character_id, product_id, status, starts_at,
           expires_at, source, external_ref, idempotency_key,
           metadata_json, created_at, updated_at)
          VALUES (?, ?, ?, 'vip_7', 'active', ?, ?, 'prisma_purchase',
                  ?, ?, ?, ?, ?)`,
        [security.newId(), user.id, character.id, nowText, expiresAt,
          grantKey, grantKey, JSON.stringify(metadata), nowText, nowText]);
      }
      const grantId = security.newId();
      await db.run(`INSERT INTO entitlement_grants
        (id, user_id, character_id, product_id, source, external_ref,
         idempotency_key, duration_days, resulting_expires_at,
         founder_serial, metadata_json, created_at)
        VALUES (?, ?, ?, 'vip_7', 'prisma_purchase', ?, ?, 7, ?, NULL, ?, ?)`,
      [grantId, user.id, character.id, grantKey, grantKey, expiresAt,
        JSON.stringify(metadata), nowText]);
      await audit('user', user.id, 'entitlement.vip_prisma_purchase',
        'user', user.id, { paid_prismas: ledger.VIP_7_PRISMA_PRICE,
          balance_after: applied.balance, expires_at: expiresAt,
          grant_id: grantId, payments_enabled: false }, ip);
      await notify(user.id, character.id, 'entitlement_granted',
        `★ VIP 7 dias comprado por 10 Prismas virtuais até ${expiresAt}.`,
        { product_id: 'vip_7', paid_prismas: ledger.VIP_7_PRISMA_PRICE });
      return { expiresAt, balance: applied.balance, renewed: Boolean(stillActive) };
    });
    if (result.duplicateGrant) {
      return { status: 200, body: { ok: true, duplicate: true,
        product_id: 'vip_7', paid_prismas: ledger.VIP_7_PRISMA_PRICE,
        grant: publicGrant(result.duplicateGrant),
        ...(await entitlementSummary(user.id, ip)),
        ...(await rewardsStatus(user, character)) } };
    }
    return { status: 201, body: { ok: true, duplicate: false,
      product_id: 'vip_7', duration_days: 7,
      paid_prismas: ledger.VIP_7_PRISMA_PRICE,
      balance_prismas: result.balance, expires_at: result.expiresAt,
      renewed: result.renewed, payments_enabled: false,
      ...(await entitlementSummary(user.id, ip)),
      ...(await rewardsStatus(user, character)) } };
  }

  // ---------- handlers: supremos ----------

  const INSTANCE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/;

  async function handleListSupremes(req, url) {
    const { user } = (await authenticate(req));
    const speciesId = url.searchParams.get('species_id');
    const tier = url.searchParams.get('tier');
    const className = url.searchParams.get('class');
    let rows = (await db.all('SELECT * FROM supreme_registry ORDER BY species_id, tier', []));
    if (speciesId) rows = rows.filter((row) => row.species_id === speciesId);
    if (tier) rows = rows.filter((row) => row.tier === tier);
    if (className) {
      const normalized = supremes.normalizeClass(className);
      rows = rows.filter((row) => row.class_name === normalized);
    }
    const body = {
      tiers: supremes.tierCatalog(),
      supremes: rows.map(registryRowView),
    };
    if (url.searchParams.get('mine') === '1' || url.searchParams.get('mine') === 'true') {
      body.mine = await Promise.all((await db.all(`SELECT * FROM supreme_instances
        WHERE owner_user_id = ? ORDER BY created_at`, [user.id]))
        .map(async (row) => (await publicSupreme(row, user.id))));
    }
    return { status: 200, body };
  }

  async function handleGetSupremeVariant(req, variantKey) {
    const { user } = (await authenticate(req));
    const variant = supremes.parseVariantKey(variantKey);
    if (!variant) throw notFound('Variante suprema');
    const row = (await db.get('SELECT * FROM supreme_registry WHERE variant_key = ?', [variant.variant_key]));
    const instances = (await db.all(`SELECT * FROM supreme_instances
      WHERE variant_key = ? ORDER BY serial`, [variant.variant_key]));
    return {
      status: 200,
      body: {
        supreme: registryView(variant, row),
        // Proveniência pública: serial/estado/dono (username); specs e
        // histórico completos só para o dono de cada exemplar.
        instances: await Promise.all(instances.map(async (instance) => (await publicSupreme(instance, user.id)))),
        mine: await Promise.all(instances.filter((i) => i.owner_user_id === user.id)
          .map(async (i) => (await publicSupreme(i, user.id)))),
      },
    };
  }

  async function handleMySupremes(req, url) {
    const { user } = (await authenticate(req));
    const characterId = url.searchParams.get('character_id');
    let rows;
    if (characterId) {
      const character = (await ownedCharacter(user.id, characterId));
      rows = (await db.all(`SELECT * FROM supreme_instances
        WHERE owner_user_id = ? AND owner_character_id = ? ORDER BY created_at`, [user.id, character.id]));
    } else {
      rows = (await db.all(`SELECT * FROM supreme_instances
        WHERE owner_user_id = ? ORDER BY created_at`, [user.id]));
    }
    return { status: 200, body: { supremes: await Promise.all(rows.map(async (row) => (await publicSupreme(row, user.id)))) } };
  }

  /**
   * Claim atómico de um exemplar limitado.
   * Transação + UPDATE condicional (claimed_count < supply_limit) +
   * UNIQUE(variant_key, serial) + UNIQUE(instance_key): concorrência nunca
   * ultrapassa o limite nem duplica serial/exemplar.
   */
  async function handleClaimSupreme(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    if (typeof body.character_id !== 'string' || !body.character_id) {
      throw badRequest('invalid_character_id', 'Informe character_id.');
    }
    const character = (await ownedCharacter(user.id, body.character_id));
    const instanceKey = body.instance_key;
    if (typeof instanceKey !== 'string' || !INSTANCE_KEY_RE.test(instanceKey)) {
      throw badRequest('invalid_instance_key',
        'instance_key é obrigatório (8–128 caracteres: letras, números, _ . : -).');
    }
    const variant = supremes.normalizeSupremeVariant(body);
    if (!variant) {
      throw badRequest('invalid_supreme_variant',
        'Variante inválida: informe species_id, class (lendario|mitico|galactico), '
        + 'rank (SSS|SS|S|A) e shiny, ou variant_key válido.');
    }
    const specs = sanitizeSnapshot(body.specs !== undefined ? body.specs : body.data, 'specs');

    const result = (await db.transaction(async () => {
      const existing = (await db.get('SELECT * FROM supreme_instances WHERE instance_key = ?', [instanceKey]));
      if (existing) {
        if (existing.owner_user_id !== user.id) {
          throw new ApiError(409, 'instance_key_taken',
            'instance_key já foi usado por outro exemplar.');
        }
        if (existing.variant_key !== variant.variant_key) {
          throw new ApiError(409, 'idempotency_conflict',
            'instance_key já foi usado para outra variante.');
        }
        const registry = (await db.get('SELECT * FROM supreme_registry WHERE variant_key = ?', [variant.variant_key]));
        return { instance: existing, registry, duplicate: true };
      }

      const now = nowIso();
      (await db.run(`INSERT OR IGNORE INTO supreme_registry
        (variant_key, species_id, tier, class_name, rank, shiny,
         supply_limit, claimed_count, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`, [variant.variant_key, variant.species_id, variant.tier, variant.class,
          variant.rank, variant.shiny ? 1 : 0, variant.supply_limit, now, now]));

      const claimed = (await db.run(`UPDATE supreme_registry
        SET claimed_count = claimed_count + 1, updated_at = ?
        WHERE variant_key = ? AND claimed_count < supply_limit`, [now, variant.variant_key]));
      const registry = (await db.get('SELECT * FROM supreme_registry WHERE variant_key = ?', [variant.variant_key]));
      if (claimed.changes === 0) {
        const view = registryView(variant, registry);
        throw new ApiError(409, 'supreme_sold_out',
          `Limite atingido para ${variant.variant_key}: `
          + `${view.captured}/${view.total} capturados, 0 restantes.`,
          { supreme: view });
      }
      const serial = registry.claimed_count;
      const instance = {
        id: security.newId(),
        instance_key: instanceKey,
        variant_key: variant.variant_key,
        serial,
        owner_user_id: user.id,
        owner_character_id: character.id,
        species_id: variant.species_id,
        tier: variant.tier,
        class_name: variant.class,
        rank: variant.rank,
        shiny: variant.shiny ? 1 : 0,
        status: 'owned',
        specs_json: JSON.stringify(specs),
        history_json: JSON.stringify([{
          event: 'claimed',
          at: now,
          serial,
          serial_label: supremes.serialLabel(serial, registry.supply_limit),
          owner_user_id: user.id,
          owner_username: user.username,
          character_id: character.id,
        }]),
        created_at: now,
        updated_at: now,
      };
      (await db.run(`INSERT INTO supreme_instances
        (id, instance_key, variant_key, serial, owner_user_id, owner_character_id,
         species_id, tier, class_name, rank, shiny, status, specs_json, history_json,
         created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'owned', ?, ?, ?, ?)`, [instance.id, instance.instance_key, instance.variant_key, instance.serial,
          instance.owner_user_id, instance.owner_character_id, instance.species_id,
          instance.tier, instance.class_name, instance.rank, instance.shiny,
          instance.specs_json, instance.history_json, instance.created_at, instance.updated_at]));
      (await audit('user', user.id, 'supreme.claim', 'supreme_instance', instance.id,
        { variant_key: variant.variant_key, serial, character_id: character.id }, ip));
      (await notify(user.id, character.id, 'supreme_claimed',
        `Capturou ${variant.species_id} ${supremes.serialLabel(serial, registry.supply_limit)}.`,
        { variant_key: variant.variant_key, serial, instance_key: instanceKey }));
      return { instance, registry, duplicate: false };
    }));

    return {
      status: result.duplicate ? 200 : 201,
      body: {
        supreme: (await publicSupreme(result.instance, user.id)),
        registry: registryView(variant, result.registry),
        duplicate: result.duplicate,
      },
    };
  }

  async function findSupremeInstance(body) {
    if (typeof body.instance_key === 'string' && body.instance_key) {
      return (await db.get('SELECT * FROM supreme_instances WHERE instance_key = ?', [body.instance_key])) || null;
    }
    const id = body.supreme_instance_id || body.instance_id || body.id;
    if (typeof id === 'string' && id) {
      return (await db.get('SELECT * FROM supreme_instances WHERE id = ?', [id])) || null;
    }
    return null;
  }

  async function resolveRecipientCharacter(body) {
    if (typeof body.to_character_id === 'string' && body.to_character_id) {
      return (await db.get('SELECT * FROM characters WHERE id = ?', [body.to_character_id])) || null;
    }
    if (typeof body.to_username === 'string' && body.to_username.trim()) {
      const recipient = (await db.get('SELECT * FROM users WHERE lower(username) = lower(?)', [body.to_username.trim()]));
      if (!recipient) return null;
      if (typeof body.to_character_name === 'string' && body.to_character_name.trim()) {
        return (await db.get('SELECT * FROM characters WHERE user_id = ? AND lower(name) = lower(?)', [recipient.id, body.to_character_name.trim()])) || null;
      }
      const characters = (await db.all(
        'SELECT * FROM characters WHERE user_id = ? ORDER BY created_at', [recipient.id]));
      if (characters.length !== 1) {
        throw badRequest('ambiguous_recipient',
          'Informe to_character_id ou to_character_name: o destinatário tem '
          + `${characters.length} personagens.`);
      }
      return characters[0];
    }
    throw badRequest('invalid_recipient',
      'Informe to_character_id ou to_username (+ to_character_name).');
  }

  /** Transferência direta (sem pagamento): muda dono/histórico, não cria exemplar. */
  async function handleTransferSupreme(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    (await settleExpiredAuctions(ip));
    const instance = (await findSupremeInstance(body));
    // 404 para exemplar alheio/inexistente: não revelar posse de terceiros.
    if (!instance || instance.owner_user_id !== user.id) throw notFound('Exemplar supremo');
    if (body.from_character_id && body.from_character_id !== instance.owner_character_id) {
      throw notFound('Exemplar supremo');
    }
    if (instance.status !== 'owned' || (await activeAuctionForSupreme(instance.id))) {
      throw new ApiError(409, 'supreme_listed',
        'Exemplar está em leilão ativo e não pode ser transferido.');
    }
    const gmState = await db.get(
      'SELECT state FROM gm_supreme_state WHERE instance_id = ?', [instance.id]);
    if (gmState && gmState.state === 'revoked') {
      throw new ApiError(409, 'supreme_revoked',
        'Exemplar revogado pela equipa GM; fala com o suporte (ticket no jogo).');
    }
    const recipientCharacter = (await resolveRecipientCharacter(body));
    if (!recipientCharacter) throw notFound('Personagem destinatário');
    if (recipientCharacter.id === instance.owner_character_id) {
      throw badRequest('same_character', 'O exemplar já pertence a esse personagem.');
    }
    if ((await activeBan(recipientCharacter.user_id))) {
      throw new ApiError(403, 'recipient_banned', 'Conta destinatária banida.');
    }

    const updated = (await db.transaction(async () => {
      const fresh = (await db.get('SELECT * FROM supreme_instances WHERE id = ?', [instance.id]));
      if (!fresh || fresh.owner_user_id !== user.id || fresh.status !== 'owned') {
        throw new ApiError(409, 'supreme_unavailable', 'Exemplar já não está disponível.');
      }
      const historyJson = appendSupremeHistory(fresh, {
        event: 'transfer',
        from_user_id: user.id,
        from_username: user.username,
        from_character_id: fresh.owner_character_id,
        to_user_id: recipientCharacter.user_id,
        to_username: (await usernameOf(recipientCharacter.user_id)),
        to_character_id: recipientCharacter.id,
      });
      (await db.run(`UPDATE supreme_instances
        SET owner_user_id = ?, owner_character_id = ?, history_json = ?, updated_at = ?
        WHERE id = ?`, [recipientCharacter.user_id, recipientCharacter.id, historyJson, nowIso(), fresh.id]));
      (await audit('user', user.id, 'supreme.transfer', 'supreme_instance', fresh.id,
        { to_user_id: recipientCharacter.user_id, to_character_id: recipientCharacter.id }, ip));
      (await notify(recipientCharacter.user_id, recipientCharacter.id, 'supreme_received',
        `Recebeu ${fresh.species_id} (${fresh.variant_key}) por transferência.`,
        { instance_key: fresh.instance_key, variant_key: fresh.variant_key, serial: fresh.serial }));
      (await notify(user.id, fresh.owner_character_id, 'supreme_transferred',
        `Transferiu ${fresh.species_id} (${fresh.variant_key}).`,
        { instance_key: fresh.instance_key, variant_key: fresh.variant_key, serial: fresh.serial }));
      return (await db.get('SELECT * FROM supreme_instances WHERE id = ?', [fresh.id]));
    }));

    const registry = (await db.get('SELECT * FROM supreme_registry WHERE variant_key = ?', [updated.variant_key]));
    // Vista do novo dono (histórico/proveniência), sem expor o user_id dele.
    const view = (await publicSupreme(updated, recipientCharacter.user_id));
    delete view.owner_user_id;
    return {
      status: 200,
      body: {
        supreme: view,
        registry: registry ? registryRowView(registry) : null,
      },
    };
  }

  // ---------- handlers: leilão ----------

  function validateAuctionPrice(value, field) {
    if (!Number.isInteger(value) || value <= 0 || value > maxAuctionPrice()) {
      throw badRequest(`invalid_${field}`,
        `${field} deve ser inteiro entre 1 e ${maxAuctionPrice()} Prismas.`);
    }
    return value;
  }

  function auctionEndsAt(body) {
    const maxHours = (config.limits && config.limits.maxAuctionDurationHours) || 24 * 30;
    if (body.ends_at !== undefined && body.ends_at !== null) {
      const parsed = new Date(body.ends_at);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        throw badRequest('invalid_ends_at', 'ends_at deve ser uma data futura.');
      }
      if (parsed.getTime() - Date.now() > maxHours * 3600 * 1000) {
        throw badRequest('invalid_ends_at', `Duração máxima do leilão: ${maxHours}h.`);
      }
      return parsed.toISOString();
    }
    let hours = (config.limits && config.limits.defaultAuctionDurationHours) || 48;
    if (body.duration_hours !== undefined) hours = body.duration_hours;
    else if (body.duration_minutes !== undefined) hours = body.duration_minutes / 60;
    else if (body.duration_seconds !== undefined) hours = body.duration_seconds / 3600;
    if (!Number.isFinite(hours) || hours <= 0 || hours > maxHours) {
      throw badRequest('invalid_duration', `Duração deve ser > 0 e <= ${maxHours}h.`);
    }
    return new Date(Date.now() + hours * 3600 * 1000).toISOString();
  }

  async function handleCreateAuction(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    (await settleExpiredAuctions(ip));
    const characterId = body.seller_character_id || body.character_id;
    if (typeof characterId !== 'string' || !characterId) {
      throw badRequest('invalid_character_id', 'Informe seller_character_id (ou character_id).');
    }
    const character = (await ownedCharacter(user.id, characterId));
    const assetType = body.asset_type;
    if (!['supreme', 'typemon', 'item'].includes(assetType)) {
      throw badRequest('invalid_asset_type', "asset_type deve ser 'supreme', 'typemon' ou 'item'.");
    }
    const startingPrice = validateAuctionPrice(body.starting_price, 'starting_price');
    let buyNowPrice = null;
    if (body.buy_now_price !== undefined && body.buy_now_price !== null) {
      buyNowPrice = validateAuctionPrice(body.buy_now_price, 'buy_now_price');
      if (buyNowPrice < startingPrice) {
        throw badRequest('invalid_buy_now_price', 'buy_now_price não pode ser menor que starting_price.');
      }
    }
    const endsAt = auctionEndsAt(body);
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    const extraSnapshot = sanitizeSnapshot(body.snapshot, 'snapshot');

    rateLimiter.check(`auction-create:${user.id}`, { max: 30, windowMs: 60 * 60 * 1000 });
    const result = (await db.transaction(async () => {
      if (idempotencyKey) {
        const existing = (await db.get(`SELECT * FROM auctions
          WHERE seller_character_id = ? AND idempotency_key = ?`, [character.id, idempotencyKey]));
        if (existing) return { auction: existing, duplicate: true };
      }
      const activeCount = (await db.get(`SELECT COUNT(*) AS n FROM auctions
        WHERE seller_character_id = ? AND status = 'active'`, [character.id])).n;
      if (activeCount >= ((config.limits && config.limits.maxActiveAuctionsPerCharacter) || 10)) {
        throw new ApiError(429, 'auction_limit', 'Limite de leilões ativos atingido.');
      }
      let supremeInstanceId = null;
      let typemonId = null;
      let itemId = null;
      let quantity = null;
      let snapshot;

      if (assetType === 'supreme') {
        const instance = (await findSupremeInstance(body));
        if (!instance || instance.owner_user_id !== user.id
          || instance.owner_character_id !== character.id) {
          throw notFound('Exemplar supremo');
        }
        if (instance.status !== 'owned' || (await activeAuctionForSupreme(instance.id))) {
          throw new ApiError(409, 'supreme_listed', 'Exemplar já está em leilão ativo.');
        }
        const gmState = await db.get(
          'SELECT state FROM gm_supreme_state WHERE instance_id = ?', [instance.id]);
        if (gmState && gmState.state === 'revoked') {
          throw new ApiError(409, 'supreme_revoked',
            'Exemplar revogado pela equipa GM não entra em leilão.');
        }
        supremeInstanceId = instance.id;
        const registry = (await db.get('SELECT * FROM supreme_registry WHERE variant_key = ?', [instance.variant_key]));
        snapshot = {
          ...extraSnapshot,
          asset_type: 'supreme',
          instance_key: instance.instance_key,
          variant_key: instance.variant_key,
          species_id: instance.species_id,
          class: instance.class_name,
          rank: instance.rank,
          shiny: instance.shiny === 1,
          tier: instance.tier,
          serial: instance.serial,
          serial_label: supremes.serialLabel(instance.serial,
            registry ? registry.supply_limit : instance.serial),
          supply_limit: registry ? registry.supply_limit : null,
          specs: parseJsonSafe(instance.specs_json, {}),
        };
        (await db.run("UPDATE supreme_instances SET status = 'listed', updated_at = ? WHERE id = ?", [nowIso(), instance.id]));
      } else if (assetType === 'typemon') {
        const id = body.typemon_id || body.typemon_instance_id;
        if (typeof id !== 'string' || !id) throw badRequest('invalid_typemon_id', 'Informe typemon_id.');
        const typemon = (await db.get(
          'SELECT * FROM typemon_instances WHERE id = ? AND character_id = ?', [id, character.id]));
        if (!typemon) throw notFound('Typemon');
        if ((await activeAuctionForTypemon(typemon.id))) {
          throw new ApiError(409, 'typemon_listed', 'Typemon já está em leilão ativo.');
        }
        if (typemon.verified !== 1) {
          throw new ApiError(422, 'typemon_unverified',
            'Só Typemon verificados (encontro oficial) entram em leilão.');
        }
        if ((await activeMarketForTypemon(typemon.id))) {
          throw new ApiError(409, 'typemon_listed', 'Typemon está no Market.');
        }
        typemonId = typemon.id;
        snapshot = {
          ...extraSnapshot,
          asset_type: 'typemon',
          species_id: typemon.species_id,
          nickname: typemon.nickname,
          level: typemon.level,
          xp: typemon.xp,
          shiny: typemon.shiny === 1,
          rank: typemon.rank || 'B',
          verified: typemon.verified === 1,
          specs: parseJsonSafe(typemon.data_json, {}),
        };
      } else {
        if (typeof body.item_id !== 'string' || !ITEM_ID_RE.test(body.item_id)) {
          throw badRequest('invalid_item_id', 'item_id inválido.');
        }
        const maxQuantity = (config.limits && config.limits.maxAuctionQuantity) || 10000;
        if (!Number.isInteger(body.quantity) || body.quantity <= 0 || body.quantity > maxQuantity) {
          throw badRequest('invalid_quantity', `quantity deve ser inteiro entre 1 e ${maxQuantity}.`);
        }
        itemId = body.item_id;
        quantity = body.quantity;
        // Escrow do item: sai do inventário já na listagem.
        (await applyInventoryDelta(character.id, itemId, -quantity));
        snapshot = { ...extraSnapshot, asset_type: 'item', item_id: itemId, quantity };
      }

      const row = {
        id: security.newId(),
        seller_user_id: user.id,
        seller_character_id: character.id,
        asset_type: assetType,
        supreme_instance_id: supremeInstanceId,
        typemon_id: typemonId,
        item_id: itemId,
        quantity,
        snapshot_json: JSON.stringify(snapshot),
        currency: 'prismas',
        starting_price: startingPrice,
        current_price: null,
        buy_now_price: buyNowPrice,
        status: 'active',
        idempotency_key: idempotencyKey,
        starts_at: nowIso(),
        ends_at: endsAt,
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      try {
        (await db.run(`INSERT INTO auctions
          (id, seller_user_id, seller_character_id, asset_type, supreme_instance_id,
           typemon_id, item_id, quantity, snapshot_json, currency, starting_price,
           current_price, buy_now_price, status, idempotency_key, starts_at, ends_at,
           created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'prismas', ?, NULL, ?, 'active', ?, ?, ?, ?, ?)`, [row.id, row.seller_user_id, row.seller_character_id, row.asset_type,
            row.supreme_instance_id, row.typemon_id, row.item_id, row.quantity,
            row.snapshot_json, row.starting_price, row.buy_now_price,
            row.idempotency_key, row.starts_at, row.ends_at, row.created_at, row.updated_at]));
      } catch (err) {
        if (/UNIQUE constraint/i.test(err.message)) {
          throw new ApiError(409, 'asset_listed', 'Ativo já está num leilão ativo.');
        }
        throw err;
      }
      (await auctionHistory(row.id, user.id, 'created',
        { asset_type: assetType, starting_price: startingPrice, buy_now_price: buyNowPrice, ends_at: endsAt }));
      (await audit('user', user.id, 'auction.create', 'auction', row.id,
        { asset_type: assetType, starting_price: startingPrice, buy_now_price: buyNowPrice }, ip));
      return {
        auction: (await db.get('SELECT * FROM auctions WHERE id = ?', [row.id])),
        duplicate: false,
      };
    }));

    return {
      status: result.duplicate ? 200 : 201,
      body: { auction: (await publicAuction(result.auction, user.id)), duplicate: result.duplicate },
    };
  }

  async function handleListAuctions(req, url, ip) {
    const { user } = (await authenticate(req));
    (await settleExpiredAuctions(ip));
    const status = url.searchParams.get('status') || 'active';
    if (!['active', 'sold', 'cancelled', 'expired', 'all'].includes(status)) {
      throw badRequest('invalid_status', 'status inválido.');
    }
    const assetType = url.searchParams.get('asset_type');
    const mine = url.searchParams.get('mine') === '1' || url.searchParams.get('mine') === 'true';
    const limit = Math.min(100, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    let rows = status === 'all'
      ? (await db.all('SELECT * FROM auctions ORDER BY created_at DESC LIMIT ?', [limit]))
      : (await db.all('SELECT * FROM auctions WHERE status = ? ORDER BY ends_at ASC LIMIT ?', [status, limit]));
    if (assetType) rows = rows.filter((row) => row.asset_type === assetType);
    if (mine) {
      rows = rows.filter((row) => row.seller_user_id === user.id
        || row.highest_bidder_user_id === user.id || row.winner_user_id === user.id);
    }
    return { status: 200, body: { auctions: await Promise.all(rows.map(async (row) => (await publicAuction(row, user.id)))) } };
  }

  async function handleGetAuction(req, auctionId, ip) {
    const { user } = (await authenticate(req));
    (await settleExpiredAuctions(ip));
    const auction = (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]));
    if (!auction) throw notFound('Leilão');
    const bids = (await db.all(`SELECT * FROM auction_bids
      WHERE auction_id = ? ORDER BY created_at ASC, id ASC`, [auction.id]));
    return {
      status: 200,
      body: {
        auction: (await publicAuction(auction, user.id)),
        bids: await Promise.all(bids.map(async (bid) => (await publicBid(bid, user.id)))),
      },
    };
  }

  async function loadBiddableAuction(auctionId, ip) {
    (await settleExpiredAuctions(ip));
    const auction = (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]));
    if (!auction) throw notFound('Leilão');
    if (auction.status !== 'active' || auction.ends_at <= nowIso()) {
      throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
    }
    return auction;
  }

  async function bidderCharacter(user, body) {
    const characterId = body.character_id || body.bidder_character_id || body.buyer_character_id;
    if (typeof characterId !== 'string' || !characterId) {
      throw badRequest('invalid_character_id', 'Informe character_id.');
    }
    return (await ownedCharacter(user.id, characterId));
  }

  async function handleBid(req, auctionId, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    const character = (await bidderCharacter(user, body));
    const amount = validateAuctionPrice(body.amount, 'amount');
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (idempotencyKey) {
      const existingBid = (await db.get(`SELECT * FROM auction_bids
        WHERE bidder_character_id = ? AND idempotency_key = ?`, [character.id, idempotencyKey]));
      if (existingBid) {
        if (existingBid.auction_id !== auctionId || existingBid.amount !== amount) {
          throw new ApiError(409, 'idempotency_conflict',
            'idempotency_key já foi usada para outro lance.');
        }
        const existingAuction = (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]));
        return {
          status: 200,
          body: {
            auction: (await publicAuction(existingAuction, user.id)),
            bid: (await publicBid(existingBid, user.id)),
            balance: (await walletBalance(character.id, 'prismas')),
            duplicate: true,
          },
        };
      }
    }
    (await loadBiddableAuction(auctionId, ip));

    const result = (await db.transaction(async () => {
      // Reconfere idempotência dentro da transação (pedidos em paralelo).
      if (idempotencyKey) {
        const existingBid = (await db.get(`SELECT * FROM auction_bids
          WHERE bidder_character_id = ? AND idempotency_key = ?`, [character.id, idempotencyKey]));
        if (existingBid) {
          if (existingBid.auction_id !== auctionId || existingBid.amount !== amount) {
            throw new ApiError(409, 'idempotency_conflict',
              'idempotency_key já foi usada para outro lance.');
          }
          return {
            auction: (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId])),
            bid: existingBid,
            balance: (await walletBalance(character.id, 'prismas')),
            duplicate: true,
          };
        }
      }
      const auction = (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]));
      if (!auction || auction.status !== 'active' || auction.ends_at <= nowIso()) {
        throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
      }
      if (auction.seller_user_id === user.id) {
        throw new ApiError(403, 'own_auction', 'Não pode licitar no seu próprio leilão.');
      }
      const minimum = auction.current_price === null
        ? auction.starting_price : auction.current_price + 1;
      if (amount < minimum) {
        throw new ApiError(422, 'bid_too_low',
          `Lance mínimo: ${minimum} Prismas.`, { minimum_bid: minimum });
      }
      // Reembolsa o lance anterior e debita o novo escrow na mesma
      // transação: se o saldo não chegar, tudo faz rollback (o lance
      // anterior continua ativo e com escrow).
      (await refundActiveBid(auction));
      const bid = {
        id: security.newId(),
        auction_id: auction.id,
        bidder_user_id: user.id,
        bidder_character_id: character.id,
        amount,
        bid_type: 'bid',
        status: 'active',
        escrow_amount: amount,
        idempotency_key: idempotencyKey,
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      const applied = (await applyWalletDelta(character.id, 'prismas', -amount,
        'auction_escrow', `auction:${auction.id}:bid:${bid.id}:escrow`));
      (await db.run(`INSERT INTO auction_bids
        (id, auction_id, bidder_user_id, bidder_character_id, amount, bid_type,
         status, escrow_amount, idempotency_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'bid', 'active', ?, ?, ?, ?)`, [bid.id, bid.auction_id, bid.bidder_user_id, bid.bidder_character_id,
          bid.amount, bid.escrow_amount, bid.idempotency_key, bid.created_at, bid.updated_at]));
      // Anti-snipe: lance nos últimos 120s estende o fim (máx. 10 vezes).
      const antiSnipeSec = (config.limits && config.limits.auctionAntiSnipeSeconds) || 120;
      const maxExt = (config.limits && config.limits.auctionAntiSnipeMaxExtensions) || 10;
      let endsAt = auction.ends_at;
      let extensions = auction.extensions || 0;
      if (Date.parse(auction.ends_at) - Date.now() < antiSnipeSec * 1000 && extensions < maxExt) {
        endsAt = new Date(Date.now() + antiSnipeSec * 1000).toISOString();
        extensions += 1;
      }
      (await db.run(`UPDATE auctions
        SET current_price = ?, highest_bid_id = ?, highest_bidder_user_id = ?,
            highest_bidder_character_id = ?, ends_at = ?, extensions = ?, updated_at = ?
        WHERE id = ? AND status = 'active'`, [amount, bid.id, user.id, character.id, endsAt, extensions, nowIso(), auction.id]));
      (await auctionHistory(auction.id, user.id, 'bid',
        { bid_id: bid.id, amount, ends_at: endsAt, extensions }));
      (await notify(auction.seller_user_id, auction.seller_character_id, 'auction_bid',
        `Novo lance de ${amount} Prismas no seu leilão.`,
        { auction_id: auction.id, amount }));
      (await audit('user', user.id, 'auction.bid', 'auction', auction.id,
        { amount, character_id: character.id }, ip));
      return {
        auction: (await db.get('SELECT * FROM auctions WHERE id = ?', [auction.id])),
        bid,
        balance: applied.balance,
        duplicate: false,
      };
    }));

    return {
      status: result.duplicate ? 200 : 201,
      body: {
        auction: (await publicAuction(result.auction, user.id)),
        bid: (await publicBid(result.bid, user.id)),
        balance: result.balance,
        duplicate: result.duplicate,
      },
    };
  }

  async function handleBuyNow(req, auctionId, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    const character = (await bidderCharacter(user, body));
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    (await settleExpiredAuctions(ip));
    const before = (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]));
    if (!before) throw notFound('Leilão');
    if (before.status === 'sold' && idempotencyKey
      && before.buy_now_idempotency_key === idempotencyKey
      && before.winner_character_id === character.id) {
      return {
        status: 200,
        body: {
          auction: (await publicAuction(before, user.id)),
          balance: (await walletBalance(character.id, 'prismas')),
          duplicate: true,
        },
      };
    }
    if (before.status !== 'active' || before.ends_at <= nowIso()) {
      throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
    }
    if (!before.buy_now_price) {
      throw new ApiError(422, 'no_buy_now', 'Este leilão não tem compra imediata.');
    }
    if (before.seller_user_id === user.id) {
      throw new ApiError(403, 'own_auction', 'Não pode comprar o seu próprio leilão.');
    }

    const result = (await db.transaction(async () => {
      const auction = (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]));
      if (auction && auction.status === 'sold' && idempotencyKey
        && auction.buy_now_idempotency_key === idempotencyKey
        && auction.winner_character_id === character.id) {
        return {
          auction,
          bid: null,
          balance: (await walletBalance(character.id, 'prismas')),
          duplicate: true,
        };
      }
      if (!auction || auction.status !== 'active' || auction.ends_at <= nowIso()) {
        throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
      }
      const price = auction.buy_now_price;
      // Reembolsa escrow do maior lance (pode ser do próprio comprador:
      // nesse caso o efeito líquido é pagar só a diferença).
      (await refundActiveBid(auction));
      const applied = (await applyWalletDelta(character.id, 'prismas', -price,
        'auction_buy_now', `auction:${auction.id}:buy-now:${character.id}`));
      const bid = {
        id: security.newId(),
        auction_id: auction.id,
        bidder_user_id: user.id,
        bidder_character_id: character.id,
        amount: price,
        bid_type: 'buy_now',
        status: 'won',
        escrow_amount: 0,
        created_at: nowIso(),
      };
      (await db.run(`INSERT INTO auction_bids
        (id, auction_id, bidder_user_id, bidder_character_id, amount, bid_type,
         status, escrow_amount, idempotency_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'buy_now', 'won', 0, ?, ?, ?)`, [bid.id, bid.auction_id, bid.bidder_user_id, bid.bidder_character_id,
          bid.amount, null, bid.created_at, bid.created_at]));
      if (idempotencyKey) {
        (await db.run('UPDATE auctions SET buy_now_idempotency_key = ? WHERE id = ?', [idempotencyKey, auction.id]));
      }
      (await auctionHistory(auction.id, user.id, 'buy_now', { bid_id: bid.id, amount: price }));
      (await audit('user', user.id, 'auction.buy_now', 'auction', auction.id,
        { amount: price, character_id: character.id }, ip));
      const sold = (await settleSoldAuction(auction, user.id, character.id, price, ip));
      return { auction: sold, bid, balance: applied.balance, duplicate: false };
    }));

    return {
      status: 200,
      body: {
        auction: (await publicAuction(result.auction, user.id)),
        ...(result.bid ? { bid: (await publicBid(result.bid, user.id)) } : {}),
        balance: result.balance,
        duplicate: result.duplicate,
      },
    };
  }

  async function handleCancelAuction(req, auctionId, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body || {});
    (await settleExpiredAuctions(ip));
    const result = (await db.transaction(async () => {
      const auction = (await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]));
      if (!auction || auction.seller_user_id !== user.id) throw notFound('Leilão');
      if (body.character_id && body.character_id !== auction.seller_character_id) {
        throw notFound('Leilão');
      }
      if (auction.status !== 'active') {
        throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
      }
      const bidCount = (await db.get(
        "SELECT COUNT(*) AS n FROM auction_bids WHERE auction_id = ? AND bid_type = 'bid'", [auction.id])).n;
      if (bidCount > 0 || auction.highest_bid_id) {
        throw new ApiError(409, 'auction_has_bids',
          'Não pode cancelar um leilão que já tem lances.');
      }
      const updated = (await db.run(`UPDATE auctions
        SET status = 'cancelled', settled_at = ?, updated_at = ?
        WHERE id = ? AND status = 'active'`, [nowIso(), nowIso(), auction.id]));
      if (updated.changes === 0) {
        throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
      }
      (await releaseAuctionAsset(auction));
      (await auctionHistory(auction.id, user.id, 'cancelled', {}));
      (await notify(user.id, auction.seller_character_id, 'auction_cancelled',
        'Leilão cancelado; o ativo foi devolvido.', { auction_id: auction.id }));
      (await audit('user', user.id, 'auction.cancel', 'auction', auction.id, {}, ip));
      return (await db.get('SELECT * FROM auctions WHERE id = ?', [auction.id]));
    }));
    return { status: 200, body: { auction: (await publicAuction(result, user.id)) } };
  }

  async function handleAuctionHistory(req, url, ip) {
    const { user } = (await authenticate(req));
    (await settleExpiredAuctions(ip));
    const limit = Math.min(200, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 100));
    const events = (await db.all(`SELECT h.* FROM auction_history h
      WHERE h.actor_user_id = ?
         OR h.auction_id IN (SELECT id FROM auctions
             WHERE seller_user_id = ? OR winner_user_id = ? OR highest_bidder_user_id = ?)
         OR h.auction_id IN (SELECT auction_id FROM auction_bids WHERE bidder_user_id = ?)
      ORDER BY h.created_at DESC, h.id DESC LIMIT ?`, [user.id, user.id, user.id, user.id, user.id, limit]))
      .map((row) => ({
        id: row.id,
        auction_id: row.auction_id,
        event_type: row.event_type,
        details: parseJsonSafe(row.details_json, {}),
        created_at: row.created_at,
      }));
    const auctions = await Promise.all((await db.all(`SELECT DISTINCT a.* FROM auctions a
      LEFT JOIN auction_bids b ON b.auction_id = a.id AND b.bidder_user_id = ?
      WHERE a.seller_user_id = ? OR a.winner_user_id = ? OR b.id IS NOT NULL
      ORDER BY a.updated_at DESC LIMIT ?`, [user.id, user.id, user.id, limit]))
      .map(async (row) => (await publicAuction(row, user.id))));
    return { status: 200, body: { events, auctions } };
  }

  async function handleNotifications(req, url) {
    const { user } = (await authenticate(req));
    const limit = Math.min(200, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 100));
    const unreadOnly = url.searchParams.get('unread') === '1'
      || url.searchParams.get('unread') === 'true';
    const rows = unreadOnly
      ? (await db.all(`SELECT * FROM notifications
          WHERE user_id = ? AND read_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?`, [user.id, limit]))
      : (await db.all(`SELECT * FROM notifications
          WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`, [user.id, limit]));
    const unread = (await db.get(
      'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [user.id])).n;
    return {
      status: 200,
      body: {
        unread_count: unread,
        notifications: rows.map((row) => ({
          id: row.id,
          character_id: row.character_id,
          type: row.type,
          message: row.message,
          details: parseJsonSafe(row.details_json, {}),
          read_at: row.read_at,
          created_at: row.created_at,
        })),
      },
    };
  }

  async function handleMarkNotificationRead(req, notificationId) {
    const { user } = (await authenticate(req));
    const result = (await db.run(`UPDATE notifications SET read_at = ?
      WHERE id = ? AND user_id = ? AND read_at IS NULL`, [nowIso(), notificationId, user.id]));
    if (result.changes === 0) {
      const exists = (await db.get('SELECT id FROM notifications WHERE id = ? AND user_id = ?', [notificationId, user.id]));
      if (!exists) throw notFound('Notificação');
    }
    return { status: 200, body: { ok: true } };
  }

  // ---------- entitlements VIP / Fundador (0.11.0; pagamentos desativados) ----------
  // Concessão SÓ por admin (X-Admin-Token) com source admin/test_code/reward.
  // Não há Pix/checkout/webhook processado: ver handlePaymentsDisabled.

  function publicVip(row, nowMs = Date.now()) {
    if (!row) {
      return {
        active: false, status: 'none', product_id: null, character_id: null,
        starts_at: null, expires_at: null, remaining_seconds: 0, source: null,
      };
    }
    const expiresMs = Date.parse(row.expires_at);
    const active = row.status === 'active' && expiresMs > nowMs;
    return {
      active,
      status: row.status === 'active' && !active ? 'expired' : row.status,
      product_id: row.product_id,
      character_id: row.character_id,
      starts_at: row.starts_at,
      expires_at: row.expires_at,
      remaining_seconds: active ? Math.ceil((expiresMs - nowMs) / 1000) : 0,
      source: row.source,
    };
  }

  function publicFounder(row) {
    if (!row) {
      return {
        active: false, status: 'none', product_id: null, serial: null,
        character_id: null, starts_at: null, expires_at: null,
        permanent: true, source: null,
      };
    }
    return {
      active: row.status === 'active',
      status: row.status,
      product_id: row.product_id,
      serial: row.serial,
      character_id: row.character_id,
      starts_at: row.starts_at,
      expires_at: null, // permanente
      permanent: true,
      source: row.source,
    };
  }

  function publicGrant(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      character_id: row.character_id,
      product_id: row.product_id,
      source: row.source,
      external_ref: row.external_ref,
      idempotency_key: row.idempotency_key,
      duration_days: row.duration_days,
      resulting_expires_at: row.resulting_expires_at,
      founder_serial: row.founder_serial,
      metadata: parseJsonSafe(row.metadata_json, {}),
      created_at: row.created_at,
    };
  }

  /**
   * Expiração calculada: VIP 'active' com expires_at no passado passa a
   * 'expired' uma única vez, com auditoria. Devolve a linha atualizada.
   */
  async function refreshVipExpiry(userId, ip) {
    const row = (await db.get('SELECT * FROM vip_entitlements WHERE user_id = ?', [userId]));
    if (!row || row.status !== 'active' || row.expires_at > nowIso()) return row || null;
    return (await db.transaction(async () => {
      const fresh = (await db.get('SELECT * FROM vip_entitlements WHERE user_id = ?', [userId]));
      if (!fresh || fresh.status !== 'active' || fresh.expires_at > nowIso()) return fresh || null;
      (await db.run(`UPDATE vip_entitlements SET status = 'expired', updated_at = ?
        WHERE id = ? AND status = 'active'`, [nowIso(), fresh.id]));
      (await audit('system', null, 'entitlement.expire', 'vip_entitlement', fresh.id,
        { user_id: userId, product_id: fresh.product_id, expires_at: fresh.expires_at }, ip));
      return (await db.get('SELECT * FROM vip_entitlements WHERE id = ?', [fresh.id]));
    }));
  }

  /** Varredura de expiração (timer + testes). Devolve quantos expiraram. */
  async function expireVipEntitlements(ip) {
    const rows = (await db.all(`SELECT user_id FROM vip_entitlements
      WHERE status = 'active' AND expires_at <= ? LIMIT 500`, [nowIso()]));
    let expired = 0;
    for (const { user_id: userId } of rows) {
      const before = (await db.get(
        'SELECT status FROM vip_entitlements WHERE user_id = ?', [userId]));
      (await refreshVipExpiry(userId, ip));
      const after = (await db.get(
        'SELECT status FROM vip_entitlements WHERE user_id = ?', [userId]));
      if (before && before.status === 'active' && after && after.status === 'expired') expired += 1;
    }
    return expired;
  }

  async function entitlementSummary(userId, ip) {
    const vipRow = (await refreshVipExpiry(userId, ip));
    const founderRow = (await db.get(
      'SELECT * FROM founder_entitlements WHERE user_id = ?', [userId])) || null;
    const trialGrant = await db.get(
      `SELECT id, created_at FROM entitlement_grants
       WHERE user_id = ? AND product_id = 'vip_trial_1'`, [userId]);
    return {
      payments_enabled: entitlements.PAYMENTS_ENABLED,
      vip: publicVip(vipRow),
      founder: publicFounder(founderRow),
      // VIP teste: 1 dia, 1x por conta. Fundador: 0 dias grátis.
      vip_trial: { duration_days: 1, once_per_account: true,
        used: Boolean(trialGrant), used_at: trialGrant?.created_at || null,
        available: !trialGrant && !publicVip(vipRow).active },
      founder_trial_days: entitlements.FOUNDER_TRIAL_DAYS,
    };
  }

  async function handleMyEntitlements(req, ip) {
    const { user } = (await authenticate(req)); // banido: bloqueado em authenticate
    return { status: 200, body: (await entitlementSummary(user.id, ip)) };
  }

  /**
   * Webhook/checkout futuros: DESATIVADOS. Não processa corpo, não concede
   * nada, não lê segredo nenhum. Ativar exige regularização + provedor
   * oficial + código novo de verificação — nunca só definir variáveis.
   */
  function handlePaymentsDisabled() {
    throw new ApiError(501, 'payments_disabled',
      'Pagamentos desativados: Pix/checkout/webhook ainda não implementados. '
      + 'Nenhum pagamento foi processado.',
      { payments_enabled: false });
  }

  /**
   * VIP teste grátis (regra Renan 19:46 WET): 1 dia, UMA vez por conta
   * (trocar de personagem não renova), registado em entitlement_grants +
   * auditoria. Fundador não tem caminho grátis. Pagamentos desligados.
   */
  async function handleVipTrial(req, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body || {});
    let characterId = null;
    if (body && body.character_id) {
      characterId = (await ownedCharacter(user.id, body.character_id)).id;
    }
    const result = await db.transaction(async () => {
      const used = await db.get(
        `SELECT id FROM entitlement_grants
         WHERE user_id = ? AND product_id = 'vip_trial_1'`, [user.id]);
      if (used) {
        throw new ApiError(409, 'vip_trial_already_used',
          'VIP teste de 1 dia já foi usado nesta conta. '
          + 'Depois do teste: VIP R$ 10/7 dias ou R$ 30/30 dias '
          + 'quando o checkout oficial ativar.');
      }
      const current = await db.get(
        'SELECT * FROM vip_entitlements WHERE user_id = ?', [user.id]);
      const now = new Date(); const nowText = now.toISOString();
      if (current && current.status === 'active'
        && Date.parse(current.expires_at) > now.getTime()) {
        throw new ApiError(409, 'vip_already_active',
          'VIP já ativo: o teste de 1 dia não acumula nem renova.');
      }
      const expiresAt = new Date(now.getTime() + 86400 * 1000).toISOString();
      const key = `vip-trial:${user.id}`;
      if (current) {
        await db.run(`UPDATE vip_entitlements SET character_id = ?,
            product_id = 'vip_trial_1', status = 'active', starts_at = ?,
            expires_at = ?, source = 'reward', external_ref = ?,
            idempotency_key = ?, metadata_json = ?, updated_at = ?
          WHERE id = ?`, [characterId, nowText, expiresAt, key, key,
          JSON.stringify({ trial: true, once_per_account: true }),
          nowText, current.id]);
      } else {
        await db.run(`INSERT INTO vip_entitlements
          (id, user_id, character_id, product_id, status, starts_at,
           expires_at, source, external_ref, idempotency_key, metadata_json,
           created_at, updated_at)
          VALUES (?, ?, ?, 'vip_trial_1', 'active', ?, ?, 'reward', ?, ?, ?,
                  ?, ?)`, [security.newId(), user.id, characterId, nowText,
          expiresAt, key, key,
          JSON.stringify({ trial: true, once_per_account: true }),
          nowText, nowText]);
      }
      const grantId = security.newId();
      await db.run(`INSERT INTO entitlement_grants
        (id, user_id, character_id, product_id, source, external_ref,
         idempotency_key, duration_days, resulting_expires_at,
         founder_serial, metadata_json, created_at)
        VALUES (?, ?, ?, 'vip_trial_1', 'reward', ?, ?, 1, ?, NULL, ?, ?)`,
        [grantId, user.id, characterId, key, key, expiresAt,
         JSON.stringify({ trial: true, once_per_account: true }), nowText]);
      await audit('user', user.id, 'entitlement.vip_trial', 'user', user.id,
        { product_id: 'vip_trial_1', duration_days: 1,
          expires_at: expiresAt, grant_id: grantId }, ip);
      await notify(user.id, characterId, 'entitlement_granted',
        `VIP teste de 1 dia ativado até ${expiresAt}.`,
        { product_id: 'vip_trial_1' });
      return expiresAt;
    });
    return { status: 201, body: { ok: true, product_id: 'vip_trial_1',
      duration_days: 1, expires_at: result,
      ...(await entitlementSummary(user.id, ip)) } };
  }

  async function handleAdminGrantEntitlement(req, body, ip, pathUserId) {
    const actor = await requireAdmin(req, 'entitlements.manage', ip);
    requireObject(body);
    const target = (await adminTargetUser(pathUserId || body.user_id));
    const product = entitlements.getProduct(body.product_id);
    if (!product) {
      throw badRequest('invalid_product_id',
        "product_id deve ser 'vip_7', 'vip_30' ou 'founder_pack'.");
    }
    const source = body.source === undefined ? 'admin' : body.source;
    if (source === 'future_provider') {
      throw new ApiError(501, 'payments_disabled',
        'Concessão por provedor de pagamento está desativada (sem provedor oficial).',
        { payments_enabled: false });
    }
    if (!entitlements.ALLOWED_GRANT_SOURCES.includes(source)) {
      throw badRequest('invalid_source', "source deve ser 'admin', 'test_code' ou 'reward'.");
    }
    // Idempotência obrigatória: concessão repetida nunca duplica dias/serial.
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (!idempotencyKey) {
      throw badRequest('invalid_idempotency_key', 'idempotency_key é obrigatória (8–128 caracteres).');
    }
    let externalRef = null;
    if (body.external_ref !== undefined && body.external_ref !== null) {
      if (typeof body.external_ref !== 'string'
        || !body.external_ref.trim() || body.external_ref.trim().length > 128) {
        throw badRequest('invalid_external_ref', 'external_ref deve ter 1–128 caracteres.');
      }
      externalRef = body.external_ref.trim();
    }
    const metadata = sanitizeSnapshot(body.metadata, 'metadata');
    let characterId = null;
    if (body.character_id) characterId = (await ownedCharacter(target.id, body.character_id)).id;

    // Replay idempotente (mesma chave ou mesmo external_ref): devolve a
    // concessão original sem novo efeito; chave reusada para outro
    // usuário/produto é conflito.
    const existing = (await db.get(
      'SELECT * FROM entitlement_grants WHERE idempotency_key = ?', [idempotencyKey])) || (externalRef
      ? (await db.get('SELECT * FROM entitlement_grants WHERE external_ref = ?', [externalRef]))
      : null);
    if (existing) {
      if (existing.user_id !== target.id || existing.product_id !== product.id) {
        throw new ApiError(409, 'idempotency_conflict',
          'idempotency_key/external_ref já usado para outra concessão.');
      }
      return {
        status: 200,
        body: {
          product_id: product.id, duplicate: true, renewed: false,
          grant: publicGrant(existing), ...(await entitlementSummary(target.id, ip)),
        },
      };
    }

    if ((await activeBan(target.id))) {
      await gmAudit(actor, 'entitlement.grant_blocked_banned', 'user', target.id,
        { reason: String(body.reason || '').slice(0, 500),
          details: { product_id: product.id, source } }, ip);
      throw new ApiError(403, 'account_banned',
        'Conta banida: concessão de entitlement bloqueada.');
    }

    const result = (await db.transaction(async () => {
      // Re-verifica dentro da transação (corrida entre pedidos admin).
      const raced = (await db.get(
        'SELECT * FROM entitlement_grants WHERE idempotency_key = ?', [idempotencyKey]));
      if (raced) return { duplicateGrant: raced };

      const now = new Date();
      const nowText = now.toISOString();
      let renewed = false;
      let resultingExpiresAt = null;
      let founderSerial = null;

      if (product.kind === 'vip') {
        const current = (await db.get(
          'SELECT * FROM vip_entitlements WHERE user_id = ?', [target.id]));
        const stillActive = current && current.status === 'active'
          && Date.parse(current.expires_at) > now.getTime();
        // Renovação acumulativa: soma a partir de max(agora, expires_at).
        const baseMs = stillActive ? Date.parse(current.expires_at) : now.getTime();
        resultingExpiresAt = new Date(
          baseMs + product.duration_days * 86400 * 1000,
        ).toISOString();
        renewed = Boolean(stillActive);
        if (current) {
          (await db.run(`UPDATE vip_entitlements SET
              character_id = ?, product_id = ?, status = 'active',
              starts_at = ?, expires_at = ?, source = ?, external_ref = ?,
              idempotency_key = ?, metadata_json = ?, updated_at = ?
            WHERE id = ?`, [characterId, product.id,
              stillActive ? current.starts_at : nowText,
              resultingExpiresAt, source, externalRef, idempotencyKey,
              JSON.stringify(metadata), nowText, current.id]));
        } else {
          (await db.run(`INSERT INTO vip_entitlements
            (id, user_id, character_id, product_id, status, starts_at, expires_at,
             source, external_ref, idempotency_key, metadata_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`, [security.newId(), target.id, characterId, product.id, nowText,
              resultingExpiresAt, source, externalRef, idempotencyKey,
              JSON.stringify(metadata), nowText, nowText]));
        }
      } else { // founder_pack: único por conta, permanente, serial sequencial
        const current = (await db.get(
          'SELECT * FROM founder_entitlements WHERE user_id = ?', [target.id]));
        if (current) {
          throw new ApiError(409, 'founder_already_granted',
            'Conta já tem o Pacote Fundador (um por conta).',
            { founder_serial: current.serial });
        }
        const maxRow = (await db.get(
          'SELECT COALESCE(MAX(serial), 0) AS max_serial FROM founder_entitlements', []));
        founderSerial = maxRow.max_serial + 1;
        (await db.run(`INSERT INTO founder_entitlements
          (id, user_id, character_id, product_id, serial, status, starts_at,
           expires_at, source, external_ref, idempotency_key, metadata_json,
           created_at, updated_at)
          VALUES (?, ?, ?, 'founder_pack', ?, 'active', ?, NULL, ?, ?, ?, ?, ?, ?)`, [security.newId(), target.id, characterId, founderSerial, nowText,
            source, externalRef, idempotencyKey, JSON.stringify(metadata),
            nowText, nowText]));
      }

      const grant = {
        id: security.newId(), user_id: target.id, character_id: characterId,
        product_id: product.id, source, external_ref: externalRef,
        idempotency_key: idempotencyKey,
        duration_days: product.duration_days,
        resulting_expires_at: resultingExpiresAt,
        founder_serial: founderSerial,
        metadata_json: JSON.stringify(metadata), created_at: nowText,
      };
      (await db.run(`INSERT INTO entitlement_grants
        (id, user_id, character_id, product_id, source, external_ref,
         idempotency_key, duration_days, resulting_expires_at, founder_serial,
         metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [grant.id, grant.user_id, grant.character_id, grant.product_id,
          grant.source, grant.external_ref, grant.idempotency_key,
          grant.duration_days, grant.resulting_expires_at, grant.founder_serial,
          grant.metadata_json, grant.created_at]));

      const action = product.kind === 'founder'
        ? 'entitlement.founder_grant'
        : (renewed ? 'entitlement.renew' : 'entitlement.grant');
      await gmAudit(actor, action, 'user', target.id, {
        reason: String(body.reason || 'concessão admin/teste').slice(0, 500),
        after: { product_id: product.id, resulting_expires_at: resultingExpiresAt,
          founder_serial: founderSerial },
        details: { product_id: product.id, source, character_id: characterId, grant_id: grant.id,
          payments_enabled: false },
      }, ip);
      (await notify(target.id, characterId, 'entitlement_granted',
        product.kind === 'founder'
          ? `Pacote Fundador concedido (serial #${founderSerial}).`
          : `${product.name} concedido até ${resultingExpiresAt}.`,
        { product_id: product.id, founder_serial: founderSerial }));
      return { grant, renewed };
    }));

    if (result.duplicateGrant) {
      return {
        status: 200,
        body: {
          product_id: product.id, duplicate: true, renewed: false,
          grant: publicGrant(result.duplicateGrant),
          ...(await entitlementSummary(target.id, ip)),
        },
      };
    }
    return {
      status: 201,
      body: {
        product_id: product.id, duplicate: false, renewed: result.renewed,
        grant: publicGrant(result.grant), ...(await entitlementSummary(target.id, ip)),
      },
    };
  }

  async function handleAdminListEntitlements(req, url, ip) {
    await requireAdmin(req, 'entitlements.read', ip);
    const userId = url.searchParams.get('user_id');
    if (userId) {
      const target = (await adminTargetUser(userId));
      const grants = (await db.all(`SELECT * FROM entitlement_grants
        WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100`, [target.id])).map(publicGrant);
      return {
        status: 200,
        body: { user_id: target.id, ...(await entitlementSummary(target.id, ip)), grants },
      };
    }
    const grants = (await db.all(`SELECT * FROM entitlement_grants
      ORDER BY created_at DESC, id DESC LIMIT 100`, [])).map(publicGrant);
    return {
      status: 200,
      body: { payments_enabled: entitlements.PAYMENTS_ENABLED, grants },
    };
  }

  // ---------- admin ----------

  async function adminTargetUser(userId) {
    const user = (await db.get('SELECT * FROM users WHERE id = ?', [userId]));
    if (!user) throw notFound('Usuário');
    return user;
  }

  async function handleAdminBan(req, userId, body, ip, actorOverride) {
    const actor = actorOverride || await requireAdmin(req, 'players.moderate', ip);
    const target = (await adminTargetUser(userId));
    requireObject(body || {});
    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : '';
    let expiresAt = null;
    if (body.expires_at !== undefined && body.expires_at !== null) {
      const parsed = new Date(body.expires_at);
      if (Number.isNaN(parsed.getTime())) throw badRequest('invalid_expires_at', 'expires_at inválido.');
      expiresAt = parsed.toISOString();
    } else if (body.duration_days !== undefined) {
      if (!Number.isFinite(body.duration_days) || body.duration_days <= 0) {
        throw badRequest('invalid_duration', 'duration_days inválido.');
      }
      expiresAt = new Date(Date.now() + body.duration_days * 86400 * 1000).toISOString();
    }
    const ban = (await db.transaction(async () => {
      const row = {
        id: security.newId(), user_id: target.id, reason,
        created_by: actor.name, created_at: nowIso(), expires_at: expiresAt, revoked_at: null,
      };
      (await db.run(`INSERT INTO bans (id, user_id, reason, created_by, created_at, expires_at, revoked_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL)`, [row.id, row.user_id, row.reason, row.created_by, row.created_at, row.expires_at]));
      (await db.run("UPDATE users SET status = 'banned', updated_at = ? WHERE id = ?", [nowIso(), target.id]));
      // Derruba sessões existentes na hora.
      (await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [nowIso(), target.id]));
      await gmAudit(actor, 'admin.ban', 'user', target.id,
        { reason, before: { status: target.status },
          after: { status: 'banned', expires_at: expiresAt } }, ip);
      return row;
    }));
    return { status: 200, body: { ban, user: publicUser((await adminTargetUser(target.id))) } };
  }

  async function handleAdminUnban(req, userId, ip, body, actorOverride) {
    const actor = actorOverride || await requireAdmin(req, 'players.moderate', ip);
    const target = (await adminTargetUser(userId));
    (await db.transaction(async () => {
      (await db.run('UPDATE bans SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [nowIso(), target.id]));
      (await db.run("UPDATE users SET status = 'active', updated_at = ? WHERE id = ?", [nowIso(), target.id]));
      await gmAudit(actor, 'admin.unban', 'user', target.id,
        { reason: String((body && body.reason) || '').slice(0, 500),
          before: { status: target.status }, after: { status: 'active' } }, ip);
    }));
    return { status: 200, body: { user: publicUser((await adminTargetUser(target.id))) } };
  }

  async function handleAdminFlag(req, userId, body, ip, actorOverride) {
    const actor = actorOverride || await requireAdmin(req, 'players.moderate', ip);
    const target = (await adminTargetUser(userId));
    requireObject(body);
    if (typeof body.flag_type !== 'string' || !body.flag_type.trim() || body.flag_type.length > 64) {
      throw badRequest('invalid_flag_type', 'flag_type é obrigatório (até 64 caracteres).');
    }
    const severity = body.severity === undefined ? 'low' : body.severity;
    if (!['low', 'medium', 'high'].includes(severity)) {
      throw badRequest('invalid_severity', 'severity deve ser low, medium ou high.');
    }
    let characterId = null;
    if (body.character_id) {
      characterId = (await ownedCharacter(target.id, body.character_id)).id;
    }
    const flag = {
      id: security.newId(), user_id: target.id, character_id: characterId,
      flag_type: body.flag_type.trim(), severity,
      details: isPlainObject(body.details) ? body.details : {},
      created_by: actor.name, created_at: nowIso(), resolved_at: null,
    };
    (await db.transaction(async () => {
      (await db.run(`INSERT INTO flags
        (id, user_id, character_id, flag_type, severity, details_json, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [flag.id, flag.user_id, flag.character_id, flag.flag_type, flag.severity,
          JSON.stringify(flag.details), actor.name, flag.created_at]));
      await gmAudit(actor, 'admin.flag', 'user', target.id,
        { reason: String(body.reason || flag.flag_type).slice(0, 500),
          after: { flag_id: flag.id, flag_type: flag.flag_type, severity } }, ip);
    }));
    return { status: 201, body: { flag } };
  }

  async function handleAdminCreateReward(req, body, ip) {
    const actor = await requireAdmin(req, 'rewards.grant', ip);
    requireObject(body);
    const target = (await adminTargetUser(body.user_id));
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (idempotencyKey) {
      const existing = (await db.get('SELECT * FROM rewards WHERE idempotency_key = ?', [idempotencyKey]));
      if (existing) {
        return { status: 200, body: { reward: publicReward(existing), duplicate: true } };
      }
    }
    const reward = {
      id: security.newId(), user_id: target.id,
      reward_type: body.reward_type, currency: null, amount: null,
      item_id: null, quantity: null,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 500) : '',
      status: 'pending', created_at: nowIso(), claimed_at: null, claimed_character_id: null,
    };
    if (body.reward_type === 'currency') {
      const currency = body.currency === undefined ? 'prismas' : body.currency;
      if (typeof currency !== 'string' || !CURRENCY_RE.test(currency)) {
        throw badRequest('invalid_currency', 'currency inválida.');
      }
      if (!Number.isInteger(body.amount) || body.amount <= 0
        || body.amount > Math.min(config.limits.maxWalletDelta,
          gm.PENDING_REWARD_LIMITS[actor.role] || 0)) {
        throw badRequest('invalid_amount', 'amount deve ser inteiro positivo dentro do limite.');
      }
      reward.currency = currency;
      reward.amount = body.amount;
    } else if (body.reward_type === 'item') {
      if (typeof body.item_id !== 'string' || !ITEM_ID_RE.test(body.item_id)) {
        throw badRequest('invalid_item_id', 'item_id inválido.');
      }
      if (!Number.isInteger(body.quantity) || body.quantity <= 0
        || body.quantity > config.limits.maxInventoryDelta) {
        throw badRequest('invalid_quantity', 'quantity deve ser inteiro positivo dentro do limite.');
      }
      reward.item_id = body.item_id;
      reward.quantity = body.quantity;
    } else {
      throw badRequest('invalid_reward_type', "reward_type deve ser 'currency' ou 'item'.");
    }
    (await db.transaction(async () => {
      (await db.run(`INSERT INTO rewards
        (id, user_id, reward_type, currency, amount, item_id, quantity, reason,
         status, created_by, created_at, idempotency_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`, [reward.id, reward.user_id, reward.reward_type, reward.currency,
          reward.amount, reward.item_id, reward.quantity, reward.reason,
          actor.name, reward.created_at, idempotencyKey]));
      await gmAudit(actor, 'admin.reward_create', 'reward', reward.id,
        { reason: reward.reason,
          after: { user_id: target.id, reward_type: reward.reward_type,
            currency: reward.currency, amount: reward.amount,
            item_id: reward.item_id, quantity: reward.quantity } }, ip);
    }));
    return { status: 201, body: { reward: publicReward(reward), duplicate: false } };
  }


  // ---------- 0.21.0: online real + economia segura ----------
  const PRESENCE_LOCATIONS = new Set(['cidade', 'floresta', 'praia', 'caverna',
    'vulcao', 'neve', 'ceu', 'arena', 'market', 'leilao']);
  const CHAT_CHANNELS = new Set(['galatico']);
  // 0.29.0: atividades públicas de presença (whitelist; texto livre nunca).
  const PRESENCE_ACTIVITIES = new Set(['explorar', 'cacar', 'batalha',
    'cidade', 'chat', 'menu', 'rota_viva']);
  // Moderação básica original: links fora, palavrões mascarados, spam travado.
  const CHAT_BANNED = ['merda', 'caralho', 'puta', 'foda', 'cuzao', 'cuzão',
    'viado', 'bicha', 'retardado', 'idiota', 'burro'];
  const limitOf = (key, fallback) => (config.limits && config.limits[key]) || fallback;

  async function characterName(characterId) {
    const row = (await db.get('SELECT name FROM characters WHERE id = ?', [characterId]));
    return row ? row.name : null;
  }

  async function activeMarketForTypemon(typemonId) {
    return (await db.get(
      "SELECT * FROM market_listings WHERE typemon_id = ? AND status = 'active'", [typemonId])) || null;
  }

  async function activeTradeForTypemon(typemonId) {
    return (await db.get(`SELECT * FROM trades
      WHERE status IN ('proposed', 'accepted')
        AND (offer_typemon_id = ? OR request_typemon_id = ?)`, [typemonId, typemonId])) || null;
  }

  async function requireTradableTypemon(characterId, typemonId) {
    const typemon = (await db.get(
      'SELECT * FROM typemon_instances WHERE id = ? AND character_id = ?', [typemonId, characterId]));
    if (!typemon) throw notFound('Typemon');
    if (typemon.verified !== 1) {
      throw new ApiError(422, 'typemon_unverified',
        'Só Typemon verificados (encontro oficial) entram na economia online.');
    }
    if ((await activeAuctionForTypemon(typemonId)) || (await activeMarketForTypemon(typemonId))
      || (await activeTradeForTypemon(typemonId))) {
      throw new ApiError(409, 'typemon_busy', 'Typemon já está em leilão/Market/troca.');
    }
    return typemon;
  }

  function typemonSnapshot(typemon) {
    return {
      species_id: typemon.species_id, nickname: typemon.nickname,
      level: typemon.level, rank: typemon.rank || 'B',
      shiny: typemon.shiny === 1, verified: typemon.verified === 1,
      stage: (catalog.SPECIES[typemon.species_id] || {}).stage || 1,
    };
  }

  // ----- presença -----
  async function handlePresenceHeartbeat(req, body) {
    const { user } = (await authenticate(req));
    requireObject(body);
    const character = (await ownedCharacter(user.id, body.character_id || ''));
    const location = PRESENCE_LOCATIONS.has(body.location) ? body.location : 'cidade';
    const status = ['online', 'busy', 'away'].includes(body.status) ? body.status : 'online';
    // 0.29.0 mundo habitado: posição real no mapa, só com consentimento
    // do cliente (share_position !== false) e sempre limitada ao mundo;
    // sem posição válida fica NULL (lista continua, marcador não).
    // A posição é social/decorativa: nunca decide captura/economia.
    const sharePosition = body.share_position !== false;
    const rawX = Number(body.x); const rawY = Number(body.y);
    const hasPosition = sharePosition && Number.isFinite(rawX) && Number.isFinite(rawY);
    const posX = hasPosition ? Math.max(-2660, Math.min(4340, Math.round(rawX))) : null;
    const posY = hasPosition ? Math.max(-1860, Math.min(1860, Math.round(rawY))) : null;
    const activity = PRESENCE_ACTIVITIES.has(body.activity) ? body.activity : 'explorar';
    // 0.34.0 presença ATIVA anti-AFK: credita só com interação
    // declarada, atividade de jogo e intervalo real entre heartbeats
    // (relógio do servidor; teto por heartbeat e teto diário).
    const presenceReward = await db.transaction(async () => {
      const today = rewardTodayKey();
      const nowMs = rewardNowDate().getTime();
      const row = await db.get(`SELECT * FROM presence_activity
        WHERE user_id = ? AND day_key = ?`, [user.id, today]);
      const lastMs = row && row.last_heartbeat_at
        ? Date.parse(row.last_heartbeat_at) : null;
      const elapsed = lastMs === null ? 0 : Math.floor((nowMs - lastMs) / 1000);
      const interacted = body.interacted === true && status === 'online';
      let credited = 0;
      if (interacted && elapsed >= ledger.PRESENCE_HEARTBEAT_MIN_GAP_SECONDS) {
        credited = Math.min(elapsed,
          ledger.PRESENCE_HEARTBEAT_MAX_CREDIT_SECONDS);
      }
      const cap = ledger.PRESENCE_DAILY_CAP_MINUTES * 60;
      const activeSeconds = Math.min(cap,
        (row ? Number(row.active_seconds) || 0 : 0) + credited);
      const nowText = new Date(nowMs).toISOString();
      await db.run(`INSERT INTO presence_activity
        (user_id, character_id, day_key, active_seconds, heartbeat_count,
         interaction_count, last_heartbeat_at, last_activity, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
        ON CONFLICT (user_id, day_key) DO UPDATE SET
          character_id = excluded.character_id,
          active_seconds = excluded.active_seconds,
          heartbeat_count = presence_activity.heartbeat_count + 1,
          interaction_count = presence_activity.interaction_count
            + excluded.interaction_count,
          last_heartbeat_at = excluded.last_heartbeat_at,
          last_activity = excluded.last_activity,
          updated_at = excluded.updated_at`,
      [user.id, character.id, today, activeSeconds,
        interacted ? 1 : 0, nowText, activity, nowText]);
      return { credited_seconds: credited, active_seconds: activeSeconds,
        day_key: today };
    });
    (await db.run(`INSERT INTO presence (character_id, user_id, server_id, location, status, pos_x, pos_y, activity, last_seen_at)
      VALUES (?, ?, 'galatico', ?, ?, ?, ?, ?, ?)
      ON CONFLICT (character_id) DO UPDATE SET user_id = excluded.user_id,
        location = excluded.location, status = excluded.status,
        pos_x = excluded.pos_x, pos_y = excluded.pos_y,
        activity = excluded.activity, last_seen_at = excluded.last_seen_at`,
    [character.id, user.id, location, status, posX, posY, activity, nowIso()]));
    return { status: 200, body: { ok: true, server_id: 'galatico', location, status,
      position_shared: hasPosition, activity,
      presence_reward: presenceReward,
      ttl_seconds: limitOf('presenceTtlSeconds', 90) } };
  }

  async function handlePresenceList(req) {
    const { user } = (await authenticate(req));
    const cutoff = new Date(Date.now() - limitOf('presenceTtlSeconds', 90) * 1000).toISOString();
    const rows = (await db.all(`SELECT p.*, c.name AS character_name, u.username
      FROM presence p JOIN characters c ON c.id = p.character_id
      JOIN users u ON u.id = p.user_id
      WHERE p.last_seen_at > ? ORDER BY p.last_seen_at DESC LIMIT 100`, [cutoff]));
    const blocked = new Set((await db.all(
      'SELECT blocked_user_id FROM chat_blocks WHERE blocker_user_id = ?', [user.id]))
      .map((r) => r.blocked_user_id));
    const players = rows.filter((r) => !blocked.has(r.user_id)).map((r) => ({
      character_id: r.character_id, character_name: r.character_name,
      username: r.username, location: r.location, status: r.status,
      // 0.29.0: null quando o jogador não partilha posição/cliente antigo.
      x: r.pos_x === null || r.pos_x === undefined ? null : Number(r.pos_x),
      y: r.pos_y === null || r.pos_y === undefined ? null : Number(r.pos_y),
      activity: PRESENCE_ACTIVITIES.has(r.activity) ? r.activity : 'explorar',
      is_me: r.user_id === user.id, last_seen_at: r.last_seen_at,
    }));
    return { status: 200, body: { server_id: 'galatico', server_name: config.serverName, online: players.length, players } };
  }

  // ----- chat moderado -----
  function moderateChatText(raw) {
    let text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) throw badRequest('empty_message', 'Mensagem vazia.');
    if (text.length > limitOf('chatMaxLength', 280)) {
      throw badRequest('message_too_long', `Mensagem até ${limitOf('chatMaxLength', 280)} caracteres.`);
    }
    if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|xyz|top)\b)/i.test(text)) {
      throw new ApiError(422, 'links_not_allowed', 'Links não são permitidos no chat do Galático.');
    }
    if (/(.)\1{9,}/.test(text)) {
      throw new ApiError(422, 'spam_detected', 'Mensagem repetitiva demais.');
    }
    for (const word of CHAT_BANNED) {
      text = text.replace(new RegExp(`\\b${word}\\b`, 'gi'), '***');
    }
    return text;
  }

  async function handleChatSend(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    const character = (await ownedCharacter(user.id, body.character_id || ''));
    const channel = body.channel || 'galatico';
    if (!CHAT_CHANNELS.has(channel)) throw badRequest('invalid_channel', 'Canal inválido.');
    rateLimiter.check(`chat:${user.id}`, { max: 12, windowMs: 60 * 1000 });
    const mute = (await db.get('SELECT * FROM chat_mutes WHERE user_id = ?', [user.id]));
    if (mute && (!mute.expires_at || mute.expires_at > nowIso())) {
      throw new ApiError(403, 'chat_muted', 'Chat silenciado pela moderação.');
    }
    const text = moderateChatText(body.body);
    const last = (await db.get(`SELECT body, created_at FROM chat_messages
      WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`, [user.id]));
    if (last && last.body === text && Date.now() - Date.parse(last.created_at) < 30000) {
      throw new ApiError(429, 'duplicate_message', 'Não repita a mesma mensagem tão rápido.');
    }
    const row = {
      id: security.newId(), channel, user_id: user.id,
      character_id: character.id, body: text, created_at: nowIso(),
    };
    (await db.run(`INSERT INTO chat_messages (id, channel, user_id, character_id, body, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'visible', ?)`,
    [row.id, row.channel, row.user_id, row.character_id, row.body, row.created_at]));
    (await audit('user', user.id, 'chat.send', 'chat_message', row.id, { channel }, ip));
    return {
      status: 201,
      body: {
        message: {
          id: row.id, channel, body: text, character_id: character.id,
          character_name: character.name, username: user.username,
          is_me: true, created_at: row.created_at,
        },
      },
    };
  }

  async function handleChatList(req, url) {
    const { user } = (await authenticate(req));
    const channel = url.searchParams.get('channel') || 'galatico';
    if (!CHAT_CHANNELS.has(channel)) throw badRequest('invalid_channel', 'Canal inválido.');
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    const after = url.searchParams.get('after') || '';
    const rows = after
      ? (await db.all(`SELECT m.*, c.name AS character_name, u.username FROM chat_messages m
          JOIN characters c ON c.id = m.character_id JOIN users u ON u.id = m.user_id
          WHERE m.channel = ? AND m.status = 'visible' AND m.created_at > ?
          ORDER BY m.created_at ASC, m.id ASC LIMIT ?`, [channel, after, limit]))
      : (await db.all(`SELECT m.*, c.name AS character_name, u.username FROM chat_messages m
          JOIN characters c ON c.id = m.character_id JOIN users u ON u.id = m.user_id
          WHERE m.channel = ? AND m.status = 'visible'
          ORDER BY m.created_at DESC, m.id DESC LIMIT ?`, [channel, limit])).reverse();
    const blocked = new Set((await db.all(
      'SELECT blocked_user_id FROM chat_blocks WHERE blocker_user_id = ?', [user.id]))
      .map((r) => r.blocked_user_id));
    const messages = rows.filter((r) => !blocked.has(r.user_id)).map((r) => ({
      id: r.id, channel: r.channel, body: r.body,
      character_id: r.character_id, character_name: r.character_name,
      username: r.username, is_me: r.user_id === user.id, created_at: r.created_at,
    }));
    return { status: 200, body: { channel, messages } };
  }

  async function handleChatReport(req, messageId, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body || {});
    const message = (await db.get('SELECT * FROM chat_messages WHERE id = ?', [messageId]));
    if (!message) throw notFound('Mensagem');
    if (message.user_id === user.id) throw badRequest('own_message', 'Não pode denunciar a própria mensagem.');
    (await db.run(`INSERT OR IGNORE INTO chat_reports
      (id, reporter_user_id, message_id, reason, status, created_at)
      VALUES (?, ?, ?, ?, 'open', ?)`,
    [security.newId(), user.id, messageId, String(body.reason || '').slice(0, 200), nowIso()]));
    (await audit('user', user.id, 'chat.report', 'chat_message', messageId, {}, ip));
    return { status: 200, body: { ok: true, message: 'Denúncia registada para a moderação.' } };
  }

  async function handleChatBlock(req, body, unblock) {
    const { user } = (await authenticate(req));
    requireObject(body);
    const target = (await db.get('SELECT id FROM users WHERE lower(username) = lower(?)',
      [String(body.username || '')]));
    if (!target || target.id === user.id) throw notFound('Jogador');
    if (unblock) {
      (await db.run('DELETE FROM chat_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?',
        [user.id, target.id]));
    } else {
      (await db.run(`INSERT OR IGNORE INTO chat_blocks (blocker_user_id, blocked_user_id, created_at)
        VALUES (?, ?, ?)`, [user.id, target.id, nowIso()]));
    }
    return { status: 200, body: { ok: true, blocked: !unblock, username: body.username } };
  }

  // ----- encontros oficiais (anti-forja) — 0.26.0 -----
  // O servidor rola espécie/rank/shiny/nível E cada tentativa de captura.
  // O cliente só informa bioma, dica de nível (limitada à banda), Catchboll
  // e uma leitura de HP/status limitada (nunca espécie/rank/shiny/chance).
  // Iscas/Brilho Prisma/VIP locais NÃO alteram o sorteio oficial: são
  // bónus do modo local; online vale a taxa oficial igual para todos.
  const CATCHBOLL_MULT = { comum: 1.0, rara: 1.9, epica: 3.2, suprema: 5.0 };
  const CAPTURE_BASE_BY_STAGE = { 1: 0.42, 2: 0.33, 3: 0.24 };

  function captureChance(enc, body) {
    const sp = catalog.SPECIES[enc.species_id] || { stage: 1 };
    const ball = CATCHBOLL_MULT[body.ball] ? body.ball : 'comum';
    // HP/status vêm do cliente (batalha local): limitados para o bónus
    // máximo ser modesto e igual ao jogo; a rolagem é do servidor.
    const hpFrac = Math.min(1, Math.max(0.05,
      Number.isFinite(body.hp_frac) ? body.hp_frac : 1));
    const statusBonus = body.has_status === true ? 1.25 : 1.0;
    const chance = CAPTURE_BASE_BY_STAGE[sp.stage] * CATCHBOLL_MULT[ball]
      * (1.65 - hpFrac) * statusBonus;
    return { ball, hp_frac: hpFrac, chance: Math.min(0.96, Math.max(0.02, chance)) };
  }

  function encounterView(row) {
    const sp = catalog.SPECIES[row.species_id] || {};
    const supreme = supremes.officialSupremeVariant(
      row.species_id, sp.class, row.rank, row.shiny === 1);
    return {
      id: row.id, biome: row.biome, species_id: row.species_id,
      rank: row.rank, shiny: row.shiny === 1, level: row.level,
      status: row.status, attempts: row.attempts || 0,
      max_attempts: limitOf('maxCaptureAttemptsPerEncounter', 20),
      source: row.source || 'manual', expires_at: row.expires_at,
      verified: true, origin: 'official_encounter',
      supreme: supreme ? { tier: supreme.tier,
        supply_limit: supreme.supply_limit, variant_key: supreme.variant_key } : null,
      capture_rules: { balls: Object.keys(CATCHBOLL_MULT),
        note: 'Chance rolada pelo servidor por tentativa; bónus locais (isca/Brilho/VIP) não alteram o sorteio oficial.' },
    };
  }

  async function handleCreateEncounter(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    const biome = body.biome;
    if (!catalog.BIOMES.includes(biome) || biome === 'cidade') {
      throw badRequest('invalid_biome', 'Bioma de encontro inválido.');
    }
    rateLimiter.check(`encounter:${user.id}`,
      { max: limitOf('encounterCreatePerHour', 120), windowMs: 60 * 60 * 1000 });
    const open = (await db.get(`SELECT COUNT(*) AS n FROM encounters
      WHERE character_id = ? AND status = 'open' AND expires_at > ?`, [character.id, nowIso()])).n;
    if (open >= limitOf('maxOpenEncountersPerCharacter', 3)) {
      throw new ApiError(429, 'encounter_limit', 'Resolva os encontros abertos primeiro.');
    }
    const bands = { floresta: [3, 18], praia: [8, 24], caverna: [14, 32], vulcao: [20, 40], neve: [26, 46], ceu: [32, 55] };
    const [lo, hi] = bands[biome];
    const hint = Number.isInteger(body.level_hint) ? body.level_hint : lo;
    let level = Math.max(lo, Math.min(hi, hint + crypto.randomInt(-2, 4)));
    const pool = Object.entries(catalog.SPECIES).filter(([, sp]) => sp.biome === biome);
    const weighted = [];
    for (const [sid, sp] of pool) {
      const copies = sp.stage === 1 ? 10 : (sp.stage === 2 && level >= 14 ? 4 : (sp.stage === 3 && level >= 32 ? 1 : 0));
      for (let i = 0; i < copies; i += 1) weighted.push(sid);
    }
    let speciesId = weighted[crypto.randomInt(weighted.length)];
    let rank = catalog.rollRank(crypto.randomInt(0, 1000000) / 1000000);
    let shiny = crypto.randomInt(0, 1000000) / 1000000 < catalog.SHINY_CHANCE;
    // Override só de testes locais (config sem env): determinístico.
    if (config.encounterRollOverride) {
      const forced = config.encounterRollOverride({ biome, level }) || {};
      if (catalog.SPECIES[forced.species_id]
        && catalog.SPECIES[forced.species_id].biome === biome) speciesId = forced.species_id;
      if (catalog.RANKS.includes(forced.rank)) rank = forced.rank;
      if (typeof forced.shiny === 'boolean') shiny = forced.shiny;
      if (Number.isInteger(forced.level)) level = Math.max(lo, Math.min(hi, forced.level));
    }
    const source = body.source === 'auto_hunt' ? 'auto_hunt' : 'manual';
    const row = {
      id: security.newId(), character_id: character.id, biome,
      species_id: speciesId, rank, shiny: shiny ? 1 : 0, level, source,
      expires_at: new Date(Date.now() + limitOf('encounterTtlSeconds', 600) * 1000).toISOString(),
      created_at: nowIso(),
    };
    (await db.run(`INSERT INTO encounters
      (id, character_id, biome, species_id, rank, shiny, level, status, expires_at, created_at, attempts, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, 0, ?)`,
    [row.id, row.character_id, row.biome, row.species_id, row.rank, row.shiny,
      row.level, row.expires_at, row.created_at, row.source]));
    metrics.encounters_created += 1;
    (await audit('system', user.id, 'encounter.roll', 'encounter', row.id,
      { biome, species_id: speciesId, rank, shiny, source }, ip));
    return { status: 201, body: { encounter: encounterView({ ...row, status: 'open', attempts: 0 }) } };
  }

  // Reivindica o serial Supremo dentro da transação da captura oficial.
  // Esgotado não anula a captura: devolve sold_out honesto, sem serial.
  async function claimOfficialSupreme(user, character, enc, typemonId, ip) {
    const sp = catalog.SPECIES[enc.species_id] || {};
    const variant = supremes.officialSupremeVariant(
      enc.species_id, sp.class, enc.rank, enc.shiny === 1);
    if (!variant) return null;
    const now = nowIso();
    const instanceKey = `official:${enc.id}`;
    const existing = (await db.get(
      'SELECT * FROM supreme_instances WHERE instance_key = ?', [instanceKey]));
    if (existing) {
      const registry = (await db.get(
        'SELECT * FROM supreme_registry WHERE variant_key = ?', [variant.variant_key]));
      return { claimed: true, duplicate: true, serial: existing.serial,
        serial_label: supremes.serialLabel(existing.serial, variant.supply_limit),
        supply_limit: variant.supply_limit, tier: variant.tier,
        variant_key: variant.variant_key,
        remaining: registry ? Math.max(0, registry.supply_limit - registry.claimed_count) : 0 };
    }
    (await db.run(`INSERT OR IGNORE INTO supreme_registry
      (variant_key, species_id, tier, class_name, rank, shiny,
       supply_limit, claimed_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    [variant.variant_key, variant.species_id, variant.tier, variant.class,
      variant.rank, variant.shiny ? 1 : 0, variant.supply_limit, now, now]));
    const claimed = (await db.run(`UPDATE supreme_registry
      SET claimed_count = claimed_count + 1, updated_at = ?
      WHERE variant_key = ? AND claimed_count < supply_limit`, [now, variant.variant_key]));
    const registry = (await db.get(
      'SELECT * FROM supreme_registry WHERE variant_key = ?', [variant.variant_key]));
    if (claimed.changes === 0) {
      return { claimed: false, sold_out: true, serial: 0,
        supply_limit: variant.supply_limit, tier: variant.tier,
        variant_key: variant.variant_key, remaining: 0 };
    }
    const serial = registry.claimed_count;
    const instance = {
      id: security.newId(), instance_key: instanceKey,
      variant_key: variant.variant_key, serial,
      owner_user_id: user.id, owner_character_id: character.id,
      species_id: variant.species_id, tier: variant.tier,
      class_name: variant.class, rank: variant.rank,
      shiny: variant.shiny ? 1 : 0, status: 'owned',
      specs_json: JSON.stringify({ typemon_id: typemonId, encounter_id: enc.id,
        level: enc.level, origin: 'official_encounter' }),
      history_json: JSON.stringify([{ event: 'official_capture', at: now, serial,
        serial_label: supremes.serialLabel(serial, variant.supply_limit),
        owner_user_id: user.id, owner_username: user.username,
        character_id: character.id }]),
      created_at: now, updated_at: now,
    };
    (await db.run(`INSERT INTO supreme_instances
      (id, instance_key, variant_key, serial, owner_user_id, owner_character_id,
       species_id, tier, class_name, rank, shiny, status, specs_json, history_json,
       created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'owned', ?, ?, ?, ?)`,
    [instance.id, instance.instance_key, instance.variant_key, instance.serial,
      instance.owner_user_id, instance.owner_character_id, instance.species_id,
      instance.tier, instance.class_name, instance.rank, instance.shiny,
      instance.specs_json, instance.history_json, instance.created_at, instance.updated_at]));
    metrics.supremes_claimed_official += 1;
    (await audit('system', user.id, 'supreme.official_capture', 'supreme_instance',
      instance.id, { variant_key: variant.variant_key, serial,
        encounter_id: enc.id }, ip));
    (await notify(user.id, character.id, 'supreme_claimed',
      `Capturou ${variant.species_id} ${supremes.serialLabel(serial, variant.supply_limit)} (encontro oficial).`,
      { variant_key: variant.variant_key, serial, instance_key: instanceKey }));
    return { claimed: true, duplicate: false, serial,
      serial_label: supremes.serialLabel(serial, variant.supply_limit),
      supply_limit: variant.supply_limit, tier: variant.tier,
      variant_key: variant.variant_key,
      remaining: Math.max(0, registry.supply_limit - registry.claimed_count) };
  }

  async function handleResolveEncounter(req, characterId, encounterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body || {});
    // 'capture' legado = uma tentativa (nunca captura garantida).
    const action = body.action === 'capture' ? 'capture_attempt'
      : (body.action || 'capture_attempt');
    if (!['capture_attempt', 'flee'].includes(action)) {
      throw badRequest('invalid_action', 'action deve ser capture_attempt ou flee.');
    }
    if (action === 'capture_attempt') {
      rateLimiter.check(`capture:${user.id}`,
        { max: limitOf('captureAttemptPerHour', 300), windowMs: 60 * 60 * 1000 });
      if (body.ball !== undefined && !CATCHBOLL_MULT[body.ball]) {
        throw badRequest('invalid_ball', 'Catchboll inválida.');
      }
    }
    const attemptKey = validateIdempotencyKey(body.idempotency_key);
    const result = (await db.transaction(async () => {
      const enc = (await db.get('SELECT * FROM encounters WHERE id = ? AND character_id = ?',
        [encounterId, character.id]));
      if (!enc) throw notFound('Encontro');
      // Repetir a mesma tentativa (rede caiu) devolve o mesmo resultado,
      // sem rolar outra vez nem gastar outra Catchboll no servidor.
      if (action === 'capture_attempt' && attemptKey
        && enc.last_attempt_key === attemptKey && enc.last_attempt_json) {
        return { ...parseJsonSafe(enc.last_attempt_json, {}), duplicate: true };
      }
      if (enc.status === 'captured' && enc.typemon_id) {
        const existing = (await db.get('SELECT * FROM typemon_instances WHERE id = ?', [enc.typemon_id]));
        return { captured: true, escaped: false, duplicate: true,
          typemon: existing, attempts: enc.attempts || 0 };
      }
      if (enc.status !== 'open' || enc.expires_at <= nowIso()) {
        (await db.run(`UPDATE encounters SET status = 'expired', resolved_at = ?
          WHERE id = ? AND status = 'open'`, [nowIso(), enc.id]));
        throw new ApiError(409, 'encounter_closed', 'Encontro expirado ou já resolvido.');
      }
      if (action === 'flee') {
        (await db.run(`UPDATE encounters SET status = 'fled', resolved_at = ? WHERE id = ?`,
          [nowIso(), enc.id]));
        (await audit('user', user.id, 'encounter.flee', 'encounter', enc.id,
          { reason: String(body.reason || 'flee').slice(0, 32) }, ip));
        return { captured: false, escaped: false, fled: true, typemon: null,
          attempts: enc.attempts || 0 };
      }
      const maxAttempts = limitOf('maxCaptureAttemptsPerEncounter', 20);
      if ((enc.attempts || 0) >= maxAttempts) {
        (await db.run(`UPDATE encounters SET status = 'fled', resolved_at = ? WHERE id = ?`,
          [nowIso(), enc.id]));
        throw new ApiError(409, 'capture_attempts_exhausted',
          'Este Typemon escapou de vez (limite de tentativas do encontro).');
      }
      const { ball, hp_frac: hpFrac, chance } = captureChance(enc, body);
      const roll = config.captureRandom ? config.captureRandom() : crypto.randomInt(0, 1000000) / 1000000;
      const success = roll < chance;
      const attempts = (enc.attempts || 0) + 1;
      metrics.capture_attempts += 1;
      if (!success) {
        const out = { captured: false, escaped: true, duplicate: false,
          typemon: null, attempts, max_attempts: maxAttempts,
          chance: Math.round(chance * 1000) / 1000, ball };
        (await db.run(`UPDATE encounters SET attempts = ?, last_attempt_key = ?,
          last_attempt_json = ? WHERE id = ?`,
        [attempts, attemptKey, JSON.stringify(out), enc.id]));
        (await audit('system', user.id, 'encounter.capture_escape', 'encounter',
          enc.id, { ball, hp_frac: hpFrac, chance: out.chance, attempts }, ip));
        return out;
      }
      const nickname = typeof body.nickname === 'string' && body.nickname.length <= 24
        ? body.nickname : null;
      const row = {
        id: security.newId(), character_id: character.id, species_id: enc.species_id,
        nickname, level: enc.level, xp: 0, shiny: enc.shiny, rank: enc.rank,
        origin: 'official_encounter', verified: 1,
        data_json: '{}', created_at: nowIso(), updated_at: nowIso(),
      };
      (await db.run(`INSERT INTO typemon_instances
        (id, character_id, species_id, nickname, level, xp, shiny, data_json, created_at, updated_at, rank, origin, verified)
        VALUES (?, ?, ?, ?, ?, 0, ?, '{}', ?, ?, ?, 'official_encounter', 1)`,
      [row.id, row.character_id, row.species_id, row.nickname, row.level, row.shiny,
        row.created_at, row.updated_at, row.rank]));
      const supreme = (await claimOfficialSupreme(user, character, enc, row.id, ip));
      const out = { captured: true, escaped: false, duplicate: false,
        typemon: row, supreme, attempts, max_attempts: maxAttempts,
        chance: Math.round(chance * 1000) / 1000, ball };
      (await db.run(`UPDATE encounters SET status = 'captured', typemon_id = ?,
        attempts = ?, last_attempt_key = ?, last_attempt_json = ?, resolved_at = ?
        WHERE id = ?`,
      [row.id, attempts, attemptKey,
        JSON.stringify({ ...out, typemon: publicTypemon(row) }), nowIso(), enc.id]));
      metrics.captures_official += 1;
      (await audit('system', user.id, 'encounter.capture', 'typemon', row.id,
        { encounter_id: enc.id, species_id: enc.species_id, rank: enc.rank,
          shiny: enc.shiny === 1, ball, attempts,
          supreme_serial: supreme && supreme.claimed ? supreme.serial : 0 }, ip));
      return out;
    }));
    const typemon = result.typemon
      ? (result.typemon.species_id ? publicTypemon(result.typemon) : result.typemon) : null;
    return {
      status: result.captured && !result.duplicate ? 201 : 200,
      body: {
        captured: Boolean(result.captured),
        escaped: Boolean(result.escaped),
        fled: Boolean(result.fled),
        duplicate: Boolean(result.duplicate),
        attempts: result.attempts || 0,
        max_attempts: result.max_attempts
          || limitOf('maxCaptureAttemptsPerEncounter', 20),
        chance: result.chance !== undefined ? result.chance : null,
        ball: result.ball || null,
        supreme: result.supreme || null,
        typemon,
      },
    };
  }

  // ----- importação única do save local -----
  async function handleImportLocal(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (!idempotencyKey) {
      throw badRequest('idempotency_required', 'idempotency_key é obrigatória na importação.');
    }
    const existing = (await db.get('SELECT * FROM local_imports WHERE character_id = ?', [character.id]));
    if (existing) {
      if (existing.idempotency_key === idempotencyKey) {
        return { status: 200, body: { duplicate: true, summary: parseJsonSafe(existing.summary_json, {}) } };
      }
      throw new ApiError(409, 'already_imported', 'Save local já foi importado para este personagem.');
    }
    const save = isPlainObject(body.save_state) ? body.save_state : {};
    const clampInt = (v, max) => Math.max(0, Math.min(max, Number.isInteger(v) ? v : 0));
    const prismas = clampInt(body.prismas ?? save.prismas, limitOf('importMaxPrismas', 5000));
    const coins = clampInt(body.coins ?? save.coins, limitOf('importMaxCoins', 50000));
    const claimedPrismas = Number.isInteger(body.prismas ?? save.prismas) ? (body.prismas ?? save.prismas) : 0;
    const typemonsIn = Array.isArray(body.typemons) ? body.typemons.slice(0, limitOf('importMaxTypemons', 120)) : [];
    const itemsIn = isPlainObject(body.items) ? body.items : {};
    const summary = {
      prismas_credited: prismas, coins_credited: coins,
      prismas_clamped: claimedPrismas > prismas,
      typemons_imported: 0, typemons_skipped: 0, ranks_capped: 0,
      items_imported: 0, verified: false,
      note: 'Importados ficam não verificados: jogáveis, fora da economia online até encontro oficial/admin.',
    };
    (await db.transaction(async () => {
      if (prismas > 0) {
        (await applyWalletDelta(character.id, 'prismas', prismas, 'local_import', `import:${character.id}:prismas`));
      }
      if (coins > 0) {
        (await applyWalletDelta(character.id, 'moedas', coins, 'local_import', `import:${character.id}:moedas`));
      }
      for (const [itemId, qty] of Object.entries(itemsIn).slice(0, 200)) {
        if (!ITEM_ID_RE.test(itemId) || !Number.isInteger(qty) || qty <= 0) continue;
        (await applyInventoryDelta(character.id, itemId,
          Math.min(qty, limitOf('importMaxItemQuantity', 999))));
        summary.items_imported += 1;
      }
      for (const entry of typemonsIn) {
        if (!isPlainObject(entry) || !catalog.SPECIES[entry.species_id || entry.species]) {
          summary.typemons_skipped += 1; continue;
        }
        let rank = catalog.RANKS.includes(entry.rank) ? entry.rank : 'B';
        if (rank === 'SS' || rank === 'SSS') { rank = 'S'; summary.ranks_capped += 1; }
        const level = Math.max(1, Math.min(100, Number.isInteger(entry.level ?? entry.nivel) ? (entry.level ?? entry.nivel) : 1));
        (await db.run(`INSERT INTO typemon_instances
          (id, character_id, species_id, nickname, level, xp, shiny, data_json, created_at, updated_at, rank, origin, verified)
          VALUES (?, ?, ?, ?, ?, 0, ?, '{}', ?, ?, ?, 'local_import', 0)`,
        [security.newId(), character.id, entry.species_id || entry.species,
          typeof entry.nickname === 'string' ? entry.nickname.slice(0, 24) : null,
          level, entry.shiny ? 1 : 0, nowIso(), nowIso(), rank]));
        summary.typemons_imported += 1;
      }
      (await db.run(`INSERT INTO local_imports (character_id, user_id, idempotency_key, summary_json, created_at)
        VALUES (?, ?, ?, ?, ?)`,
      [character.id, user.id, idempotencyKey, JSON.stringify(summary), nowIso()]));
      (await flagSuspicious(user.id, character.id, 'local_import_review', summary));
      (await audit('user', user.id, 'character.local_import', 'character', character.id, summary, ip));
      (await notify(user.id, character.id, 'local_import_done',
        `Save local importado: ${summary.typemons_imported} Typemon, ${prismas} Prismas virtuais.`, summary));
    }));
    return { status: 201, body: { duplicate: false, summary } };
  }

  // ----- notificações gerais -----
  async function handleNotificationsGeneral(req, url) {
    const { user } = (await authenticate(req));
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    const onlyUnread = url.searchParams.get('unread') === '1';
    const rows = onlyUnread
      ? (await db.all(`SELECT * FROM notifications WHERE user_id = ? AND read_at IS NULL
          ORDER BY created_at DESC, id DESC LIMIT ?`, [user.id, limit]))
      : (await db.all(`SELECT * FROM notifications WHERE user_id = ?
          ORDER BY created_at DESC, id DESC LIMIT ?`, [user.id, limit]));
    const unread = (await db.get(
      'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [user.id])).n;
    return {
      status: 200,
      body: {
        unread,
        notifications: rows.map((r) => ({
          id: r.id, type: r.type, message: r.message,
          details: parseJsonSafe(r.details_json, {}),
          read: Boolean(r.read_at), created_at: r.created_at,
        })),
      },
    };
  }

  async function handleNotificationReadAll(req) {
    const { user } = (await authenticate(req));
    (await db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
      [nowIso(), user.id]));
    return { status: 200, body: { ok: true, unread: 0 } };
  }

  // ----- Market preço fixo (escrow + taxa 5% Prismas virtuais) -----
  async function expireMarketListings(ip) {
    const expired = (await db.all(
      "SELECT id FROM market_listings WHERE status = 'active' AND expires_at <= ? LIMIT 100", [nowIso()]));
    for (const { id } of expired) {
      try {
        (await db.transaction(async () => {
          const listing = (await db.get('SELECT * FROM market_listings WHERE id = ?', [id]));
          if (!listing || listing.status !== 'active' || listing.expires_at > nowIso()) return;
          const updated = (await db.run(`UPDATE market_listings
            SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'active'`, [nowIso(), id]));
          if (updated.changes === 0) return;
          if (listing.asset_type === 'item' && listing.item_id) {
            (await applyInventoryDelta(listing.seller_character_id, listing.item_id, listing.quantity));
          }
          (await notify(listing.seller_user_id, listing.seller_character_id, 'market_expired',
            'Anúncio do Market expirou; o ativo foi devolvido.', { listing_id: id }));
          (await audit('system', null, 'market.expire', 'market_listing', id, {}, ip));
        }));
      } catch (err) {
        if (config.logger) config.logger(`market expire ${id} falhou: ${redactSecrets(err && err.message)}`);
      }
    }
  }

  async function publicListing(row, viewerUserId) {
    return {
      id: row.id, asset_type: row.asset_type,
      snapshot: parseJsonSafe(row.snapshot_json, {}),
      price: row.price, currency: 'prismas',
      fee_percent: limitOf('marketFeePercent', 5),
      status: row.status,
      seller_username: (await usernameOf(row.seller_user_id)),
      seller_character_name: (await characterName(row.seller_character_id)),
      is_seller: Boolean(viewerUserId && row.seller_user_id === viewerUserId),
      fee_amount: row.fee_amount, seller_proceeds: row.seller_proceeds,
      expires_at: row.expires_at, created_at: row.created_at, sold_at: row.sold_at,
      ...(row.typemon_id ? { typemon_id: row.typemon_id } : {}),
      ...(row.item_id ? { item_id: row.item_id, quantity: row.quantity } : {}),
    };
  }

  async function handleCreateListing(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    (await expireMarketListings(ip));
    const character = (await ownedCharacter(user.id, body.character_id || body.seller_character_id || ''));
    if (!['typemon', 'item'].includes(body.asset_type)) {
      throw badRequest('invalid_asset_type', "asset_type deve ser 'typemon' ou 'item'.");
    }
    if (!Number.isInteger(body.price) || body.price <= 0 || body.price > limitOf('maxMarketPrice', 10000000)) {
      throw badRequest('invalid_price', 'price inteiro positivo dentro do limite.');
    }
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    rateLimiter.check(`market-create:${user.id}`, { max: 30, windowMs: 60 * 60 * 1000 });
    const hours = Number.isInteger(body.duration_hours)
      ? Math.max(1, Math.min(24 * 14, body.duration_hours))
      : limitOf('defaultMarketDurationHours', 72);
    const result = (await db.transaction(async () => {
      if (idempotencyKey) {
        const existing = (await db.get(`SELECT * FROM market_listings
          WHERE seller_character_id = ? AND idempotency_key = ?`, [character.id, idempotencyKey]));
        if (existing) return { listing: existing, duplicate: true };
      }
      const active = (await db.get(`SELECT COUNT(*) AS n FROM market_listings
        WHERE seller_character_id = ? AND status = 'active'`, [character.id])).n;
      if (active >= limitOf('maxActiveMarketListingsPerCharacter', 10)) {
        throw new ApiError(429, 'market_limit', 'Limite de anúncios ativos no Market atingido.');
      }
      let typemonId = null; let itemId = null; let quantity = null; let snapshot;
      if (body.asset_type === 'typemon') {
        const typemon = (await requireTradableTypemon(character.id, body.typemon_id || ''));
        typemonId = typemon.id;
        snapshot = { asset_type: 'typemon', ...typemonSnapshot(typemon) };
      } else {
        if (typeof body.item_id !== 'string' || !ITEM_ID_RE.test(body.item_id)) {
          throw badRequest('invalid_item_id', 'item_id inválido.');
        }
        if (!Number.isInteger(body.quantity) || body.quantity <= 0 || body.quantity > 10000) {
          throw badRequest('invalid_quantity', 'quantity inválida.');
        }
        itemId = body.item_id; quantity = body.quantity;
        (await applyInventoryDelta(character.id, itemId, -quantity)); // escrow
        snapshot = { asset_type: 'item', item_id: itemId, quantity };
      }
      const row = {
        id: security.newId(), seller_user_id: user.id, seller_character_id: character.id,
        asset_type: body.asset_type, typemon_id: typemonId, item_id: itemId, quantity,
        snapshot_json: JSON.stringify(snapshot), price: body.price, status: 'active',
        idempotency_key: idempotencyKey,
        expires_at: new Date(Date.now() + hours * 3600 * 1000).toISOString(),
        created_at: nowIso(), updated_at: nowIso(),
      };
      try {
        (await db.run(`INSERT INTO market_listings
          (id, seller_user_id, seller_character_id, asset_type, typemon_id, item_id, quantity,
           snapshot_json, price, status, idempotency_key, expires_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        [row.id, row.seller_user_id, row.seller_character_id, row.asset_type, row.typemon_id,
          row.item_id, row.quantity, row.snapshot_json, row.price, row.idempotency_key,
          row.expires_at, row.created_at, row.updated_at]));
      } catch (err) {
        if (/UNIQUE constraint/i.test(err.message)) {
          throw new ApiError(409, 'asset_listed', 'Ativo já está anunciado.');
        }
        throw err;
      }
      (await audit('user', user.id, 'market.create', 'market_listing', row.id,
        { asset_type: row.asset_type, price: row.price }, ip));
      return { listing: (await db.get('SELECT * FROM market_listings WHERE id = ?', [row.id])), duplicate: false };
    }));
    return {
      status: result.duplicate ? 200 : 201,
      body: { listing: (await publicListing(result.listing, user.id)), duplicate: result.duplicate },
    };
  }

  async function handleListListings(req, url, ip) {
    const { user } = (await authenticate(req));
    (await expireMarketListings(ip));
    const status = url.searchParams.get('status') || 'active';
    if (!['active', 'sold', 'cancelled', 'expired', 'all'].includes(status)) {
      throw badRequest('invalid_status', 'status inválido.');
    }
    const mine = url.searchParams.get('mine') === '1';
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    let rows = status === 'all'
      ? (await db.all('SELECT * FROM market_listings ORDER BY created_at DESC LIMIT ?', [limit]))
      : (await db.all('SELECT * FROM market_listings WHERE status = ? ORDER BY price ASC, created_at ASC LIMIT ?', [status, limit]));
    if (mine) rows = rows.filter((r) => r.seller_user_id === user.id || r.buyer_user_id === user.id);
    const assetType = url.searchParams.get('asset_type');
    if (assetType) rows = rows.filter((r) => r.asset_type === assetType);
    return { status: 200, body: { listings: await Promise.all(rows.map((r) => publicListing(r, user.id))) } };
  }

  async function handleBuyListing(req, listingId, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    (await expireMarketListings(ip));
    const character = (await ownedCharacter(user.id, body.character_id || body.buyer_character_id || ''));
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    rateLimiter.check(`market-buy:${user.id}`, { max: 60, windowMs: 60 * 60 * 1000 });
    const result = (await db.transaction(async () => {
      const listing = (await db.get('SELECT * FROM market_listings WHERE id = ?', [listingId]));
      if (!listing) throw notFound('Anúncio');
      if (listing.status === 'sold' && idempotencyKey
        && listing.buy_idempotency_key === idempotencyKey
        && listing.buyer_character_id === character.id) {
        return { listing, duplicate: true, balance: (await walletBalance(character.id, 'prismas')) };
      }
      if (listing.status !== 'active' || listing.expires_at <= nowIso()) {
        throw new ApiError(409, 'listing_closed', 'Anúncio já não está ativo.');
      }
      if (listing.seller_user_id === user.id) {
        throw new ApiError(403, 'own_listing', 'Não pode comprar o seu próprio anúncio.');
      }
      const fee = Math.floor((listing.price * limitOf('marketFeePercent', 5)) / 100);
      const proceeds = listing.price - fee;
      const updated = (await db.run(`UPDATE market_listings
        SET status = 'sold', buyer_user_id = ?, buyer_character_id = ?,
            fee_amount = ?, seller_proceeds = ?, buy_idempotency_key = ?,
            sold_at = ?, updated_at = ?
        WHERE id = ? AND status = 'active'`,
      [user.id, character.id, fee, proceeds, idempotencyKey, nowIso(), nowIso(), listing.id]));
      if (updated.changes === 0) throw new ApiError(409, 'listing_closed', 'Anúncio já vendido.');
      const applied = (await applyWalletDelta(character.id, 'prismas', -listing.price,
        'market_buy', `market:${listing.id}:buy:${character.id}`));
      if (proceeds > 0) {
        (await applyWalletDelta(listing.seller_character_id, 'prismas', proceeds,
          'market_sale', `market:${listing.id}:seller-proceeds`));
      }
      if (fee > 0) {
        (await db.run(`INSERT OR IGNORE INTO treasury_ledger
          (id, currency, amount, reason, auction_id, listing_id, idempotency_key, created_at)
          VALUES (?, 'prismas', ?, 'market_fee', NULL, ?, ?, ?)`,
        [security.newId(), fee, listing.id, `market:${listing.id}:fee`, nowIso()]));
        await postLedgerTransaction({
          kind: 'market_fee', reason: 'market_fee',
          idempotencyKey: `ledger:market:${listing.id}:fee`,
          referenceType: 'market_listing', referenceId: listing.id,
          metadata: { price: listing.price, fee_percent: limitOf('marketFeePercent', 5) },
          entries: [
            { account: 'sys:escrow', debit: fee },
            { account: 'sys:treasury_fees', credit: fee },
          ],
        });
      }
      if (listing.asset_type === 'typemon' && listing.typemon_id) {
        const moved = (await db.run(
          'UPDATE typemon_instances SET character_id = ?, updated_at = ? WHERE id = ? AND character_id = ?',
          [character.id, nowIso(), listing.typemon_id, listing.seller_character_id]));
        if (moved.changes === 0) throw new ApiError(409, 'asset_unavailable', 'Typemon já não está com o vendedor.');
      } else if (listing.asset_type === 'item' && listing.item_id) {
        (await applyInventoryDelta(character.id, listing.item_id, listing.quantity));
      }
      (await notify(listing.seller_user_id, listing.seller_character_id, 'market_sold',
        `Market: vendido por ${listing.price} Prismas (taxa ${fee}, líquido ${proceeds}).`,
        { listing_id: listing.id, price: listing.price, fee_amount: fee }));
      (await notify(user.id, character.id, 'market_bought',
        `Market: compra concluída por ${listing.price} Prismas.`, { listing_id: listing.id }));
      (await audit('user', user.id, 'market.buy', 'market_listing', listing.id,
        { price: listing.price, fee_amount: fee, seller_user_id: listing.seller_user_id }, ip));
      return {
        listing: (await db.get('SELECT * FROM market_listings WHERE id = ?', [listing.id])),
        duplicate: false, balance: applied.balance,
      };
    }));
    return {
      status: 200,
      body: {
        listing: (await publicListing(result.listing, user.id)),
        balance: result.balance, duplicate: result.duplicate,
      },
    };
  }

  async function handleCancelListing(req, listingId, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body || {});
    const result = (await db.transaction(async () => {
      const listing = (await db.get('SELECT * FROM market_listings WHERE id = ?', [listingId]));
      if (!listing || listing.seller_user_id !== user.id) throw notFound('Anúncio');
      if (listing.status !== 'active') throw new ApiError(409, 'listing_closed', 'Anúncio já não está ativo.');
      const updated = (await db.run(`UPDATE market_listings
        SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'active'`, [nowIso(), listing.id]));
      if (updated.changes === 0) throw new ApiError(409, 'listing_closed', 'Anúncio já não está ativo.');
      if (listing.asset_type === 'item' && listing.item_id) {
        (await applyInventoryDelta(listing.seller_character_id, listing.item_id, listing.quantity));
      }
      (await notify(user.id, listing.seller_character_id, 'market_cancelled',
        'Anúncio do Market cancelado; o ativo foi devolvido.', { listing_id: listing.id }));
      (await audit('user', user.id, 'market.cancel', 'market_listing', listing.id, {}, ip));
      return (await db.get('SELECT * FROM market_listings WHERE id = ?', [listing.id]));
    }));
    return { status: 200, body: { listing: (await publicListing(result, user.id)) } };
  }

  // ----- trocas com dupla confirmação -----
  async function expireTrades(ip) {
    const expired = (await db.all(
      "SELECT id FROM trades WHERE status IN ('proposed','accepted') AND expires_at <= ? LIMIT 100", [nowIso()]));
    for (const { id } of expired) {
      try {
        (await db.transaction(async () => {
          const trade = (await db.get('SELECT * FROM trades WHERE id = ?', [id]));
          if (!trade || !['proposed', 'accepted'].includes(trade.status) || trade.expires_at > nowIso()) return;
          (await refundTradeEscrow(trade));
          (await db.run("UPDATE trades SET status = 'expired', updated_at = ? WHERE id = ?", [nowIso(), id]));
          (await notify(trade.initiator_user_id, trade.initiator_character_id, 'trade_expired',
            'Troca expirou; escrow devolvido.', { trade_id: id }));
          (await notify(trade.target_user_id, trade.target_character_id, 'trade_expired',
            'Troca expirou; escrow devolvido.', { trade_id: id }));
          (await audit('system', null, 'trade.expire', 'trade', id, {}, ip));
        }));
      } catch (err) {
        if (config.logger) config.logger(`trade expire ${id} falhou: ${redactSecrets(err && err.message)}`);
      }
    }
  }

  async function refundTradeEscrow(trade) {
    if (trade.initiator_escrow > 0) {
      (await applyWalletDelta(trade.initiator_character_id, 'prismas', trade.initiator_escrow,
        'trade_refund', `trade:${trade.id}:initiator-refund`));
    }
    if (trade.target_escrow > 0) {
      (await applyWalletDelta(trade.target_character_id, 'prismas', trade.target_escrow,
        'trade_refund', `trade:${trade.id}:target-refund`));
    }
    (await db.run('UPDATE trades SET initiator_escrow = 0, target_escrow = 0 WHERE id = ?', [trade.id]));
  }

  async function publicTrade(row, viewerUserId) {
    const snap = async (typemonId) => {
      if (!typemonId) return null;
      const t = (await db.get('SELECT * FROM typemon_instances WHERE id = ?', [typemonId]));
      return t ? { id: t.id, ...typemonSnapshot(t) } : { id: typemonId };
    };
    return {
      id: row.id, status: row.status,
      initiator_username: (await usernameOf(row.initiator_user_id)),
      initiator_character_name: (await characterName(row.initiator_character_id)),
      target_username: (await usernameOf(row.target_user_id)),
      target_character_name: (await characterName(row.target_character_id)),
      is_initiator: viewerUserId === row.initiator_user_id,
      is_target: viewerUserId === row.target_user_id,
      offer_typemon: (await snap(row.offer_typemon_id)),
      offer_prismas: row.offer_prismas,
      request_typemon: (await snap(row.request_typemon_id)),
      request_prismas: row.request_prismas,
      initiator_confirmed: row.initiator_confirmed === 1,
      target_confirmed: row.target_confirmed === 1,
      expires_at: row.expires_at, completed_at: row.completed_at,
      created_at: row.created_at, updated_at: row.updated_at,
    };
  }

  async function handleCreateTrade(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    (await expireTrades(ip));
    const character = (await ownedCharacter(user.id, body.character_id || ''));
    const targetCharacter = (await db.get('SELECT * FROM characters WHERE id = ?',
      [body.target_character_id || '']));
    if (!targetCharacter) throw notFound('Personagem alvo');
    if (targetCharacter.user_id === user.id) {
      throw badRequest('own_trade', 'Não pode trocar consigo próprio.');
    }
    const offerPrismas = body.offer_prismas ?? 0;
    const requestPrismas = body.request_prismas ?? 0;
    for (const [label, value] of [['offer_prismas', offerPrismas], ['request_prismas', requestPrismas]]) {
      if (!Number.isInteger(value) || value < 0 || value > limitOf('maxTradePrismas', 1000000)) {
        throw badRequest('invalid_prismas', `${label} fora dos limites.`);
      }
    }
    if (!body.offer_typemon_id && offerPrismas === 0) {
      throw badRequest('empty_offer', 'Ofereça um Typemon verificado e/ou Prismas.');
    }
    if (!body.request_typemon_id && requestPrismas === 0) {
      throw badRequest('empty_request', 'Peça um Typemon verificado e/ou Prismas.');
    }
    if (offerPrismas > (await walletBalance(character.id, 'prismas'))) {
      throw new ApiError(422, 'insufficient_balance', 'Saldo insuficiente para a oferta.');
    }
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    rateLimiter.check(`trade-create:${user.id}`, { max: 20, windowMs: 60 * 60 * 1000 });
    const result = (await db.transaction(async () => {
      if (idempotencyKey) {
        const existing = (await db.get(`SELECT * FROM trades
          WHERE initiator_character_id = ? AND idempotency_key = ?`, [character.id, idempotencyKey]));
        if (existing) return { trade: existing, duplicate: true };
      }
      const active = (await db.get(`SELECT COUNT(*) AS n FROM trades
        WHERE initiator_character_id = ? AND status IN ('proposed','accepted')`, [character.id])).n;
      if (active >= limitOf('maxActiveTradesPerCharacter', 5)) {
        throw new ApiError(429, 'trade_limit', 'Limite de trocas ativas atingido.');
      }
      if (body.offer_typemon_id) (await requireTradableTypemon(character.id, body.offer_typemon_id));
      if (body.request_typemon_id) {
        const wanted = (await db.get('SELECT * FROM typemon_instances WHERE id = ? AND character_id = ?',
          [body.request_typemon_id, targetCharacter.id]));
        if (!wanted) throw notFound('Typemon pedido');
        if (wanted.verified !== 1) {
          throw new ApiError(422, 'typemon_unverified', 'Typemon pedido não é verificado.');
        }
        if ((await activeTradeForTypemon(wanted.id)) || (await activeAuctionForTypemon(wanted.id))
          || (await activeMarketForTypemon(wanted.id))) {
          throw new ApiError(409, 'typemon_busy', 'Typemon pedido já está ocupado.');
        }
      }
      const row = {
        id: security.newId(), initiator_user_id: user.id, initiator_character_id: character.id,
        target_user_id: targetCharacter.user_id, target_character_id: targetCharacter.id,
        offer_typemon_id: body.offer_typemon_id || null, offer_prismas: offerPrismas,
        request_typemon_id: body.request_typemon_id || null, request_prismas: requestPrismas,
        status: 'proposed', idempotency_key: idempotencyKey,
        expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        created_at: nowIso(), updated_at: nowIso(),
      };
      (await db.run(`INSERT INTO trades
        (id, initiator_user_id, initiator_character_id, target_user_id, target_character_id,
         offer_typemon_id, offer_prismas, request_typemon_id, request_prismas, status,
         idempotency_key, expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?)`,
      [row.id, row.initiator_user_id, row.initiator_character_id, row.target_user_id,
        row.target_character_id, row.offer_typemon_id, row.offer_prismas,
        row.request_typemon_id, row.request_prismas, row.idempotency_key,
        row.expires_at, row.created_at, row.updated_at]));
      (await notify(targetCharacter.user_id, targetCharacter.id, 'trade_proposed',
        `${character.name} propôs uma troca. Reveja e confirme dos dois lados.`, { trade_id: row.id }));
      (await audit('user', user.id, 'trade.create', 'trade', row.id,
        { target_character_id: targetCharacter.id }, ip));
      return { trade: (await db.get('SELECT * FROM trades WHERE id = ?', [row.id])), duplicate: false };
    }));
    return {
      status: result.duplicate ? 200 : 201,
      body: { trade: (await publicTrade(result.trade, user.id)), duplicate: result.duplicate },
    };
  }

  async function handleListTrades(req, ip) {
    const { user } = (await authenticate(req));
    (await expireTrades(ip));
    const rows = (await db.all(`SELECT * FROM trades
      WHERE initiator_user_id = ? OR target_user_id = ?
      ORDER BY created_at DESC LIMIT 50`, [user.id, user.id]));
    return { status: 200, body: { trades: await Promise.all(rows.map((r) => publicTrade(r, user.id))) } };
  }

  async function handleTradeAction(req, tradeId, action, ip) {
    const { user } = (await authenticate(req));
    (await expireTrades(ip));
    const result = (await db.transaction(async () => {
      const trade = (await db.get('SELECT * FROM trades WHERE id = ?', [tradeId]));
      if (!trade || (trade.initiator_user_id !== user.id && trade.target_user_id !== user.id)) {
        throw notFound('Troca');
      }
      const isInitiator = trade.initiator_user_id === user.id;
      if (action === 'accept') {
        if (isInitiator) throw new ApiError(403, 'own_trade', 'Quem propõe não aceita a própria troca.');
        if (trade.status !== 'proposed') throw new ApiError(409, 'trade_closed', 'Troca já não está proposta.');
        (await db.run("UPDATE trades SET status = 'accepted', updated_at = ? WHERE id = ?", [nowIso(), trade.id]));
        (await notify(trade.initiator_user_id, trade.initiator_character_id, 'trade_accepted',
          'Troca aceite. Falta a confirmação dos dois lados.', { trade_id: trade.id }));
      } else if (action === 'decline') {
        if (isInitiator) throw new ApiError(403, 'own_trade', 'Use cancelar para retirar a proposta.');
        if (!['proposed', 'accepted'].includes(trade.status)) throw new ApiError(409, 'trade_closed', 'Troca fechada.');
        (await refundTradeEscrow(trade));
        (await db.run("UPDATE trades SET status = 'declined', updated_at = ? WHERE id = ?", [nowIso(), trade.id]));
        (await notify(trade.initiator_user_id, trade.initiator_character_id, 'trade_declined',
          'Troca recusada; escrow devolvido.', { trade_id: trade.id }));
      } else if (action === 'cancel') {
        if (!['proposed', 'accepted'].includes(trade.status)) throw new ApiError(409, 'trade_closed', 'Troca fechada.');
        (await refundTradeEscrow(trade));
        (await db.run("UPDATE trades SET status = 'cancelled', updated_at = ? WHERE id = ?", [nowIso(), trade.id]));
        const other = isInitiator ? trade.target_user_id : trade.initiator_user_id;
        const otherChar = isInitiator ? trade.target_character_id : trade.initiator_character_id;
        (await notify(other, otherChar, 'trade_cancelled', 'Troca cancelada; escrow devolvido.', { trade_id: trade.id }));
      } else if (action === 'confirm') {
        if (trade.status !== 'accepted') {
          throw new ApiError(409, 'trade_not_accepted',
            'A troca precisa de aceite do alvo antes das confirmações.');
        }
        // Escrow dos Prismas de quem confirma (uma vez; repetir é no-op).
        if (isInitiator && trade.initiator_confirmed !== 1) {
          if (trade.offer_prismas > 0) {
            (await applyWalletDelta(trade.initiator_character_id, 'prismas', -trade.offer_prismas,
              'trade_escrow', `trade:${trade.id}:initiator-escrow`));
          }
          (await db.run(`UPDATE trades SET initiator_confirmed = 1, initiator_escrow = ?, updated_at = ?
            WHERE id = ?`, [trade.offer_prismas, nowIso(), trade.id]));
        }
        if (!isInitiator && trade.target_confirmed !== 1) {
          if (trade.request_prismas > 0) {
            (await applyWalletDelta(trade.target_character_id, 'prismas', -trade.request_prismas,
              'trade_escrow', `trade:${trade.id}:target-escrow`));
          }
          (await db.run(`UPDATE trades SET target_confirmed = 1, target_escrow = ?, updated_at = ?
            WHERE id = ?`, [trade.request_prismas, nowIso(), trade.id]));
        }
        const fresh = (await db.get('SELECT * FROM trades WHERE id = ?', [trade.id]));
        if (fresh.initiator_confirmed === 1 && fresh.target_confirmed === 1) {
          // Execução atómica: revalidar posse antes de mover qualquer ativo.
          if (fresh.offer_typemon_id) {
            const moved = (await db.run(
              'UPDATE typemon_instances SET character_id = ?, updated_at = ? WHERE id = ? AND character_id = ?',
              [fresh.target_character_id, nowIso(), fresh.offer_typemon_id, fresh.initiator_character_id]));
            if (moved.changes === 0) throw new ApiError(409, 'asset_unavailable', 'Typemon oferecido já não está disponível.');
          }
          if (fresh.request_typemon_id) {
            const moved = (await db.run(
              'UPDATE typemon_instances SET character_id = ?, updated_at = ? WHERE id = ? AND character_id = ?',
              [fresh.initiator_character_id, nowIso(), fresh.request_typemon_id, fresh.target_character_id]));
            if (moved.changes === 0) throw new ApiError(409, 'asset_unavailable', 'Typemon pedido já não está disponível.');
          }
          if (fresh.initiator_escrow > 0) {
            (await applyWalletDelta(fresh.target_character_id, 'prismas', fresh.initiator_escrow,
              'trade_receive', `trade:${fresh.id}:target-receive`));
          }
          if (fresh.target_escrow > 0) {
            (await applyWalletDelta(fresh.initiator_character_id, 'prismas', fresh.target_escrow,
              'trade_receive', `trade:${fresh.id}:initiator-receive`));
          }
          (await db.run(`UPDATE trades SET status = 'completed', initiator_escrow = 0,
            target_escrow = 0, completed_at = ?, updated_at = ? WHERE id = ?`,
          [nowIso(), nowIso(), fresh.id]));
          (await notify(fresh.initiator_user_id, fresh.initiator_character_id, 'trade_completed',
            'Troca concluída com dupla confirmação.', { trade_id: fresh.id }));
          (await notify(fresh.target_user_id, fresh.target_character_id, 'trade_completed',
            'Troca concluída com dupla confirmação.', { trade_id: fresh.id }));
          (await audit('system', user.id, 'trade.complete', 'trade', fresh.id, {}, ip));
        } else {
          const other = isInitiator ? trade.target_user_id : trade.initiator_user_id;
          const otherChar = isInitiator ? trade.target_character_id : trade.initiator_character_id;
          (await notify(other, otherChar, 'trade_confirmed_one_side',
            'Um lado confirmou a troca. Falta a sua confirmação.', { trade_id: trade.id }));
        }
      }
      (await audit('user', user.id, `trade.${action}`, 'trade', trade.id, {}, ip));
      return (await db.get('SELECT * FROM trades WHERE id = ?', [trade.id]));
    }));
    return { status: 200, body: { trade: (await publicTrade(result, user.id)) } };
  }

  // ----- PvP amigável autoritativo (sem Prismas: sem farm) -----
  function typemonPower(t) {
    const stage = (catalog.SPECIES[t.species_id] || {}).stage || 1;
    const mult = catalog.RANK_MULT[t.rank || 'B'] || 1;
    return Math.round((30 + stage * 22) * mult * (0.55 + t.level * 0.09) * (t.shiny ? 1.05 : 1));
  }

  async function teamForPvp(characterId) {
    const rows = (await db.all(
      'SELECT * FROM typemon_instances WHERE character_id = ? ORDER BY level DESC LIMIT 20', [characterId]));
    return rows.map((t) => ({ row: t, power: typemonPower(t) }))
      .sort((a, b) => b.power - a.power).slice(0, 3);
  }

  function simulatePvp(teamA, teamB, seedText) {
    let seed = 0;
    for (const ch of seedText) seed = ((seed * 31) + ch.charCodeAt(0)) >>> 0;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const fighters = (team, side) => team.map((f) => ({
      side, species_id: f.row.species_id, level: f.row.level,
      rank: f.row.rank || 'B', power: f.power, hp: f.power * 10,
    }));
    const a = fighters(teamA, 'challenger');
    const b = fighters(teamB, 'opponent');
    const log = [];
    let ia = 0; let ib = 0; let turn = 0;
    while (ia < a.length && ib < b.length && turn < 60) {
      turn += 1;
      const first = a[ia].power >= b[ib].power ? [a[ia], b[ib]] : [b[ib], a[ia]];
      for (const [attacker, defender] of [first, [first[1], first[0]]]) {
        if (defender.hp <= 0 || attacker.hp <= 0) continue;
        const crit = rand() < 0.1;
        const damage = Math.max(1, Math.round(attacker.power * (0.32 + rand() * 0.22) * (crit ? 1.6 : 1)));
        defender.hp -= damage;
        log.push({
          turn, attacker_side: attacker.side, attacker: attacker.species_id,
          defender: defender.species_id, damage, crit,
          defender_hp: Math.max(0, defender.hp),
        });
        if (defender.hp <= 0) {
          log.push({ turn, fainted_side: defender.side, fainted: defender.species_id });
          if (defender.side === 'challenger') ia += 1; else ib += 1;
          break;
        }
      }
    }
    const winnerSide = ia >= a.length ? 'opponent' : 'challenger';
    return { winnerSide, log: log.slice(0, 80) };
  }

  async function publicPvp(row, viewerUserId) {
    const ratingOf = async (characterId) => {
      const r = (await db.get('SELECT * FROM pvp_ratings WHERE character_id = ?', [characterId]));
      return r ? { rating: r.rating, wins: r.wins, losses: r.losses } : { rating: 1000, wins: 0, losses: 0 };
    };
    return {
      id: row.id, status: row.status,
      challenger_username: (await usernameOf(row.challenger_user_id)),
      challenger_character_name: (await characterName(row.challenger_character_id)),
      opponent_username: (await usernameOf(row.opponent_user_id)),
      opponent_character_name: (await characterName(row.opponent_character_id)),
      is_challenger: viewerUserId === row.challenger_user_id,
      is_opponent: viewerUserId === row.opponent_user_id,
      winner_character_id: row.winner_character_id,
      i_won: row.winner_character_id
        ? ((viewerUserId === row.challenger_user_id && row.winner_character_id === row.challenger_character_id)
          || (viewerUserId === row.opponent_user_id && row.winner_character_id === row.opponent_character_id))
        : null,
      log: parseJsonSafe(row.log_json, []),
      challenger_rating: (await ratingOf(row.challenger_character_id)),
      opponent_rating: (await ratingOf(row.opponent_character_id)),
      expires_at: row.expires_at, resolved_at: row.resolved_at, created_at: row.created_at,
    };
  }

  async function expirePvp(ip) {
    const expired = (await db.all(
      "SELECT id FROM pvp_matches WHERE status = 'pending' AND expires_at <= ? LIMIT 100", [nowIso()]));
    for (const { id } of expired) {
      (await db.run("UPDATE pvp_matches SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending'",
        [nowIso(), id]));
      (await audit('system', null, 'pvp.expire', 'pvp_match', id, {}, ip));
    }
  }

  async function handleCreatePvp(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    (await expirePvp(ip));
    const character = (await ownedCharacter(user.id, body.character_id || ''));
    const opponent = (await db.get('SELECT * FROM characters WHERE id = ?',
      [body.opponent_character_id || '']));
    if (!opponent) throw notFound('Personagem adversário');
    if (opponent.user_id === user.id) throw badRequest('own_pvp', 'Não pode desafiar a si próprio.');
    if ((await teamForPvp(character.id)).length === 0) {
      throw new ApiError(422, 'empty_team', 'Precisa de pelo menos 1 Typemon registado para PvP.');
    }
    if ((await teamForPvp(opponent.id)).length === 0) {
      throw new ApiError(422, 'opponent_empty_team', 'Adversário sem Typemon registados.');
    }
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    rateLimiter.check(`pvp-create:${user.id}`, { max: 20, windowMs: 60 * 60 * 1000 });
    const result = (await db.transaction(async () => {
      if (idempotencyKey) {
        const existing = (await db.get(`SELECT * FROM pvp_matches
          WHERE challenger_character_id = ? AND idempotency_key = ?`, [character.id, idempotencyKey]));
        if (existing) return { match: existing, duplicate: true };
      }
      const row = {
        id: security.newId(), challenger_user_id: user.id, challenger_character_id: character.id,
        opponent_user_id: opponent.user_id, opponent_character_id: opponent.id,
        status: 'pending', idempotency_key: idempotencyKey,
        expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        created_at: nowIso(), updated_at: nowIso(),
      };
      (await db.run(`INSERT INTO pvp_matches
        (id, challenger_user_id, challenger_character_id, opponent_user_id, opponent_character_id,
         status, idempotency_key, expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      [row.id, row.challenger_user_id, row.challenger_character_id, row.opponent_user_id,
        row.opponent_character_id, row.idempotency_key, row.expires_at, row.created_at, row.updated_at]));
      (await notify(opponent.user_id, opponent.id, 'pvp_challenge',
        `${character.name} desafiou-o para PvP amigável (sem Prismas).`, { match_id: row.id }));
      (await audit('user', user.id, 'pvp.create', 'pvp_match', row.id,
        { opponent_character_id: opponent.id }, ip));
      return { match: (await db.get('SELECT * FROM pvp_matches WHERE id = ?', [row.id])), duplicate: false };
    }));
    return {
      status: result.duplicate ? 200 : 201,
      body: { match: (await publicPvp(result.match, user.id)), duplicate: result.duplicate },
    };
  }

  async function handleListPvp(req, ip) {
    const { user } = (await authenticate(req));
    (await expirePvp(ip));
    const rows = (await db.all(`SELECT * FROM pvp_matches
      WHERE challenger_user_id = ? OR opponent_user_id = ?
      ORDER BY created_at DESC LIMIT 50`, [user.id, user.id]));
    return { status: 200, body: { matches: await Promise.all(rows.map((r) => publicPvp(r, user.id))) } };
  }

  async function handlePvpAction(req, matchId, action, ip) {
    const { user } = (await authenticate(req));
    (await expirePvp(ip));
    const result = (await db.transaction(async () => {
      const match = (await db.get('SELECT * FROM pvp_matches WHERE id = ?', [matchId]));
      if (!match || (match.challenger_user_id !== user.id && match.opponent_user_id !== user.id)) {
        throw notFound('Desafio PvP');
      }
      if (match.status !== 'pending') {
        if (action === 'accept' && match.status === 'resolved') return match; // idempotente
        throw new ApiError(409, 'pvp_closed', 'Desafio já fechado.');
      }
      if (action === 'decline') {
        if (match.opponent_user_id !== user.id) throw new ApiError(403, 'not_opponent', 'Só o desafiado recusa.');
        (await db.run("UPDATE pvp_matches SET status = 'declined', updated_at = ? WHERE id = ?", [nowIso(), match.id]));
        (await notify(match.challenger_user_id, match.challenger_character_id, 'pvp_declined',
          'Desafio PvP recusado.', { match_id: match.id }));
      } else if (action === 'cancel') {
        if (match.challenger_user_id !== user.id) throw new ApiError(403, 'not_challenger', 'Só quem desafiou cancela.');
        (await db.run("UPDATE pvp_matches SET status = 'cancelled', updated_at = ? WHERE id = ?", [nowIso(), match.id]));
      } else if (action === 'accept') {
        if (match.opponent_user_id !== user.id) throw new ApiError(403, 'not_opponent', 'Só o desafiado aceita.');
        const teamA = (await teamForPvp(match.challenger_character_id));
        const teamB = (await teamForPvp(match.opponent_character_id));
        if (teamA.length === 0 || teamB.length === 0) {
          throw new ApiError(422, 'empty_team', 'Um dos lados ficou sem Typemon.');
        }
        const seed = security.newId();
        const { winnerSide, log } = simulatePvp(teamA, teamB, seed);
        const winnerChar = winnerSide === 'challenger'
          ? match.challenger_character_id : match.opponent_character_id;
        const loserChar = winnerSide === 'challenger'
          ? match.opponent_character_id : match.challenger_character_id;
        // Anti-farm de rating: máximo 3 jogos com rating/dia entre o mesmo par.
        const dayStart = `${nowIso().slice(0, 10)}T00:00:00.000Z`;
        const pairToday = (await db.get(`SELECT COUNT(*) AS n FROM pvp_matches
          WHERE status = 'resolved' AND resolved_at >= ?
            AND ((challenger_character_id = ? AND opponent_character_id = ?)
              OR (challenger_character_id = ? AND opponent_character_id = ?))`,
        [dayStart, match.challenger_character_id, match.opponent_character_id,
          match.opponent_character_id, match.challenger_character_id])).n;
        const ratingDelta = pairToday >= 3 ? 0 : 16;
        (await db.run(`UPDATE pvp_matches SET status = 'resolved', winner_character_id = ?,
          seed = ?, log_json = ?, resolved_at = ?, updated_at = ? WHERE id = ?`,
        [winnerChar, seed, JSON.stringify(log), nowIso(), nowIso(), match.id]));
        for (const [charId, delta, win] of [[winnerChar, ratingDelta, 1], [loserChar, -ratingDelta, 0]]) {
          (await db.run(`INSERT INTO pvp_ratings (character_id, rating, wins, losses, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (character_id) DO UPDATE SET
              rating = MAX(100, pvp_ratings.rating + ?),
              wins = pvp_ratings.wins + ?, losses = pvp_ratings.losses + ?,
              updated_at = excluded.updated_at`,
          [charId, 1000 + delta, win, 1 - win, nowIso(), delta, win, 1 - win]));
        }
        (await notify(match.challenger_user_id, match.challenger_character_id, 'pvp_resolved',
          winnerSide === 'challenger' ? 'Venceu o PvP amigável!' : 'PvP amigável terminado: derrota.',
          { match_id: match.id, rating_delta: ratingDelta }));
        (await notify(match.opponent_user_id, match.opponent_character_id, 'pvp_resolved',
          winnerSide === 'opponent' ? 'Venceu o PvP amigável!' : 'PvP amigável terminado: derrota.',
          { match_id: match.id, rating_delta: ratingDelta }));
        (await audit('system', user.id, 'pvp.resolve', 'pvp_match', match.id,
          { winner_character_id: winnerChar, rating_delta: ratingDelta }, ip));
      }
      (await audit('user', user.id, `pvp.${action}`, 'pvp_match', match.id, {}, ip));
      return (await db.get('SELECT * FROM pvp_matches WHERE id = ?', [match.id]));
    }));
    return { status: 200, body: { match: (await publicPvp(result, user.id)) } };
  }

  // ----- resumo online + admin 0.21 -----
  async function handleMeOnline(req, ip) {
    const { user } = (await authenticate(req));
    (await expireTrades(ip)); (await expirePvp(ip)); (await expireMarketListings(ip));
    const unread = (await db.get(
      'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [user.id])).n;
    const pendingTrades = (await db.get(`SELECT COUNT(*) AS n FROM trades
      WHERE status IN ('proposed','accepted') AND (initiator_user_id = ? OR target_user_id = ?)`,
    [user.id, user.id])).n;
    const pendingPvp = (await db.get(`SELECT COUNT(*) AS n FROM pvp_matches
      WHERE status = 'pending' AND opponent_user_id = ?`, [user.id])).n;
    const cutoff = new Date(Date.now() - limitOf('presenceTtlSeconds', 90) * 1000).toISOString();
    const online = (await db.get('SELECT COUNT(*) AS n FROM presence WHERE last_seen_at > ?', [cutoff])).n;
    return {
      status: 200,
      body: {
        server_id: 'galatico', server_name: config.serverName, online,
        unread_notifications: unread, pending_trades: pendingTrades,
        pending_pvp_challenges: pendingPvp, payments_enabled: false,
      },
    };
  }

  async function handleAdminChat(req, action, body, ip, targetId, actorOverride) {
    const actor = actorOverride || await requireAdmin(req,
      action === 'treasury' ? 'metrics.read' : 'players.moderate', ip);
    requireObject(body || {});
    if (action === 'reports') {
      const rows = (await db.all(`SELECT r.*, m.body AS message_body, m.user_id AS author_user_id
        FROM chat_reports r JOIN chat_messages m ON m.id = r.message_id
        WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 100`, []));
      return {
        status: 200,
        body: {
          reports: rows.map((r) => ({
            id: r.id, message_id: r.message_id, message_body: r.message_body,
            author_user_id: r.author_user_id, reporter_user_id: r.reporter_user_id,
            reason: r.reason, created_at: r.created_at,
          })),
        },
      };
    }
    if (action === 'delete-message') {
      const updated = (await db.run(
        "UPDATE chat_messages SET status = 'deleted' WHERE id = ?", [targetId]));
      if (updated.changes === 0) throw notFound('Mensagem');
      (await db.run("UPDATE chat_reports SET status = 'resolved' WHERE message_id = ?", [targetId]));
      await gmAudit(actor, 'admin.chat_delete', 'chat_message', targetId,
        { reason: String(body.reason || '').slice(0, 500) }, ip);
      return { status: 200, body: { ok: true } };
    }
    if (action === 'mute' || action === 'unmute') {
      const target = (await db.get('SELECT id FROM users WHERE id = ?', [targetId]));
      if (!target) throw notFound('Usuário');
      if (action === 'mute') {
        const hours = Number.isInteger(body.hours) ? Math.max(1, Math.min(24 * 30, body.hours)) : 24;
        (await db.run(`INSERT INTO chat_mutes (user_id, reason, expires_at, created_at, created_by)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (user_id) DO UPDATE SET reason = excluded.reason,
            expires_at = excluded.expires_at, created_at = excluded.created_at`,
        [targetId, String(body.reason || '').slice(0, 200),
          new Date(Date.now() + hours * 3600 * 1000).toISOString(), nowIso(), actor.name]));
      } else {
        (await db.run('DELETE FROM chat_mutes WHERE user_id = ?', [targetId]));
      }
      await gmAudit(actor, `admin.chat_${action}`, 'user', targetId,
        { reason: String(body.reason || '').slice(0, 500),
          after: { muted: action === 'mute' } }, ip);
      return { status: 200, body: { ok: true, muted: action === 'mute' } };
    }
    if (action === 'verify-typemon') {
      const updated = (await db.run(
        "UPDATE typemon_instances SET verified = 1, origin = 'admin_verified', updated_at = ? WHERE id = ?",
        [nowIso(), targetId]));
      if (updated.changes === 0) throw notFound('Typemon');
      await gmAudit(actor, 'admin.typemon_verify', 'typemon', targetId,
        { reason: String(body.reason || '').slice(0, 500),
          after: { verified: true } }, ip);
      return { status: 200, body: { ok: true, verified: true } };
    }
    if (action === 'treasury') {
      const rows = (await db.all(`SELECT reason, currency, COALESCE(SUM(amount),0) AS total, COUNT(*) AS n
        FROM treasury_ledger GROUP BY reason, currency ORDER BY reason`, []));
      return { status: 200, body: { treasury: rows, payments_enabled: false } };
    }
    throw notFound('Rota admin');
  }


  // ----- privacidade/RGPD 0.22: exportar e apagar a conta -----
  // Exportação = portabilidade (sem password_hash nem hashes de sessão).
  // Apagamento = anonimização irreversível dos dados pessoais + remoção
  // de presença/chat/notificações/sessões e do save_state; registos de
  // economia/auditoria ficam pseudonimizados (integridade do beta),
  // sem nome/e-mail. Bloqueia com economia ativa em aberto.
  async function handleDataExport(req, ip) {
    const { user } = (await authenticate(req));
    const characters = await db.all(
      'SELECT * FROM characters WHERE user_id = ? ORDER BY created_at', [user.id]);
    const charIds = characters.map((c) => c.id);
    const placeholders = charIds.map(() => '?').join(',') || "''";
    const typemons = charIds.length ? await db.all(`SELECT * FROM typemon_instances
      WHERE character_id IN (${placeholders}) ORDER BY created_at`, charIds) : [];
    const inventory = charIds.length ? await db.all(
      `SELECT character_id, item_id, quantity, updated_at FROM inventory
       WHERE character_id IN (${placeholders}) ORDER BY item_id`, charIds) : [];
    const wallet = charIds.length ? await db.all(
      `SELECT character_id, currency, amount, balance_after, reason, created_at
       FROM wallet_ledger WHERE character_id IN (${placeholders})
       ORDER BY created_at DESC LIMIT 1000`, charIds) : [];
    const rewards = await db.all(
      'SELECT * FROM rewards WHERE user_id = ? ORDER BY created_at DESC', [user.id]);
    const rewardClaims = await db.all(
      `SELECT claim_type, cycle, day_number, milestone, claim_date,
         rewards_json, created_at FROM reward_claims
       WHERE user_id = ? ORDER BY created_at`, [user.id]);
    const notifications = await db.all(
      `SELECT type, message, created_at, read_at FROM notifications
       WHERE user_id = ? ORDER BY created_at DESC LIMIT 500`, [user.id]);
    const chat = await db.all(
      `SELECT body, status, created_at FROM chat_messages
       WHERE user_id = ? ORDER BY created_at DESC LIMIT 500`, [user.id]);
    const grants = await db.all(
      `SELECT product_id, source, resulting_expires_at, founder_serial, created_at
       FROM entitlement_grants WHERE user_id = ? ORDER BY created_at`, [user.id]);
    // 0.32.0 comunidade online: clã, chat de clã e ranked do próprio.
    const clanMemberships = charIds.length ? await db.all(
      `SELECT m.character_id, m.role, m.joined_at, c.name AS clan_name,
         c.emblem AS clan_emblem
       FROM clan_members m JOIN clans c ON c.id = m.clan_id
       WHERE m.character_id IN (${placeholders})`, charIds) : [];
    const clanChat = await db.all(
      `SELECT body, status, created_at FROM clan_messages
       WHERE user_id = ? ORDER BY created_at DESC LIMIT 500`, [user.id]);
    const ranked = charIds.length ? await db.all(
      `SELECT r.character_id, r.rating, r.wins, r.losses,
         COALESCE(v.visible, 0) AS leaderboard_visible
       FROM pvp_ratings r
       LEFT JOIN ranked_visibility v ON v.character_id = r.character_id
       WHERE r.character_id IN (${placeholders})`, charIds) : [];
    // 0.33.0 GM: tickets do próprio + histórico de moderação sobre si
    // (sem IP do admin nem dados de outros jogadores).
    const supportTickets = await db.all(
      'SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at', [user.id]);
    const supportMessages = supportTickets.length ? await db.all(
      `SELECT ticket_id, author_type, author_name, body, created_at
       FROM support_ticket_messages
       WHERE ticket_id IN (${supportTickets.map(() => '?').join(',')})
       ORDER BY created_at`, supportTickets.map((t) => t.id)) : [];
    const moderation = await db.all(
      `SELECT seq, actor_name, actor_role, action, reason, created_at
       FROM gm_audit_log WHERE target_id = ? ORDER BY seq`, [user.id]);
    const userBans = await db.all(
      `SELECT reason, created_by, created_at, expires_at, revoked_at
       FROM bans WHERE user_id = ? ORDER BY created_at`, [user.id]);
    const userFlags = await db.all(
      `SELECT flag_type, severity, created_by, created_at, resolved_at
       FROM flags WHERE user_id = ? ORDER BY created_at`, [user.id]);
    // 0.35.0 ordens/consentimentos/reversões sandbox/mock do próprio
    // (sem dados de cartão/Pix: não existem; dinheiro real desligado).
    const paymentOrders = await db.all(
      `SELECT id, product_id, kind, method, amount_cents, currency,
         status, provider, created_at, paid_at, credited_at
       FROM payment_orders WHERE user_id = ? ORDER BY created_at`,
      [user.id]);
    const paymentConsents = await db.all(
      `SELECT order_id, age_18_or_guardian, terms_version,
         refund_policy_version, privacy_version, accepted_at
       FROM payment_consents WHERE user_id = ? ORDER BY accepted_at`,
      [user.id]);
    const paymentReversals = await db.all(
      `SELECT order_id, kind, amount_cents, prismas_reversed,
         prismas_shortfall, benefits_suspended, created_at
       FROM payment_reversals WHERE user_id = ? ORDER BY created_at`,
      [user.id]);
    await audit('user', user.id, 'privacy.data_export', 'user', user.id, {}, ip);
    return {
      status: 200,
      body: {
        formato: 'typemon-online-dados-servidor-v1',
        versao: VERSION,
        exportado_em: nowIso(),
        nota: 'Sem palavra-passe, sem hashes de sessão/token, sem dados de pagamento (não há dinheiro real).',
        user: publicUser(user),
        characters: characters.map((row) => publicCharacter(row)),
        typemons: typemons.map(publicTypemon),
        inventory, wallet_ledger: wallet,
        rewards: rewards.map(publicReward),
        reward_claims: rewardClaims.map((row) => ({
          ...row, rewards: parseJsonSafe(row.rewards_json, {}),
          rewards_json: undefined,
        })),
        notifications, chat_messages: chat, entitlement_grants: grants,
        clan_memberships: clanMemberships, clan_messages: clanChat,
        ranked_online: ranked,
        support_tickets: supportTickets.map((t) => ({
          id: t.id, category: t.category, subject: t.subject, status: t.status,
          created_at: t.created_at, updated_at: t.updated_at, closed_at: t.closed_at,
          messages: supportMessages.filter((m) => m.ticket_id === t.id),
        })),
        moderation_history: moderation, bans: userBans, flags: userFlags,
        payment_orders_sandbox_mock: paymentOrders,
        payment_consents: paymentConsents,
        payment_reversals_sandbox_mock: paymentReversals,
        nota_auditoria: 'Auditoria GM de moderação pode ser retida de forma '
          + 'pseudonimizada após apagamento (integridade/anti-fraude), sem nome nem e-mail.',
      },
    };
  }

  async function handleDeleteAccount(req, body, ip) {
    const { user } = (await authenticate(req));
    requireObject(body);
    if (body.confirm !== 'APAGAR') {
      throw badRequest('confirm_required',
        'Envie confirm: "APAGAR" para apagar a conta.');
    }
    const ok = typeof body.password === 'string'
      && await security.verifyPassword(body.password, user.password_hash);
    if (!ok) throw unauthorized('invalid_credentials', 'Senha incorreta.');
    const active = (await db.get(`SELECT
      (SELECT COUNT(*) FROM market_listings WHERE seller_user_id = ? AND status = 'active')
      + (SELECT COUNT(*) FROM auctions WHERE seller_user_id = ? AND status = 'active')
      + (SELECT COUNT(*) FROM trades WHERE status IN ('proposed','accepted')
           AND (initiator_user_id = ? OR target_user_id = ?))
      + (SELECT COUNT(*) FROM pvp_matches WHERE status = 'pending'
           AND (challenger_user_id = ? OR opponent_user_id = ?)) AS n`,
    [user.id, user.id, user.id, user.id, user.id, user.id])).n;
    if (Number(active) > 0) {
      throw new ApiError(409, 'active_economy',
        'Cancele/conclua anúncios, leilões, trocas e PvP pendentes antes de apagar a conta.');
    }
    const suffix = crypto.randomBytes(6).toString('hex');
    const anonHash = await security.hashPassword(crypto.randomBytes(32).toString('hex'));
    const ownCharacters = await db.all(
      'SELECT id FROM characters WHERE user_id = ?', [user.id]);
    await db.transaction(async () => {
      // 0.32.0: sair dos clãs (liderança transfere/dissolve), apagar
      // chat de clã e visibilidade ranked antes de anonimizar.
      for (const own of ownCharacters) {
        const membership = await membershipOf(own.id);
        if (membership) await removeClanMembership(membership, ip);
      }
      // 0.33.0: tickets (texto pessoal) apagados; gm_audit_log fica
      // pseudonimizado (target_id sem nome/e-mail) por integridade.
      await db.run(`DELETE FROM support_ticket_messages WHERE ticket_id IN
        (SELECT id FROM support_tickets WHERE user_id = ?)`, [user.id]);
      await db.run('DELETE FROM support_tickets WHERE user_id = ?', [user.id]);
      await db.run('DELETE FROM clan_messages WHERE user_id = ?', [user.id]);
      await db.run('DELETE FROM ranked_visibility WHERE user_id = ?', [user.id]);
      await db.run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
      await db.run('DELETE FROM presence WHERE user_id = ?', [user.id]);
      await db.run('DELETE FROM chat_reports WHERE reporter_user_id = ?', [user.id]);
      await db.run('DELETE FROM chat_messages WHERE user_id = ?', [user.id]);
      await db.run('DELETE FROM chat_blocks WHERE blocker_user_id = ? OR blocked_user_id = ?',
        [user.id, user.id]);
      await db.run('DELETE FROM chat_mutes WHERE user_id = ?', [user.id]);
      await db.run('DELETE FROM notifications WHERE user_id = ?', [user.id]);
      await db.run(`UPDATE characters SET name = 'Treinador apagado',
        save_state_json = '{}', updated_at = ? WHERE user_id = ?`, [nowIso(), user.id]);
      await db.run(`UPDATE users SET username = ?, email = ?, password_hash = ?,
        status = 'banned', updated_at = ? /* anonimizado; CHECK antigo só aceita active/banned */, last_login_at = NULL WHERE id = ?`,
      [`apagado-${suffix}`, `apagado-${suffix}@invalid`, anonHash, nowIso(), user.id]);
      await audit('system', user.id, 'privacy.account_deleted', 'user', user.id, {}, ip);
    });
    return {
      status: 200,
      body: {
        ok: true, deleted: true,
        nota: 'Dados pessoais anonimizados e sessões/chat/presença removidos. Registos de economia/auditoria ficam pseudonimizados, sem nome nem e-mail.',
      },
    };
  }


  // 0.31.0 Beta Público Vivo + Comunidade: evento semanal determinístico
  // (espelha community_system.gd) + objetivo global real agregado das
  // contribuições de personagens reais. Envio idempotente: guarda o
  // máximo por personagem/semana com teto; reenviar nunca duplica.
  const COMMUNITY_EVENTS = [
    { id: 'festival_capturas', name: 'Festival das Capturas', metric: 'capturas', unit: 'capturas', personal_goal: 10, goal: 500, cap: 50 },
    { id: 'mutirao_vitorias', name: 'Mutirão de Vitórias', metric: 'vitorias', unit: 'vitórias', personal_goal: 15, goal: 750, cap: 60 },
    { id: 'semana_exploracao', name: 'Semana da Exploração', metric: 'batalhas', unit: 'batalhas de exploração', personal_goal: 20, goal: 1000, cap: 80 },
    { id: 'colheita_prisma', name: 'Colheita Prisma', metric: 'drops', unit: 'recompensas recolhidas', personal_goal: 8, goal: 400, cap: 40 },
  ];

  function isoWeek(now = new Date()) {
    const day = (now.getUTCDay() + 6) % 7; // segunda=0
    const thursday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day + 3));
    const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
    const week = Math.floor((thursday - yearStart) / 604800000) + 1;
    return { weekKey: thursday.getUTCFullYear() + '-W' + String(week).padStart(2, '0'),
      number: thursday.getUTCFullYear() * 53 + week };
  }

  async function communityStatus(characterId = null) {
    const { weekKey, number } = isoWeek();
    const event = COMMUNITY_EVENTS[Math.abs(number) % COMMUNITY_EVENTS.length];
    const next = COMMUNITY_EVENTS[(Math.abs(number) + 1) % COMMUNITY_EVENTS.length];
    let total = 0; let contributors = 0; let yourAmount = 0;
    try {
      const agg = await db.get(`SELECT COALESCE(SUM(amount), 0) AS total,
        COUNT(*) AS contributors FROM community_contributions
        WHERE week_key = ? AND amount > 0`, [weekKey]);
      total = Number(agg.total) || 0;
      contributors = Number(agg.contributors) || 0;
      if (characterId) {
        const mine = await db.get(`SELECT amount FROM community_contributions
          WHERE character_id = ? AND week_key = ?`, [characterId, weekKey]);
        yourAmount = mine ? Number(mine.amount) || 0 : 0;
      }
    } catch { /* tabela nova em deploy antigo: total honesto a zero */ }
    const nowDate = new Date();
    const monday = new Date(Date.UTC(nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate() - ((nowDate.getUTCDay() + 6) % 7) + 7));
    return { event_id: event.id, event_name: event.name, metric: event.metric,
      unit: event.unit, week_key: weekKey, personal_goal: event.personal_goal,
      goal: event.goal, cap_per_character: event.cap, total, contributors,
      your_amount: yourAmount, goal_reached: total >= event.goal,
      progress_pct: Math.min(100, Math.round(100 * total / Math.max(event.goal, 1))),
      remaining: Math.max(event.goal - total, 0),
      ends_at: monday.toISOString(),
      next_event_id: next.id, next_event_name: next.name,
      no_fomo: true, idempotent: true,
      note: 'Objetivo global real: soma das contribuições enviadas por personagens reais esta semana (teto por personagem, reenvio não duplica). Sem jogadores fictícios nem dinheiro real.' };
  }


  // 0.32.0 Comunidade Online Real: clãs de jogadores reais + ranked
  // online seguro. Um clã por personagem, capacidade limitada, entrada
  // aberta/fechada pelo líder, chat de clã com a mesma moderação do
  // chat global (links fora, palavrões mascarados, mute/rate limit) e
  // pontos semanais derivados das contribuições comunitárias reais dos
  // membros (sem farm novo). Ranked: leaderboard só com opt-in, rating
  // do PvP autoritativo existente (sem Prismas, anti-farm por par).
  // Nenhum jogador/clã fictício: listas vazias dizem isso.
  const CLAN_EMBLEMS = new Set(['◆', '✦', '♛', '༄', '❀', 'ϟ', '☾', '⬢']);
  const CLAN_COLORS = new Set(['prisma', 'dourado', 'verdante', 'igneo', 'violeta']);
  const CLAN_CAPACITY = 30;
  // Espelha TypemonSeason.RANKED_TIERS (cliente) — mesmos ids/limiares.
  const RANKED_TIERS = [
    { id: 'bronze', name: 'Bronze', icon: '●', min: 0 },
    { id: 'prata', name: 'Prata', icon: '◐', min: 1050 },
    { id: 'ouro', name: 'Ouro', icon: '◆', min: 1150 },
    { id: 'platina', name: 'Platina', icon: '⬢', min: 1280 },
    { id: 'diamante', name: 'Diamante', icon: '✦', min: 1420 },
    { id: 'prisma', name: 'Prisma', icon: '♛', min: 1580 },
  ];

  function rankedTier(rating) {
    let current = RANKED_TIERS[0];
    for (const tier of RANKED_TIERS) if (rating >= tier.min) current = tier;
    return current;
  }

  function validateClanText(raw, { min = 0, max, label }) {
    const text = String(raw === undefined || raw === null ? '' : raw)
      .replace(/\s+/g, ' ').trim();
    if (text.length < min || text.length > max) {
      throw badRequest('invalid_clan_text',
        `${label} deve ter ${min}–${max} caracteres.`);
    }
    if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|xyz|top)\b)/i.test(text)) {
      throw new ApiError(422, 'links_not_allowed', `Links não são permitidos em ${label}.`);
    }
    for (const word of CHAT_BANNED) {
      if (new RegExp(`\\b${word}\\b`, 'i').test(text)) {
        throw new ApiError(422, 'clan_text_blocked',
          `${label} tem uma palavra bloqueada pela moderação.`);
      }
    }
    return text;
  }

  function clanFields(body, { partial = false } = {}) {
    const out = {};
    if (!partial || body.name !== undefined) {
      out.name = validateClanText(body.name, { min: 3, max: 28, label: 'Nome do clã' });
      if (!/^[\p{L}\p{N} _.-]+$/u.test(out.name)) {
        throw badRequest('invalid_clan_name',
          'Nome do clã: letras, números, espaços, _ . - apenas.');
      }
      out.name_key = out.name.toLowerCase();
    }
    if (!partial || body.emblem !== undefined) {
      out.emblem = CLAN_EMBLEMS.has(body.emblem) ? body.emblem : '◆';
    }
    if (!partial || body.color !== undefined) {
      out.color = CLAN_COLORS.has(body.color) ? body.color : 'prisma';
    }
    if (!partial || body.motto !== undefined) {
      out.motto = validateClanText(body.motto, { min: 0, max: 60, label: 'Lema do clã' });
    }
    if (!partial || body.open_join !== undefined) {
      out.open_join = body.open_join === false ? 0 : 1;
    }
    return out;
  }

  async function clanRowWithStats(clanId) {
    const { weekKey } = isoWeek();
    return (await db.get(`SELECT c.*, lc.name AS leader_character_name,
        COUNT(m.character_id) AS member_count,
        COALESCE(SUM(cc.amount), 0) AS weekly_points
      FROM clans c
      LEFT JOIN characters lc ON lc.id = c.leader_character_id
      LEFT JOIN clan_members m ON m.clan_id = c.id
      LEFT JOIN community_contributions cc
        ON cc.character_id = m.character_id AND cc.week_key = ?
      WHERE c.id = ? GROUP BY c.id, lc.name`, [weekKey, clanId])) || null;
  }

  function publicClan(row, membership) {
    if (!row) return null;
    return {
      id: row.id, name: row.name, emblem: row.emblem, color: row.color,
      motto: row.motto || '',
      leader_character_id: row.leader_character_id,
      leader_character_name: row.leader_character_name || null,
      open_join: Number(row.open_join) === 1,
      member_count: Number(row.member_count) || 0,
      capacity: CLAN_CAPACITY,
      weekly_points: Number(row.weekly_points) || 0,
      week_key: isoWeek().weekKey,
      is_member: Boolean(membership && membership.clan_id === row.id),
      my_role: membership && membership.clan_id === row.id
        ? membership.role : null,
      created_at: row.created_at,
    };
  }

  async function membershipOf(characterId) {
    return (await db.get('SELECT * FROM clan_members WHERE character_id = ?',
      [characterId])) || null;
  }

  async function clanMembers(clanId) {
    const { weekKey } = isoWeek();
    const rows = await db.all(`SELECT m.character_id, m.role, m.joined_at,
        c.name AS character_name, u.username,
        COALESCE(cc.amount, 0) AS weekly_points
      FROM clan_members m
      JOIN characters c ON c.id = m.character_id
      JOIN users u ON u.id = m.user_id
      LEFT JOIN community_contributions cc
        ON cc.character_id = m.character_id AND cc.week_key = ?
      WHERE m.clan_id = ?
      ORDER BY CASE m.role WHEN 'leader' THEN 0 ELSE 1 END, m.joined_at ASC`,
    [weekKey, clanId]);
    return rows.map((r) => ({
      character_id: r.character_id, character_name: r.character_name,
      username: r.username, role: r.role, joined_at: r.joined_at,
      weekly_points: Number(r.weekly_points) || 0,
    }));
  }

  async function clanDetail(clanId, membership) {
    const row = await clanRowWithStats(clanId);
    if (!row) return null;
    return { ...publicClan(row, membership),
      members: await clanMembers(clanId) };
  }

  async function handleListClans(req, url) {
    const { user } = await authenticate(req);
    let membership = null;
    const cid = url.searchParams.get('character_id') || '';
    if (cid) {
      const character = await ownedCharacter(user.id, cid);
      membership = await membershipOf(character.id);
    }
    const { weekKey } = isoWeek();
    const rows = await db.all(`SELECT c.*, lc.name AS leader_character_name,
        COUNT(m.character_id) AS member_count,
        COALESCE(SUM(cc.amount), 0) AS weekly_points
      FROM clans c
      LEFT JOIN characters lc ON lc.id = c.leader_character_id
      LEFT JOIN clan_members m ON m.clan_id = c.id
      LEFT JOIN community_contributions cc
        ON cc.character_id = m.character_id AND cc.week_key = ?
      GROUP BY c.id, lc.name
      ORDER BY weekly_points DESC, member_count DESC, c.created_at ASC
      LIMIT 50`, [weekKey]);
    return { status: 200, body: {
      clans: rows.map((r) => publicClan(r, membership)),
      my_clan: membership
        ? await clanDetail(membership.clan_id, membership) : null,
      capacity: CLAN_CAPACITY, week_key: weekKey,
      note: 'Clãs reais de jogadores do Galático; pontos da semana vêm das contribuições comunitárias dos membros. Sem clãs fictícios.',
    } };
  }

  async function handleMyClan(req, url) {
    const { user } = await authenticate(req);
    const character = await ownedCharacter(user.id,
      url.searchParams.get('character_id') || '');
    const membership = await membershipOf(character.id);
    return { status: 200, body: {
      clan: membership
        ? await clanDetail(membership.clan_id, membership) : null,
    } };
  }

  async function handleCreateClan(req, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body);
    const character = await ownedCharacter(user.id, body.character_id || '');
    const fields = clanFields(body);
    rateLimiter.check(`clan-create:${user.id}`, { max: 5, windowMs: 24 * 60 * 60 * 1000 });
    const clanId = await db.transaction(async () => {
      if (await membershipOf(character.id)) {
        throw new ApiError(409, 'already_in_clan',
          'Este personagem já está num clã. Sai primeiro para fundar outro.');
      }
      const taken = await db.get('SELECT id FROM clans WHERE name_key = ?',
        [fields.name_key]);
      if (taken) {
        throw new ApiError(409, 'clan_name_taken',
          'Já existe um clã com esse nome no Galático.');
      }
      const id = security.newId();
      await db.run(`INSERT INTO clans
        (id, name, name_key, emblem, color, motto, leader_character_id,
         open_join, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, fields.name, fields.name_key, fields.emblem, fields.color,
        fields.motto, character.id, fields.open_join, nowIso(), nowIso()]);
      await db.run(`INSERT INTO clan_members
        (character_id, clan_id, user_id, role, joined_at)
        VALUES (?, ?, ?, 'leader', ?)`,
      [character.id, id, user.id, nowIso()]);
      await audit('user', user.id, 'clan.create', 'clan', id,
        { name: fields.name }, ip);
      return id;
    });
    const membership = await membershipOf(character.id);
    return { status: 201, body: { clan: await clanDetail(clanId, membership) } };
  }

  async function handleJoinClan(req, clanId, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body);
    const character = await ownedCharacter(user.id, body.character_id || '');
    rateLimiter.check(`clan-join:${user.id}`, { max: 20, windowMs: 60 * 60 * 1000 });
    const result = await db.transaction(async () => {
      const clan = await db.get('SELECT * FROM clans WHERE id = ?', [clanId]);
      if (!clan) throw notFound('Clã');
      const existing = await membershipOf(character.id);
      if (existing && existing.clan_id === clanId) {
        return { clan, duplicate: true };
      }
      if (existing) {
        throw new ApiError(409, 'already_in_clan',
          'Este personagem já está noutro clã. Sai primeiro.');
      }
      if (Number(clan.open_join) !== 1) {
        throw new ApiError(403, 'clan_closed',
          'Este clã está fechado a entradas novas (decisão do líder).');
      }
      const count = Number((await db.get(
        'SELECT COUNT(*) AS n FROM clan_members WHERE clan_id = ?',
        [clanId])).n) || 0;
      if (count >= CLAN_CAPACITY) {
        throw new ApiError(409, 'clan_full',
          `Clã cheio (${CLAN_CAPACITY} membros). Escolhe outro ou funda o teu.`);
      }
      await db.run(`INSERT INTO clan_members
        (character_id, clan_id, user_id, role, joined_at)
        VALUES (?, ?, ?, 'member', ?)`,
      [character.id, clanId, user.id, nowIso()]);
      if (clan.leader_character_id) {
        const leader = await db.get(
          'SELECT user_id FROM clan_members WHERE character_id = ?',
          [clan.leader_character_id]);
        if (leader) {
          await notify(leader.user_id, clan.leader_character_id, 'clan_join',
            `${character.name} entrou no clã «${clan.name}».`,
            { clan_id: clanId });
        }
      }
      await audit('user', user.id, 'clan.join', 'clan', clanId, {}, ip);
      return { clan, duplicate: false };
    });
    const membership = await membershipOf(character.id);
    return { status: result.duplicate ? 200 : 201, body: {
      clan: await clanDetail(clanId, membership),
      duplicate: result.duplicate } };
  }

  // Saída partilhada (leave + apagar conta): líder transfere para o
  // membro mais antigo; último membro dissolve o clã. Deve correr
  // dentro de transação quando chamado do apagamento de conta.
  async function removeClanMembership(membership, ip) {
    const clan = await db.get('SELECT * FROM clans WHERE id = ?',
      [membership.clan_id]);
    await db.run('DELETE FROM clan_members WHERE character_id = ?',
      [membership.character_id]);
    if (!clan) return { dissolved: false, new_leader: null };
    const remaining = await db.all(`SELECT * FROM clan_members
      WHERE clan_id = ? ORDER BY joined_at ASC`, [clan.id]);
    if (remaining.length === 0) {
      await db.run('DELETE FROM clans WHERE id = ?', [clan.id]);
      return { dissolved: true, new_leader: null, clan_name: clan.name };
    }
    let newLeader = null;
    if (membership.role === 'leader'
        || clan.leader_character_id === membership.character_id) {
      newLeader = remaining[0];
      await db.run("UPDATE clan_members SET role = 'leader' WHERE character_id = ?",
        [newLeader.character_id]);
      await db.run(`UPDATE clans SET leader_character_id = ?, updated_at = ?
        WHERE id = ?`, [newLeader.character_id, nowIso(), clan.id]);
      await notify(newLeader.user_id, newLeader.character_id, 'clan_leader',
        `És agora líder do clã «${clan.name}» (liderança transferida).`,
        { clan_id: clan.id });
    }
    return { dissolved: false, new_leader: newLeader, clan_name: clan.name };
  }

  async function handleLeaveClan(req, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body);
    const character = await ownedCharacter(user.id, body.character_id || '');
    const result = await db.transaction(async () => {
      const membership = await membershipOf(character.id);
      if (!membership) {
        throw new ApiError(409, 'not_in_clan', 'Este personagem não está num clã.');
      }
      const out = await removeClanMembership(membership, ip);
      await audit('user', user.id, 'clan.leave', 'clan',
        membership.clan_id, { dissolved: out.dissolved }, ip);
      return out;
    });
    return { status: 200, body: { ok: true, clan: null,
      dissolved: result.dissolved,
      message: result.dissolved
        ? 'Saíste e o clã foi dissolvido (eras o último membro).'
        : 'Saíste do clã. Podes entrar noutro ou fundar o teu.' } };
  }

  async function requireClanLeader(user, clanId, characterId) {
    const character = await ownedCharacter(user.id, characterId || '');
    const membership = await membershipOf(character.id);
    if (!membership || membership.clan_id !== clanId
        || membership.role !== 'leader') {
      throw new ApiError(403, 'not_clan_leader',
        'Só o líder do clã pode fazer isto.');
    }
    const clan = await db.get('SELECT * FROM clans WHERE id = ?', [clanId]);
    if (!clan) throw notFound('Clã');
    return { character, membership, clan };
  }

  async function handleUpdateClan(req, clanId, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body);
    const { membership } = await requireClanLeader(user, clanId,
      body.character_id);
    const fields = clanFields(body, { partial: true });
    delete fields.name; delete fields.name_key; // nome é identidade fixa
    const sets = []; const params = [];
    for (const key of ['emblem', 'color', 'motto', 'open_join']) {
      if (fields[key] !== undefined) { sets.push(`${key} = ?`); params.push(fields[key]); }
    }
    if (sets.length) {
      sets.push('updated_at = ?'); params.push(nowIso(), clanId);
      await db.run(`UPDATE clans SET ${sets.join(', ')} WHERE id = ?`, params);
      await audit('user', user.id, 'clan.update', 'clan', clanId,
        { fields: Object.keys(fields) }, ip);
    }
    return { status: 200, body: { clan: await clanDetail(clanId, membership) } };
  }

  async function handleClanMemberAction(req, clanId, action, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body);
    const { character, clan } = await requireClanLeader(user, clanId,
      body.character_id);
    const targetId = String(body.target_character_id || '');
    if (targetId === character.id) {
      throw badRequest('own_clan_action',
        action === 'kick' ? 'Não te podes expulsar a ti próprio (usa Sair).'
          : 'Já és o líder do clã.');
    }
    const target = await db.get(`SELECT * FROM clan_members
      WHERE character_id = ? AND clan_id = ?`, [targetId, clanId]);
    if (!target) throw notFound('Membro do clã');
    await db.transaction(async () => {
      if (action === 'kick') {
        await db.run('DELETE FROM clan_members WHERE character_id = ?',
          [targetId]);
        await notify(target.user_id, targetId, 'clan_kick',
          `Foste removido do clã «${clan.name}» pelo líder. Podes entrar noutro clã.`,
          { clan_id: clanId });
      } else { // transfer
        await db.run("UPDATE clan_members SET role = 'member' WHERE character_id = ?",
          [character.id]);
        await db.run("UPDATE clan_members SET role = 'leader' WHERE character_id = ?",
          [targetId]);
        await db.run(`UPDATE clans SET leader_character_id = ?, updated_at = ?
          WHERE id = ?`, [targetId, nowIso(), clanId]);
        await notify(target.user_id, targetId, 'clan_leader',
          `És agora líder do clã «${clan.name}».`, { clan_id: clanId });
      }
      await audit('user', user.id, `clan.${action}`, 'clan', clanId,
        { target_character_id: targetId }, ip);
    });
    const membership = await membershipOf(character.id);
    return { status: 200, body: { clan: await clanDetail(clanId, membership) } };
  }

  async function requireClanMember(user, clanId, characterId) {
    const character = await ownedCharacter(user.id, characterId || '');
    const membership = await membershipOf(character.id);
    if (!membership || membership.clan_id !== clanId) {
      throw new ApiError(403, 'not_clan_member',
        'O chat do clã é só para membros.');
    }
    return { character, membership };
  }

  async function handleClanMessages(req, clanId, url) {
    const { user } = await authenticate(req);
    await requireClanMember(user, clanId,
      url.searchParams.get('character_id') || '');
    const limit = Math.min(100, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    const rows = (await db.all(`SELECT m.*, c.name AS character_name, u.username
      FROM clan_messages m
      JOIN characters c ON c.id = m.character_id
      JOIN users u ON u.id = m.user_id
      WHERE m.clan_id = ? AND m.status = 'visible'
      ORDER BY m.created_at DESC, m.id DESC LIMIT ?`, [clanId, limit])).reverse();
    const blocked = new Set((await db.all(
      'SELECT blocked_user_id FROM chat_blocks WHERE blocker_user_id = ?',
      [user.id])).map((r) => r.blocked_user_id));
    return { status: 200, body: { messages: rows
      .filter((r) => !blocked.has(r.user_id)).map((r) => ({
        id: r.id, body: r.body, character_id: r.character_id,
        character_name: r.character_name, username: r.username,
        is_me: r.user_id === user.id, created_at: r.created_at,
      })) } };
  }

  async function handleClanMessageSend(req, clanId, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body);
    const { character } = await requireClanMember(user, clanId,
      body.character_id);
    rateLimiter.check(`clan-chat:${user.id}`, { max: 12, windowMs: 60 * 1000 });
    const mute = await db.get('SELECT * FROM chat_mutes WHERE user_id = ?',
      [user.id]);
    if (mute && (!mute.expires_at || mute.expires_at > nowIso())) {
      throw new ApiError(403, 'chat_muted', 'Chat silenciado pela moderação.');
    }
    const text = moderateChatText(body.body);
    const last = await db.get(`SELECT body, created_at FROM clan_messages
      WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`, [user.id]);
    if (last && last.body === text
        && Date.now() - Date.parse(last.created_at) < 30000) {
      throw new ApiError(429, 'duplicate_message',
        'Não repita a mesma mensagem tão rápido.');
    }
    const row = { id: security.newId(), created_at: nowIso() };
    await db.run(`INSERT INTO clan_messages
      (id, clan_id, user_id, character_id, body, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'visible', ?)`,
    [row.id, clanId, user.id, character.id, text, row.created_at]);
    await audit('user', user.id, 'clan.chat_send', 'clan', clanId, {}, ip);
    return { status: 201, body: { message: {
      id: row.id, body: text, character_id: character.id,
      character_name: character.name, username: user.username,
      is_me: true, created_at: row.created_at } } };
  }

  async function rankedOf(characterId) {
    const r = await db.get('SELECT * FROM pvp_ratings WHERE character_id = ?',
      [characterId]);
    const v = await db.get(
      'SELECT visible FROM ranked_visibility WHERE character_id = ?',
      [characterId]);
    const rating = r ? Number(r.rating) : 1000;
    return { rating, wins: r ? Number(r.wins) : 0,
      losses: r ? Number(r.losses) : 0,
      visible: Boolean(v && Number(v.visible) === 1),
      tier: rankedTier(rating) };
  }

  async function handleRankedLeaderboard(req, url) {
    const { user } = await authenticate(req);
    let me = null;
    const cid = url.searchParams.get('character_id') || '';
    if (cid) {
      const character = await ownedCharacter(user.id, cid);
      me = await rankedOf(character.id);
      me.character_id = character.id;
      me.character_name = character.name;
      me.position = null;
      if (me.visible && me.wins + me.losses > 0) {
        const above = Number((await db.get(`SELECT COUNT(*) AS n
          FROM pvp_ratings r
          JOIN ranked_visibility v ON v.character_id = r.character_id
          WHERE v.visible = 1 AND (r.wins + r.losses) > 0
            AND (r.rating > ? OR (r.rating = ? AND r.wins > ?))`,
        [me.rating, me.rating, me.wins])).n) || 0;
        me.position = above + 1;
      }
    }
    const rows = await db.all(`SELECT r.character_id, r.rating, r.wins,
        r.losses, c.name AS character_name, u.username,
        m.clan_id, cl.name AS clan_name, cl.emblem AS clan_emblem
      FROM pvp_ratings r
      JOIN ranked_visibility v ON v.character_id = r.character_id
        AND v.visible = 1
      JOIN characters c ON c.id = r.character_id
      JOIN users u ON u.id = c.user_id
      LEFT JOIN clan_members m ON m.character_id = r.character_id
      LEFT JOIN clans cl ON cl.id = m.clan_id
      WHERE (r.wins + r.losses) > 0
      ORDER BY r.rating DESC, r.wins DESC, r.updated_at ASC LIMIT 50`);
    return { status: 200, body: {
      entries: rows.map((r, i) => ({
        position: i + 1, character_id: r.character_id,
        character_name: r.character_name, username: r.username,
        rating: Number(r.rating), wins: Number(r.wins),
        losses: Number(r.losses), tier: rankedTier(Number(r.rating)),
        clan_name: r.clan_name || null, clan_emblem: r.clan_emblem || null,
        is_me: Boolean(me && me.character_id === r.character_id),
      })),
      me,
      note: 'Ranked online seguro: só jogadores reais que aceitaram aparecer (opt-in), rating do PvP autoritativo sem Prismas em jogo e anti-farm de 3 jogos com rating/dia por par. Sem jogadores fictícios.',
    } };
  }

  async function handleRankedVisibility(req, body, ip) {
    const { user } = await authenticate(req);
    requireObject(body);
    const character = await ownedCharacter(user.id, body.character_id || '');
    if (typeof body.visible !== 'boolean') {
      throw badRequest('invalid_visibility', 'visible deve ser true/false.');
    }
    await db.run(`INSERT INTO ranked_visibility
      (character_id, user_id, visible, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (character_id) DO UPDATE SET
        visible = excluded.visible, updated_at = excluded.updated_at`,
    [character.id, user.id, body.visible ? 1 : 0, nowIso()]);
    await audit('user', user.id, 'ranked.visibility', 'character',
      character.id, { visible: body.visible }, ip);
    return { status: 200, body: { ranked: await rankedOf(character.id) } };
  }

  // ----- 0.33.0 GM/Concierge: auth, dashboard, jogadores, recompensas,
  // supremos, leilão/market, entitlements, anúncios, tickets, auditoria,
  // admins. Dinheiro real DESLIGADO em tudo (payments_enabled=false). -----

  async function createAdminSession(actor, ip, userAgent) {
    const token = security.generateToken();
    const createdAt = nowIso();
    const expiresAt = new Date(
      Date.now() + (config.adminSessionTtlSeconds || 8 * 3600) * 1000).toISOString();
    await db.run(`INSERT INTO admin_sessions
      (id, admin_user_id, username, role, token_hash, created_at, expires_at,
       last_seen_at, ip, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [security.newId(), actor.id || null, actor.name, actor.role,
      security.hashToken(token), createdAt, expiresAt, createdAt, ip || null,
      userAgent ? String(userAgent).slice(0, 200) : null]);
    return { token, expires_at: expiresAt };
  }

  async function handleAdminLogin(req, body, ip) {
    requireObject(body);
    rateLimiter.check(`admin-login:${ip}`,
      (config.rateLimits && config.rateLimits.adminLogin)
      || { max: 10, windowMs: 15 * 60 * 1000 });
    let actor = null;
    if (typeof body.admin_token === 'string' && body.admin_token) {
      if (!config.adminToken) {
        throw new ApiError(503, 'admin_disabled',
          'Bootstrap desativado (TYPEMON_ADMIN_TOKEN não definido).');
      }
      if (!security.secretEquals(body.admin_token, config.adminToken)) {
        await audit('system', null, 'admin.login_failed', 'admin', 'bootstrap', {}, ip);
        throw unauthorized('invalid_admin_token', 'Token de administração inválido.');
      }
      actor = { id: null, name: 'owner-bootstrap', role: 'owner', bootstrap: true };
    } else {
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!username || !password) {
        throw badRequest('invalid_admin_login', 'Informe utilizador+senha admin ou admin_token.');
      }
      rateLimiter.check(`admin-login-user:${username.toLowerCase()}:${ip}`,
        { max: 10, windowMs: 15 * 60 * 1000 });
      const row = await db.get(
        'SELECT * FROM admin_users WHERE lower(username) = lower(?)', [username]);
      const ok = row && row.status === 'active'
        && await security.verifyPassword(password, row.password_hash);
      if (!ok) {
        if (!row) await security.verifyPassword(password, await security.dummyPasswordHash());
        await audit('system', null, 'admin.login_failed', 'admin',
          username.slice(0, 32), {}, ip);
        throw unauthorized('invalid_admin_credentials', 'Credenciais admin inválidas.');
      }
      actor = { id: row.id, name: row.username, role: row.role, bootstrap: false };
      await db.run('UPDATE admin_users SET last_login_at = ? WHERE id = ?',
        [nowIso(), row.id]);
    }
    const session = await createAdminSession(actor, ip, req.headers['user-agent']);
    await gmAudit(actor, 'admin.login', 'admin', actor.id || actor.name,
      { reason: 'login no painel GM', details: { bootstrap: Boolean(actor.bootstrap) } }, ip);
    return {
      status: 200,
      body: {
        token: session.token, expires_at: session.expires_at,
        admin: gmActorView(actor), payments_enabled: false, version: VERSION,
      },
    };
  }

  async function handleAdminLogout(req, ip) {
    const actor = await requireAdmin(req, null, ip);
    if (actor.session_id) {
      await db.run('UPDATE admin_sessions SET revoked_at = ? WHERE id = ?',
        [nowIso(), actor.session_id]);
    }
    await gmAudit(actor, 'admin.logout', 'admin', actor.id || actor.name,
      { reason: 'logout do painel GM' }, ip);
    return { status: 200, body: { ok: true } };
  }

  function publicAdminUser(row) {
    return {
      id: row.id, username: row.username, role: row.role,
      role_label: gm.ROLE_LABELS[row.role] || row.role, status: row.status,
      created_by: row.created_by, created_at: row.created_at,
      last_login_at: row.last_login_at,
      permissions: gm.permissionsFor(row.role),
    };
  }

  async function handleGmAdmins(req, method, seg, body, ip) {
    const actor = await requireAdmin(req, 'admins.manage', ip);
    if (method === 'GET' && seg.length === 4) {
      const rows = await db.all('SELECT * FROM admin_users ORDER BY created_at', []);
      return { status: 200, body: { admins: rows.map(publicAdminUser) } };
    }
    if (method === 'POST' && seg.length === 4) {
      const reason = requireReasonConfirm(body);
      const username = validateUsername(body.username);
      if (!gm.ROLES.includes(body.role)) {
        throw badRequest('invalid_role', `role deve ser um de: ${gm.ROLES.join(', ')}.`);
      }
      if (typeof body.password !== 'string' || body.password.length < 12
        || body.password.length > 128) {
        throw badRequest('invalid_password', 'Senha admin deve ter 12–128 caracteres.');
      }
      const existing = await db.get(
        'SELECT id FROM admin_users WHERE lower(username) = lower(?)', [username]);
      if (existing) throw new ApiError(409, 'admin_exists', 'Utilizador admin já existe.');
      const row = {
        id: security.newId(), username, role: body.role, status: 'active',
        created_by: actor.name, created_at: nowIso(), last_login_at: null,
      };
      const passwordHash = await security.hashPassword(body.password);
      await db.transaction(async () => {
        await db.run(`INSERT INTO admin_users
          (id, username, password_hash, role, status, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
        [row.id, username, passwordHash, body.role, actor.name, row.created_at, row.created_at]);
        await gmAudit(actor, 'admin.user_create', 'admin_user', row.id,
          { reason, after: { username, role: body.role } }, ip);
      });
      return { status: 201, body: { admin: publicAdminUser(row) } };
    }
    if (method === 'POST' && seg.length === 6) {
      const reason = requireReasonConfirm(body);
      const target = await db.get('SELECT * FROM admin_users WHERE id = ?', [seg[4]]);
      if (!target) throw notFound('Utilizador admin');
      const action = seg[5];
      if (target.id === actor.id && ['disable', 'role'].includes(action)) {
        throw new ApiError(409, 'admin_self_lockout',
          'Não podes desativar/des-promover a tua própria conta admin.');
      }
      await db.transaction(async () => {
        if (action === 'disable' || action === 'enable') {
          const status = action === 'disable' ? 'disabled' : 'active';
          await db.run('UPDATE admin_users SET status = ?, updated_at = ? WHERE id = ?',
            [status, nowIso(), target.id]);
          if (status === 'disabled') {
            await db.run(`UPDATE admin_sessions SET revoked_at = ?
              WHERE admin_user_id = ? AND revoked_at IS NULL`, [nowIso(), target.id]);
          }
          await gmAudit(actor, `admin.user_${action}`, 'admin_user', target.id,
            { reason, before: { status: target.status }, after: { status } }, ip);
        } else if (action === 'role') {
          if (!gm.ROLES.includes(body.role)) {
            throw badRequest('invalid_role', `role deve ser um de: ${gm.ROLES.join(', ')}.`);
          }
          await db.run('UPDATE admin_users SET role = ?, updated_at = ? WHERE id = ?',
            [body.role, nowIso(), target.id]);
          await gmAudit(actor, 'admin.user_role', 'admin_user', target.id,
            { reason, before: { role: target.role }, after: { role: body.role } }, ip);
        } else if (action === 'reset-password') {
          if (typeof body.password !== 'string' || body.password.length < 12
            || body.password.length > 128) {
            throw badRequest('invalid_password', 'Senha admin deve ter 12–128 caracteres.');
          }
          const passwordHash = await security.hashPassword(body.password);
          await db.run('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?',
            [passwordHash, nowIso(), target.id]);
          await db.run(`UPDATE admin_sessions SET revoked_at = ?
            WHERE admin_user_id = ? AND revoked_at IS NULL`, [nowIso(), target.id]);
          await gmAudit(actor, 'admin.user_reset_password', 'admin_user', target.id,
            { reason }, ip);
        } else {
          throw notFound('Rota admin');
        }
      });
      const fresh = await db.get('SELECT * FROM admin_users WHERE id = ?', [target.id]);
      return { status: 200, body: { admin: publicAdminUser(fresh) } };
    }
    throw notFound('Rota admin');
  }

  async function gmOnlinePlayers() {
    const cutoff = new Date(
      Date.now() - limitOf('presenceTtlSeconds', 90) * 1000).toISOString();
    const rows = await db.all(`SELECT p.character_id, p.location, p.status,
        p.activity, p.last_seen_at, c.name AS character_name, u.username, u.id AS user_id
      FROM presence p JOIN characters c ON c.id = p.character_id
      JOIN users u ON u.id = p.user_id
      WHERE p.last_seen_at > ? ORDER BY p.last_seen_at DESC LIMIT 100`, [cutoff]);
    return rows;
  }

  async function handleGmDashboard(req, ip) {
    await requireAdmin(req, 'dashboard.read', ip);
    const one = async (sql, params = []) => Number((await db.get(sql, params)).n) || 0;
    const onlinePlayers = await gmOnlinePlayers();
    const walletTotals = await db.all(`SELECT currency,
        COALESCE(SUM(amount), 0) AS total FROM wallet_ledger GROUP BY currency`, []);
    const totalOf = (currency) => {
      const row = walletTotals.find((r) => r.currency === currency);
      return row ? Number(row.total) || 0 : 0;
    };
    const community = await communityStatus();
    const metrics = {
      accounts: await one('SELECT COUNT(*) AS n FROM users'),
      characters: await one('SELECT COUNT(*) AS n FROM characters'),
      online: onlinePlayers.length,
      captures_official: await one(
        "SELECT COUNT(*) AS n FROM encounters WHERE status = 'captured'"),
      typemons_verified: await one(
        'SELECT COUNT(*) AS n FROM typemon_instances WHERE verified = 1'),
      prismas_total: totalOf('prismas'),
      moedas_total: totalOf('moedas'),
      auction_escrow: Number((await db.get(`SELECT COALESCE(SUM(escrow_amount),0) AS n
        FROM auction_bids WHERE status = 'active'`, [])).n) || 0,
      treasury_prismas: Number((await db.get(`SELECT COALESCE(SUM(amount),0) AS n
        FROM treasury_ledger WHERE currency = 'prismas'`, [])).n) || 0,
      clans: await one('SELECT COUNT(*) AS n FROM clans'),
      clan_members: await one('SELECT COUNT(*) AS n FROM clan_members'),
      community_week_total: community.total,
      community_contributors: community.contributors,
      auctions_active: await one(
        "SELECT COUNT(*) AS n FROM auctions WHERE status = 'active'"),
      market_active: await one(
        "SELECT COUNT(*) AS n FROM market_listings WHERE status = 'active'"),
      tickets_open: await one(
        "SELECT COUNT(*) AS n FROM support_tickets WHERE status = 'open'"),
      tickets_answered: await one(
        "SELECT COUNT(*) AS n FROM support_tickets WHERE status = 'answered'"),
      flags_open: await one('SELECT COUNT(*) AS n FROM flags WHERE resolved_at IS NULL'),
      chat_reports_open: await one(
        "SELECT COUNT(*) AS n FROM chat_reports WHERE status = 'open'"),
      bans_active: await one(`SELECT COUNT(*) AS n FROM bans WHERE revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > ?)`, [nowIso()]),
      mutes_active: await one(`SELECT COUNT(*) AS n FROM chat_mutes
        WHERE expires_at IS NULL OR expires_at > ?`, [nowIso()]),
      supremes_claimed: Number((await db.get(`SELECT COALESCE(SUM(claimed_count),0) AS n
        FROM supreme_registry`, [])).n) || 0,
      vip_active: await one(`SELECT COUNT(*) AS n FROM vip_entitlements
        WHERE status = 'active' AND expires_at > ?`, [nowIso()]),
      founders: await one(
        "SELECT COUNT(*) AS n FROM founder_entitlements WHERE status = 'active'"),
      announcements_active: await one(`SELECT COUNT(*) AS n FROM announcements
        WHERE enabled = 1 AND starts_at <= ? AND ends_at > ?`, [nowIso(), nowIso()]),
    };
    // Alertas anti-fraude simples (leitura; decisão é sempre humana).
    const alerts = [];
    const rich = await db.all(`SELECT w.character_id, c.name AS character_name,
        SUM(w.amount) AS balance FROM wallet_ledger w
      JOIN characters c ON c.id = w.character_id
      WHERE w.currency = 'prismas' GROUP BY w.character_id, c.name
      HAVING SUM(w.amount) > ? ORDER BY balance DESC LIMIT 10`,
    [gm.FRAUD_THRESHOLDS.anomalousPrismaBalance]);
    for (const row of rich) {
      alerts.push({
        type: 'anomalous_balance', severity: 'medium',
        character_id: row.character_id, character_name: row.character_name,
        balance: Number(row.balance),
        message: `Saldo anómalo: ${row.character_name} tem ${row.balance} Prismas `
          + `(limiar ${gm.FRAUD_THRESHOLDS.anomalousPrismaBalance}). Rever ledger antes de agir.`,
      });
    }
    const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const rewards24h = await db.get(`SELECT COUNT(*) AS n,
        COALESCE(SUM(CASE WHEN currency = 'prismas' THEN amount ELSE 0 END),0) AS prismas
      FROM rewards WHERE created_at > ? AND created_by <> 'system'`, [since24h]);
    if (Number(rewards24h.n) > gm.FRAUD_THRESHOLDS.rewardsLast24hCount
      || Number(rewards24h.prismas) > gm.FRAUD_THRESHOLDS.rewardsLast24hPrismas) {
      alerts.push({
        type: 'many_rewards', severity: 'medium',
        count: Number(rewards24h.n), prismas: Number(rewards24h.prismas),
        message: `Muitas recompensas GM em 24h: ${rewards24h.n} registos, `
          + `${rewards24h.prismas} Prismas. Confirmar na auditoria.`,
      });
    }
    const highFlags = await one(`SELECT COUNT(*) AS n FROM flags
      WHERE resolved_at IS NULL AND severity = 'high'`);
    if (highFlags > 0) {
      alerts.push({
        type: 'high_flags', severity: 'high', count: highFlags,
        message: `${highFlags} flag(s) de severidade alta por rever.`,
      });
    }
    const openFlags = await db.all(`SELECT id, user_id, character_id, flag_type,
        severity, created_by, created_at FROM flags
      WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 50`, []);
    const openReports = await db.all(`SELECT r.id, r.message_id, r.reason,
        r.created_at, m.body AS message_body, m.user_id AS author_user_id
      FROM chat_reports r JOIN chat_messages m ON m.id = r.message_id
      WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 50`, []);
    return {
      status: 200,
      body: {
        version: VERSION, payments_enabled: false,
        server_id: 'galatico', server_name: config.serverName,
        metrics, alerts, online_players: onlinePlayers,
        // Moeda real oficial (decisão Renan 19:43 WET): Real brasileiro.
        // Preços só de referência; checkout continua DESLIGADO.
        currency: { code: 'BRL', symbol: 'R$', payments_enabled: false,
          reference_products: entitlements.publicCatalog().products,
          note: 'Preços oficiais em R$ (BRL): VIP R$ 10/7 dias, '
            + 'R$ 30/30 dias, Fundador R$ 100. EUR só conversão informativa. '
            + 'Sem checkout/Pix ativo até regularização + provedor oficial.' },
        open_flags: openFlags, open_chat_reports: openReports,
        community_event: community,
        note: 'Métricas reais do backend; nenhum jogador inventado. '
          + 'Prismas virtuais; pagamentos reais desligados.',
      },
    };
  }

  async function gmPlayerSummary(userRow, onlineIds) {
    const characters = await db.all(
      'SELECT id, name, server_id, created_at FROM characters WHERE user_id = ? ORDER BY created_at',
      [userRow.id]);
    const ban = await activeBan(userRow.id);
    const mute = await db.get(`SELECT * FROM chat_mutes WHERE user_id = ?
      AND (expires_at IS NULL OR expires_at > ?)`, [userRow.id, nowIso()]);
    const flagsOpen = Number((await db.get(`SELECT COUNT(*) AS n FROM flags
      WHERE user_id = ? AND resolved_at IS NULL`, [userRow.id])).n) || 0;
    return {
      ...publicUser(userRow),
      banned: Boolean(ban), ban_expires_at: ban ? ban.expires_at : null,
      muted: Boolean(mute), mute_expires_at: mute ? mute.expires_at : null,
      online: onlineIds.has(userRow.id),
      flags_open: flagsOpen,
      characters: characters.map((c) => ({
        id: c.id, name: c.name, server_id: c.server_id, created_at: c.created_at,
      })),
    };
  }

  async function handleGmPlayers(req, url, ip) {
    await requireAdmin(req, 'players.read', ip);
    const search = (url.searchParams.get('search') || '').trim().slice(0, 80);
    const limit = Math.min(100, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    let rows;
    if (search) {
      const like = `%${search}%`;
      rows = await db.all(`SELECT DISTINCT u.* FROM users u
        LEFT JOIN characters c ON c.user_id = u.id
        WHERE u.username LIKE ? OR u.email LIKE ? OR u.id = ?
          OR c.name LIKE ? OR c.id = ?
        ORDER BY u.created_at DESC LIMIT ?`,
      [like, like, search, like, search, limit]);
    } else {
      rows = await db.all(
        'SELECT * FROM users ORDER BY created_at DESC LIMIT ?', [limit]);
    }
    const onlineIds = new Set((await gmOnlinePlayers()).map((p) => p.user_id));
    const players = [];
    for (const row of rows) players.push(await gmPlayerSummary(row, onlineIds));
    return { status: 200, body: { players, search: search || null } };
  }

  async function handleGmPlayerDetail(req, userId, ip) {
    await requireAdmin(req, 'players.read', ip);
    const target = await adminTargetUser(userId);
    const onlineIds = new Set((await gmOnlinePlayers()).map((p) => p.user_id));
    const summary = await gmPlayerSummary(target, onlineIds);
    const characters = [];
    for (const c of summary.characters) {
      const typemons = Number((await db.get(
        'SELECT COUNT(*) AS n FROM typemon_instances WHERE character_id = ?',
        [c.id])).n) || 0;
      const membership = await membershipOf(c.id);
      characters.push({
        ...c,
        prismas: await walletBalance(c.id, 'prismas'),
        moedas: await walletBalance(c.id, 'moedas'),
        typemons,
        clan_name: membership ? membership.clan_name : null,
        ranked: await rankedOf(c.id),
      });
    }
    const bans = await db.all(
      'SELECT id, reason, created_by, created_at, expires_at, revoked_at FROM bans WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
      [target.id]);
    const flags = await db.all(
      'SELECT id, character_id, flag_type, severity, created_by, created_at, resolved_at, resolved_by FROM flags WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [target.id]);
    const rewards = (await db.all(
      'SELECT * FROM rewards WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [target.id])).map(publicReward);
    const supremes = await db.all(`SELECT s.id, s.variant_key, s.species_id,
        s.serial, s.status, s.owner_character_id,
        COALESCE(g.state, 'owned') AS gm_state
      FROM supreme_instances s
      LEFT JOIN gm_supreme_state g ON g.instance_id = s.id
      WHERE s.owner_user_id = ? ORDER BY s.created_at DESC LIMIT 50`, [target.id]);
    const tickets = await db.all(`SELECT id, category, subject, status,
        created_at, updated_at FROM support_tickets WHERE user_id = ?
      ORDER BY updated_at DESC LIMIT 20`, [target.id]);
    const history = await db.all(`SELECT seq, actor_name, actor_role, action,
        target_type, target_id, reason, created_at FROM gm_audit_log
      WHERE target_id = ? ORDER BY seq DESC LIMIT 50`, [target.id]);
    const sessions = await db.get(`SELECT COUNT(*) AS n, MAX(last_seen_at) AS last_seen
      FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`,
    [target.id, nowIso()]);
    return {
      status: 200,
      body: {
        player: {
          user: publicUser(target),
          banned: summary.banned, muted: summary.muted, online: summary.online,
          characters, bans, flags, rewards, supremes, tickets, history,
          entitlements: await entitlementSummary(target.id, ip),
          active_sessions: Number(sessions.n) || 0,
          last_seen_at: sessions.last_seen || null,
        },
        payments_enabled: false,
      },
    };
  }

  async function handleGmReward(req, body, ip) {
    const actor = await requireAdmin(req, 'rewards.grant', ip);
    const reason = requireReasonConfirm(body);
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (!idempotencyKey) {
      throw badRequest('invalid_idempotency_key', 'idempotency_key é obrigatória (8–128).');
    }
    rateLimiter.check(`gm-reward:${actor.name}`, { max: 30, windowMs: 60 * 60 * 1000 });
    const character = await db.get('SELECT * FROM characters WHERE id = ?',
      [String(body.character_id || '')]);
    if (!character) throw notFound('Personagem');
    if (await activeBan(character.user_id)) {
      throw new ApiError(403, 'account_banned', 'Conta banida: recompensa bloqueada.');
    }
    const limits = gm.REWARD_LIMITS[actor.role] || { prismas: 0, moedas: 0, item_quantity: 0 };
    const isItem = body.item_id !== undefined && body.item_id !== null && body.item_id !== '';
    let currency = null; let amount = null; let itemId = null; let quantity = null;
    if (isItem) {
      if (typeof body.item_id !== 'string' || !ITEM_ID_RE.test(body.item_id)) {
        throw badRequest('invalid_item_id', 'item_id inválido.');
      }
      if (!Number.isInteger(body.quantity) || body.quantity <= 0
        || body.quantity > limits.item_quantity) {
        throw new ApiError(422, 'reward_limit',
          `Quantidade acima do limite do papel ${actor.role} (${limits.item_quantity}).`);
      }
      itemId = body.item_id; quantity = body.quantity;
    } else {
      currency = body.currency === undefined ? 'prismas' : body.currency;
      if (!['prismas', 'moedas'].includes(currency)) {
        throw badRequest('invalid_currency', "currency deve ser 'prismas' ou 'moedas' (virtuais).");
      }
      if (!Number.isInteger(body.amount) || body.amount <= 0
        || body.amount > limits[currency]) {
        throw new ApiError(422, 'reward_limit',
          `Valor acima do limite do papel ${actor.role} (${limits[currency]} ${currency}).`);
      }
      amount = body.amount;
    }
    const result = await db.transaction(async () => {
      const existing = await db.get(
        'SELECT * FROM rewards WHERE idempotency_key = ?', [idempotencyKey]);
      if (existing) {
        if (existing.user_id !== character.user_id) {
          throw new ApiError(409, 'idempotency_conflict',
            'idempotency_key já usado para outra recompensa.');
        }
        return { reward: existing, duplicate: true, balance: null };
      }
      const reward = {
        id: security.newId(), user_id: character.user_id,
        reward_type: isItem ? 'item' : 'currency', currency, amount,
        item_id: itemId, quantity, reason, status: 'claimed',
        created_at: nowIso(), claimed_at: nowIso(),
        claimed_character_id: character.id,
      };
      let balance = null; let inventoryQuantity = null;
      if (isItem) {
        inventoryQuantity = await applyInventoryDelta(character.id, itemId, quantity);
      } else {
        const applied = await applyWalletDelta(character.id, currency, amount,
          'gm_reward', `gm-reward:${idempotencyKey}`);
        balance = applied.balance;
        if (applied.duplicate) return { reward: null, duplicate: true, balance };
      }
      await db.run(`INSERT INTO rewards
        (id, user_id, reward_type, currency, amount, item_id, quantity, reason,
         status, created_by, created_at, claimed_at, claimed_character_id, idempotency_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?, ?, ?, ?)`,
      [reward.id, reward.user_id, reward.reward_type, currency, amount, itemId,
        quantity, reason, actor.name, reward.created_at, reward.claimed_at,
        character.id, idempotencyKey]);
      await notify(character.user_id, character.id, 'gm_reward',
        isItem ? `Recompensa GM: ${quantity}× ${itemId}.`
          : `Recompensa GM: ${amount} ${currency === 'prismas' ? 'Prismas' : 'moedas'} (virtuais).`,
        { reward_id: reward.id });
      await gmAudit(actor, 'gm.reward_grant', 'character', character.id, {
        reason,
        after: {
          user_id: character.user_id, currency, amount, item_id: itemId,
          quantity, balance_after: balance, inventory_quantity: inventoryQuantity,
          reward_id: reward.id,
        },
      }, ip);
      return { reward, duplicate: false, balance, inventoryQuantity };
    });
    return {
      status: result.duplicate ? 200 : 201,
      body: {
        reward: result.reward ? publicReward(result.reward) : null,
        duplicate: result.duplicate, balance: result.balance,
        inventory_quantity: result.inventoryQuantity ?? null,
        payments_enabled: false,
      },
    };
  }

  async function handleGmSupremes(req, url, ip) {
    await requireAdmin(req, 'supremes.read', ip);
    await settleExpiredAuctions(ip);
    const search = (url.searchParams.get('search') || '').trim().slice(0, 80);
    const rows = search
      ? await db.all(`SELECT s.*, COALESCE(g.state,'owned') AS gm_state,
            g.reason AS gm_reason
          FROM supreme_instances s
          LEFT JOIN gm_supreme_state g ON g.instance_id = s.id
          WHERE s.id = ? OR s.species_id LIKE ? OR s.variant_key LIKE ?
          ORDER BY s.created_at DESC LIMIT 100`,
        [search, `%${search}%`, `%${search}%`])
      : await db.all(`SELECT s.*, COALESCE(g.state,'owned') AS gm_state,
            g.reason AS gm_reason
          FROM supreme_instances s
          LEFT JOIN gm_supreme_state g ON g.instance_id = s.id
          ORDER BY s.created_at DESC LIMIT 100`, []);
    const supremes = [];
    for (const row of rows) {
      const view = await publicSupreme(row, row.owner_user_id);
      supremes.push({
        ...view, gm_state: row.gm_state, gm_reason: row.gm_reason || '',
        owner_user_id: row.owner_user_id, owner_character_id: row.owner_character_id,
      });
    }
    const registry = (await db.all(
      'SELECT * FROM supreme_registry ORDER BY species_id, tier', [])).map(registryRowView);
    return { status: 200, body: { supremes, registry } };
  }

  async function handleGmSupremeAction(req, instanceId, action, body, ip) {
    const actor = await requireAdmin(req, 'supremes.manage', ip);
    const reason = requireReasonConfirm(body);
    const result = await db.transaction(async () => {
      const instance = await db.get(
        'SELECT * FROM supreme_instances WHERE id = ?', [instanceId]);
      if (!instance) throw notFound('Exemplar supremo');
      const stateRow = await db.get(
        'SELECT * FROM gm_supreme_state WHERE instance_id = ?', [instanceId]);
      const before = {
        owner_user_id: instance.owner_user_id,
        owner_character_id: instance.owner_character_id,
        status: instance.status,
        gm_state: stateRow ? stateRow.state : 'owned',
      };
      if (action === 'revoke' || action === 'restore') {
        if (action === 'revoke'
          && (instance.status !== 'owned' || await activeAuctionForSupreme(instance.id))) {
          throw new ApiError(409, 'supreme_listed',
            'Exemplar em leilão ativo: cancela a listagem primeiro (escrow devolvido).');
        }
        const state = action === 'revoke' ? 'revoked' : 'owned';
        await db.run(`INSERT INTO gm_supreme_state
            (instance_id, state, reason, updated_by, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (instance_id) DO UPDATE SET state = excluded.state,
            reason = excluded.reason, updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`,
        [instance.id, state, reason, actor.name, nowIso()]);
        const historyJson = appendSupremeHistory(instance, {
          event: action === 'revoke' ? 'gm_revoke' : 'gm_restore',
          by: actor.name, reason,
        });
        await db.run(
          'UPDATE supreme_instances SET history_json = ?, updated_at = ? WHERE id = ?',
          [historyJson, nowIso(), instance.id]);
        await notify(instance.owner_user_id, instance.owner_character_id,
          action === 'revoke' ? 'supreme_revoked' : 'supreme_restored',
          action === 'revoke'
            ? `Supremo ${instance.species_id} #${instance.serial} revogado pela equipa GM.`
            : `Supremo ${instance.species_id} #${instance.serial} restaurado pela equipa GM.`,
          { instance_id: instance.id });
        await gmAudit(actor, `gm.supreme_${action}`, 'supreme_instance', instance.id,
          { reason, before, after: { ...before, gm_state: state } }, ip);
        return { gm_state: state };
      }
      if (action === 'transfer') {
        if (before.gm_state === 'revoked') {
          throw new ApiError(409, 'supreme_revoked',
            'Exemplar revogado: restaura antes de transferir.');
        }
        if (instance.status !== 'owned' || await activeAuctionForSupreme(instance.id)) {
          throw new ApiError(409, 'supreme_listed',
            'Exemplar em leilão ativo: cancela a listagem primeiro.');
        }
        const recipient = await resolveRecipientCharacter(body);
        if (!recipient) throw notFound('Personagem destinatário');
        if (recipient.id === instance.owner_character_id) {
          throw badRequest('same_character', 'O exemplar já pertence a esse personagem.');
        }
        if (await activeBan(recipient.user_id)) {
          throw new ApiError(403, 'recipient_banned', 'Conta destinatária banida.');
        }
        const historyJson = appendSupremeHistory(instance, {
          event: 'gm_transfer', by: actor.name, reason,
          from_user_id: instance.owner_user_id,
          to_user_id: recipient.user_id, to_character_id: recipient.id,
        });
        await db.run(`UPDATE supreme_instances
          SET owner_user_id = ?, owner_character_id = ?, history_json = ?, updated_at = ?
          WHERE id = ?`,
        [recipient.user_id, recipient.id, historyJson, nowIso(), instance.id]);
        await notify(recipient.user_id, recipient.id, 'supreme_received',
          `Recebeu ${instance.species_id} #${instance.serial} (transferência GM).`,
          { instance_id: instance.id });
        await notify(instance.owner_user_id, instance.owner_character_id,
          'supreme_transferred',
          `Supremo ${instance.species_id} #${instance.serial} transferido pela equipa GM.`,
          { instance_id: instance.id });
        await gmAudit(actor, 'gm.supreme_transfer', 'supreme_instance', instance.id, {
          reason, before,
          after: { owner_user_id: recipient.user_id, owner_character_id: recipient.id },
        }, ip);
        return { owner_user_id: recipient.user_id, owner_character_id: recipient.id };
      }
      throw notFound('Rota GM');
    });
    return { status: 200, body: { ok: true, ...result } };
  }

  async function handleGmListings(req, url, ip) {
    await requireAdmin(req, 'market.read', ip);
    await settleExpiredAuctions(ip);
    await expireMarketListings(ip);
    const status = url.searchParams.get('status') || 'active';
    if (!['active', 'sold', 'cancelled', 'expired', 'all'].includes(status)) {
      throw badRequest('invalid_status', 'status inválido.');
    }
    const auctionRows = status === 'all'
      ? await db.all('SELECT * FROM auctions ORDER BY created_at DESC LIMIT 100', [])
      : await db.all(
        'SELECT * FROM auctions WHERE status = ? ORDER BY ends_at LIMIT 100', [status]);
    const marketRows = status === 'all'
      ? await db.all('SELECT * FROM market_listings ORDER BY created_at DESC LIMIT 100', [])
      : await db.all(
        'SELECT * FROM market_listings WHERE status = ? ORDER BY created_at DESC LIMIT 100',
        [status]);
    const auctions = [];
    for (const row of auctionRows) {
      auctions.push({
        ...(await publicAuction(row, row.seller_user_id)),
        seller_user_id: row.seller_user_id,
        seller_character_id: row.seller_character_id,
      });
    }
    const market = [];
    for (const row of marketRows) {
      market.push({
        ...(await publicListing(row, row.seller_user_id)),
        seller_user_id: row.seller_user_id,
        seller_character_id: row.seller_character_id,
      });
    }
    return { status: 200, body: { auctions, market, payments_enabled: false } };
  }

  async function handleGmCancelAuction(req, auctionId, body, ip) {
    const actor = await requireAdmin(req, 'market.cancel', ip);
    const reason = requireReasonConfirm(body);
    const result = await db.transaction(async () => {
      const auction = await db.get('SELECT * FROM auctions WHERE id = ?', [auctionId]);
      if (!auction) throw notFound('Leilão');
      if (auction.status !== 'active') {
        throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
      }
      const before = {
        status: auction.status, current_price: auction.current_price,
        highest_bidder_character_id: auction.highest_bidder_character_id,
      };
      const updated = await db.run(`UPDATE auctions
        SET status = 'cancelled', settled_at = ?, updated_at = ?
        WHERE id = ? AND status = 'active'`, [nowIso(), nowIso(), auction.id]);
      if (updated.changes === 0) {
        throw new ApiError(409, 'auction_closed', 'Leilão já não está ativo.');
      }
      const refunded = await refundActiveBid(auction);
      await releaseAuctionAsset(auction);
      await auctionHistory(auction.id, null, 'gm_cancelled',
        { by: actor.name, reason });
      await notify(auction.seller_user_id, auction.seller_character_id,
        'auction_gm_cancelled',
        'Leilão cancelado pela equipa GM; o ativo foi devolvido.',
        { auction_id: auction.id });
      await gmAudit(actor, 'gm.auction_cancel', 'auction', auction.id, {
        reason, before,
        after: {
          status: 'cancelled',
          escrow_refunded: refunded ? refunded.escrow_amount : 0,
          asset_returned: true,
        },
      }, ip);
      return { escrow_refunded: refunded ? refunded.escrow_amount : 0 };
    });
    return { status: 200, body: { ok: true, ...result } };
  }

  async function handleGmCancelMarket(req, listingId, body, ip) {
    const actor = await requireAdmin(req, 'market.cancel', ip);
    const reason = requireReasonConfirm(body);
    await db.transaction(async () => {
      const listing = await db.get(
        'SELECT * FROM market_listings WHERE id = ?', [listingId]);
      if (!listing) throw notFound('Anúncio Market');
      if (listing.status !== 'active') {
        throw new ApiError(409, 'listing_closed', 'Anúncio já não está ativo.');
      }
      const updated = await db.run(`UPDATE market_listings
        SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'active'`,
      [nowIso(), listing.id]);
      if (updated.changes === 0) {
        throw new ApiError(409, 'listing_closed', 'Anúncio já não está ativo.');
      }
      if (listing.asset_type === 'item' && listing.item_id) {
        await applyInventoryDelta(
          listing.seller_character_id, listing.item_id, listing.quantity);
      }
      await notify(listing.seller_user_id, listing.seller_character_id,
        'market_gm_cancelled',
        'Anúncio do Market cancelado pela equipa GM; o ativo foi devolvido.',
        { listing_id: listing.id });
      await gmAudit(actor, 'gm.market_cancel', 'market_listing', listing.id, {
        reason,
        before: { status: 'active', price: listing.price },
        after: { status: 'cancelled', asset_returned: true },
      }, ip);
    });
    return { status: 200, body: { ok: true } };
  }

  async function handleGmRevokeEntitlement(req, body, ip) {
    const actor = await requireAdmin(req, 'entitlements.manage', ip);
    const reason = requireReasonConfirm(body);
    const target = await adminTargetUser(body.user_id);
    if (!['vip', 'founder'].includes(body.kind)) {
      throw badRequest('invalid_kind', "kind deve ser 'vip' ou 'founder'.");
    }
    const before = await entitlementSummary(target.id, ip);
    await db.transaction(async () => {
      let changes = 0;
      if (body.kind === 'vip') {
        changes = (await db.run(`UPDATE vip_entitlements
          SET status = 'revoked', updated_at = ? WHERE user_id = ? AND status = 'active'`,
        [nowIso(), target.id])).changes;
      } else {
        changes = (await db.run(`UPDATE founder_entitlements
          SET status = 'revoked', updated_at = ? WHERE user_id = ? AND status = 'active'`,
        [nowIso(), target.id])).changes;
      }
      if (changes === 0) {
        throw new ApiError(409, 'entitlement_not_active',
          'Entitlement não está ativo para revogar.');
      }
      await notify(target.id, null, 'entitlement_revoked',
        body.kind === 'vip' ? 'VIP revogado pela equipa GM.'
          : 'Pacote Fundador revogado pela equipa GM.', { kind: body.kind });
      await gmAudit(actor, 'gm.entitlement_revoke', 'user', target.id, {
        reason,
        before: { [body.kind]: before[body.kind].status },
        after: { [body.kind]: 'revoked' },
        details: { payments_enabled: false },
      }, ip);
    });
    return {
      status: 200,
      body: { ...(await entitlementSummary(target.id, ip)), payments_enabled: false },
    };
  }

  function moderateAnnouncementText(raw, maxLength, field) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > maxLength) {
      throw badRequest(`invalid_${field}`, `${field} deve ter 1–${maxLength} caracteres.`);
    }
    if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|xyz|top)\b)/i.test(text)) {
      throw new ApiError(422, 'links_not_allowed', 'Anúncios não podem ter links.');
    }
    let out = text;
    for (const word of CHAT_BANNED) {
      out = out.replace(new RegExp(`\\b${word}\\b`, 'gi'), '***');
    }
    return out;
  }

  function publicAnnouncement(row) {
    const now = nowIso();
    return {
      id: row.id, title: row.title, body: row.body,
      starts_at: row.starts_at, ends_at: row.ends_at,
      enabled: row.enabled === 1,
      active_now: row.enabled === 1 && row.starts_at <= now && row.ends_at > now,
      created_by: row.created_by, created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  async function activeAnnouncements() {
    const rows = await db.all(`SELECT * FROM announcements
      WHERE enabled = 1 AND starts_at <= ? AND ends_at > ?
      ORDER BY starts_at DESC LIMIT 5`, [nowIso(), nowIso()]);
    return rows.map(publicAnnouncement);
  }

  async function handleGmAnnouncements(req, method, seg, body, ip) {
    if (method === 'GET') {
      await requireAdmin(req, 'announcements.read', ip);
      const rows = await db.all(
        'SELECT * FROM announcements ORDER BY created_at DESC LIMIT 100', []);
      return { status: 200, body: { announcements: rows.map(publicAnnouncement) } };
    }
    const actor = await requireAdmin(req, 'announcements.manage', ip);
    const reason = requireReasonConfirm(body);
    if (seg.length === 4) {
      const title = moderateAnnouncementText(
        body.title, gm.ANNOUNCEMENT_LIMITS.titleMaxLength, 'title');
      const text = moderateAnnouncementText(
        body.body, gm.ANNOUNCEMENT_LIMITS.bodyMaxLength, 'body');
      const startsAt = body.starts_at ? new Date(body.starts_at) : new Date();
      const endsAt = body.ends_at ? new Date(body.ends_at)
        : new Date(Date.now() + 7 * 24 * 3600 * 1000);
      if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())
        || endsAt <= startsAt
        || endsAt - startsAt > gm.ANNOUNCEMENT_LIMITS.maxWindowDays * 24 * 3600 * 1000) {
        throw badRequest('invalid_window',
          `Janela inválida (fim depois do início, máx. ${gm.ANNOUNCEMENT_LIMITS.maxWindowDays} dias).`);
      }
      const row = {
        id: security.newId(), title, body: text,
        starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(),
        enabled: body.enabled === false ? 0 : 1,
        created_by: actor.name, created_at: nowIso(), updated_at: nowIso(),
      };
      await db.transaction(async () => {
        await db.run(`INSERT INTO announcements
          (id, title, body, starts_at, ends_at, enabled, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.id, row.title, row.body, row.starts_at, row.ends_at, row.enabled,
          row.created_by, row.created_at, row.updated_at]);
        await gmAudit(actor, 'gm.announcement_create', 'announcement', row.id,
          { reason, after: { title, starts_at: row.starts_at, ends_at: row.ends_at } }, ip);
      });
      return { status: 201, body: { announcement: publicAnnouncement(row) } };
    }
    if (seg.length === 6 && seg[5] === 'toggle') {
      const row = await db.get('SELECT * FROM announcements WHERE id = ?', [seg[4]]);
      if (!row) throw notFound('Anúncio');
      const enabled = body.enabled === true ? 1 : 0;
      await db.transaction(async () => {
        await db.run('UPDATE announcements SET enabled = ?, updated_at = ? WHERE id = ?',
          [enabled, nowIso(), row.id]);
        await gmAudit(actor, 'gm.announcement_toggle', 'announcement', row.id,
          { reason, before: { enabled: row.enabled === 1 },
            after: { enabled: enabled === 1 } }, ip);
      });
      const fresh = await db.get('SELECT * FROM announcements WHERE id = ?', [row.id]);
      return { status: 200, body: { announcement: publicAnnouncement(fresh) } };
    }
    throw notFound('Rota GM');
  }

  function cleanTicketText(raw, maxLength, field) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > maxLength) {
      throw badRequest(`invalid_${field}`, `${field} deve ter 1–${maxLength} caracteres.`);
    }
    if (/(https?:\/\/|www\.)/i.test(text)) {
      throw new ApiError(422, 'links_not_allowed',
        'Tickets não podem ter links (segurança da conta).');
    }
    return text;
  }

  async function ticketView(row, { withMessages = false } = {}) {
    const view = {
      id: row.id, user_id: row.user_id, character_id: row.character_id,
      username: await usernameOf(row.user_id),
      category: row.category,
      category_label: gm.TICKET_CATEGORY_LABELS[row.category] || row.category,
      subject: row.subject, status: row.status, assigned_to: row.assigned_to,
      created_at: row.created_at, updated_at: row.updated_at,
      closed_at: row.closed_at,
    };
    if (withMessages) {
      view.messages = await db.all(`SELECT id, author_type, author_name, body, created_at
        FROM support_ticket_messages WHERE ticket_id = ?
        ORDER BY created_at, id`, [row.id]);
    }
    return view;
  }

  async function handleSupportTickets(req, method, seg, body, url, ip) {
    const { user } = await authenticate(req);
    if (method === 'GET' && seg.length === 3) {
      const rows = await db.all(`SELECT * FROM support_tickets WHERE user_id = ?
        ORDER BY updated_at DESC LIMIT 50`, [user.id]);
      const tickets = [];
      for (const row of rows) tickets.push(await ticketView(row));
      return {
        status: 200,
        body: {
          tickets,
          categories: gm.TICKET_CATEGORIES.map((id) => ({
            id, label: gm.TICKET_CATEGORY_LABELS[id],
          })),
        announcements: await activeAnnouncements(),
        },
      };
    }
    if (method === 'POST' && seg.length === 3) {
      requireObject(body);
      if (!gm.TICKET_CATEGORIES.includes(body.category)) {
        throw badRequest('invalid_category',
          `category deve ser uma de: ${gm.TICKET_CATEGORIES.join(', ')}.`);
      }
      const subject = cleanTicketText(body.subject, gm.TICKET_LIMITS.subjectMaxLength, 'subject');
      const text = cleanTicketText(body.body, gm.TICKET_LIMITS.bodyMaxLength, 'body');
      let characterId = null;
      if (body.character_id) {
        characterId = (await ownedCharacter(user.id, body.character_id)).id;
      }
      const open = Number((await db.get(`SELECT COUNT(*) AS n FROM support_tickets
        WHERE user_id = ? AND status <> 'closed'`, [user.id])).n) || 0;
      if (open >= gm.TICKET_LIMITS.maxOpenPerUser) {
        throw new ApiError(429, 'ticket_limit',
          `Máximo de ${gm.TICKET_LIMITS.maxOpenPerUser} tickets abertos. Fecha um ou aguarda resposta.`);
      }
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const today = Number((await db.get(`SELECT COUNT(*) AS n FROM support_tickets
        WHERE user_id = ? AND created_at > ?`, [user.id, since])).n) || 0;
      if (today >= gm.TICKET_LIMITS.maxCreatedPerDay) {
        throw new ApiError(429, 'ticket_limit', 'Limite diário de tickets atingido.');
      }
      // Rate limit só depois de validar (tentativa inválida não gasta quota).
      rateLimiter.check(`ticket-create:${user.id}`, { max: 5, windowMs: 24 * 3600 * 1000 });
      const row = {
        id: security.newId(), user_id: user.id, character_id: characterId,
        category: body.category, subject, status: 'open', assigned_to: null,
        created_at: nowIso(), updated_at: nowIso(), closed_at: null,
      };
      await db.transaction(async () => {
        await db.run(`INSERT INTO support_tickets
          (id, user_id, character_id, category, subject, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
        [row.id, user.id, characterId, row.category, subject, row.created_at, row.updated_at]);
        await db.run(`INSERT INTO support_ticket_messages
          (id, ticket_id, author_type, author_id, author_name, body, created_at)
          VALUES (?, ?, 'user', ?, ?, ?, ?)`,
        [security.newId(), row.id, user.id, user.username, text, row.created_at]);
        await audit('user', user.id, 'support.ticket_create', 'support_ticket',
          row.id, { category: row.category }, ip);
      });
      return { status: 201, body: { ticket: await ticketView(row, { withMessages: true }) } };
    }
    if (seg.length >= 4) {
      const row = await db.get(
        'SELECT * FROM support_tickets WHERE id = ? AND user_id = ?', [seg[3], user.id]);
      if (!row) throw notFound('Ticket');
      if (method === 'GET' && seg.length === 4) {
        return { status: 200, body: { ticket: await ticketView(row, { withMessages: true }) } };
      }
      if (method === 'POST' && seg.length === 5 && seg[4] === 'messages') {
        requireObject(body);
        if (row.status === 'closed') {
          throw new ApiError(409, 'ticket_closed', 'Ticket fechado: abre um novo se precisares.');
        }
        rateLimiter.check(`ticket-message:${user.id}`, { max: 30, windowMs: 60 * 60 * 1000 });
        const text = cleanTicketText(body.body, gm.TICKET_LIMITS.messageMaxLength, 'body');
        await db.transaction(async () => {
          await db.run(`INSERT INTO support_ticket_messages
            (id, ticket_id, author_type, author_id, author_name, body, created_at)
            VALUES (?, ?, 'user', ?, ?, ?, ?)`,
          [security.newId(), row.id, user.id, user.username, text, nowIso()]);
          await db.run(`UPDATE support_tickets SET status = 'open', updated_at = ?
            WHERE id = ?`, [nowIso(), row.id]);
        });
        const fresh = await db.get('SELECT * FROM support_tickets WHERE id = ?', [row.id]);
        return { status: 201, body: { ticket: await ticketView(fresh, { withMessages: true }) } };
      }
      if (method === 'POST' && seg.length === 5 && seg[4] === 'close') {
        await db.run(`UPDATE support_tickets SET status = 'closed', closed_at = ?,
          updated_at = ? WHERE id = ?`, [nowIso(), nowIso(), row.id]);
        const fresh = await db.get('SELECT * FROM support_tickets WHERE id = ?', [row.id]);
        return { status: 200, body: { ticket: await ticketView(fresh, { withMessages: true }) } };
      }
    }
    throw notFound('Rota');
  }

  async function handleGmTickets(req, method, seg, body, url, ip) {
    if (method === 'GET' && seg.length === 4) {
      await requireAdmin(req, 'tickets.read', ip);
      const status = url.searchParams.get('status') || 'open';
      if (!['open', 'answered', 'closed', 'all'].includes(status)) {
        throw badRequest('invalid_status', 'status inválido.');
      }
      const rows = status === 'all'
        ? await db.all(
          'SELECT * FROM support_tickets ORDER BY updated_at DESC LIMIT 100', [])
        : await db.all(`SELECT * FROM support_tickets WHERE status = ?
            ORDER BY updated_at DESC LIMIT 100`, [status]);
      const tickets = [];
      for (const row of rows) tickets.push(await ticketView(row));
      return { status: 200, body: { tickets } };
    }
    if (method === 'GET' && seg.length === 5) {
      await requireAdmin(req, 'tickets.read', ip);
      const row = await db.get('SELECT * FROM support_tickets WHERE id = ?', [seg[4]]);
      if (!row) throw notFound('Ticket');
      return { status: 200, body: { ticket: await ticketView(row, { withMessages: true }) } };
    }
    const actor = await requireAdmin(req, 'tickets.reply', ip);
    const row = await db.get('SELECT * FROM support_tickets WHERE id = ?', [seg[4] || '']);
    if (!row) throw notFound('Ticket');
    if (method === 'POST' && seg.length === 6 && seg[5] === 'reply') {
      requireObject(body);
      if (row.status === 'closed') {
        throw new ApiError(409, 'ticket_closed', 'Ticket fechado.');
      }
      const text = cleanTicketText(body.body, gm.TICKET_LIMITS.messageMaxLength, 'body');
      await db.transaction(async () => {
        await db.run(`INSERT INTO support_ticket_messages
          (id, ticket_id, author_type, author_id, author_name, body, created_at)
          VALUES (?, ?, 'admin', ?, ?, ?, ?)`,
        [security.newId(), row.id, actor.id, actor.name, text, nowIso()]);
        await db.run(`UPDATE support_tickets SET status = 'answered',
          assigned_to = ?, updated_at = ? WHERE id = ?`,
        [actor.name, nowIso(), row.id]);
        await notify(row.user_id, row.character_id, 'support_reply',
          `Suporte respondeu ao ticket “${row.subject}”.`, { ticket_id: row.id });
        await gmAudit(actor, 'gm.ticket_reply', 'support_ticket', row.id,
          { reason: 'resposta de suporte', after: { status: 'answered' } }, ip);
      });
      const fresh = await db.get('SELECT * FROM support_tickets WHERE id = ?', [row.id]);
      return { status: 201, body: { ticket: await ticketView(fresh, { withMessages: true }) } };
    }
    if (method === 'POST' && seg.length === 6 && seg[5] === 'close') {
      const reason = requireReasonConfirm(body);
      await db.transaction(async () => {
        await db.run(`UPDATE support_tickets SET status = 'closed', closed_at = ?,
          assigned_to = ?, updated_at = ? WHERE id = ?`,
        [nowIso(), actor.name, nowIso(), row.id]);
        await gmAudit(actor, 'gm.ticket_close', 'support_ticket', row.id,
          { reason, before: { status: row.status }, after: { status: 'closed' } }, ip);
      });
      const fresh = await db.get('SELECT * FROM support_tickets WHERE id = ?', [row.id]);
      return { status: 200, body: { ticket: await ticketView(fresh, { withMessages: true }) } };
    }
    if (method === 'POST' && seg.length === 6 && seg[5] === 'reopen') {
      const reason = requireReasonConfirm(body);
      await db.transaction(async () => {
        await db.run(`UPDATE support_tickets SET status = 'open', closed_at = NULL,
          updated_at = ? WHERE id = ?`, [nowIso(), row.id]);
        await gmAudit(actor, 'gm.ticket_reopen', 'support_ticket', row.id,
          { reason, before: { status: row.status }, after: { status: 'open' } }, ip);
      });
      const fresh = await db.get('SELECT * FROM support_tickets WHERE id = ?', [row.id]);
      return { status: 200, body: { ticket: await ticketView(fresh, { withMessages: true }) } };
    }
    throw notFound('Rota GM');
  }

  async function handleGmFlagResolve(req, flagId, body, ip) {
    const actor = await requireAdmin(req, 'flags.resolve', ip);
    const reason = requireReasonConfirm(body);
    await db.transaction(async () => {
      const flag = await db.get('SELECT * FROM flags WHERE id = ?', [flagId]);
      if (!flag) throw notFound('Flag');
      if (flag.resolved_at) {
        throw new ApiError(409, 'flag_resolved', 'Flag já resolvida.');
      }
      await db.run('UPDATE flags SET resolved_at = ?, resolved_by = ? WHERE id = ?',
        [nowIso(), actor.name, flagId]);
      await gmAudit(actor, 'gm.flag_resolve', 'flag', flagId, {
        reason,
        before: { resolved: false, flag_type: flag.flag_type, user_id: flag.user_id },
        after: { resolved: true },
      }, ip);
    });
    return { status: 200, body: { ok: true } };
  }

  function gmAuditView(row) {
    return {
      id: row.id, seq: Number(row.seq), actor_id: row.actor_id,
      actor_name: row.actor_name, actor_role: row.actor_role,
      action: row.action, target_type: row.target_type, target_id: row.target_id,
      reason: row.reason,
      before: parseJsonSafe(row.before_json, {}),
      after: parseJsonSafe(row.after_json, {}),
      details: parseJsonSafe(row.details_json, {}),
      prev_hash: row.prev_hash, entry_hash: row.entry_hash,
      created_at: row.created_at,
    };
  }

  async function handleGmAudit(req, url, ip, verifyOnly) {
    await requireAdmin(req, 'audit.read', ip);
    if (verifyOnly) {
      const rows = await db.all('SELECT * FROM gm_audit_log ORDER BY seq ASC', []);
      let prevHash = 'GENESIS';
      for (const row of rows) {
        const canonical = JSON.stringify([Number(row.seq), row.actor_id || null,
          row.actor_name, row.actor_role, row.action, row.target_type || null,
          row.target_id || null, row.reason,
          parseJsonSafe(row.before_json, {}), parseJsonSafe(row.after_json, {}),
          parseJsonSafe(row.details_json, {}), row.ip || null, row.created_at]);
        const expected = crypto.createHash('sha256')
          .update(`${prevHash}|${canonical}`, 'utf8').digest('hex');
        if (row.prev_hash !== prevHash || row.entry_hash !== expected) {
          return {
            status: 200,
            body: { valid: false, checked: rows.length, broken_at_seq: Number(row.seq) },
          };
        }
        prevHash = row.entry_hash;
      }
      return { status: 200, body: { valid: true, checked: rows.length } };
    }
    const limit = Math.min(200, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    const action = url.searchParams.get('action');
    const targetId = url.searchParams.get('target_id');
    let rows;
    if (action) {
      rows = await db.all(`SELECT * FROM gm_audit_log WHERE action = ?
        ORDER BY seq DESC LIMIT ?`, [action, limit]);
    } else if (targetId) {
      rows = await db.all(`SELECT * FROM gm_audit_log WHERE target_id = ?
        ORDER BY seq DESC LIMIT ?`, [targetId, limit]);
    } else {
      rows = await db.all(
        'SELECT * FROM gm_audit_log ORDER BY seq DESC LIMIT ?', [limit]);
    }
    return { status: 200, body: { events: rows.map(gmAuditView) } };
  }

  // ---------- roteamento ----------

  // ---------- 0.34.0 GM: ledger, reconciliação, relatórios BRL,
  // reclamações de recompensa e reembolsos/chargeback mock ----------
  function ledgerTxView(row) {
    return {
      id: row.id, kind: row.kind, reason: row.reason,
      idempotency_key: row.idempotency_key,
      reference_type: row.reference_type, reference_id: row.reference_id,
      actor_type: row.actor_type, actor_id: row.actor_id,
      metadata: parseJsonSafe(row.metadata_json, {}),
      created_at: row.created_at,
    };
  }

  async function handleGmLedger(req, url, ip) {
    await requireAdmin(req, 'ledger.read', ip);
    const limit = Math.min(200, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    const kind = url.searchParams.get('kind');
    const rows = kind
      ? await db.all(`SELECT * FROM ledger_transactions WHERE kind = ?
          ORDER BY created_at DESC, id DESC LIMIT ?`, [kind, limit])
      : await db.all(`SELECT * FROM ledger_transactions
          ORDER BY created_at DESC, id DESC LIMIT ?`, [limit]);
    const reconciliation = await reconcileLedger();
    return { status: 200, body: {
      reconciliation,
      transactions: rows.map(ledgerTxView),
      payments_enabled: false,
      note: 'Ledger Prisma em dupla entrada (moeda virtual). '
        + 'Relatórios BRL usam referência 1 Prisma = R$ 1,00; '
        + 'nenhum dinheiro real entra ou sai.',
    } };
  }

  async function handleGmLedgerReconcile(req, body, ip) {
    const actor = await requireAdmin(req, 'ledger.reconcile', ip);
    const reason = requireReasonConfirm(body);
    const before = await reconcileLedger();
    const opening = await migrateLedgerOpening(actor.name);
    const after = await reconcileLedger();
    await gmAudit(actor, 'gm.ledger_reconcile', 'ledger', 'prismas', {
      reason,
      before: { ok: before.ok, divergences: before.divergences.length },
      after: { ok: after.ok, divergences: after.divergences.length, opening },
      details: { payments_enabled: false },
    }, ip);
    return { status: 200, body: { ok: after.ok, opening,
      reconciliation: after, payments_enabled: false } };
  }

  function csvEscape(value) {
    const text = String(value === null || value === undefined ? '' : value);
    return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  async function handleGmLedgerExport(req, url, ip) {
    const actor = await requireAdmin(req, 'ledger.export', ip);
    const format = (url.searchParams.get('format') || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) {
      throw badRequest('invalid_format', 'format deve ser json ou csv.');
    }
    const rows = await db.all(`SELECT t.id AS transaction_id, t.kind,
        t.reason, t.idempotency_key, t.reference_type, t.reference_id,
        t.actor_type, t.actor_id, t.created_at,
        e.account_key, e.character_id, e.currency, e.debit, e.credit
      FROM ledger_entries e
      JOIN ledger_transactions t ON t.id = e.transaction_id
      ORDER BY t.created_at, t.id, e.account_key
      LIMIT ?`, [ledger.LEDGER_LIMITS.reportMaxRows]);
    const enriched = rows.map((row) => ({
      ...row,
      debit: Number(row.debit), credit: Number(row.credit),
      brl_reference_cents: row.currency === 'prismas'
        ? (Number(row.credit) - Number(row.debit))
          * ledger.PRISMA_BRL_REFERENCE_CENTS
        : null,
    }));
    await gmAudit(actor, 'gm.ledger_export', 'ledger', 'prismas', {
      reason: `exportação ${format} (${enriched.length} lançamentos)`,
      details: { format, rows: enriched.length, payments_enabled: false },
    }, ip);
    if (format === 'csv') {
      const header = ['transaction_id', 'created_at', 'kind', 'reason',
        'account_key', 'character_id', 'currency', 'debit', 'credit',
        'brl_reference_cents', 'idempotency_key', 'reference_type',
        'reference_id', 'actor_type'];
      const lines = [header.join(';')];
      for (const row of enriched) {
        lines.push(header.map((key) => csvEscape(row[key])).join(';'));
      }
      return { status: 200, body: `${lines.join('\n')}\n`,
        content_type: 'text/csv; charset=utf-8' };
    }
    return { status: 200, body: {
      format: 'typemon-ledger-prisma-v1', currency_official: 'BRL',
      prisma_brl_reference_cents: ledger.PRISMA_BRL_REFERENCE_CENTS,
      payments_enabled: false,
      note: 'Referência contabilística apenas; Prismas virtuais sem '
        + 'resgate em dinheiro. Exportação auditada no painel GM.',
      reconciliation: await reconcileLedger(),
      entries: enriched,
    } };
  }

  async function handleGmRewardClaims(req, url, ip) {
    await requireAdmin(req, 'ledger.read', ip);
    const limit = Math.min(200, Math.max(1,
      Number.parseInt(url.searchParams.get('limit'), 10) || 50));
    const type = url.searchParams.get('type');
    const rows = type
      ? await db.all(`SELECT rc.*, u.username, c.name AS character_name
          FROM reward_claims rc JOIN users u ON u.id = rc.user_id
          JOIN characters c ON c.id = rc.character_id
          WHERE rc.claim_type = ? ORDER BY rc.created_at DESC LIMIT ?`,
        [type, limit])
      : await db.all(`SELECT rc.*, u.username, c.name AS character_name
          FROM reward_claims rc JOIN users u ON u.id = rc.user_id
          JOIN characters c ON c.id = rc.character_id
          ORDER BY rc.created_at DESC LIMIT ?`, [limit]);
    return { status: 200, body: { claims: rows.map((row) => ({
      id: row.id, user_id: row.user_id, username: row.username,
      character_id: row.character_id, character_name: row.character_name,
      claim_type: row.claim_type, claim_key: row.claim_key,
      cycle: row.cycle, day_number: row.day_number,
      milestone: row.milestone, claim_date: row.claim_date,
      rewards: parseJsonSafe(row.rewards_json, {}),
      created_at: row.created_at,
    })) } };
  }

  function refundCaseView(row) {
    return {
      id: row.id, user_id: row.user_id, character_id: row.character_id,
      kind: row.kind, amount_prismas: row.amount_prismas,
      amount_brl_cents: row.amount_brl_cents,
      amount_brl: entitlements.formatPriceBrl(row.amount_brl_cents),
      status: row.status, reason: row.reason,
      created_by: row.created_by, decided_by: row.decided_by,
      decision_reason: row.decision_reason,
      ledger_transaction_id: row.ledger_transaction_id,
      mode: 'virtual_mock', payments_enabled: false,
      created_at: row.created_at, updated_at: row.updated_at,
    };
  }

  async function handleGmRefunds(req, method, seg, body, url, ip) {
    if (method === 'GET' && seg.length === 4) {
      await requireAdmin(req, 'ledger.read', ip);
      const status = url.searchParams.get('status');
      const rows = status && status !== 'all'
        ? await db.all(`SELECT * FROM refund_cases WHERE status = ?
            ORDER BY created_at DESC LIMIT 100`, [status])
        : await db.all(`SELECT * FROM refund_cases
            ORDER BY created_at DESC LIMIT 100`);
      return { status: 200, body: { refunds: rows.map(refundCaseView),
        payments_enabled: false,
        note: 'Workflow virtual/mock: nenhum reembolso real é pago; '
          + 'aprovar só lança Prismas virtuais no ledger.' } };
    }
    if (method === 'POST' && seg.length === 4) {
      const actor = await requireAdmin(req, 'refunds.manage', ip);
      const reason = requireReasonConfirm(body);
      const target = await adminTargetUser(body.user_id);
      const character = await ownedCharacter(target.id, body.character_id || '');
      if (!['refund', 'chargeback'].includes(body.kind)) {
        throw badRequest('invalid_kind',
          "kind deve ser 'refund' ou 'chargeback'.");
      }
      const amount = Number(body.amount_prismas);
      if (!Number.isInteger(amount) || amount <= 0
        || amount > ledger.LEDGER_LIMITS.refundCaseMaxPrismas) {
        throw badRequest('invalid_amount',
          `amount_prismas inteiro 1–${ledger.LEDGER_LIMITS.refundCaseMaxPrismas}.`);
      }
      const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
      if (idempotencyKey) {
        const existing = await db.get(
          'SELECT * FROM refund_cases WHERE idempotency_key = ?',
          [idempotencyKey]);
        if (existing) {
          return { status: 200, body: { duplicate: true,
            refund: refundCaseView(existing), payments_enabled: false } };
        }
      }
      const row = {
        id: security.newId(), user_id: target.id,
        character_id: character.id, kind: body.kind,
        amount_prismas: amount,
        amount_brl_cents: amount * ledger.PRISMA_BRL_REFERENCE_CENTS,
        status: 'requested', reason, created_by: actor.name,
        idempotency_key: idempotencyKey,
        created_at: nowIso(), updated_at: nowIso(),
      };
      await db.transaction(async () => {
        await db.run(`INSERT INTO refund_cases
          (id, user_id, character_id, kind, amount_prismas,
           amount_brl_cents, status, reason, created_by,
           idempotency_key, metadata_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?, ?, ?)`,
        [row.id, row.user_id, row.character_id, row.kind,
          row.amount_prismas, row.amount_brl_cents, reason, actor.name,
          idempotencyKey,
          JSON.stringify({ mode: 'virtual_mock', payments_enabled: false }),
          row.created_at, row.updated_at]);
        await gmAudit(actor, 'gm.refund_case_create', 'refund_case', row.id, {
          reason, after: { kind: row.kind, amount_prismas: amount,
            amount_brl_cents: row.amount_brl_cents, status: 'requested' },
          details: { user_id: target.id, character_id: character.id,
            mode: 'virtual_mock', payments_enabled: false },
        }, ip);
      });
      return { status: 201, body: { duplicate: false,
        refund: refundCaseView(row), payments_enabled: false } };
    }
    if (method === 'POST' && seg.length === 6 && seg[5] === 'decide') {
      const actor = await requireAdmin(req, 'refunds.manage', ip);
      const reason = requireReasonConfirm(body);
      if (!['approve', 'reject'].includes(body.decision)) {
        throw badRequest('invalid_decision',
          "decision deve ser 'approve' ou 'reject'.");
      }
      const result = await db.transaction(async () => {
        const row = await db.get(
          'SELECT * FROM refund_cases WHERE id = ?', [seg[4]]);
        if (!row) throw notFound('Caso de reembolso');
        if (row.status !== 'requested') {
          throw new ApiError(409, 'refund_case_closed',
            `Caso já está ${row.status}; decisão é única.`);
        }
        if (body.decision === 'reject') {
          await db.run(`UPDATE refund_cases SET status = 'rejected',
              decided_by = ?, decision_reason = ?, updated_at = ?
            WHERE id = ? AND status = 'requested'`,
          [actor.name, reason, nowIso(), row.id]);
          await gmAudit(actor, 'gm.refund_case_reject', 'refund_case',
            row.id, { reason, before: { status: 'requested' },
              after: { status: 'rejected' },
              details: { mode: 'virtual_mock' } }, ip);
          return db.get('SELECT * FROM refund_cases WHERE id = ?', [row.id]);
        }
        // Aprovar = lançamento virtual no ledger (mock): reembolso
        // credita o personagem (tesouraria→personagem); chargeback
        // debita (personagem→tesouraria) e falha sem saldo.
        const applied = await applyWalletDelta(row.character_id, 'prismas',
          row.kind === 'refund' ? row.amount_prismas : -row.amount_prismas,
          row.kind === 'refund' ? 'refund_case' : 'chargeback_case',
          `refund-case:${row.id}`);
        const tx = await db.get(`SELECT id FROM ledger_transactions
          WHERE idempotency_key = ?`, [`wallet:${applied.entry.id}`]);
        await db.run(`UPDATE refund_cases SET status = 'completed',
            decided_by = ?, decision_reason = ?,
            ledger_transaction_id = ?, updated_at = ?
          WHERE id = ? AND status = 'requested'`,
        [actor.name, reason, tx ? tx.id : null, nowIso(), row.id]);
        await notify(row.user_id, row.character_id, 'refund_case',
          row.kind === 'refund'
            ? `Reembolso virtual aprovado: +${row.amount_prismas} Prismas.`
            : `Chargeback virtual registado: −${row.amount_prismas} Prismas.`,
          { refund_case_id: row.id, mode: 'virtual_mock' });
        await gmAudit(actor, 'gm.refund_case_approve', 'refund_case',
          row.id, { reason, before: { status: 'requested' },
            after: { status: 'completed', kind: row.kind,
              amount_prismas: row.amount_prismas,
              balance_after: applied.balance },
            details: { mode: 'virtual_mock', payments_enabled: false } }, ip);
        return db.get('SELECT * FROM refund_cases WHERE id = ?', [row.id]);
      });
      return { status: 200, body: { refund: refundCaseView(result),
        payments_enabled: false } };
    }
    throw notFound('Rota GM');
  }

  // ---------- 0.35.0 Pagamentos desenhados (sandbox/mock) ----------
  // Dinheiro real DESLIGADO: payments_enabled=false constante.
  // Sandbox mock só fora de produção (config.payments); cliente,
  // GM ou env em produção nunca ligam checkout real. Crédito de
  // Prismas/VIP/Fundador só após webhook mock assinado confirmado,
  // ligado ao ledger (sys:payment_clearing) e idempotente.
  function paymentsSandboxAvailable() {
    return Boolean(config.payments
      && config.payments.sandboxMockEnabled && !config.isProduction);
  }

  function requirePaymentsSandbox() {
    if (!paymentsSandboxAvailable()) {
      throw new ApiError(501, 'payments_disabled',
        'Pagamentos desativados: loja em breve, sem checkout '
        + 'real/Pix. Sandbox mock só corre localmente fora de '
        + 'produção; nenhum pagamento foi processado.',
        { payments_enabled: false, payments_disabled: true,
          mode: payments.PAYMENTS_MODE });
    }
  }

  function paymentOrderView(row) {
    if (!row) return null;
    const product = payments.getCatalogProduct(row.product_id);
    return {
      id: row.id, user_id: row.user_id,
      username: row.username || undefined,
      character_id: row.character_id,
      product_id: row.product_id,
      product_name: product ? product.name : row.product_id,
      kind: row.kind, method: row.method,
      amount_cents: Number(row.amount_cents),
      amount_brl: entitlements.formatPriceBrl(Number(row.amount_cents)),
      currency: row.currency, prismas: Number(row.prismas) || 0,
      duration_days: row.duration_days,
      status: row.status, provider: row.provider,
      provider_ref: row.provider_ref,
      checkout_expires_at: row.checkout_expires_at,
      paid_at: row.paid_at, credited_at: row.credited_at,
      credited: Boolean(row.credited_at),
      ledger_transaction_id: row.ledger_transaction_id,
      entitlement_grant_id: row.entitlement_grant_id,
      metadata: parseJsonSafe(row.metadata_json, {}),
      mode: 'sandbox_mock', payments_enabled: false,
      created_at: row.created_at, updated_at: row.updated_at,
    };
  }

  async function expirePaymentOrderIfDue(order) {
    if (!order || order.status !== 'pending'
      || !order.checkout_expires_at
      || order.checkout_expires_at > nowIso()) return order;
    await db.run(`UPDATE payment_orders SET status = 'expired',
        updated_at = ? WHERE id = ? AND status = 'pending'`,
    [nowIso(), order.id]);
    return db.get('SELECT * FROM payment_orders WHERE id = ?', [order.id]);
  }

  /**
   * Crédito pós-webhook (dentro da transação do webhook). Prisma
   * entra pelo ledger (clearing -> personagem); VIP renova
   * acumulativamente; Fundador ganha serial único. Idempotente
   * por ordem: repetir nunca duplica saldo/dias/serial.
   */
  async function creditPaidPaymentOrder(order, ip) {
    if (order.credited_at) return { duplicate: true, credited: true };
    const nowText = nowIso();
    let ledgerTxId = order.ledger_transaction_id || null;
    let grantId = order.entitlement_grant_id || null;
    if (order.kind === 'prisma_pack') {
      const applied = await applyWalletDelta(order.character_id,
        'prismas', Number(order.prismas), 'payment_mock_credit',
        `payment-order:${order.id}`);
      const tx = await db.get(`SELECT id FROM ledger_transactions
        WHERE idempotency_key = ?`, [`wallet:${applied.entry.id}`]);
      ledgerTxId = tx ? tx.id : null;
    } else {
      const product = payments.getCatalogProduct(order.product_id);
      const existingGrant = await db.get(
        'SELECT * FROM entitlement_grants WHERE idempotency_key = ?',
        [`payment-order:${order.id}`]);
      if (existingGrant) {
        grantId = existingGrant.id;
      } else if (order.kind === 'vip') {
        const current = await db.get(
          'SELECT * FROM vip_entitlements WHERE user_id = ?',
          [order.user_id]);
        const nowMs = Date.now();
        const stillActive = current && current.status === 'active'
          && Date.parse(current.expires_at) > nowMs;
        const baseMs = stillActive
          ? Date.parse(current.expires_at) : nowMs;
        const expiresAt = new Date(baseMs
          + product.duration_days * 86400 * 1000).toISOString();
        const metadata = JSON.stringify({ sandbox_mock: true,
          payments_enabled: false, payment_order_id: order.id });
        if (current) {
          await db.run(`UPDATE vip_entitlements SET character_id = ?,
              product_id = ?, status = 'active', starts_at = ?,
              expires_at = ?, source = 'future_provider',
              external_ref = ?, idempotency_key = ?,
              metadata_json = ?, updated_at = ? WHERE id = ?`,
          [order.character_id, order.product_id,
            stillActive ? current.starts_at : nowText, expiresAt,
            order.provider_ref, `payment-order:${order.id}`,
            metadata, nowText, current.id]);
        } else {
          await db.run(`INSERT INTO vip_entitlements
            (id, user_id, character_id, product_id, status, starts_at,
             expires_at, source, external_ref, idempotency_key,
             metadata_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'active', ?, ?, 'future_provider',
                    ?, ?, ?, ?, ?)`,
          [security.newId(), order.user_id, order.character_id,
            order.product_id, nowText, expiresAt, order.provider_ref,
            `payment-order:${order.id}`, metadata, nowText, nowText]);
        }
        grantId = security.newId();
        await db.run(`INSERT INTO entitlement_grants
          (id, user_id, character_id, product_id, source, external_ref,
           idempotency_key, duration_days, resulting_expires_at,
           founder_serial, metadata_json, created_at)
          VALUES (?, ?, ?, ?, 'future_provider', ?, ?, ?, ?, NULL, ?, ?)`,
        [grantId, order.user_id, order.character_id, order.product_id,
          order.provider_ref, `payment-order:${order.id}`,
          product.duration_days, expiresAt, metadata, nowText]);
      } else { // founder_pack
        const current = await db.get(
          'SELECT * FROM founder_entitlements WHERE user_id = ?',
          [order.user_id]);
        if (current && current.status === 'active') {
          // Pago mas já Fundador: sem serial duplicado; fica alerta
          // GM (paid_not_credited) para reembolso manual mock.
          const metadata = { ...parseJsonSafe(order.metadata_json, {}),
            credit_blocked: 'founder_already_granted' };
          await db.run(`UPDATE payment_orders SET metadata_json = ?,
              updated_at = ? WHERE id = ?`,
          [JSON.stringify(metadata), nowText, order.id]);
          await flagSuspicious(order.user_id, order.character_id,
            'payment_paid_not_credited',
            { order_id: order.id, reason: 'founder_already_granted' });
          return { duplicate: false, credited: false,
            blocked: 'founder_already_granted' };
        }
        const maxRow = await db.get(
          'SELECT COALESCE(MAX(serial), 0) AS max_serial FROM founder_entitlements');
        const serial = Number(maxRow.max_serial) + 1;
        const metadata = JSON.stringify({ sandbox_mock: true,
          payments_enabled: false, payment_order_id: order.id });
        if (current) {
          await db.run(`UPDATE founder_entitlements SET
              character_id = ?, serial = ?, status = 'active',
              starts_at = ?, source = 'future_provider',
              external_ref = ?, idempotency_key = ?,
              metadata_json = ?, updated_at = ? WHERE id = ?`,
          [order.character_id, serial, nowText, order.provider_ref,
            `payment-order:${order.id}`, metadata, nowText, current.id]);
        } else {
          await db.run(`INSERT INTO founder_entitlements
            (id, user_id, character_id, product_id, serial, status,
             starts_at, expires_at, source, external_ref,
             idempotency_key, metadata_json, created_at, updated_at)
            VALUES (?, ?, ?, 'founder_pack', ?, 'active', ?, NULL,
                    'future_provider', ?, ?, ?, ?, ?)`,
          [security.newId(), order.user_id, order.character_id, serial,
            nowText, order.provider_ref, `payment-order:${order.id}`,
            metadata, nowText, nowText]);
        }
        grantId = security.newId();
        await db.run(`INSERT INTO entitlement_grants
          (id, user_id, character_id, product_id, source, external_ref,
           idempotency_key, duration_days, resulting_expires_at,
           founder_serial, metadata_json, created_at)
          VALUES (?, ?, ?, 'founder_pack', 'future_provider', ?, ?,
                  NULL, NULL, ?, ?, ?)`,
        [grantId, order.user_id, order.character_id, order.provider_ref,
          `payment-order:${order.id}`, serial, metadata, nowText]);
      }
    }
    await db.run(`UPDATE payment_orders SET credited_at = ?,
        ledger_transaction_id = ?, entitlement_grant_id = ?,
        updated_at = ? WHERE id = ?`,
    [nowText, ledgerTxId, grantId, nowText, order.id]);
    await notify(order.user_id, order.character_id, 'payment_mock_credited',
      `Ordem sandbox/mock paga e creditada: ${order.product_id} `
      + `(${entitlements.formatPriceBrl(Number(order.amount_cents))} `
      + 'de referência; nenhum dinheiro real).',
      { payment_order_id: order.id, mode: 'sandbox_mock' });
    await audit('system', null, 'payment.order_credited',
      'payment_order', order.id,
      { user_id: order.user_id, product_id: order.product_id,
        amount_cents: Number(order.amount_cents),
        mode: 'sandbox_mock', payments_enabled: false }, ip);
    return { duplicate: false, credited: true };
  }

  /**
   * Reversão mock (reembolso/chargeback) dentro de transação:
   * reverte Prismas no ledger até ao saldo (falta registada, sem
   * saldo negativo), suspende VIP/Fundador comprado, notifica,
   * sinaliza e audita (GM quando iniciado pelo painel).
   */
  async function reversePaidPaymentOrder(order, kind, source, reason,
    actor, ip) {
    if (order.status !== 'paid') {
      throw new ApiError(409, 'order_not_paid',
        `Ordem está ${order.status}; só ordem paga pode ser `
        + 'reembolsada/chargeback.');
    }
    const idempotencyKey = `payment-reversal:${order.id}:${kind}`;
    const existing = await db.get(
      'SELECT * FROM payment_reversals WHERE idempotency_key = ?',
      [idempotencyKey]);
    if (existing) return { reversal: existing, duplicate: true };
    let prismasReversed = 0;
    let prismasShortfall = 0;
    let ledgerTxId = null;
    let benefitsSuspended = 0;
    if (order.kind === 'prisma_pack' && Number(order.prismas) > 0) {
      const balance = await walletBalance(order.character_id, 'prismas');
      prismasReversed = Math.min(balance, Number(order.prismas));
      prismasShortfall = Number(order.prismas) - prismasReversed;
      if (prismasReversed > 0) {
        const applied = await applyWalletDelta(order.character_id,
          'prismas', -prismasReversed,
          kind === 'refund'
            ? 'payment_mock_refund' : 'payment_mock_chargeback',
          idempotencyKey);
        const tx = await db.get(`SELECT id FROM ledger_transactions
          WHERE idempotency_key = ?`, [`wallet:${applied.entry.id}`]);
        ledgerTxId = tx ? tx.id : null;
      }
      if (prismasShortfall > 0) benefitsSuspended = 1;
    } else if (order.kind === 'vip') {
      const current = await db.get(
        'SELECT * FROM vip_entitlements WHERE user_id = ?',
        [order.user_id]);
      if (current && current.status === 'active') {
        const product = payments.getCatalogProduct(order.product_id);
        const reduced = new Date(Date.parse(current.expires_at)
          - product.duration_days * 86400 * 1000).toISOString();
        const stillFuture = reduced > nowIso();
        await db.run(`UPDATE vip_entitlements SET expires_at = ?,
            status = ?, updated_at = ? WHERE id = ?`,
        [reduced, stillFuture ? 'active' : 'revoked', nowIso(),
          current.id]);
        benefitsSuspended = 1;
      }
    } else if (order.kind === 'founder') {
      const current = await db.get(
        'SELECT * FROM founder_entitlements WHERE user_id = ?',
        [order.user_id]);
      if (current && current.status === 'active') {
        await db.run(`UPDATE founder_entitlements SET
            status = 'revoked', updated_at = ? WHERE id = ?`,
        [nowIso(), current.id]);
        benefitsSuspended = 1;
      }
    }
    const reversal = {
      id: security.newId(), order_id: order.id,
      user_id: order.user_id, character_id: order.character_id,
      kind, amount_cents: Number(order.amount_cents),
      prismas_reversed: prismasReversed,
      prismas_shortfall: prismasShortfall,
      benefits_suspended: benefitsSuspended,
      source, reason: String(reason || '').slice(0, 500),
      decided_by: actor ? actor.name : 'webhook_mock',
      ledger_transaction_id: ledgerTxId,
      idempotency_key: idempotencyKey, created_at: nowIso(),
    };
    await db.run(`INSERT INTO payment_reversals
      (id, order_id, user_id, character_id, kind, amount_cents,
       prismas_reversed, prismas_shortfall, benefits_suspended,
       source, reason, decided_by, ledger_transaction_id,
       idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [reversal.id, reversal.order_id, reversal.user_id,
      reversal.character_id, reversal.kind, reversal.amount_cents,
      reversal.prismas_reversed, reversal.prismas_shortfall,
      reversal.benefits_suspended, reversal.source, reversal.reason,
      reversal.decided_by, reversal.ledger_transaction_id,
      reversal.idempotency_key, reversal.created_at]);
    await db.run(`UPDATE payment_orders SET status = ?,
        updated_at = ? WHERE id = ? AND status = 'paid'`,
    [kind === 'refund' ? 'refunded' : 'chargeback', nowIso(), order.id]);
    if (kind === 'chargeback' || prismasShortfall > 0) {
      await flagSuspicious(order.user_id, order.character_id,
        kind === 'chargeback'
          ? 'payment_chargeback_mock' : 'payment_refund_shortfall',
        { order_id: order.id, prismas_shortfall: prismasShortfall });
    }
    await notify(order.user_id, order.character_id,
      kind === 'refund' ? 'payment_refunded' : 'payment_chargeback',
      kind === 'refund'
        ? 'Reembolso sandbox/mock registado; benefício revertido '
          + 'no ledger (nenhum dinheiro real).'
        : 'Chargeback sandbox/mock registado; benefício suspenso '
          + 'até regularização (nenhum dinheiro real).',
      { payment_order_id: order.id, mode: 'sandbox_mock',
        prismas_shortfall: prismasShortfall });
    if (actor) {
      await gmAudit(actor, `gm.payment_${kind}_mock`, 'payment_order',
        order.id, { reason: reversal.reason,
          before: { status: 'paid' },
          after: { status: kind === 'refund' ? 'refunded' : 'chargeback',
            prismas_reversed: prismasReversed,
            prismas_shortfall: prismasShortfall,
            benefits_suspended: Boolean(benefitsSuspended) },
          details: { mode: 'sandbox_mock', payments_enabled: false,
            reversal_id: reversal.id } }, ip);
    } else {
      await audit('system', null, `payment.${kind}_mock`,
        'payment_order', order.id,
        { user_id: order.user_id, prismas_reversed: prismasReversed,
          prismas_shortfall: prismasShortfall,
          benefits_suspended: Boolean(benefitsSuspended),
          mode: 'sandbox_mock', payments_enabled: false }, ip);
    }
    return { reversal, duplicate: false };
  }

  async function handlePaymentsCatalog() {
    return { status: 200, body: payments.publicCatalog({
      sandboxMockAvailable: paymentsSandboxAvailable() }) };
  }

  async function handlePaymentsTerms() {
    return { status: 200, body: {
      payments_enabled: false, payments_disabled: true,
      mode: payments.PAYMENTS_MODE,
      versions: {
        purchase_terms: payments.TERMS_VERSION,
        refund_policy: payments.REFUND_POLICY_VERSION,
        privacy: payments.PRIVACY_VERSION,
      },
      texts_pt: payments.TERMS_TEXT_PT,
      limits: { ...payments.PURCHASE_LIMITS },
      activation_checklist: payments.ACTIVATION_CHECKLIST,
      providers_design: payments.PROVIDER_DESIGNS,
      note: 'Textos de desenho para revisão legal na ativação; '
        + 'pagamentos continuam desativados.',
    } };
  }

  async function handleCreateSandboxOrder(req, body, ip) {
    requirePaymentsSandbox(); // flag desligada recusa antes de tudo
    const { user } = await authenticate(req);
    requireObject(body);
    const product = payments.getCatalogProduct(body.product_id);
    if (!product) {
      throw badRequest('invalid_product_id',
        'product_id fora do catálogo BRL desenhado.');
    }
    const method = body.method === undefined ? 'pix_mock' : body.method;
    if (!['pix_mock', 'card_mock'].includes(method)) {
      throw badRequest('invalid_method',
        "method deve ser 'pix_mock' ou 'card_mock' (sandbox).");
    }
    const character = await ownedCharacter(user.id,
      String(body.character_id || ''));
    const idempotencyKey = validateIdempotencyKey(body.idempotency_key);
    if (!idempotencyKey) {
      throw badRequest('invalid_idempotency_key',
        'idempotency_key é obrigatória (8–128 caracteres).');
    }
    const consent = isPlainObject(body.consent) ? body.consent : {};
    if (consent.age_18_or_guardian !== true
      || consent.terms_version !== payments.TERMS_VERSION
      || consent.refund_policy_version !== payments.REFUND_POLICY_VERSION
      || consent.privacy_version !== payments.PRIVACY_VERSION) {
      throw new ApiError(422, 'consent_required',
        'Consentimento obrigatório: 18+ ou responsável legal + '
        + 'termos de compra/reembolso/privacidade nas versões '
        + 'atuais. Sem documentos reais neste desenho.',
        { terms_version: payments.TERMS_VERSION,
          refund_policy_version: payments.REFUND_POLICY_VERSION,
          privacy_version: payments.PRIVACY_VERSION,
          min_age_years: payments.PURCHASE_LIMITS.min_age_years });
    }
    const existing = await db.get(
      'SELECT * FROM payment_orders WHERE idempotency_key = ?',
      [idempotencyKey]);
    if (existing) {
      if (existing.user_id !== user.id
        || existing.product_id !== product.id
        || existing.character_id !== character.id) {
        throw new ApiError(409, 'idempotency_conflict',
          'idempotency_key já usado para outra ordem.');
      }
      const fresh = await expirePaymentOrderIfDue(existing);
      return { status: 200, body: { duplicate: true,
        order: paymentOrderView(fresh), payments_enabled: false } };
    }
    if (product.kind === 'founder') {
      const founder = await db.get(
        `SELECT id FROM founder_entitlements
         WHERE user_id = ? AND status = 'active'`, [user.id]);
      if (founder) {
        throw new ApiError(409, 'founder_already_granted',
          'Conta já tem o Pacote Fundador (um por conta).');
      }
    }
    const pending = await db.get(`SELECT COUNT(*) AS n
      FROM payment_orders WHERE user_id = ?
        AND status IN ('created', 'pending')`, [user.id]);
    if (Number(pending.n) >= payments.PURCHASE_LIMITS.max_pending_orders) {
      throw new ApiError(422, 'too_many_pending_orders',
        'Demasiadas ordens pendentes; conclui ou cancela uma.');
    }
    // Tetos anti-fraude móveis 24h/30d (ordens vivas/pagas).
    for (const [windowMs, cap, label] of [
      [24 * 3600 * 1000, payments.PURCHASE_LIMITS.daily_cap_cents, 'diário'],
      [30 * 24 * 3600 * 1000,
        payments.PURCHASE_LIMITS.monthly_cap_cents, 'mensal'],
    ]) {
      const since = new Date(Date.now() - windowMs).toISOString();
      const sum = await db.get(`SELECT COALESCE(SUM(amount_cents), 0)
          AS total FROM payment_orders WHERE user_id = ?
          AND created_at >= ?
          AND status IN ('created','pending','paid','refunded','chargeback')`,
      [user.id, since]);
      if (Number(sum.total) + product.price_cents > cap) {
        throw new ApiError(422, 'purchase_limit_exceeded',
          `Teto ${label} de compra atingido `
          + `(${entitlements.formatPriceBrl(cap)}).`,
          { cap_cents: cap, window: label });
      }
    }
    const order = {
      id: security.newId(), user_id: user.id,
      character_id: character.id, product_id: product.id,
      kind: product.kind, method,
      amount_cents: product.price_cents, currency: 'BRL',
      prismas: product.prismas || 0,
      duration_days: product.duration_days || null,
      status: 'created', provider: 'mock', provider_ref: null,
      idempotency_key: idempotencyKey,
      created_at: nowIso(), updated_at: nowIso(),
    };
    await db.transaction(async () => {
      await db.run(`INSERT INTO payment_orders
        (id, user_id, character_id, product_id, kind, method,
         amount_cents, currency, prismas, duration_days, status,
         provider, provider_ref, idempotency_key, metadata_json,
         created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'BRL', ?, ?, 'created', 'mock',
                NULL, ?, ?, ?, ?)`,
      [order.id, order.user_id, order.character_id, order.product_id,
        order.kind, order.method, order.amount_cents, order.prismas,
        order.duration_days, order.idempotency_key,
        JSON.stringify({ sandbox_mock: true, payments_enabled: false }),
        order.created_at, order.updated_at]);
      await db.run(`INSERT INTO payment_consents
        (id, user_id, order_id, age_18_or_guardian, terms_version,
         refund_policy_version, privacy_version, accepted_at)
        VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
      [security.newId(), user.id, order.id, payments.TERMS_VERSION,
        payments.REFUND_POLICY_VERSION, payments.PRIVACY_VERSION,
        nowIso()]);
      await audit('user', user.id, 'payment.order_created_sandbox',
        'payment_order', order.id,
        { product_id: product.id, amount_cents: product.price_cents,
          mode: 'sandbox_mock', payments_enabled: false }, ip);
    });
    return { status: 201, body: { duplicate: false,
      order: paymentOrderView(order), payments_enabled: false,
      note: 'Ordem sandbox/mock criada (estado created). Abre o '
        + 'checkout mock para ficar pending; crédito só após '
        + 'webhook assinado local.' } };
  }

  async function ownPaymentOrder(userId, orderId) {
    const row = await db.get(
      'SELECT * FROM payment_orders WHERE id = ? AND user_id = ?',
      [orderId, userId]);
    if (!row) throw notFound('Ordem');
    return expirePaymentOrderIfDue(row);
  }

  async function handleSandboxCheckout(req, orderId, ip) {
    requirePaymentsSandbox();
    const { user } = await authenticate(req);
    const order = await ownPaymentOrder(user.id, orderId);
    const provider = new payments.MockProvider({
      webhookSecret: config.payments.webhookSecret });
    if (order.status === 'pending' && order.provider_ref) {
      return { status: 200, body: { duplicate: true,
        order: paymentOrderView(order),
        checkout: { provider: 'mock',
          provider_ref: order.provider_ref, checkout_url: null,
          method: order.method,
          expires_at: order.checkout_expires_at,
          instructions: 'SANDBOX MOCK LOCAL: nada para pagar.' },
        payments_enabled: false } };
    }
    if (!payments.canTransition(order.status, 'pending')) {
      throw new ApiError(409, 'order_not_checkoutable',
        `Ordem está ${order.status}; checkout mock indisponível.`);
    }
    const checkout = provider.createCheckout(order);
    await db.transaction(async () => {
      await db.run(`UPDATE payment_orders SET status = 'pending',
          provider_ref = ?, checkout_expires_at = ?, updated_at = ?
          WHERE id = ? AND status = 'created'`,
      [checkout.provider_ref, checkout.expires_at, nowIso(), order.id]);
      await audit('user', user.id, 'payment.checkout_sandbox',
        'payment_order', order.id,
        { method: order.method, expires_at: checkout.expires_at,
          mode: 'sandbox_mock', payments_enabled: false }, ip);
    });
    const fresh = await db.get(
      'SELECT * FROM payment_orders WHERE id = ?', [order.id]);
    return { status: 200, body: { duplicate: false,
      order: paymentOrderView(fresh), checkout,
      payments_enabled: false } };
  }

  async function handleSandboxOrderCancel(req, orderId, ip) {
    requirePaymentsSandbox();
    const { user } = await authenticate(req);
    const order = await ownPaymentOrder(user.id, orderId);
    if (!payments.canTransition(order.status, 'cancelled')) {
      throw new ApiError(409, 'order_not_cancellable',
        `Ordem está ${order.status}; não pode ser cancelada.`);
    }
    await db.run(`UPDATE payment_orders SET status = 'cancelled',
        updated_at = ? WHERE id = ?`, [nowIso(), order.id]);
    await audit('user', user.id, 'payment.order_cancelled_sandbox',
      'payment_order', order.id, { mode: 'sandbox_mock' }, ip);
    const fresh = await db.get(
      'SELECT * FROM payment_orders WHERE id = ?', [order.id]);
    return { status: 200, body: { order: paymentOrderView(fresh),
      payments_enabled: false } };
  }

  async function handleMySandboxOrders(req) {
    requirePaymentsSandbox();
    const { user } = await authenticate(req);
    const rows = await db.all(`SELECT * FROM payment_orders
      WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`, [user.id]);
    const orders = [];
    for (const row of rows) {
      orders.push(paymentOrderView(await expirePaymentOrderIfDue(row)));
    }
    return { status: 200, body: { orders, payments_enabled: false,
      mode: 'sandbox_mock' } };
  }

  /**
   * Webhook mock assinado: HMAC + timestamp anti-replay +
   * idempotência por event_id. Respostas: 200 processado/duplicado/
   * ignorado (provedor para de repetir), 401 assinatura, 404 ordem
   * desconhecida (repetir depois), 422 valor/moeda divergente.
   */
  async function handleSandboxWebhook(req, body, ip) {
    requirePaymentsSandbox();
    const secret = config.payments && config.payments.webhookSecret;
    if (!secret) {
      throw new ApiError(503, 'sandbox_webhook_not_configured',
        'Segredo de webhook sandbox não configurado no servidor.');
    }
    const rawBody = req.rawBody || JSON.stringify(body || {});
    const verification = payments.verifyWebhookSignature(rawBody,
      req.headers['x-typemon-signature'], secret,
      Math.floor(Date.now() / 1000));
    if (!verification.ok) {
      throw new ApiError(401, verification.code,
        'Assinatura de webhook inválida ou expirada (anti-replay).');
    }
    requireObject(body);
    const eventId = typeof body.event_id === 'string'
      ? body.event_id.trim() : '';
    if (eventId.length < 8 || eventId.length > 128) {
      throw badRequest('invalid_event_id',
        'event_id deve ter 8–128 caracteres.');
    }
    const targetStatus = payments.WEBHOOK_EVENTS[body.type];
    if (!targetStatus) {
      throw badRequest('invalid_event_type',
        'type de evento de pagamento desconhecido.');
    }
    if (typeof body.provider_ref !== 'string' || !body.provider_ref) {
      throw badRequest('invalid_provider_ref', 'provider_ref em falta.');
    }
    const hash = payments.payloadHash(rawBody);
    const result = await db.transaction(async () => {
      const existingEvent = await db.get(`SELECT * FROM payment_events
        WHERE provider = 'mock' AND event_id = ?`, [eventId]);
      if (existingEvent) {
        if (existingEvent.payload_hash !== hash) {
          throw new ApiError(409, 'event_id_conflict',
            'event_id já usado com outro payload.');
        }
        const order = existingEvent.order_id
          ? await db.get('SELECT * FROM payment_orders WHERE id = ?',
            [existingEvent.order_id]) : null;
        return { duplicate: true, ignored: false,
          order_status: order ? order.status : null,
          credited: Boolean(order && order.credited_at) };
      }
      const order = await db.get(
        'SELECT * FROM payment_orders WHERE provider_ref = ?',
        [body.provider_ref]);
      if (!order) throw notFound('Ordem do webhook');
      if (Number(body.amount_cents) !== Number(order.amount_cents)
        || body.currency !== 'BRL') {
        throw new ApiError(422, 'amount_mismatch',
          'Valor/moeda do webhook não batem com a ordem; '
          + 'nada foi creditado.');
      }
      const insertEvent = async (resultKind) => {
        await db.run(`INSERT INTO payment_events
          (id, provider, event_id, event_type, order_id, provider_ref,
           payload_hash, signature_verified, result, created_at)
          VALUES (?, 'mock', ?, ?, ?, ?, ?, 1, ?, ?)`,
        [security.newId(), eventId, body.type, order.id,
          body.provider_ref, hash, resultKind, nowIso()]);
      };
      // Pix/checkout expirado: paid tardio não credita.
      if (targetStatus === 'paid' && order.status === 'pending'
        && order.checkout_expires_at
        && order.checkout_expires_at <= nowIso()) {
        await db.run(`UPDATE payment_orders SET status = 'expired',
            updated_at = ? WHERE id = ?`, [nowIso(), order.id]);
        await insertEvent('ignored');
        await flagSuspicious(order.user_id, order.character_id,
          'payment_paid_after_expiry', { order_id: order.id });
        return { duplicate: false, ignored: true,
          order_status: 'expired', credited: false,
          reason: 'paid_after_expiry' };
      }
      if (order.status === targetStatus) {
        await insertEvent('duplicate');
        return { duplicate: true, ignored: false,
          order_status: order.status,
          credited: Boolean(order.credited_at) };
      }
      if (!payments.canTransition(order.status, targetStatus)) {
        await insertEvent('ignored');
        return { duplicate: false, ignored: true,
          order_status: order.status,
          credited: Boolean(order.credited_at),
          reason: `invalid_transition_${order.status}_to_${targetStatus}` };
      }
      let credited = false;
      if (targetStatus === 'paid') {
        await db.run(`UPDATE payment_orders SET status = 'paid',
            paid_at = ?, updated_at = ? WHERE id = ?`,
        [nowIso(), nowIso(), order.id]);
        const fresh = await db.get(
          'SELECT * FROM payment_orders WHERE id = ?', [order.id]);
        const credit = await creditPaidPaymentOrder(fresh, ip);
        credited = credit.credited;
      } else if (targetStatus === 'refunded'
        || targetStatus === 'chargeback') {
        await reversePaidPaymentOrder(order,
          targetStatus === 'refunded' ? 'refund' : 'chargeback',
          'webhook_mock', `webhook ${body.type}`, null, ip);
      } else {
        await db.run(`UPDATE payment_orders SET status = ?,
            updated_at = ? WHERE id = ?`,
        [targetStatus, nowIso(), order.id]);
      }
      await insertEvent('processed');
      const fresh = await db.get(
        'SELECT * FROM payment_orders WHERE id = ?', [order.id]);
      return { duplicate: false, ignored: false,
        order_status: fresh.status,
        credited: Boolean(fresh.credited_at) || credited };
    });
    return { status: 200, body: { received: true, ...result,
      payments_enabled: false, mode: 'sandbox_mock' } };
  }

  async function paymentAlerts() {
    const alerts = [];
    if (!paymentsSandboxAvailable()) {
      alerts.push({ type: 'payments_disabled',
        message: 'Pagamentos reais desligados (payments_disabled); '
          + 'sandbox mock só local fora de produção.' });
    }
    const paidNotCredited = await db.all(`SELECT id, product_id
      FROM payment_orders WHERE status = 'paid'
        AND credited_at IS NULL LIMIT 20`);
    for (const row of paidNotCredited) {
      alerts.push({ type: 'paid_not_credited', order_id: row.id,
        message: `Ordem paga sem crédito (${row.product_id}): `
          + 'rever/reembolsar mock.' });
    }
    const pendingDue = await db.all(`SELECT id FROM payment_orders
      WHERE status = 'pending' AND checkout_expires_at <= ? LIMIT 20`,
    [nowIso()]);
    for (const row of pendingDue) {
      alerts.push({ type: 'pending_past_expiry', order_id: row.id,
        message: 'Ordem pendente passou da expiração Pix/checkout.' });
    }
    const chargebacks = await db.all(`SELECT id FROM payment_orders
      WHERE status = 'chargeback' ORDER BY updated_at DESC LIMIT 20`);
    for (const row of chargebacks) {
      alerts.push({ type: 'chargeback', order_id: row.id,
        message: 'Chargeback mock registado; benefícios suspensos.' });
    }
    const shortfalls = await db.all(`SELECT order_id, prismas_shortfall
      FROM payment_reversals WHERE prismas_shortfall > 0
      ORDER BY created_at DESC LIMIT 20`);
    for (const row of shortfalls) {
      alerts.push({ type: 'reversal_shortfall', order_id: row.order_id,
        message: `Reversão com falta de ${row.prismas_shortfall} `
          + 'Prismas (saldo insuficiente já gasto).' });
    }
    const ignored = await db.all(`SELECT event_id, event_type, order_id
      FROM payment_events WHERE result = 'ignored'
      ORDER BY created_at DESC LIMIT 20`);
    for (const row of ignored) {
      alerts.push({ type: 'webhook_ignored', order_id: row.order_id,
        message: `Webhook ignorado ${row.event_type} (${row.event_id}).` });
    }
    return alerts;
  }

  async function handleGmPayments(req, url, ip) {
    await requireAdmin(req, 'payments.read', ip);
    const status = url.searchParams.get('status');
    const rows = status && status !== 'all'
      ? await db.all(`SELECT o.*, u.username FROM payment_orders o
          JOIN users u ON u.id = o.user_id WHERE o.status = ?
          ORDER BY o.created_at DESC LIMIT 100`, [status])
      : await db.all(`SELECT o.*, u.username FROM payment_orders o
          JOIN users u ON u.id = o.user_id
          ORDER BY o.created_at DESC LIMIT 100`);
    const orders = [];
    for (const row of rows) {
      const fresh = await expirePaymentOrderIfDue(row);
      orders.push(paymentOrderView({ ...fresh, username: row.username }));
    }
    const counts = {};
    for (const state of payments.ORDER_STATES) {
      counts[state] = { count: 0, amount_cents: 0 };
    }
    const all = await db.all(`SELECT status, COUNT(*) AS n,
        COALESCE(SUM(amount_cents), 0) AS total
      FROM payment_orders GROUP BY status`);
    for (const row of all) {
      if (counts[row.status]) {
        counts[row.status] = { count: Number(row.n),
          amount_cents: Number(row.total) };
      }
    }
    const reversals = await db.all(`SELECT * FROM payment_reversals
      ORDER BY created_at DESC LIMIT 50`);
    const closes = await db.all(`SELECT * FROM payment_daily_closes
      ORDER BY day_key DESC LIMIT 14`);
    return { status: 200, body: {
      payments_enabled: false, payments_disabled: true,
      mode: payments.PAYMENTS_MODE,
      sandbox_mock_available: paymentsSandboxAvailable(),
      catalog: payments.publicCatalog({
        sandboxMockAvailable: paymentsSandboxAvailable() }),
      providers_design: payments.PROVIDER_DESIGNS,
      activation_checklist: payments.ACTIVATION_CHECKLIST,
      terms: { versions: {
        purchase_terms: payments.TERMS_VERSION,
        refund_policy: payments.REFUND_POLICY_VERSION,
        privacy: payments.PRIVACY_VERSION },
        texts_pt: payments.TERMS_TEXT_PT },
      counts, orders,
      reversals: reversals.map((r) => ({ ...r,
        amount_brl: entitlements.formatPriceBrl(Number(r.amount_cents)),
        benefits_suspended: Boolean(r.benefits_suspended) })),
      daily_closes: closes.map((c) => ({ day_key: c.day_key,
        summary: parseJsonSafe(c.summary_json, {}),
        closed_by: c.closed_by, updated_at: c.updated_at })),
      alerts: await paymentAlerts(),
      note: 'Aba Pagamentos (desenho sandbox/mock): ordens mock, '
        + 'estados, reconciliação e relatórios BRL. Nenhum botão '
        + 'cobra dinheiro real.',
    } };
  }

  async function handleGmPaymentOrderDetail(req, orderId, ip) {
    await requireAdmin(req, 'payments.read', ip);
    const row = await db.get(`SELECT o.*, u.username
      FROM payment_orders o JOIN users u ON u.id = o.user_id
      WHERE o.id = ?`, [orderId]);
    if (!row) throw notFound('Ordem');
    const fresh = await expirePaymentOrderIfDue(row);
    const events = await db.all(`SELECT event_id, event_type, result,
        signature_verified, created_at FROM payment_events
      WHERE order_id = ? ORDER BY created_at`, [orderId]);
    const reversals = await db.all(`SELECT * FROM payment_reversals
      WHERE order_id = ? ORDER BY created_at`, [orderId]);
    const consents = await db.all(`SELECT age_18_or_guardian,
        terms_version, refund_policy_version, privacy_version,
        accepted_at FROM payment_consents WHERE order_id = ?`,
    [orderId]);
    return { status: 200, body: {
      order: paymentOrderView({ ...fresh, username: row.username }),
      events, reversals, consents, payments_enabled: false } };
  }

  async function handleGmPaymentReconcile(req, body, ip) {
    const actor = await requireAdmin(req, 'payments.read', ip);
    requireObject(body);
    const providerRows = Array.isArray(body.provider_rows)
      ? body.provider_rows.slice(0, 500) : null;
    if (!providerRows) {
      throw badRequest('invalid_provider_rows',
        'provider_rows deve ser uma lista (ficheiro mock rotulado).');
    }
    const rows = await db.all(`SELECT * FROM payment_orders
      ORDER BY created_at DESC LIMIT 500`);
    const orders = rows.map((row) => ({
      id: row.id, provider_ref: row.provider_ref,
      amount_cents: Number(row.amount_cents), status: row.status,
      credited: Boolean(row.credited_at) }));
    const report = payments.reconcileProvider(providerRows, orders);
    await gmAudit(actor, 'gm.payment_reconcile_mock', 'payments', 'mock', {
      reason: 'reconciliação provedor mock ↔ ordens/ledger',
      after: { ok: report.ok, divergences: report.divergences.length,
        diff_cents: report.diff_cents },
      details: { provider_rows: providerRows.length,
        mode: 'sandbox_mock', payments_enabled: false },
    }, ip);
    return { status: 200, body: { reconciliation: report,
      payments_enabled: false } };
  }

  async function handleGmPaymentDailyClose(req, body, ip) {
    const actor = await requireAdmin(req, 'payments.manage', ip);
    const reason = requireReasonConfirm(body);
    const dayKey = typeof body.day_key === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(body.day_key)
      ? body.day_key : ledger.rewardDayKey(new Date());
    const rows = await db.all(`SELECT * FROM payment_orders
      WHERE substr(created_at, 1, 10) = ?
         OR substr(paid_at, 1, 10) = ?
      ORDER BY created_at LIMIT 5000`, [dayKey, dayKey]);
    const summary = payments.dailyClose(rows.map((row) => ({
      status: row.status, amount_cents: Number(row.amount_cents),
      created_at: row.created_at, paid_at: row.paid_at })), dayKey);
    await db.transaction(async () => {
      await db.run(`INSERT INTO payment_daily_closes
        (day_key, summary_json, closed_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (day_key) DO UPDATE SET
          summary_json = excluded.summary_json,
          closed_by = excluded.closed_by,
          updated_at = excluded.updated_at`,
      [dayKey, JSON.stringify(summary), actor.name, nowIso(), nowIso()]);
      await gmAudit(actor, 'gm.payment_daily_close_mock', 'payments',
        dayKey, { reason,
          after: { orders: summary.orders,
            net_cents: summary.net_cents,
            gross_paid_cents: summary.gross_paid_cents },
          details: { mode: 'sandbox_mock', payments_enabled: false } },
      ip);
    });
    return { status: 200, body: { daily_close: summary,
      payments_enabled: false } };
  }

  async function handleGmPaymentExport(req, url, ip) {
    const actor = await requireAdmin(req, 'payments.export', ip);
    const format = (url.searchParams.get('format') || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) {
      throw badRequest('invalid_format', 'format deve ser json ou csv.');
    }
    const rows = await db.all(`SELECT o.*, u.username
      FROM payment_orders o JOIN users u ON u.id = o.user_id
      ORDER BY o.created_at LIMIT 5000`);
    const orders = rows.map((row) => paymentOrderView(row));
    await gmAudit(actor, 'gm.payment_export_mock', 'payments', 'mock', {
      reason: `exportação ${format} (${orders.length} ordens mock)`,
      details: { format, rows: orders.length,
        mode: 'sandbox_mock', payments_enabled: false },
    }, ip);
    if (format === 'csv') {
      const header = ['id', 'created_at', 'username', 'product_id',
        'kind', 'method', 'amount_cents', 'amount_brl', 'currency',
        'status', 'provider', 'provider_ref', 'paid_at',
        'credited_at', 'mode'];
      const lines = [header.join(';')];
      for (const order of orders) {
        lines.push(header.map((key) => csvEscape(
          key === 'mode' ? 'sandbox_mock' : order[key])).join(';'));
      }
      return { status: 200, body: `${lines.join('\n')}\n`,
        content_type: 'text/csv; charset=utf-8' };
    }
    return { status: 200, body: {
      format: 'typemon-payments-sandbox-mock-v1',
      currency_official: 'BRL', payments_enabled: false,
      note: 'Relatório BRL de ordens sandbox/mock; nenhum dinheiro '
        + 'real. Exportação auditada no painel GM.',
      orders,
    } };
  }

  async function handleGmPaymentReverse(req, orderId, body, ip) {
    const actor = await requireAdmin(req, 'payments.manage', ip);
    requirePaymentsSandbox();
    const reason = requireReasonConfirm(body);
    if (!['refund', 'chargeback'].includes(body.kind)) {
      throw badRequest('invalid_kind',
        "kind deve ser 'refund' ou 'chargeback'.");
    }
    const result = await db.transaction(async () => {
      const order = await db.get(
        'SELECT * FROM payment_orders WHERE id = ?', [orderId]);
      if (!order) throw notFound('Ordem');
      const reversal = await reversePaidPaymentOrder(order, body.kind,
        'gm_mock', reason, actor, ip);
      const fresh = await db.get(
        'SELECT * FROM payment_orders WHERE id = ?', [orderId]);
      return { ...reversal, order: fresh };
    });
    return { status: 200, body: { duplicate: result.duplicate,
      reversal: result.reversal,
      order: paymentOrderView(result.order),
      payments_enabled: false } };
  }

  async function route(req, url, body, ip) {
    const method = req.method;
    let seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    // 0.26.0 estado público de lançamento (sem segredos/PII): a página
    // oficial e o cliente mostram isto; URL só se configurada pelo Renan.
    if (method === 'GET' && url.pathname === '/api/status') {
      let online = 0;
      try {
        const cutoff = new Date(Date.now() - ((config.limits && config.limits.presenceTtlSeconds) || 90) * 1000).toISOString();
        online = (await db.get('SELECT COUNT(*) AS n FROM presence WHERE last_seen_at > ?', [cutoff])).n;
      } catch { online = 0; }
      const community = await communityStatus();
      return { status: 200, body: {
        status: config.maintenanceMode ? 'maintenance' : 'ok',
        version: VERSION, time: nowIso(),
        server_id: config.serverId, server_name: config.serverName,
        online, payments_enabled: false,
        maintenance: Boolean(config.maintenanceMode),
        public_site_url: config.publicSiteUrl || null,
        topidle: { configured: Boolean(config.topidle && config.topidle.webhookSecret),
          game_id_configured: Boolean(config.topidle && config.topidle.gameId),
          // 0.27.0 kit final: prémio virtual público (sem segredos).
          reward: { prismas: (config.topidle && config.topidle.rewardPrismas) || 5,
            item: (config.topidle && config.topidle.rewardItem) || 'isca',
            item_quantity: (config.topidle && config.topidle.rewardItemQuantity) || 1,
            catchboll: ledger.TOPIDLE_REWARD_BALL,
            virtual_only: true },
          vote_note: 'Votar é bónus com recompensa virtual; nunca é preciso votar para jogar. Sem cadastro, nenhum URL é anunciado.' },
        // 0.27.0 social polish: limites públicos p/ cliente/site honestos.
        social: {
          presence_ttl_seconds: (config.limits && config.limits.presenceTtlSeconds) || 90,
          chat_max_length: (config.limits && config.limits.chatMaxLength) || 280,
          chat_moderated: true, chat_links_allowed: false,
          pvp_friendly: true, pvp_prismas_at_stake: false,
          trades_double_confirmation: true,
          market_fee_percent: (config.limits && config.limits.marketFeePercent) || 5,
          notifications: true,
          note: 'Presença/chat/PvP/trocas/Market reais entre jogadores; nenhum jogador fictício.',
        },
        // 0.28.0 conteúdo vivo: rota da semana determinística (espelha
        // o cliente; sem FOMO, recompensas só no cliente/save local).
        live_content: (() => {
          const rotas = [
            ['floresta', 'Floresta Prisma', 'Rota das Clareiras Cantantes'],
            ['praia', 'Praia Prisma', 'Rota da Maré de Pérolas'],
            ['caverna', 'Caverna Prisma', 'Rota dos Ecos de Cristal'],
            ['vulcao', 'Vulcão Prisma', 'Rota da Cinza Dourada'],
            ['neve', 'Vale Nevado Prisma', 'Rota da Aurora Silenciosa'],
            ['ceu', 'Ilhas do Céu Prisma', 'Rota das Cartas ao Vento']];
          const d = new Date();
          const day = (d.getUTCDay() + 6) % 7; // segunda=0
          const thursday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
          const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
          const week = Math.floor((thursday - yearStart) / 604800000) + 1;
          const weekKey = thursday.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
          const n = thursday.getUTCFullYear() * 53 + week;
          const rota = rotas[Math.abs(n) % rotas.length];
          const next = rotas[(Math.abs(n) + 1) % rotas.length];
          return { rota_viva: true, week_key: weekKey, biome: rota[0],
            biome_name: rota[1], route_name: rota[2],
            next_biome: next[0], next_route_name: next[2],
            no_fomo: true,
            note: 'Um bioma em destaque por semana com NPC guia, missões calmas, coleção permanente e diário de campo; recompensas completas são entregues automaticamente na virada.' };
        })(),
        // 0.29.0 mundo habitado: presença no mapa honesta (só jogadores
        // reais com heartbeat; posição opcional/consentida, TTL 90s).
        world_presence: { positions: true, position_optional: true,
          ttl_seconds: (config.limits && config.limits.presenceTtlSeconds) || 90,
          culling_radius: 1400, max_markers: 24,
          activities: ['explorar', 'cacar', 'batalha', 'cidade', 'chat', 'menu', 'rota_viva'],
          note: 'Jogadores reais aparecem no mapa quando partilham posição; sem jogadores fictícios. NPCs são identificados como NPC.' },
        // 0.30.0 lançamento público 1.0-beta: jornada de estreia e
        // auditoria anunciadas sem PII/segredos (progresso é do save).
        public_beta: { label: '1.0-beta', journey: true,
          milestones: ['professor', 'primeira_captura', 'equipa_3',
            'primeiro_ginasio', 'explorar', 'rota_viva', 'conta_online',
            'social'],
          tutorial_skippable: true, first_capture_guided: true,
          first_gym_guided: true, retention_no_fomo: true,
          accessibility_audit: true, empty_error_states: true,
          payments_enabled: false,
          note: 'Jornada de estreia de 8 marcos a partir do progresso real, tutorial pulável, retenção sem FOMO e auditoria uma-mão/acessibilidade. Sem dinheiro real.' },
        // 0.31.0 comunidade viva: evento da semana + objetivo global real.
        community,
        // 0.33.0 GM/Concierge: painel RBAC + tickets + anúncios.
        // Sem dados admin aqui; dinheiro real continua desligado.
        gm: { panel: true, panel_path: '/admin', rbac: true,
          audit_hash_chain: true, support_tickets: true,
          announcements: true, payments_enabled: false,
          note: 'Painel GM em /admin exige login admin. Suporte por ticket no jogo; Prismas virtuais.' },
          // 0.34.0 ledger Prisma + recompensas presença/login/voto.
        ledger_rewards: { ledger_double_entry: true,
          login_calendar_days: 30, login_day_30_prismas: 10,
          login_day_30_legendary_rank: 'S',
          presence_milestones_minutes: [15, 30, 60, 120, 240],
          presence_anti_afk: true,
          vote_catchboll: ledger.TOPIDLE_REWARD_BALL,
          vip_7_prisma_price: ledger.VIP_7_PRISMA_PRICE,
          currency_official: 'BRL',
          prisma_brl_reference_cents: ledger.PRISMA_BRL_REFERENCE_CENTS,
          payments_enabled: false,
          note: 'Calendário 30 dias acumulados sem reset: Catchboll e '
            + 'moedas crescentes; dia 30 = Lendário S + 10 Prismas '
            + '(= VIP 7 dias por Prismas). Presença ativa anti-AFK. '
            + 'Fundador só R$ 100 no checkout futuro.' },
        // 0.35.0 pagamento oficial desenhado em sandbox/mock:
        // catálogo BRL, ordens/webhook/reconciliação testados
        // localmente; dinheiro real continua DESLIGADO.
        payments_design: { payments_enabled: false,
          payments_disabled: true, mode: payments.PAYMENTS_MODE,
          sandbox_mock_available: paymentsSandboxAvailable(),
          currency_official: 'BRL',
          catalog_products: payments.CATALOG.map((prod) => prod.id),
          order_states: payments.ORDER_STATES,
          credit_only_after_signed_webhook: true,
          no_loot_box: true, no_cash_out: true,
          min_age_years: payments.PURCHASE_LIMITS.min_age_years,
          daily_cap_cents: payments.PURCHASE_LIMITS.daily_cap_cents,
          monthly_cap_cents: payments.PURCHASE_LIMITS.monthly_cap_cents,
          note: 'Loja R$ em breve/pagamentos desativados. VIP '
            + '7 dias por 10 Prismas e teste 1 dia continuam; '
            + 'Fundador só R$ 100 no checkout oficial futuro.' },
        announcements: await activeAnnouncements(),
        // 0.32.0 comunidade online real: clãs/chat/ranked opt-in.
        online_community: { clans: true, clan_chat_moderated: true,
          clan_capacity: CLAN_CAPACITY, ranked_online: true,
          ranked_opt_in: true, ranked_prismas_at_stake: false,
          ranked_anti_farm_pair_per_day: 3,
          note: 'Clãs e ranked de jogadores reais do Galático; leaderboard só com opt-in, sem Prismas em jogo e sem jogadores fictícios.' },
        capture: { official_encounters: true,
          note: 'Online: espécie/rank/shiny e cada tentativa de captura são rolados pelo servidor. Offline: captura local não verificada.' },
        // 0.26.0 compatibilidade: cliente compara version/min_client_version
        // e mostra aviso honesto se o servidor estiver atrás (redeploy).
        min_client_version: '0.21.0',
        features: ['contas', 'presenca', 'chat_moderado', 'pvp_amigavel',
          'trocas_dupla_confirmacao', 'market_escrow', 'leilao',
          'captura_oficial', 'supremos_serial_global', 'notificacoes',
          'rgpd_export_delete', 'topidle_webhook',
          'social_polish_confirmacao_2_toques', 'topidle_kit_final',
          'rota_viva_semanal', 'conteudo_vivo_sem_fomo', 'topidle_pronto',
          'mundo_habitado_presenca_mapa', 'convites_pvp_troca_mapa',
          'chat_contextual_baloes',
          'public_beta_1_0', 'jornada_estreia', 'auditoria_acessibilidade',
          'comunidade_viva', 'evento_comunitario_semanal', 'objetivo_global',
          'cla_online', 'chat_cla_moderado', 'ranked_online_seguro',
          'painel_gm_rbac', 'auditoria_hash_chain', 'tickets_suporte',
          'anuncios_in_game', 'moderacao_gm',
          'ledger_prisma_dupla_entrada', 'calendario_login_30_dias',
          'presenca_ativa_anti_afk', 'voto_catchboll',
          'vip_7_por_10_prismas', 'reconciliacao_relatorios_brl',
          'pagamentos_sandbox_mock_desativados',
          'catalogo_brl_em_breve', 'webhook_mock_assinado_idempotente',
          'reconciliacao_provedor_ledger_mock'],
        cold_start_note: 'Plano grátis do Render dorme após ~15 min; o primeiro pedido pode demorar até ~1 min.',
      } };
    }

    if (method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health')) {
      try {
        await db.ping();
      } catch {
        return { status: 503, body: { status: 'error', version: VERSION, time: nowIso(),
          server_id: config.serverId, server_name: config.serverName } };
      }
      let online = 0;
      try {
        const cutoff = new Date(Date.now() - ((config.limits && config.limits.presenceTtlSeconds) || 90) * 1000).toISOString();
        online = (await db.get('SELECT COUNT(*) AS n FROM presence WHERE last_seen_at > ?', [cutoff])).n;
      } catch { online = 0; }
      return { status: 200, body: { status: 'ok', version: VERSION, time: nowIso(),
        server_id: config.serverId, server_name: config.serverName,
        database: db.kind, payments_enabled: false,
        gm_panel: true, support_tickets: true,
        ledger_prisma: true, rewards_presence_login: true,
        payments_design_sandbox_mock: true,
        maintenance: Boolean(config.maintenanceMode),
        min_client_version: '0.21.0',
        uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
        servers: config.servers.map((srv) => srv.id === config.serverId
          ? { ...srv, status: 'online', online } : { ...srv, online: null }) } };
    }

    // 0.31.0 comunidade: leitura pública do objetivo global e envio
    // autenticado idempotente (máximo por personagem/semana, com teto).
    if (method === 'GET' && url.pathname === '/api/community') {
      return { status: 200, body: { community: await communityStatus() } };
    }
    if (method === 'POST' && url.pathname === '/api/community/contribute') {
      if (config.maintenanceMode) {
        throw new ApiError(503, 'maintenance',
          'Servidor Galático em manutenção. O modo local continua disponível; tente de novo daqui a pouco.');
      }
      const { user } = await authenticate(req);
      requireObject(body);
      const character = await ownedCharacter(user.id, String(body.character_id || ''));
      const amountRaw = Number(body.amount);
      if (!Number.isFinite(amountRaw) || amountRaw < 0) {
        throw new ApiError(422, 'invalid_amount', 'Contribuição inválida.');
      }
      const { weekKey, number } = isoWeek();
      const event = COMMUNITY_EVENTS[Math.abs(number) % COMMUNITY_EVENTS.length];
      const amount = Math.min(Math.floor(amountRaw), event.cap);
      const existing = await db.get(`SELECT amount FROM community_contributions
        WHERE character_id = ? AND week_key = ?`, [character.id, weekKey]);
      const stored = Math.max(existing ? Number(existing.amount) || 0 : 0, amount);
      if (existing) {
        await db.run(`UPDATE community_contributions SET amount = ?,
          event_id = ?, updated_at = ? WHERE character_id = ? AND week_key = ?`,
          [stored, event.id, nowIso(), character.id, weekKey]);
      } else {
        await db.run(`INSERT INTO community_contributions
          (character_id, week_key, event_id, amount, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
          [character.id, weekKey, event.id, stored, nowIso(), nowIso()]);
      }
      await audit('user', user.id, 'community.contribute', 'character',
        character.id, { week_key: weekKey, event_id: event.id, amount: stored }, ip);
      return { status: 200, body: { community: await communityStatus(character.id),
        duplicate_safe: true } };
    }

    // 0.33.0 anúncios ativos (público, sem dados pessoais) e shell do
    // painel GM (sem dados; tudo exige login admin via API).
    if (method === 'GET' && url.pathname === '/api/announcements') {
      return { status: 200, body: { announcements: await activeAnnouncements() } };
    }
    if (method === 'GET' && (url.pathname === '/admin' || url.pathname === '/admin/')) {
      return { status: 200, body: gmPage.HTML, content_type: 'text/html; charset=utf-8' };
    }
    if (method === 'GET' && url.pathname === '/admin/app.js') {
      return { status: 200, body: gmPage.JS, content_type: 'text/javascript; charset=utf-8' };
    }
    if (method === 'GET' && url.pathname === '/admin/styles.css') {
      return { status: 200, body: gmPage.CSS, content_type: 'text/css; charset=utf-8' };
    }

    // Alias sem prefixo: /supremes == /api/supremes (idem entitlements/payments).
    if (['supremes', 'auctions', 'entitlements', 'payments'].includes(seg[0])) {
      seg = ['api', ...seg];
    }

    // 0.23.0 webhook TopIdle (assinado; sem sessão de jogador).
    if (method === 'POST' && url.pathname === '/api/webhooks/topidle') {
      return (await handleTopIdleWebhook(req, body, ip));
    }

    if (seg[0] !== 'api') throw notFound('Rota');

    // Manutenção (0.26.0): mutações de jogadores pausadas com erro claro;
    // leitura, health/status, admin e webhook TopIdle continuam.
    if (config.maintenanceMode && method !== 'GET'
      && seg[1] !== 'admin' && seg[1] !== 'webhooks'
      && !(seg[1] === 'auth' && seg[2] === 'logout')) {
      throw new ApiError(503, 'maintenance',
        'Servidor Galático em manutenção. O modo local continua disponível; tente de novo daqui a pouco.');
    }

    // auth
    if (seg[1] === 'auth') {
      if (method === 'POST' && seg[2] === 'register' && seg.length === 3) return (await handleRegister(req, body, ip));
      if (method === 'POST' && seg[2] === 'login' && seg.length === 3) return (await handleLogin(req, body, ip));
      if (method === 'POST' && seg[2] === 'logout' && seg.length === 3) return (await handleLogout(req, ip));
      if (method === 'POST' && seg[2] === 'logout-all' && seg.length === 3) return (await handleLogout(req, ip, { all: true }));
      if (method === 'POST' && seg[2] === 'change-password' && seg.length === 3) return (await handleChangePassword(req, body, ip));
      throw notFound('Rota');
    }

    if (seg[1] === 'servers' && method === 'GET' && seg.length === 2) {
      const cutoff = new Date(Date.now() - ((config.limits && config.limits.presenceTtlSeconds) || 90) * 1000).toISOString();
      const online = (await db.get('SELECT COUNT(*) AS n FROM presence WHERE last_seen_at > ?', [cutoff])).n;
      return { status: 200, body: { server_id: config.serverId,
        server_name: config.serverName,
        servers: config.servers.map((srv) => srv.id === config.serverId
          ? { ...srv, status: 'online', online } : { ...srv, online: null }) } };
    }

    if (seg[1] === 'me' && method === 'GET' && seg.length === 2) {
      const { user } = (await authenticate(req));
      const characters = (await db.all(
        'SELECT * FROM characters WHERE user_id = ? ORDER BY created_at', [user.id])).map((row) => publicCharacter(row, { includeSaveState: false }));
      return { status: 200, body: { user: publicUser(user), characters } };
    }

    if (seg[1] === 'me' && seg[2] === 'online' && method === 'GET' && seg.length === 3) {
      return (await handleMeOnline(req, ip));
    }
    if (seg[1] === 'me' && seg[2] === 'entitlements' && method === 'GET' && seg.length === 3) {
      return (await handleMyEntitlements(req, ip));
    }
    if (seg[1] === 'me' && seg[2] === 'data-export' && method === 'GET' && seg.length === 3) {
      return (await handleDataExport(req, ip));
    }
    if (seg[1] === 'me' && seg[2] === 'delete-account' && method === 'POST' && seg.length === 3) {
      return (await handleDeleteAccount(req, body, ip));
    }

    // personagens e sub-recursos
    if (seg[1] === 'characters') {
      if (seg.length === 2 && method === 'GET') {
        const { user } = (await authenticate(req));
        const characters = (await db.all(
          'SELECT * FROM characters WHERE user_id = ? ORDER BY created_at', [user.id])).map((row) => publicCharacter(row, { includeSaveState: false }));
        return { status: 200, body: { characters } };
      }
      if (seg.length === 2 && method === 'POST') return (await handleCreateCharacter(req, body, ip));

      const characterId = seg[2];
      if (seg.length === 3 && method === 'GET') {
        const { user } = (await authenticate(req));
        return { status: 200, body: { character: publicCharacter((await ownedCharacter(user.id, characterId))) } };
      }
      if (seg.length === 3 && method === 'PATCH') return (await handleRenameCharacter(req, characterId, body, ip));
      if (seg.length === 4 && seg[3] === 'save-state' && (method === 'PUT' || method === 'PATCH')) {
        return (await handleUpdateSaveState(req, characterId, body, ip));
      }
      if (seg.length === 4 && seg[3] === 'inventory' && method === 'GET') {
        const { user } = (await authenticate(req));
        const character = (await ownedCharacter(user.id, characterId));
        const items = (await db.all(`SELECT item_id, quantity, updated_at FROM inventory
          WHERE character_id = ? AND quantity > 0 ORDER BY item_id`, [character.id]));
        return { status: 200, body: { character_id: character.id, items } };
      }
      if (seg.length === 5 && seg[3] === 'inventory' && seg[4] === 'delta' && method === 'POST') {
        return (await handleInventoryDelta(req, characterId, body, ip));
      }
      if (seg.length === 4 && seg[3] === 'wallet' && method === 'GET') {
        const { user } = (await authenticate(req));
        const character = (await ownedCharacter(user.id, characterId));
        const balances = {};
        for (const row of (await db.all(`SELECT currency, COALESCE(SUM(amount), 0) AS balance
          FROM wallet_ledger WHERE character_id = ? GROUP BY currency`, [character.id]))) {
          balances[row.currency] = row.balance;
        }
        if (balances.prismas === undefined) balances.prismas = 0;
        const ledger = (await db.all(`SELECT id, currency, amount, balance_after, reason, created_at
          FROM wallet_ledger WHERE character_id = ?
          ORDER BY created_at DESC, id DESC LIMIT 50`, [character.id]));
        return { status: 200, body: { character_id: character.id, balances, ledger } };
      }
      if (seg.length === 5 && seg[3] === 'wallet' && seg[4] === 'delta' && method === 'POST') {
        return (await handleWalletDelta(req, characterId, body, ip));
      }
      if (seg.length === 4 && seg[3] === 'typemons' && method === 'GET') {
        const { user } = (await authenticate(req));
        const character = (await ownedCharacter(user.id, characterId));
        const typemons = (await db.all(`SELECT * FROM typemon_instances
          WHERE character_id = ? ORDER BY created_at`, [character.id])).map(publicTypemon);
        return { status: 200, body: { character_id: character.id, typemons } };
      }
      if (seg.length === 4 && seg[3] === 'typemons' && method === 'POST') {
        return (await handleCreateTypemon(req, characterId, body, ip));
      }
      if (seg.length === 5 && seg[3] === 'typemons' && method === 'PATCH') {
        return (await handleUpdateTypemon(req, characterId, seg[4], body, ip));
      }
      if (seg.length === 4 && seg[3] === 'encounters' && method === 'POST') {
        return (await handleCreateEncounter(req, characterId, body, ip));
      }
      if (seg.length === 6 && seg[3] === 'encounters' && seg[5] === 'resolve' && method === 'POST') {
        return (await handleResolveEncounter(req, characterId, seg[4], body, ip));
      }
      if (seg.length === 4 && seg[3] === 'import-local' && method === 'POST') {
        return (await handleImportLocal(req, characterId, body, ip));
      }
      if (seg.length === 5 && seg[3] === 'typemons' && method === 'DELETE') {
        const { user } = (await authenticate(req));
        const character = (await ownedCharacter(user.id, characterId));
        if ((await activeAuctionForTypemon(seg[4]))) {
          throw new ApiError(409, 'typemon_listed',
            'Typemon está em leilão ativo e não pode ser removido.');
        }
        const result = (await db.run(
          'DELETE FROM typemon_instances WHERE id = ? AND character_id = ?', [seg[4], character.id]));
        if (result.changes === 0) throw notFound('Typemon');
        (await audit('user', user.id, 'typemon.delete', 'typemon', seg[4],
          { character_id: character.id }, ip));
        return { status: 200, body: { ok: true } };
      }
      throw notFound('Rota');
    }

    // supremos limitados (0.9.0)
    if (seg[1] === 'supremes') {
      if (seg.length === 2 && method === 'GET') return (await handleListSupremes(req, url));
      if (seg.length === 3 && seg[2] === 'mine' && method === 'GET') {
        return (await handleMySupremes(req, url));
      }
      if (seg.length === 3 && seg[2] === 'claim' && method === 'POST') {
        return (await handleClaimSupreme(req, body, ip));
      }
      if (seg.length === 3 && seg[2] === 'transfer' && method === 'POST') {
        return (await handleTransferSupreme(req, body, ip));
      }
      if (seg.length === 3 && method === 'GET') return (await handleGetSupremeVariant(req, seg[2]));
      throw notFound('Rota');
    }

    // leilão compra/venda com escrow (0.9.0; só Prismas virtuais)
    if (seg[1] === 'auctions') {
      if (seg.length === 2 && method === 'GET') return (await handleListAuctions(req, url, ip));
      if (seg.length === 2 && method === 'POST') return (await handleCreateAuction(req, body, ip));
      if (seg.length === 3 && seg[2] === 'history' && method === 'GET') {
        return (await handleAuctionHistory(req, url, ip));
      }
      if (seg.length === 3 && seg[2] === 'notifications' && method === 'GET') {
        return (await handleNotifications(req, url));
      }
      if (seg.length === 5 && seg[2] === 'notifications' && seg[4] === 'read' && method === 'POST') {
        return (await handleMarkNotificationRead(req, seg[3]));
      }
      if (seg.length === 3 && method === 'GET') return (await handleGetAuction(req, seg[2], ip));
      if (seg.length === 4 && seg[3] === 'bid' && method === 'POST') {
        return (await handleBid(req, seg[2], body, ip));
      }
      if (seg.length === 4 && seg[3] === 'buy-now' && method === 'POST') {
        return (await handleBuyNow(req, seg[2], body, ip));
      }
      if (seg.length === 4 && seg[3] === 'cancel' && method === 'POST') {
        return (await handleCancelAuction(req, seg[2], body, ip));
      }
      throw notFound('Rota');
    }

    // entitlements VIP/Fundador (0.11.0) — catálogo de referência, sem venda
    if (seg[1] === 'entitlements') {
      if (seg.length === 3 && seg[2] === 'products' && method === 'GET') {
        return { status: 200, body: entitlements.publicCatalog() };
      }
      if (seg.length === 3 && seg[2] === 'me' && method === 'GET') {
        return (await handleMyEntitlements(req, ip));
      }
      if (seg.length === 3 && seg[2] === 'vip-trial' && method === 'POST') {
        return (await handleVipTrial(req, body, ip));
      }
      if (seg.length === 3 && seg[2] === 'vip-prisma' && method === 'POST') {
        return (await handleVipPrismaPurchase(req, body, ip));
      }
      throw notFound('Rota');
    }

    // 0.35.0 pagamentos desenhados: catálogo/termos públicos honestos;
    // checkout/webhook REAIS continuam 501; sandbox mock só local
    // fora de produção (ordens, checkout mock, webhook assinado).
    if (seg[1] === 'payments') {
      if (seg.length === 3 && seg[2] === 'catalog' && method === 'GET') {
        return (await handlePaymentsCatalog());
      }
      if (seg.length === 3 && seg[2] === 'terms' && method === 'GET') {
        return (await handlePaymentsTerms());
      }
      if (seg.length === 3 && (seg[2] === 'webhook' || seg[2] === 'checkout')) {
        return handlePaymentsDisabled();
      }
      if (seg.length === 4 && seg[2] === 'sandbox'
        && seg[3] === 'orders' && method === 'POST') {
        return (await handleCreateSandboxOrder(req, body, ip));
      }
      if (seg.length === 4 && seg[2] === 'sandbox'
        && seg[3] === 'orders' && method === 'GET') {
        return (await handleMySandboxOrders(req));
      }
      if (seg.length === 6 && seg[2] === 'sandbox'
        && seg[3] === 'orders' && seg[5] === 'checkout'
        && method === 'POST') {
        return (await handleSandboxCheckout(req, seg[4], ip));
      }
      if (seg.length === 6 && seg[2] === 'sandbox'
        && seg[3] === 'orders' && seg[5] === 'cancel'
        && method === 'POST') {
        return (await handleSandboxOrderCancel(req, seg[4], ip));
      }
      if (seg.length === 4 && seg[2] === 'sandbox'
        && seg[3] === 'webhook' && method === 'POST') {
        return (await handleSandboxWebhook(req, body, ip));
      }
      throw notFound('Rota');
    }

    // prêmios do jogador + 0.34.0 recompensas presença/login
    if (seg[1] === 'rewards') {
      if (seg.length === 3 && seg[2] === 'status' && method === 'GET') {
        return (await handleRewardsStatus(req, url));
      }
      if (seg.length === 4 && seg[2] === 'login' && seg[3] === 'claim'
        && method === 'POST') {
        return (await handleLoginClaim(req, body, ip));
      }
      if (seg.length === 4 && seg[2] === 'presence' && seg[3] === 'claim'
        && method === 'POST') {
        return (await handlePresenceClaim(req, body, ip));
      }
      if (seg.length === 2 && method === 'GET') {
        const { user } = (await authenticate(req));
        const rewards = (await db.all(
          'SELECT * FROM rewards WHERE user_id = ? ORDER BY created_at DESC', [user.id])).map(publicReward);
        return { status: 200, body: { rewards } };
      }
      if (seg.length === 4 && seg[3] === 'claim' && method === 'POST') {
        return (await handleClaimReward(req, seg[2], body, ip));
      }
      throw notFound('Rota');
    }


    // online real 0.21.0: presença, chat, PvP, trocas, Market, notificações
    if (seg[1] === 'presence') {
      if (seg.length === 3 && seg[2] === 'heartbeat' && method === 'POST') {
        return (await handlePresenceHeartbeat(req, body));
      }
      if (seg.length === 2 && method === 'GET') return (await handlePresenceList(req));
      throw notFound('Rota');
    }
    if (seg[1] === 'chat') {
      if (seg.length === 3 && seg[2] === 'messages' && method === 'POST') {
        return (await handleChatSend(req, body, ip));
      }
      if (seg.length === 3 && seg[2] === 'messages' && method === 'GET') {
        return (await handleChatList(req, url));
      }
      if (seg.length === 5 && seg[2] === 'messages' && seg[4] === 'report' && method === 'POST') {
        return (await handleChatReport(req, seg[3], body, ip));
      }
      if (seg.length === 3 && seg[2] === 'block' && method === 'POST') {
        return (await handleChatBlock(req, body, false));
      }
      if (seg.length === 3 && seg[2] === 'unblock' && method === 'POST') {
        return (await handleChatBlock(req, body, true));
      }
      throw notFound('Rota');
    }
    if (seg[1] === 'market') {
      if (seg.length === 3 && seg[2] === 'listings' && method === 'GET') {
        return (await handleListListings(req, url, ip));
      }
      if (seg.length === 3 && seg[2] === 'listings' && method === 'POST') {
        return (await handleCreateListing(req, body, ip));
      }
      if (seg.length === 5 && seg[2] === 'listings' && seg[4] === 'buy' && method === 'POST') {
        return (await handleBuyListing(req, seg[3], body, ip));
      }
      if (seg.length === 5 && seg[2] === 'listings' && seg[4] === 'cancel' && method === 'POST') {
        return (await handleCancelListing(req, seg[3], body, ip));
      }
      throw notFound('Rota');
    }
    if (seg[1] === 'trades') {
      if (seg.length === 2 && method === 'GET') return (await handleListTrades(req, ip));
      if (seg.length === 2 && method === 'POST') return (await handleCreateTrade(req, body, ip));
      if (seg.length === 4 && method === 'POST'
        && ['accept', 'decline', 'cancel', 'confirm'].includes(seg[3])) {
        return (await handleTradeAction(req, seg[2], seg[3], ip));
      }
      throw notFound('Rota');
    }
    if (seg[1] === 'pvp') {
      if (seg.length === 3 && seg[2] === 'matches' && method === 'GET') {
        return (await handleListPvp(req, ip));
      }
      if (seg.length === 3 && seg[2] === 'matches' && method === 'POST') {
        return (await handleCreatePvp(req, body, ip));
      }
      if (seg.length === 5 && seg[2] === 'matches' && method === 'POST'
        && ['accept', 'decline', 'cancel'].includes(seg[4])) {
        return (await handlePvpAction(req, seg[3], seg[4], ip));
      }
      throw notFound('Rota');
    }
    // 0.32.0 clãs online reais + chat de clã moderado.
    if (seg[1] === 'clans') {
      if (seg.length === 2 && method === 'GET') return (await handleListClans(req, url));
      if (seg.length === 2 && method === 'POST') return (await handleCreateClan(req, body, ip));
      if (seg.length === 3 && seg[2] === 'me' && method === 'GET') return (await handleMyClan(req, url));
      if (seg.length === 3 && seg[2] === 'leave' && method === 'POST') return (await handleLeaveClan(req, body, ip));
      if (seg.length === 4 && seg[3] === 'join' && method === 'POST') return (await handleJoinClan(req, seg[2], body, ip));
      if (seg.length === 4 && seg[3] === 'update' && method === 'POST') return (await handleUpdateClan(req, seg[2], body, ip));
      if (seg.length === 4 && seg[3] === 'kick' && method === 'POST') return (await handleClanMemberAction(req, seg[2], 'kick', body, ip));
      if (seg.length === 4 && seg[3] === 'transfer' && method === 'POST') return (await handleClanMemberAction(req, seg[2], 'transfer', body, ip));
      if (seg.length === 4 && seg[3] === 'messages' && method === 'GET') return (await handleClanMessages(req, seg[2], url));
      if (seg.length === 4 && seg[3] === 'messages' && method === 'POST') return (await handleClanMessageSend(req, seg[2], body, ip));
      throw notFound('Rota');
    }
    // 0.32.0 ranked online seguro (opt-in, sem Prismas).
    if (seg[1] === 'ranked') {
      if (seg.length === 3 && seg[2] === 'leaderboard' && method === 'GET') return (await handleRankedLeaderboard(req, url));
      if (seg.length === 3 && seg[2] === 'visibility' && method === 'POST') return (await handleRankedVisibility(req, body, ip));
      throw notFound('Rota');
    }
    // 0.33.0 suporte: tickets do jogador + anúncios ativos.
    if (seg[1] === 'support' && seg[2] === 'tickets') {
      return (await handleSupportTickets(req, method, seg, body, url, ip));
    }

    if (seg[1] === 'notifications') {
      if (seg.length === 2 && method === 'GET') return (await handleNotificationsGeneral(req, url));
      if (seg.length === 3 && seg[2] === 'read-all' && method === 'POST') {
        return (await handleNotificationReadAll(req));
      }
      if (seg.length === 4 && seg[3] === 'read' && method === 'POST') {
        return (await handleMarkNotificationRead(req, seg[2]));
      }
      throw notFound('Rota');
    }

    // administração
    if (seg[1] === 'admin') {
      if (seg.length === 3 && seg[2] === 'metrics' && method === 'GET') {
        await requireAdmin(req, 'metrics.read', ip);
        return { status: 200, body: { version: VERSION,
          uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
          database: db.kind, maintenance: Boolean(config.maintenanceMode),
          requests: metrics.requests, errors: metrics.errors,
          avg_ms: metrics.requests ? Math.round(metrics.total_ms / metrics.requests) : 0,
          max_ms: metrics.max_ms, by_route: metrics.by_route,
          encounters_created: metrics.encounters_created,
          capture_attempts: metrics.capture_attempts,
          captures_official: metrics.captures_official,
          supremes_claimed_official: metrics.supremes_claimed_official } };
      }
      if (seg.length === 3 && seg[2] === 'users' && method === 'GET') {
        await requireAdmin(req, 'players.read', ip);
        const search = (url.searchParams.get('search') || '').trim();
        const users = search
          ? (await db.all(`SELECT * FROM users
              WHERE username LIKE ? OR email LIKE ? ORDER BY created_at LIMIT 50`, [`%${search}%`, `%${search}%`]))
          : (await db.all('SELECT * FROM users ORDER BY created_at DESC LIMIT 50', []));
        return { status: 200, body: { users: users.map(publicUser) } };
      }
      if (seg.length === 5 && seg[2] === 'users' && seg[4] === 'ban' && method === 'POST') {
        return (await handleAdminBan(req, seg[3], body, ip));
      }
      if (seg.length === 5 && seg[2] === 'users' && seg[4] === 'unban' && method === 'POST') {
        return (await handleAdminUnban(req, seg[3], ip, body));
      }
      if (seg.length === 5 && seg[2] === 'users' && seg[4] === 'flag' && method === 'POST') {
        return (await handleAdminFlag(req, seg[3], body, ip));
      }
      if (seg.length === 3 && seg[2] === 'rewards' && method === 'POST') {
        return (await handleAdminCreateReward(req, body, ip));
      }
      if (seg.length === 4 && seg[2] === 'entitlements' && seg[3] === 'grant' && method === 'POST') {
        return (await handleAdminGrantEntitlement(req, body, ip, null));
      }
      if (seg.length === 3 && seg[2] === 'entitlements' && method === 'GET') {
        return (await handleAdminListEntitlements(req, url, ip));
      }
      if (seg.length === 5 && seg[2] === 'users' && seg[4] === 'entitlements' && method === 'POST') {
        return (await handleAdminGrantEntitlement(req, body, ip, seg[3]));
      }
      if (seg.length === 4 && seg[2] === 'chat' && seg[3] === 'reports' && method === 'GET') {
        return (await handleAdminChat(req, 'reports', body, ip, null));
      }
      if (seg.length === 6 && seg[2] === 'chat' && seg[3] === 'messages' && seg[5] === 'delete' && method === 'POST') {
        return (await handleAdminChat(req, 'delete-message', body, ip, seg[4]));
      }
      if (seg.length === 5 && seg[2] === 'users' && seg[4] === 'mute' && method === 'POST') {
        return (await handleAdminChat(req, 'mute', body, ip, seg[3]));
      }
      if (seg.length === 5 && seg[2] === 'users' && seg[4] === 'unmute' && method === 'POST') {
        return (await handleAdminChat(req, 'unmute', body, ip, seg[3]));
      }
      if (seg.length === 5 && seg[2] === 'typemons' && seg[4] === 'verify' && method === 'POST') {
        return (await handleAdminChat(req, 'verify-typemon', body, ip, seg[3]));
      }
      if (seg.length === 3 && seg[2] === 'treasury' && method === 'GET') {
        return (await handleAdminChat(req, 'treasury', body, ip, null));
      }
      if (seg.length === 3 && seg[2] === 'flags' && method === 'GET') {
        await requireAdmin(req, 'players.read', ip);
        const userId = url.searchParams.get('user_id');
        const rows = userId
          ? (await db.all('SELECT * FROM flags WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [userId]))
          : (await db.all('SELECT * FROM flags ORDER BY created_at DESC LIMIT 100', []));
        return {
          status: 200,
          body: {
            flags: rows.map((row) => ({
              ...row,
              details: JSON.parse(row.details_json || '{}'),
              details_json: undefined,
            })),
          },
        };
      }
      if (seg.length === 3 && seg[2] === 'audit' && method === 'GET') {
        await requireAdmin(req, 'audit.read', ip);
        const limit = Math.min(200, Math.max(1,
          Number.parseInt(url.searchParams.get('limit'), 10) || 50));
        const action = url.searchParams.get('action');
        const rows = action
          ? (await db.all(`SELECT * FROM audit_events WHERE action = ?
              ORDER BY created_at DESC, id DESC LIMIT ?`, [action, limit]))
          : (await db.all(`SELECT * FROM audit_events
              ORDER BY created_at DESC, id DESC LIMIT ?`, [limit]));
        return {
          status: 200,
          body: {
            events: rows.map((row) => ({
              id: row.id, actor_type: row.actor_type, actor_id: row.actor_id,
              action: row.action, target_type: row.target_type, target_id: row.target_id,
              details: JSON.parse(row.details_json || '{}'),
              ip: row.ip, created_at: row.created_at,
            })),
          },
        };
      }
      // ----- 0.33.0 GM/Concierge -----
      if (seg[2] === 'auth' && seg[3] === 'login' && method === 'POST' && seg.length === 4) {
        return (await handleAdminLogin(req, body, ip));
      }
      if (seg[2] === 'auth' && seg[3] === 'logout' && method === 'POST' && seg.length === 4) {
        return (await handleAdminLogout(req, ip));
      }
      if (seg[2] === 'auth' && seg[3] === 'me' && method === 'GET' && seg.length === 4) {
        const actor = await requireAdmin(req, null, ip);
        return { status: 200, body: { admin: gmActorView(actor),
          payments_enabled: false, version: VERSION } };
      }
      if (seg[2] === 'gm') {
        if (seg.length === 4 && seg[3] === 'dashboard' && method === 'GET') {
          return (await handleGmDashboard(req, ip));
        }
        if (seg.length === 4 && seg[3] === 'players' && method === 'GET') {
          return (await handleGmPlayers(req, url, ip));
        }
        if (seg.length === 5 && seg[3] === 'players' && method === 'GET') {
          return (await handleGmPlayerDetail(req, seg[4], ip));
        }
        if (seg.length === 6 && seg[3] === 'players' && method === 'POST'
          && ['ban', 'unban', 'mute', 'unmute', 'flag'].includes(seg[5])) {
          const actor = await requireAdmin(req, 'players.moderate', ip);
          requireReasonConfirm(body);
          if (seg[5] === 'ban') return (await handleAdminBan(req, seg[4], body, ip, actor));
          if (seg[5] === 'unban') return (await handleAdminUnban(req, seg[4], ip, body, actor));
          if (seg[5] === 'flag') {
            return (await handleAdminFlag(req, seg[4], {
              flag_type: body.flag_type || 'revisao_gm',
              severity: body.severity || 'medium',
              character_id: body.character_id, reason: body.reason,
              details: body.details,
            }, ip, actor));
          }
          return (await handleAdminChat(req, seg[5], body, ip, seg[4], actor));
        }
        if (seg.length === 4 && seg[3] === 'rewards' && method === 'POST') {
          return (await handleGmReward(req, body, ip));
        }
        if (seg.length === 4 && seg[3] === 'supremes' && method === 'GET') {
          return (await handleGmSupremes(req, url, ip));
        }
        if (seg.length === 6 && seg[3] === 'supremes' && method === 'POST'
          && ['revoke', 'restore', 'transfer'].includes(seg[5])) {
          return (await handleGmSupremeAction(req, seg[4], seg[5], body, ip));
        }
        if (seg.length === 4 && seg[3] === 'listings' && method === 'GET') {
          return (await handleGmListings(req, url, ip));
        }
        if (seg.length === 6 && seg[3] === 'auctions' && seg[5] === 'cancel'
          && method === 'POST') {
          return (await handleGmCancelAuction(req, seg[4], body, ip));
        }
        if (seg.length === 6 && seg[3] === 'market' && seg[5] === 'cancel'
          && method === 'POST') {
          return (await handleGmCancelMarket(req, seg[4], body, ip));
        }
        if (seg.length === 5 && seg[3] === 'entitlements' && seg[4] === 'revoke'
          && method === 'POST') {
          return (await handleGmRevokeEntitlement(req, body, ip));
        }
        if (seg[3] === 'announcements') {
          return (await handleGmAnnouncements(req, method, seg, body, ip));
        }
        if (seg[3] === 'tickets') {
          return (await handleGmTickets(req, method, seg, body, url, ip));
        }
        if (seg.length === 6 && seg[3] === 'flags' && seg[5] === 'resolve'
          && method === 'POST') {
          return (await handleGmFlagResolve(req, seg[4], body, ip));
        }
        if (seg.length === 4 && seg[3] === 'audit' && method === 'GET') {
          return (await handleGmAudit(req, url, ip, false));
        }
        if (seg.length === 5 && seg[3] === 'audit' && seg[4] === 'verify'
          && method === 'GET') {
          return (await handleGmAudit(req, url, ip, true));
        }
        if (seg[3] === 'admins') {
          return (await handleGmAdmins(req, method, seg, body, ip));
        }
        if (seg.length === 4 && seg[3] === 'ledger' && method === 'GET') {
          return (await handleGmLedger(req, url, ip));
        }
        if (seg.length === 5 && seg[3] === 'ledger'
          && seg[4] === 'reconciliation' && method === 'GET') {
          await requireAdmin(req, 'ledger.read', ip);
          return { status: 200, body: {
            reconciliation: await reconcileLedger(),
            payments_enabled: false } };
        }
        if (seg.length === 5 && seg[3] === 'ledger'
          && seg[4] === 'reconcile' && method === 'POST') {
          return (await handleGmLedgerReconcile(req, body, ip));
        }
        if (seg.length === 5 && seg[3] === 'ledger'
          && seg[4] === 'export' && method === 'GET') {
          return (await handleGmLedgerExport(req, url, ip));
        }
        if (seg.length === 5 && seg[3] === 'rewards'
          && seg[4] === 'claims' && method === 'GET') {
          return (await handleGmRewardClaims(req, url, ip));
        }
        if (seg[3] === 'refunds') {
          return (await handleGmRefunds(req, method, seg, body, url, ip));
        }
        if (seg.length === 4 && seg[3] === 'payments' && method === 'GET') {
          return (await handleGmPayments(req, url, ip));
        }
        if (seg.length === 5 && seg[3] === 'payments'
          && seg[4] === 'reconciliation' && method === 'POST') {
          return (await handleGmPaymentReconcile(req, body, ip));
        }
        if (seg.length === 5 && seg[3] === 'payments'
          && seg[4] === 'daily-close' && method === 'POST') {
          return (await handleGmPaymentDailyClose(req, body, ip));
        }
        if (seg.length === 5 && seg[3] === 'payments'
          && seg[4] === 'export' && method === 'GET') {
          return (await handleGmPaymentExport(req, url, ip));
        }
        if (seg.length === 6 && seg[3] === 'payments'
          && seg[4] === 'orders' && method === 'GET') {
          return (await handleGmPaymentOrderDetail(req, seg[5], ip));
        }
        if (seg.length === 7 && seg[3] === 'payments'
          && seg[4] === 'orders' && seg[6] === 'reverse'
          && method === 'POST') {
          return (await handleGmPaymentReverse(req, seg[5], body, ip));
        }
        throw notFound('Rota GM');
      }
      throw notFound('Rota');
    }

    throw notFound('Rota');
  }

  // ---------- HTTP ----------

  // CORS: '*' por omissão (app móvel sem Origin; auth por Bearer, sem cookies).
  // Com ALLOWED_ORIGINS definido, só reflete origens da lista.
  function corsOriginFor(req) {
    const allowed = config.allowedOrigins || ['*'];
    if (allowed.includes('*')) return '*';
    const origin = req && req.headers && req.headers.origin;
    return origin && allowed.includes(origin) ? origin : null;
  }

  function sendJson(req, res, status, payload, extraHeaders = {}) {
    const text = JSON.stringify(payload);
    const corsOrigin = corsOriginFor(req);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
      'Cross-Origin-Resource-Policy': 'same-site',
      ...(config.isProduction
        ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
      ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {}),
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Admin-Token',
      Vary: 'Origin',
      ...extraHeaders,
    });
    res.end(text);
  }

  // Atrás do proxy do Render (HTTPS terminado lá), o IP real vem em
  // x-forwarded-for. Só confiar com TRUST_PROXY (ligado em produção).
  function clientIp(req) {
    if (config.trustProxy) {
      const forwarded = req.headers['x-forwarded-for'];
      if (forwarded) {
        const first = String(forwarded).split(',')[0].trim();
        if (first) return first.slice(0, 64);
      }
    }
    return req.socket.remoteAddress || null;
  }

  // Serializa pedidos (exceto healthcheck): preserva a atomicidade que o
  // código síncrono SQLite tinha (check-then-insert, escrow, seriais) agora
  // que a persistência é async. Uma instância free chega e sobra; o custo é
  // concorrência de escrita = 1, documentado no README.
  let queue = Promise.resolve();
  function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      if (!['POST', 'PUT', 'PATCH'].includes(req.method)) {
        req.resume();
        resolve({});
        return;
      }
      const chunks = [];
      let size = 0;
      let tooLarge = false;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > config.bodyLimitBytes) {
          tooLarge = true;
          chunks.length = 0;
          return; // continua drenando sem guardar
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (tooLarge) {
          reject(new ApiError(413, 'body_too_large', 'Corpo do pedido demasiado grande.'));
          return;
        }
        const rawText = Buffer.concat(chunks).toString('utf8');
        req.rawBody = rawText; // assinatura TopIdle usa o corpo cru
        const text = rawText.trim();
        if (!text) { resolve({}); return; }
        try {
          resolve(JSON.parse(text));
        } catch {
          reject(badRequest('invalid_json', 'JSON inválido.'));
        }
      });
      req.on('error', reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    const reqStartedAt = Date.now();
    const ip = clientIp(req);
    let pathname = '/';
    try {
      const url = new URL(req.url, 'http://localhost');
      pathname = url.pathname;
      if (req.method === 'OPTIONS') {
        sendJson(req, res, 204, {});
        return;
      }
      // Limite global generoso por IP (anti-abuso/DDoS leve); rotas
      // sensíveis têm limites próprios mais apertados.
      if (!(req.method === 'GET' && (pathname === '/health' || pathname === '/api/health'))) {
        rateLimiter.check(`global:${ip}`, { max: 600, windowMs: 60 * 1000 });
      }
      const body = await readBody(req);
      const isHealth = req.method === 'GET'
        && (pathname === '/health' || pathname === '/api/health');
      const result = isHealth
        ? await route(req, url, body, ip)
        : await enqueue(() => route(req, url, body, ip));
      if (result.content_type) {
        const text = String(result.body);
        res.writeHead(result.status, {
          'Content-Type': result.content_type,
          'Content-Length': Buffer.byteLength(text),
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; "
            + "style-src 'self'; img-src 'self' data:; connect-src 'self'; "
            + "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
          ...(config.isProduction
            ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
        });
        res.end(text);
        return;
      }
      sendJson(req, res, result.status, result.body);
    } catch (err) {
      if (err instanceof ApiError) {
        const headers = err.retryAfterSeconds
          ? { 'Retry-After': String(err.retryAfterSeconds) } : {};
        sendJson(req, res, err.status, {
          error: { code: err.code, message: err.message, ...(err.details || {}) },
        }, headers);
      } else {
        // Sem detalhes internos para o cliente; log sem corpo/headers e com
        // segredos redigidos (nunca DATABASE_URL/senha/token).
        if (config.logger) {
          config.logger(`error ${req.method} ${pathname} ${redactSecrets(err && err.message)}`);
        }
        sendJson(req, res, 500, { error: { code: 'internal_error', message: 'Erro interno do servidor.' } });
      }
    } finally {
      recordMetric(req.method, pathname, res.statusCode, Date.now() - reqStartedAt);
      if (config.logger) {
        config.logger(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - reqStartedAt}ms`);
      }
    }
  });
  // Timeouts defensivos (slow-loris / ligações penduradas atrás do proxy).
  server.headersTimeout = 30000;
  server.requestTimeout = 60000;
  server.keepAliveTimeout = 65000;

  // Liquidação periódica de leilões expirados (além da preguiçosa nas rotas).
  // unref: nunca segura o processo; limpo no close() antes de fechar o banco.
  const settleIntervalMs = (config.limits && config.limits.auctionSettleIntervalMs) || 60000;
  const settleTimer = setInterval(() => {
    enqueue(async () => {
      try { await settleExpiredAuctions(null); } catch (err) {
        if (config.logger) config.logger(`auction settle falhou: ${redactSecrets(err && err.message)}`);
      }
      try { await expireMarketListings(null); await expireTrades(null); await expirePvp(null); } catch (err) {
        if (config.logger) config.logger(`online expire falhou: ${redactSecrets(err && err.message)}`);
      }
      try { await expireVipEntitlements(null); } catch (err) {
        if (config.logger) config.logger(`vip expire falhou: ${redactSecrets(err && err.message)}`);
      }
    }).catch(() => { /* já registado acima */ });
  }, settleIntervalMs);
  if (typeof settleTimer.unref === 'function') settleTimer.unref();

  return {
    server,
    db,
    config,
    // Exposto para testes/ops forçarem a liquidação de expirados (async).
    settleExpiredAuctions: () => enqueue(() => settleExpiredAuctions(null)),
    expireVipEntitlements: () => enqueue(() => expireVipEntitlements(null)),
    // Exposto para testes/ops: abertura do ledger (idempotente).
    migrateLedgerOpening: () => enqueue(() => migrateLedgerOpening('ops')),
    reconcileLedger: () => enqueue(() => reconcileLedger()),
    async listen() {
      await db.init(); // schema/migração idempotente antes de aceitar tráfego
      // 0.34.0 abertura do ledger sobre saldos existentes (sem
      // perder/duplicar; reexecutar é no-op).
      await migrateLedgerOpening('startup');
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => resolve(server.address()));
      });
    },
    close() {
      clearInterval(settleTimer);
      return new Promise((resolve) => {
        server.close(async () => {
          try { await db.close(); } catch { /* já fechado */ }
          resolve();
        });
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    },
  };
}

module.exports = { createApp, VERSION };
