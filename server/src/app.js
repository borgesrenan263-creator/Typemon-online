'use strict';

const http = require('node:http');
const { createDatabase, redactSecrets } = require('./db');
const security = require('./security');
const supremes = require('./supremes');
const entitlements = require('./entitlements');

const VERSION = '0.11.0';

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

  function requireAdmin(req) {
    if (!config.adminToken) {
      throw new ApiError(503, 'admin_disabled',
        'Área de administração desativada (TYPEMON_ADMIN_TOKEN não definido).');
    }
    const provided = req.headers['x-admin-token'];
    if (!security.secretEquals(provided, config.adminToken)) {
      throw unauthorized('invalid_admin_token', 'Token de administração inválido.');
    }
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
      if (typeof body.species_id !== 'string' || !SPECIES_ID_RE.test(body.species_id)) {
        throw badRequest('invalid_species_id', 'species_id inválido.');
      }
      fields.species_id = body.species_id;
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
      if (!isPlainObject(body.data)) throw badRequest('invalid_data', 'data deve ser um objeto JSON.');
      fields.data_json = JSON.stringify(body.data);
    }
    return fields;
  }

  async function handleCreateTypemon(req, characterId, body, ip) {
    const { user } = (await authenticate(req));
    const character = (await ownedCharacter(user.id, characterId));
    requireObject(body);
    const fields = validateTypemonFields(body);
    const row = {
      id: security.newId(), character_id: character.id,
      species_id: fields.species_id, nickname: fields.nickname ?? null,
      level: fields.level ?? 1, xp: fields.xp ?? 0, shiny: fields.shiny ?? 0,
      data_json: fields.data_json ?? '{}', created_at: nowIso(), updated_at: nowIso(),
    };
    (await db.transaction(async () => {
      (await db.run(`INSERT INTO typemon_instances
        (id, character_id, species_id, nickname, level, xp, shiny, data_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [row.id, row.character_id, row.species_id, row.nickname, row.level,
          row.xp, row.shiny, row.data_json, row.created_at, row.updated_at]));
      (await audit('user', user.id, 'typemon.create', 'typemon', row.id,
        { character_id: character.id, species_id: row.species_id }, ip));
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
    delete fields.species_id; // espécie não muda depois de capturado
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

    const result = (await db.transaction(async () => {
      if (idempotencyKey) {
        const existing = (await db.get(`SELECT * FROM auctions
          WHERE seller_character_id = ? AND idempotency_key = ?`, [character.id, idempotencyKey]));
        if (existing) return { auction: existing, duplicate: true };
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
        typemonId = typemon.id;
        snapshot = {
          ...extraSnapshot,
          asset_type: 'typemon',
          species_id: typemon.species_id,
          nickname: typemon.nickname,
          level: typemon.level,
          xp: typemon.xp,
          shiny: typemon.shiny === 1,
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
      (await db.run(`UPDATE auctions
        SET current_price = ?, highest_bid_id = ?, highest_bidder_user_id = ?,
            highest_bidder_character_id = ?, updated_at = ?
        WHERE id = ? AND status = 'active'`, [amount, bid.id, user.id, character.id, nowIso(), auction.id]));
      (await auctionHistory(auction.id, user.id, 'bid', { bid_id: bid.id, amount }));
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
    return {
      payments_enabled: entitlements.PAYMENTS_ENABLED,
      vip: publicVip(vipRow),
      founder: publicFounder(founderRow),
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

  async function handleAdminGrantEntitlement(req, body, ip, pathUserId) {
    requireAdmin(req);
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
      (await audit('admin', null, 'entitlement.grant_blocked_banned', 'user', target.id,
        { product_id: product.id, source }, ip));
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
      (await audit('admin', null, action, 'user', target.id, {
        product_id: product.id, source, character_id: characterId,
        resulting_expires_at: resultingExpiresAt, founder_serial: founderSerial,
        grant_id: grant.id,
      }, ip));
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
    requireAdmin(req);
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

  async function handleAdminBan(req, userId, body, ip) {
    requireAdmin(req);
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
        created_by: 'admin', created_at: nowIso(), expires_at: expiresAt, revoked_at: null,
      };
      (await db.run(`INSERT INTO bans (id, user_id, reason, created_by, created_at, expires_at, revoked_at)
        VALUES (?, ?, ?, 'admin', ?, ?, NULL)`, [row.id, row.user_id, row.reason, row.created_at, row.expires_at]));
      (await db.run("UPDATE users SET status = 'banned', updated_at = ? WHERE id = ?", [nowIso(), target.id]));
      // Derruba sessões existentes na hora.
      (await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [nowIso(), target.id]));
      (await audit('admin', null, 'admin.ban', 'user', target.id, { reason, expires_at: expiresAt }, ip));
      return row;
    }));
    return { status: 200, body: { ban, user: publicUser((await adminTargetUser(target.id))) } };
  }

  async function handleAdminUnban(req, userId, ip) {
    requireAdmin(req);
    const target = (await adminTargetUser(userId));
    (await db.transaction(async () => {
      (await db.run('UPDATE bans SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [nowIso(), target.id]));
      (await db.run("UPDATE users SET status = 'active', updated_at = ? WHERE id = ?", [nowIso(), target.id]));
      (await audit('admin', null, 'admin.unban', 'user', target.id, {}, ip));
    }));
    return { status: 200, body: { user: publicUser((await adminTargetUser(target.id))) } };
  }

  async function handleAdminFlag(req, userId, body, ip) {
    requireAdmin(req);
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
      created_by: 'admin', created_at: nowIso(), resolved_at: null,
    };
    (await db.transaction(async () => {
      (await db.run(`INSERT INTO flags
        (id, user_id, character_id, flag_type, severity, details_json, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'admin', ?)`, [flag.id, flag.user_id, flag.character_id, flag.flag_type, flag.severity,
          JSON.stringify(flag.details), flag.created_at]));
      (await audit('admin', null, 'admin.flag', 'user', target.id,
        { flag_type: flag.flag_type, severity }, ip));
    }));
    return { status: 201, body: { flag } };
  }

  async function handleAdminCreateReward(req, body, ip) {
    requireAdmin(req);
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
        || body.amount > config.limits.maxWalletDelta) {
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
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'admin', ?, ?)`, [reward.id, reward.user_id, reward.reward_type, reward.currency,
          reward.amount, reward.item_id, reward.quantity, reward.reason,
          reward.created_at, idempotencyKey]));
      (await audit('admin', null, 'admin.reward_create', 'reward', reward.id,
        { user_id: target.id, reward_type: reward.reward_type }, ip));
    }));
    return { status: 201, body: { reward: publicReward(reward), duplicate: false } };
  }

  // ---------- roteamento ----------

  async function route(req, url, body, ip) {
    const method = req.method;
    let seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health')) {
      try {
        await db.ping();
      } catch {
        return { status: 503, body: { status: 'error', version: VERSION, time: nowIso(),
          server_id: config.serverId, server_name: config.serverName } };
      }
      return { status: 200, body: { status: 'ok', version: VERSION, time: nowIso(),
        server_id: config.serverId, server_name: config.serverName,
        database: db.kind, servers: config.servers } };
    }

    // Alias sem prefixo: /supremes == /api/supremes (idem entitlements/payments).
    if (['supremes', 'auctions', 'entitlements', 'payments'].includes(seg[0])) {
      seg = ['api', ...seg];
    }

    if (seg[0] !== 'api') throw notFound('Rota');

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
      return { status: 200, body: { server_id: config.serverId,
        server_name: config.serverName, servers: config.servers } };
    }

    if (seg[1] === 'me' && method === 'GET' && seg.length === 2) {
      const { user } = (await authenticate(req));
      const characters = (await db.all(
        'SELECT * FROM characters WHERE user_id = ? ORDER BY created_at', [user.id])).map((row) => publicCharacter(row, { includeSaveState: false }));
      return { status: 200, body: { user: publicUser(user), characters } };
    }

    if (seg[1] === 'me' && seg[2] === 'entitlements' && method === 'GET' && seg.length === 3) {
      return (await handleMyEntitlements(req, ip));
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
      throw notFound('Rota');
    }

    // pagamentos futuros: webhook/checkout DESATIVADOS (501, sem processar)
    if (seg[1] === 'payments') {
      if (seg.length === 3 && (seg[2] === 'webhook' || seg[2] === 'checkout')) {
        return handlePaymentsDisabled();
      }
      throw notFound('Rota');
    }

    // prêmios do jogador
    if (seg[1] === 'rewards') {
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

    // administração
    if (seg[1] === 'admin') {
      if (seg.length === 3 && seg[2] === 'users' && method === 'GET') {
        requireAdmin(req);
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
        return (await handleAdminUnban(req, seg[3], ip));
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
      if (seg.length === 3 && seg[2] === 'flags' && method === 'GET') {
        requireAdmin(req);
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
        requireAdmin(req);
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
      'Content-Security-Policy': "default-src 'none'",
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
        const text = Buffer.concat(chunks).toString('utf8').trim();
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
    const startedAt = Date.now();
    const ip = clientIp(req);
    let pathname = '/';
    try {
      const url = new URL(req.url, 'http://localhost');
      pathname = url.pathname;
      if (req.method === 'OPTIONS') {
        sendJson(req, res, 204, {});
        return;
      }
      const body = await readBody(req);
      const isHealth = req.method === 'GET'
        && (pathname === '/health' || pathname === '/api/health');
      const result = isHealth
        ? await route(req, url, body, ip)
        : await enqueue(() => route(req, url, body, ip));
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
      if (config.logger) {
        config.logger(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - startedAt}ms`);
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
    async listen() {
      await db.init(); // schema/migração idempotente antes de aceitar tráfego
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
