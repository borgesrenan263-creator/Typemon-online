'use strict';

// Entitlements VIP/Fundador 0.11.0 — pagamentos reais DESATIVADOS.
// Concessão só por admin/teste; nenhum Pix/checkout/webhook é processado.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');
const entitlements = require('../src/entitlements');

const ADMIN_TOKEN = 'test-admin-token-0123456789abcdef';
const DAY_MS = 86400 * 1000;

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-entitlements-test-'));
  const databasePath = overrides.databasePath || path.join(dir, 'test.db');
  const config = loadConfig({
    host: '127.0.0.1', port: 0, databasePath, adminToken: ADMIN_TOKEN, ...overrides,
  });
  const app = createApp(config);
  const address = await app.listen();
  return {
    app, dir, databasePath, base: `http://127.0.0.1:${address.port}`,
    async close() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function req(base, method, urlPath, { token, admin, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (admin) headers['X-Admin-Token'] = admin;
  const res = await fetch(`${base}${urlPath}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* vazio */ }
  return { status: res.status, json };
}

async function registerUser(base, username) {
  const res = await req(base, 'POST', '/api/auth/register', {
    body: { username, email: `${username}@example.com`, password: 'senha-segura-123' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return res.json;
}

function grant(base, body) {
  return req(base, 'POST', '/api/admin/entitlements/grant', { admin: ADMIN_TOKEN, body });
}

test('catálogo: preços de referência BRL e payments_enabled=false (sem venda)', async () => {
  const ctx = await startApp();
  try {
    const res = await req(ctx.base, 'GET', '/api/entitlements/products');
    assert.equal(res.status, 200);
    assert.equal(res.json.payments_enabled, false);
    const byId = Object.fromEntries(res.json.products.map((p) => [p.id, p]));
    assert.equal(byId.vip_7.price_cents, 1000);
    assert.equal(byId.vip_7.duration_days, 7);
    assert.equal(byId.vip_30.price_cents, 3000);
    assert.equal(byId.vip_30.duration_days, 30);
    assert.equal(byId.founder_pack.price_cents, 10000);
    assert.equal(byId.founder_pack.permanent, true);
    for (const p of res.json.products) {
      assert.equal(p.currency, 'BRL');
      assert.equal(p.payments_enabled, false);
      assert.equal(p.purchasable, false);
    }
    // Nem env nem override ligam pagamentos.
    process.env.TYPEMON_PAYMENTS_ENABLED = 'true';
    process.env.TYPEMON_PAYMENT_PROVIDER = 'qualquer';
    try {
      assert.equal(loadConfig({ paymentsEnabled: true }).paymentsEnabled, false);
      assert.equal(entitlements.PAYMENTS_ENABLED, false);
    } finally {
      delete process.env.TYPEMON_PAYMENTS_ENABLED;
      delete process.env.TYPEMON_PAYMENT_PROVIDER;
    }
  } finally { await ctx.close(); }
});

test('concessão VIP por admin + consulta do próprio usuário (tempo restante)', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'vipuser');
    const before = await req(ctx.base, 'GET', '/api/entitlements/me', { token: user.token });
    assert.equal(before.status, 200);
    assert.equal(before.json.payments_enabled, false);
    assert.equal(before.json.vip.active, false);
    assert.equal(before.json.vip.status, 'none');
    assert.equal(before.json.founder.active, false);

    const t0 = Date.now();
    const res = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_7', source: 'test_code',
      idempotency_key: 'grant-vip7-0001', metadata: { campanha: 'teste' },
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.duplicate, false);
    assert.equal(res.json.renewed, false);
    assert.equal(res.json.vip.active, true);
    assert.equal(res.json.vip.product_id, 'vip_7');
    const expiresMs = Date.parse(res.json.vip.expires_at);
    assert.ok(expiresMs >= t0 + 7 * DAY_MS - 1000 && expiresMs <= Date.now() + 7 * DAY_MS + 1000);
    assert.ok(res.json.vip.remaining_seconds > 6 * 86400);
    assert.ok(res.json.vip.remaining_seconds <= 7 * 86400);

    // Alias /api/me/entitlements devolve o mesmo.
    const mine = await req(ctx.base, 'GET', '/api/me/entitlements', { token: user.token });
    assert.equal(mine.json.vip.expires_at, res.json.vip.expires_at);

    // Auditoria da concessão, sem segredos.
    const audit = await req(ctx.base, 'GET',
      '/api/admin/audit?action=entitlement.grant', { admin: ADMIN_TOKEN });
    assert.equal(audit.json.events.length, 1);
    assert.equal(audit.json.events[0].details.product_id, 'vip_7');
    assert.ok(!JSON.stringify(audit.json).includes(ADMIN_TOKEN));
  } finally { await ctx.close(); }
});

test('idempotência: mesma chave não duplica dias; chave reusada noutro produto é 409', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'idemuser');
    const body = {
      user_id: user.user.id, product_id: 'vip_7',
      idempotency_key: 'grant-idem-0001', external_ref: 'test-ref-1',
    };
    const first = await grant(ctx.base, body);
    assert.equal(first.status, 201);
    const replay = await grant(ctx.base, body);
    assert.equal(replay.status, 200);
    assert.equal(replay.json.duplicate, true);
    assert.equal(replay.json.vip.expires_at, first.json.vip.expires_at);
    assert.equal(replay.json.grant.id, first.json.grant.id);

    // Mesmo external_ref com chave nova também é replay, sem duplicar.
    const replayRef = await grant(ctx.base, { ...body, idempotency_key: 'grant-idem-0002' });
    assert.equal(replayRef.status, 200);
    assert.equal(replayRef.json.duplicate, true);
    assert.equal(replayRef.json.vip.expires_at, first.json.vip.expires_at);

    const conflict = await grant(ctx.base, { ...body, product_id: 'vip_30', external_ref: null });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.error.code, 'idempotency_conflict');

    const rows = ctx.app.db.prepare('SELECT COUNT(*) AS n FROM entitlement_grants').get();
    assert.equal(rows.n, 1);
  } finally { await ctx.close(); }
});

test('renovação VIP acumulativa: soma a partir do expires_at vigente', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'renewuser');
    const first = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_7', idempotency_key: 'grant-renew-001',
    });
    assert.equal(first.status, 201);
    const second = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_30', idempotency_key: 'grant-renew-002',
    });
    assert.equal(second.status, 201);
    assert.equal(second.json.renewed, true);
    assert.equal(second.json.vip.product_id, 'vip_30');
    assert.equal(second.json.vip.starts_at, first.json.vip.starts_at);
    assert.equal(
      Date.parse(second.json.vip.expires_at) - Date.parse(first.json.vip.expires_at),
      30 * DAY_MS,
    );
    const audit = await req(ctx.base, 'GET',
      '/api/admin/audit?action=entitlement.renew', { admin: ADMIN_TOKEN });
    assert.equal(audit.json.events.length, 1);
  } finally { await ctx.close(); }
});

test('expiração calculada: status expired, remaining 0, auditoria uma só vez; renovar após expirar parte de agora', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'expireuser');
    const first = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_7', idempotency_key: 'grant-expire-01',
    });
    assert.equal(first.status, 201);
    // Simula a passagem do tempo (expires_at no passado).
    const past = new Date(Date.now() - 60 * 1000).toISOString();
    ctx.app.db.prepare('UPDATE vip_entitlements SET expires_at = ? WHERE user_id = ?')
      .run(past, user.user.id);

    const mine = await req(ctx.base, 'GET', '/api/entitlements/me', { token: user.token });
    assert.equal(mine.json.vip.active, false);
    assert.equal(mine.json.vip.status, 'expired');
    assert.equal(mine.json.vip.remaining_seconds, 0);
    // Segunda leitura não gera nova auditoria de expiração.
    await req(ctx.base, 'GET', '/api/entitlements/me', { token: user.token });
    assert.equal(await ctx.app.expireVipEntitlements(), 0);
    const audit = await req(ctx.base, 'GET',
      '/api/admin/audit?action=entitlement.expire', { admin: ADMIN_TOKEN });
    assert.equal(audit.json.events.length, 1);

    // Nova concessão após expirar: base é agora, não o expires_at passado.
    const t0 = Date.now();
    const again = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_7', idempotency_key: 'grant-expire-02',
    });
    assert.equal(again.status, 201);
    assert.equal(again.json.renewed, false);
    assert.equal(again.json.vip.active, true);
    const expiresMs = Date.parse(again.json.vip.expires_at);
    assert.ok(expiresMs >= t0 + 7 * DAY_MS - 1000);
    assert.ok(Date.parse(again.json.vip.starts_at) >= t0 - 1000);
  } finally { await ctx.close(); }
});

test('fundador: único por conta, permanente, serial sequencial único', async () => {
  const ctx = await startApp();
  try {
    const a = await registerUser(ctx.base, 'foundera');
    const b = await registerUser(ctx.base, 'founderb');
    const fa = await grant(ctx.base, {
      user_id: a.user.id, product_id: 'founder_pack', idempotency_key: 'grant-founder-a1',
    });
    assert.equal(fa.status, 201, JSON.stringify(fa.json));
    assert.equal(fa.json.founder.active, true);
    assert.equal(fa.json.founder.serial, 1);
    assert.equal(fa.json.founder.expires_at, null);
    assert.equal(fa.json.founder.permanent, true);

    const fb = await req(ctx.base, 'POST', `/api/admin/users/${b.user.id}/entitlements`, {
      admin: ADMIN_TOKEN,
      body: { product_id: 'founder_pack', idempotency_key: 'grant-founder-b1' },
    });
    assert.equal(fb.status, 201);
    assert.equal(fb.json.founder.serial, 2);

    // Replay idempotente devolve o mesmo serial; chave nova é 409.
    const replay = await grant(ctx.base, {
      user_id: a.user.id, product_id: 'founder_pack', idempotency_key: 'grant-founder-a1',
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.json.duplicate, true);
    assert.equal(replay.json.founder.serial, 1);
    const again = await grant(ctx.base, {
      user_id: a.user.id, product_id: 'founder_pack', idempotency_key: 'grant-founder-a2',
    });
    assert.equal(again.status, 409);
    assert.equal(again.json.error.code, 'founder_already_granted');
    assert.equal(again.json.error.founder_serial, 1);

    const mine = await req(ctx.base, 'GET', '/api/entitlements/me', { token: a.token });
    assert.equal(mine.json.founder.serial, 1);
    const audit = await req(ctx.base, 'GET',
      '/api/admin/audit?action=entitlement.founder_grant', { admin: ADMIN_TOKEN });
    assert.equal(audit.json.events.length, 2);
  } finally { await ctx.close(); }
});

test('autenticação/autorização: sem token 401, sem admin 401, admin desativado 503, validações', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'authuser');
    assert.equal((await req(ctx.base, 'GET', '/api/entitlements/me')).status, 401);
    const noAdmin = await req(ctx.base, 'POST', '/api/admin/entitlements/grant', {
      body: { user_id: user.user.id, product_id: 'vip_7', idempotency_key: 'grant-auth-0001' },
    });
    assert.equal(noAdmin.status, 401);
    // Token de usuário não serve como token de admin.
    const userAsAdmin = await req(ctx.base, 'POST', '/api/admin/entitlements/grant', {
      admin: user.token,
      body: { user_id: user.user.id, product_id: 'vip_7', idempotency_key: 'grant-auth-0001' },
    });
    assert.equal(userAsAdmin.status, 401);
    assert.equal((await req(ctx.base, 'GET', '/api/admin/entitlements')).status, 401);

    const badProduct = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_999', idempotency_key: 'grant-auth-0002',
    });
    assert.equal(badProduct.status, 400);
    const noKey = await grant(ctx.base, { user_id: user.user.id, product_id: 'vip_7' });
    assert.equal(noKey.status, 400);
    const secretMeta = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_7', idempotency_key: 'grant-auth-0003',
      metadata: { api_token: 'nao-pode' },
    });
    assert.equal(secretMeta.status, 400);
    const ghost = await grant(ctx.base, {
      user_id: 'nao-existe', product_id: 'vip_7', idempotency_key: 'grant-auth-0004',
    });
    assert.equal(ghost.status, 404);
    // Personagem de outra conta como contexto: 404 (sem revelar).
    const other = await registerUser(ctx.base, 'otheruser');
    const charRes = await req(ctx.base, 'POST', '/api/characters', {
      token: other.token, body: { name: 'Alheio' },
    });
    const foreignChar = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_7', idempotency_key: 'grant-auth-0005',
      character_id: charRes.json.character.id,
    });
    assert.equal(foreignChar.status, 404);
    // Nada foi concedido nos pedidos inválidos.
    const mine = await req(ctx.base, 'GET', '/api/entitlements/me', { token: user.token });
    assert.equal(mine.json.vip.active, false);
  } finally { await ctx.close(); }

  const noAdminApp = await startApp({ adminToken: null });
  try {
    const res = await req(noAdminApp.base, 'POST', '/api/admin/entitlements/grant', {
      admin: 'qualquer',
      body: { user_id: 'x', product_id: 'vip_7', idempotency_key: 'grant-auth-0006' },
    });
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, 'admin_disabled');
  } finally { await noAdminApp.close(); }
});

test('banimento bloqueia concessão e uso do entitlement', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'banuser');
    const ok = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_30', idempotency_key: 'grant-ban-00001',
    });
    assert.equal(ok.status, 201);
    const ban = await req(ctx.base, 'POST', `/api/admin/users/${user.user.id}/ban`, {
      admin: ADMIN_TOKEN, body: { reason: 'teste' },
    });
    assert.equal(ban.status, 200);

    // Uso: sessão derrubada pelo ban => consulta recusada.
    const mine = await req(ctx.base, 'GET', '/api/entitlements/me', { token: user.token });
    assert.ok([401, 403].includes(mine.status), JSON.stringify(mine.json));

    // Concessão nova a conta banida: 403 + auditoria do bloqueio.
    const blocked = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'founder_pack', idempotency_key: 'grant-ban-00002',
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.error.code, 'account_banned');
    const audit = await req(ctx.base, 'GET',
      '/api/admin/audit?action=entitlement.grant_blocked_banned', { admin: ADMIN_TOKEN });
    assert.equal(audit.json.events.length, 1);
    const founderRows = ctx.app.db.prepare(
      'SELECT COUNT(*) AS n FROM founder_entitlements WHERE user_id = ?',
    ).get(user.user.id);
    assert.equal(founderRows.n, 0);
  } finally { await ctx.close(); }
});

test('webhook/checkout desativados: 501 payments_disabled, sem conceder nada', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'hookuser');
    for (const urlPath of ['/api/payments/webhook', '/api/payments/checkout']) {
      const res = await req(ctx.base, 'POST', urlPath, {
        body: {
          event: 'payment.approved', user_id: user.user.id,
          product_id: 'founder_pack', amount_cents: 10000,
        },
      });
      assert.equal(res.status, 501, urlPath);
      assert.equal(res.json.error.code, 'payments_disabled');
      assert.equal(res.json.error.payments_enabled, false);
    }
    // Nem via source future_provider na rota admin.
    const future = await grant(ctx.base, {
      user_id: user.user.id, product_id: 'vip_7', source: 'future_provider',
      idempotency_key: 'grant-hook-0001',
    });
    assert.equal(future.status, 501);
    assert.equal(future.json.error.code, 'payments_disabled');

    const mine = await req(ctx.base, 'GET', '/api/entitlements/me', { token: user.token });
    assert.equal(mine.json.vip.active, false);
    assert.equal(mine.json.founder.active, false);
    const grants = ctx.app.db.prepare('SELECT COUNT(*) AS n FROM entitlement_grants').get();
    assert.equal(grants.n, 0);
  } finally { await ctx.close(); }
});

test('migração idempotente sobre banco anterior (sem tabelas de entitlement)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-entitlements-migration-'));
  const databasePath = path.join(dir, 'old.db');
  try {
    // Banco "antigo": só users (pré-0.11) com um usuário existente.
    const { DatabaseSync } = require('node:sqlite');
    const old = new DatabaseSync(databasePath);
    old.exec(`CREATE TABLE users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE,
      email TEXT NOT NULL COLLATE NOCASE, password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL, last_login_at TEXT)`);
    const now = new Date().toISOString();
    old.prepare(`INSERT INTO users (id, username, email, password_hash, created_at, updated_at)
      VALUES ('old-user-1', 'antigo', 'antigo@example.com', 'scrypt$placeholder', ?, ?)`)
      .run(now, now);
    old.close();

    // Primeiro arranque migra; concessão funciona sobre o usuário antigo.
    let ctx = await startApp({ databasePath });
    const tables = ctx.app.db.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name IN ('vip_entitlements', 'founder_entitlements', 'entitlement_grants')
       ORDER BY name`,
    ).all().map((r) => r.name);
    assert.deepEqual(tables,
      ['entitlement_grants', 'founder_entitlements', 'vip_entitlements']);
    const res = await grant(ctx.base, {
      user_id: 'old-user-1', product_id: 'founder_pack',
      idempotency_key: 'grant-migration-1',
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.founder.serial, 1);
    await ctx.app.close();

    // Segundo arranque sobre o mesmo banco: migração idempotente, dados intactos.
    ctx = await startApp({ databasePath });
    const listed = await req(ctx.base, 'GET',
      '/api/admin/entitlements?user_id=old-user-1', { admin: ADMIN_TOKEN });
    assert.equal(listed.status, 200);
    assert.equal(listed.json.founder.serial, 1);
    assert.equal(listed.json.grants.length, 1);
    const preserved = ctx.app.db.prepare(
      'SELECT username FROM users WHERE id = ?',
    ).get('old-user-1');
    assert.equal(preserved.username, 'antigo');
    await ctx.app.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
