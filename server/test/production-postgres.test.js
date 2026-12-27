'use strict';

// Produção (Render) + Postgres via DATABASE_URL.
// Unitários sempre correm; a integração contra Postgres real só corre com
// TEST_DATABASE_URL definido (ex.: Postgres local descartável):
//   TEST_DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/typemon_test npm test
// Nunca apontar TEST_DATABASE_URL para o banco de produção.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { loadConfig, parseAllowedOrigins } = require('../src/config');
const { createApp } = require('../src/app');
const {
  translateSqlForPostgres, parseDatabaseUrl, redactSecrets, PG_SCHEMA,
} = require('../src/db');

const ADMIN_TOKEN = 'test-admin-token-production';

test('tradução SQL SQLite -> Postgres', () => {
  assert.equal(
    translateSqlForPostgres('SELECT * FROM users WHERE id = ? AND username = ?'),
    'SELECT * FROM users WHERE id = $1 AND username = $2',
  );
  assert.equal(
    translateSqlForPostgres('INSERT OR IGNORE INTO idempotency_keys (user_id, scope) VALUES (?, ?)'),
    'INSERT INTO idempotency_keys (user_id, scope) VALUES ($1, $2) ON CONFLICT DO NOTHING',
  );
  assert.equal(
    translateSqlForPostgres('SELECT * FROM users WHERE username LIKE ?'),
    'SELECT * FROM users WHERE username ILIKE $1',
  );
});

test('schema Postgres: sem COLLATE NOCASE, unicidade lower()', () => {
  assert.ok(!/COLLATE NOCASE/.test(PG_SCHEMA));
  assert.ok(PG_SCHEMA.includes('idx_users_username ON users (lower(username))'));
  assert.ok(PG_SCHEMA.includes('idx_users_email ON users (lower(email))'));
  assert.ok(PG_SCHEMA.includes('idx_characters_user_name ON characters (user_id, lower(name))'));
  assert.ok(PG_SCHEMA.includes("server_id      TEXT NOT NULL DEFAULT 'galatico'"));
  // 0.21.0: tabelas online/economia com paridade SQLite/Postgres.
  for (const table of ['presence', 'chat_messages', 'chat_blocks', 'chat_reports',
    'chat_mutes', 'encounters', 'pvp_matches', 'pvp_ratings', 'trades',
    'market_listings', 'local_imports']) {
    assert.ok(PG_SCHEMA.includes(`CREATE TABLE IF NOT EXISTS ${table}`), table);
  }
  assert.equal(
    translateSqlForPostgres('UPDATE pvp_ratings SET rating = MAX(100, pvp_ratings.rating + ?)'),
    'UPDATE pvp_ratings SET rating = GREATEST(100, pvp_ratings.rating + $1)',
  );
});

test('parseDatabaseUrl: SSL por sslmode/host, sem vazar senha em erros', () => {
  const neon = parseDatabaseUrl(
    'postgresql://user:segredo@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require',
  );
  assert.equal(neon.host, 'ep-x.eu-central-1.aws.neon.tech');
  assert.deepEqual(neon.ssl, { rejectUnauthorized: false });
  const verify = parseDatabaseUrl(
    'postgresql://user:segredo@db.exemplo.com:5433/jogo?sslmode=verify-full',
  );
  assert.equal(verify.port, 5433);
  assert.deepEqual(verify.ssl, { rejectUnauthorized: true });
  const local = parseDatabaseUrl('postgresql://user:pass@127.0.0.1:5432/typemon_test');
  assert.equal(local.ssl, false);
  assert.throws(() => parseDatabaseUrl('mysql://x'), /postgres/);
  assert.throws(() => parseDatabaseUrl('não é url'), /DATABASE_URL inválida/);
});

test('redactSecrets remove URLs com credenciais e tokens', () => {
  const out = redactSecrets(
    'falhou postgresql://user:segredo@host/db token=abc123 password: xyz',
  );
  assert.ok(!out.includes('segredo'));
  assert.ok(!out.includes('abc123'));
  assert.ok(out.includes('[redigido]'));
});

test('config produção: exige DATABASE_URL, host 0.0.0.0, porta 10000', () => {
  const saved = { ...process.env };
  delete process.env.DATABASE_URL;
  delete process.env.PORT;
  delete process.env.HOST;
  try {
    assert.throws(
      () => loadConfig({ nodeEnv: 'production' }),
      /DATABASE_URL em falta em produção/,
    );
    const prod = loadConfig({
      nodeEnv: 'production',
      databaseUrl: 'postgresql://u:p@host/db?sslmode=require',
    });
    assert.equal(prod.host, '0.0.0.0');
    assert.equal(prod.port, 10000);
    assert.equal(prod.trustProxy, true);
    assert.equal(prod.serverName, 'Galático');
    // Simulação local explícita continua possível.
    const sim = loadConfig({ nodeEnv: 'production', allowSqliteInProduction: true });
    assert.equal(sim.databaseUrl, null);
    const dev = loadConfig({ nodeEnv: 'development' });
    assert.equal(dev.host, '127.0.0.1');
    assert.equal(dev.port, 8787);
  } finally {
    process.env = saved;
  }
});

test('ALLOWED_ORIGINS: lista, vazio = aberto', () => {
  assert.deepEqual(parseAllowedOrigins(''), ['*']);
  assert.deepEqual(parseAllowedOrigins(undefined), ['*']);
  assert.deepEqual(
    parseAllowedOrigins('https://jogo.exemplo, http://localhost:8060'),
    ['https://jogo.exemplo', 'http://localhost:8060'],
  );
});

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-prod-test-'));
  const config = loadConfig({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(dir, 'test.db'),
    adminToken: ADMIN_TOKEN,
    ...overrides,
  });
  const app = createApp(config);
  const address = await app.listen();
  return {
    app, base: `http://127.0.0.1:${address.port}`,
    async close() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function req(base, method, urlPath, { token, admin, body, headers = {} } = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(admin ? { 'X-Admin-Token': admin } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* vazio */ }
  return { status: res.status, json, headers: res.headers };
}

test('CORS restrito reflete só origens permitidas; healthcheck ok', async () => {
  const ctx = await startApp({ allowedOrigins: 'https://jogo.exemplo' });
  try {
    const ok = await req(ctx.base, 'GET', '/health', {
      headers: { Origin: 'https://jogo.exemplo' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.status, 'ok');
    assert.equal(ok.json.database, 'sqlite');
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://jogo.exemplo');
    const denied = await req(ctx.base, 'GET', '/health', {
      headers: { Origin: 'https://outro.exemplo' },
    });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  } finally { await ctx.close(); }
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

test('Postgres real: fluxo completo Galático + entitlements sem venda', {
  skip: TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL não definido',
}, async () => {
  const suffix = crypto.randomBytes(4).toString('hex');
  const email = `jogador-${suffix}@example.com`;
  const ctx = await startApp({ databaseUrl: TEST_DATABASE_URL });
  try {
    const health = await req(ctx.base, 'GET', '/health');
    assert.equal(health.status, 200, JSON.stringify(health.json));
    assert.equal(health.json.database, 'postgres');
    assert.equal(health.json.server_name, 'Galático');

    const servers = await req(ctx.base, 'GET', '/api/servers');
    assert.equal(servers.status, 200);
    assert.equal(servers.json.servers[0].id, 'galatico');
    assert.ok(servers.json.servers.slice(1).every((s) => s.status === 'coming_soon'));

    // Cadastro só com e-mail (username derivado) + login pelo e-mail.
    const reg = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { email, password: 'senha-segura-123' },
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.json));
    const login = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { identifier: email.toUpperCase(), password: 'senha-segura-123' },
    });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const token = login.json.token;

    // E-mail duplicado com caixa diferente: unicidade case-insensitive no PG.
    const dup = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { email: email.toUpperCase(), password: 'senha-segura-123' },
    });
    assert.ok([400, 409].includes(dup.status), JSON.stringify(dup.json));

    const character = await req(ctx.base, 'POST', '/api/characters', {
      token, body: { name: `Heroi ${suffix}` },
    });
    assert.equal(character.status, 201, JSON.stringify(character.json));
    assert.equal(character.json.character.server_id, 'galatico');
    assert.equal(character.json.character.server_name, 'Galático');

    // Compra continua desativada em Postgres (sem Pix/checkout).
    const checkout = await req(ctx.base, 'POST', '/api/payments/checkout', {
      token, body: { product_id: 'founder_pack' },
    });
    assert.equal(checkout.status, 501);
    assert.equal(checkout.json.error.payments_enabled, false);

    // Concessão admin de Fundador: serial sequencial + idempotência no PG.
    const grantBody = {
      user_id: reg.json.user.id, product_id: 'founder_pack',
      idempotency_key: `grant-pg-${suffix}`,
    };
    const grant = await req(ctx.base, 'POST', '/api/admin/entitlements/grant', {
      admin: ADMIN_TOKEN, body: grantBody,
    });
    assert.equal(grant.status, 201, JSON.stringify(grant.json));
    assert.ok(Number.isInteger(grant.json.founder.serial) && grant.json.founder.serial >= 1);
    const again = await req(ctx.base, 'POST', '/api/admin/entitlements/grant', {
      admin: ADMIN_TOKEN, body: grantBody,
    });
    assert.ok([200, 201].includes(again.status), JSON.stringify(again.json));
    assert.equal(again.json.founder.serial, grant.json.founder.serial);

    const mine = await req(ctx.base, 'GET', '/api/entitlements/me', { token });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.founder.active, true);
    assert.equal(mine.json.payments_enabled, false);
  } finally { await ctx.close(); }
});
