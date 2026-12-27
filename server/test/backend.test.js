'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

// Token de admin só para testes locais (nunca usar em produção).
const ADMIN_TOKEN = 'test-admin-token-0123456789abcdef';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-server-test-'));
  const databasePath = overrides.databasePath || path.join(dir, 'test.db');
  const config = loadConfig({
    host: '127.0.0.1',
    port: 0,
    databasePath,
    adminToken: ADMIN_TOKEN,
    ...overrides,
  });
  const app = createApp(config);
  const address = await app.listen();
  return {
    app,
    dir,
    databasePath,
    base: `http://127.0.0.1:${address.port}`,
    async close() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function req(base, method, urlPath, { token, admin, body, headers } = {}) {
  const finalHeaders = { 'Content-Type': 'application/json', ...(headers || {}) };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (admin) finalHeaders['X-Admin-Token'] = admin;
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* corpo vazio */ }
  return { status: res.status, json, headers: res.headers };
}

async function registerUser(base, username) {
  const res = await req(base, 'POST', '/api/auth/register', {
    body: { username, email: `${username}@example.com`, password: 'senha-segura-123' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return res.json; // { user, token, expires_at }
}

async function createCharacter(base, token, name) {
  const res = await req(base, 'POST', '/api/characters', { token, body: { name } });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return res.json.character;
}

// 0.21.0 anti-forja: crédito só nasce no servidor (admin/recompensa).
async function grantReward(base, user, character, body) {
  const created = await req(base, 'POST', '/api/admin/rewards', {
    admin: ADMIN_TOKEN, body: { user_id: user.id || user.user.id, ...body },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const claimed = await req(base, 'POST', `/api/rewards/${created.json.reward.id}/claim`, {
    token: user.token, body: { character_id: character.id },
  });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
  return claimed.json;
}

test('health, headers de segurança e CORS', async () => {
  const ctx = await startApp();
  try {
    const res = await req(ctx.base, 'GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'ok');
    assert.equal(res.json.version, '0.27.0');
    assert.equal(res.json.payments_enabled, false);
    assert.equal(res.json.servers[0].id, 'galatico');
    assert.equal(res.json.servers[0].status, 'online');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.ok(res.headers.get('access-control-allow-origin'));
    const options = await fetch(`${ctx.base}/api/me`, { method: 'OPTIONS' });
    assert.equal(options.status, 204);
    const missing = await req(ctx.base, 'GET', '/api/nao-existe');
    assert.equal(missing.status, 404);
  } finally { await ctx.close(); }
});

test('cadastro: validação, duplicado genérico e senha nunca em claro no banco', async () => {
  const ctx = await startApp();
  try {
    const badUser = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { username: 'a!', email: 'a@example.com', password: 'senha-segura-123' },
    });
    assert.equal(badUser.status, 400);
    const badEmail = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { username: 'jogador1', email: 'sem-arroba', password: 'senha-segura-123' },
    });
    assert.equal(badEmail.status, 400);
    const shortPass = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { username: 'jogador1', email: 'a@example.com', password: 'curta' },
    });
    assert.equal(shortPass.status, 400);

    const created = await registerUser(ctx.base, 'jogador1');
    assert.ok(created.token.length >= 40);
    assert.equal(created.user.username, 'jogador1');
    assert.equal(created.user.password_hash, undefined);

    const dupUsername = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { username: 'JOGADOR1', email: 'outro@example.com', password: 'senha-segura-123' },
    });
    assert.equal(dupUsername.status, 409);
    assert.equal(dupUsername.json.error.code, 'account_exists');
    const dupEmail = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { username: 'outrojogador', email: 'jogador1@example.com', password: 'senha-segura-123' },
    });
    assert.equal(dupEmail.status, 409);
    assert.equal(dupEmail.json.error.code, 'account_exists');

    const row = ctx.app.db.prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(created.user.id);
    assert.match(row.password_hash, /^scrypt\$/);
    assert.ok(!row.password_hash.includes('senha-segura-123'));
  } finally { await ctx.close(); }
});

test('login por usuário e por e-mail; erro genérico; token só como hash no banco', async () => {
  const ctx = await startApp();
  try {
    const created = await registerUser(ctx.base, 'maria');
    const byUsername = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'maria', password: 'senha-segura-123' },
    });
    assert.equal(byUsername.status, 200);
    const byEmail = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { identifier: 'MARIA@example.com', password: 'senha-segura-123' },
    });
    assert.equal(byEmail.status, 200);
    assert.notEqual(byUsername.json.token, byEmail.json.token);

    const wrongPass = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'maria', password: 'senha-errada-123' },
    });
    assert.equal(wrongPass.status, 401);
    assert.equal(wrongPass.json.error.code, 'invalid_credentials');
    const unknown = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'ninguem', password: 'senha-segura-123' },
    });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.json.error.code, 'invalid_credentials');
    assert.equal(unknown.json.error.message, wrongPass.json.error.message);

    const sessions = ctx.app.db.prepare('SELECT token_hash FROM sessions').all();
    assert.ok(sessions.length >= 3);
    for (const s of sessions) {
      assert.match(s.token_hash, /^[0-9a-f]{64}$/);
      assert.notEqual(s.token_hash, byUsername.json.token);
    }
    const expectedHash = crypto.createHash('sha256')
      .update(byUsername.json.token).digest('hex');
    assert.ok(sessions.some((s) => s.token_hash === expectedHash));
    assert.equal(created.user.id, byUsername.json.user.id);
  } finally { await ctx.close(); }
});

test('me, logout revoga token, token inválido/ausente é recusado', async () => {
  const ctx = await startApp();
  try {
    const { token } = await registerUser(ctx.base, 'joao');
    const me = await req(ctx.base, 'GET', '/api/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.username, 'joao');
    assert.deepEqual(me.json.characters, []);

    assert.equal((await req(ctx.base, 'GET', '/api/me')).status, 401);
    assert.equal((await req(ctx.base, 'GET', '/api/me', { token: 'token-inventado' })).status, 401);

    const logout = await req(ctx.base, 'POST', '/api/auth/logout', { token });
    assert.equal(logout.status, 200);
    const after = await req(ctx.base, 'GET', '/api/me', { token });
    assert.equal(after.status, 401);
    assert.equal(after.json.error.code, 'invalid_token');
  } finally { await ctx.close(); }
});

test('token expirado é recusado', async () => {
  const ctx = await startApp({ tokenTtlSeconds: 1 });
  try {
    const { token } = await registerUser(ctx.base, 'expira');
    assert.equal((await req(ctx.base, 'GET', '/api/me', { token })).status, 200);
    // Força expiração no banco (equivalente a esperar o TTL).
    ctx.app.db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    const after = await req(ctx.base, 'GET', '/api/me', { token });
    assert.equal(after.status, 401);
    assert.equal(after.json.error.code, 'invalid_token');
  } finally { await ctx.close(); }
});

test('troca de senha revoga outras sessões', async () => {
  const ctx = await startApp();
  try {
    const first = await registerUser(ctx.base, 'troca');
    const second = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'troca', password: 'senha-segura-123' },
    });
    const wrong = await req(ctx.base, 'POST', '/api/auth/change-password', {
      token: first.token,
      body: { current_password: 'errada-12345', new_password: 'nova-senha-456' },
    });
    assert.equal(wrong.status, 401);
    const changed = await req(ctx.base, 'POST', '/api/auth/change-password', {
      token: first.token,
      body: { current_password: 'senha-segura-123', new_password: 'nova-senha-456' },
    });
    assert.equal(changed.status, 200);
    assert.equal((await req(ctx.base, 'GET', '/api/me', { token: first.token })).status, 200);
    assert.equal((await req(ctx.base, 'GET', '/api/me', { token: second.json.token })).status, 401);
    const relogin = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'troca', password: 'nova-senha-456' },
    });
    assert.equal(relogin.status, 200);
  } finally { await ctx.close(); }
});

test('personagens: CRUD, save-state com versão e isolamento entre usuários', async () => {
  const ctx = await startApp();
  try {
    const ana = await registerUser(ctx.base, 'ana');
    const bruno = await registerUser(ctx.base, 'bruno');
    const character = await createCharacter(ctx.base, ana.token, 'Ana Heroi');
    assert.equal(character.save_version, 1);

    const dup = await req(ctx.base, 'POST', '/api/characters', {
      token: ana.token, body: { name: 'ana heroi' },
    });
    assert.equal(dup.status, 409);

    const list = await req(ctx.base, 'GET', '/api/characters', { token: ana.token });
    assert.equal(list.json.characters.length, 1);
    const brunoList = await req(ctx.base, 'GET', '/api/characters', { token: bruno.token });
    assert.equal(brunoList.json.characters.length, 0);

    // Bruno não lê nem altera o personagem da Ana (404, sem revelar existência).
    assert.equal((await req(ctx.base, 'GET', `/api/characters/${character.id}`,
      { token: bruno.token })).status, 404);
    assert.equal((await req(ctx.base, 'PUT', `/api/characters/${character.id}/save-state`, {
      token: bruno.token, body: { save_state: { level: 99 } },
    })).status, 404);
    assert.equal((await req(ctx.base, 'GET', `/api/characters/${character.id}/inventory`,
      { token: bruno.token })).status, 404);
    assert.equal((await req(ctx.base, 'GET', `/api/characters/${character.id}/wallet`,
      { token: bruno.token })).status, 404);
    assert.equal((await req(ctx.base, 'POST', `/api/characters/${character.id}/wallet/delta`, {
      token: bruno.token, body: { amount: 1000 },
    })).status, 404);

    const saved = await req(ctx.base, 'PUT', `/api/characters/${character.id}/save-state`, {
      token: ana.token,
      body: { save_state: { level: 5, map: 'vila-inicial' }, expected_version: 1 },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.character.save_version, 2);
    assert.equal(saved.json.character.save_state.level, 5);

    const conflict = await req(ctx.base, 'PUT', `/api/characters/${character.id}/save-state`, {
      token: ana.token,
      body: { save_state: { level: 6 }, expected_version: 1 },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.error.code, 'version_conflict');
    assert.equal(conflict.json.error.current_version, 2);

    const fetched = await req(ctx.base, 'GET', `/api/characters/${character.id}`,
      { token: ana.token });
    assert.equal(fetched.json.character.save_state.map, 'vila-inicial');
  } finally { await ctx.close(); }
});

test('typemons do personagem com isolamento', async () => {
  const ctx = await startApp();
  try {
    const ana = await registerUser(ctx.base, 'ana2');
    const bruno = await registerUser(ctx.base, 'bruno2');
    const character = await createCharacter(ctx.base, ana.token, 'Colecionadora');

    const created = await req(ctx.base, 'POST', `/api/characters/${character.id}/typemons`, {
      token: ana.token,
      body: { species_id: 'brotino', nickname: 'Verde', level: 7, shiny: true, rank: 'A', data: { hp: 9999, favorite: true } },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.typemon.shiny, true);
    assert.equal(created.json.typemon.rank, 'A');
    assert.equal(created.json.typemon.verified, false); // reportado, não oficial
    assert.equal(created.json.typemon.data.hp, undefined); // stats forjados ignorados
    assert.equal(created.json.typemon.data.favorite, true);

    const bad = await req(ctx.base, 'POST', `/api/characters/${character.id}/typemons`, {
      token: ana.token, body: { species_id: 'folhito', level: 101 },
    });
    assert.equal(bad.status, 400);

    const updated = await req(ctx.base, 'PATCH',
      `/api/characters/${character.id}/typemons/${created.json.typemon.id}`, {
        token: ana.token, body: { level: 8, xp: 1200 },
      });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.typemon.level, 8);
    assert.equal(updated.json.typemon.species_id, 'brotino');

    assert.equal((await req(ctx.base, 'GET', `/api/characters/${character.id}/typemons`,
      { token: bruno.token })).status, 404);

    const list = await req(ctx.base, 'GET', `/api/characters/${character.id}/typemons`,
      { token: ana.token });
    assert.equal(list.json.typemons.length, 1);
  } finally { await ctx.close(); }
});

test('inventário: delta seguro, sem negativo, idempotente e anti-burla', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'estoque');
    const { token } = user;
    const character = await createCharacter(ctx.base, token, 'Mochila');
    const url = `/api/characters/${character.id}/inventory/delta`;

    // 0.21.0: cliente não credita o próprio inventário.
    const forge = await req(ctx.base, 'POST', url, {
      token, body: { item_id: 'pocao', delta: 5, idempotency_key: 'compra-0001' },
    });
    assert.equal(forge.status, 403);
    assert.equal(forge.json.error.code, 'inventory_credit_forbidden');
    await grantReward(ctx.base, user, character,
      { reward_type: 'item', item_id: 'pocao', quantity: 5 });

    const spend = await req(ctx.base, 'POST', url, {
      token, body: { item_id: 'pocao', delta: -2 },
    });
    assert.equal(spend.json.quantity, 3);

    const negative = await req(ctx.base, 'POST', url, {
      token, body: { item_id: 'pocao', delta: -99 },
    });
    assert.equal(negative.status, 422);
    assert.equal(negative.json.error.code, 'insufficient_items');

    const cheat = await req(ctx.base, 'POST', url, {
      token, body: { item_id: 'pocao', delta: 999999 },
    });
    assert.equal(cheat.status, 403);
    assert.equal(cheat.json.error.code, 'inventory_credit_forbidden');

    const inventory = await req(ctx.base, 'GET',
      `/api/characters/${character.id}/inventory`, { token });
    assert.deepEqual(inventory.json.items.map((i) => [i.item_id, i.quantity]),
      [['pocao', 3]]);
  } finally { await ctx.close(); }
});

test('carteira: ledger, saldo nunca negativo, idempotência e anti-burla', async () => {
  const ctx = await startApp();
  try {
    const user = await registerUser(ctx.base, 'carteira');
    const { token } = user;
    const character = await createCharacter(ctx.base, token, 'Rico');
    const url = `/api/characters/${character.id}/wallet/delta`;

    // 0.21.0: cliente nunca credita a própria carteira (anti-forja).
    const forge = await req(ctx.base, 'POST', url, {
      token, body: { amount: 250, reason: 'quest', idempotency_key: 'missao-0001' },
    });
    assert.equal(forge.status, 403);
    assert.equal(forge.json.error.code, 'wallet_credit_forbidden');
    await grantReward(ctx.base, user, character,
      { reward_type: 'currency', amount: 250, reason: 'quest' });
    const seeded = await req(ctx.base, 'GET', `/api/characters/${character.id}/wallet`, { token });
    assert.equal(seeded.json.balances.prismas, 250);

    const spend = await req(ctx.base, 'POST', url, {
      token, body: { amount: -100, reason: 'shop' },
    });
    assert.equal(spend.json.balance, 150);

    const overdraft = await req(ctx.base, 'POST', url, {
      token, body: { amount: -1000, reason: 'shop' },
    });
    assert.equal(overdraft.status, 422);
    assert.equal(overdraft.json.error.code, 'insufficient_balance');

    const cheat = await req(ctx.base, 'POST', url, {
      token, body: { amount: 99999999, reason: 'gameplay' },
    });
    assert.equal(cheat.status, 403);
    assert.equal(cheat.json.error.code, 'wallet_credit_forbidden');
    const creditFlags = ctx.app.db.prepare(
      "SELECT * FROM flags WHERE flag_type = 'wallet_credit_attempt'",
    ).all();
    assert.ok(creditFlags.length >= 2);

    const wallet = await req(ctx.base, 'GET', `/api/characters/${character.id}/wallet`,
      { token });
    assert.equal(wallet.json.balances.prismas, 150);
    assert.equal(wallet.json.ledger.length, 2);
    assert.equal(wallet.json.ledger[0].balance_after, 150);
  } finally { await ctx.close(); }
});

test('prêmios: admin cria, jogador resgata uma única vez, outro não resgata', async () => {
  const ctx = await startApp();
  try {
    const ana = await registerUser(ctx.base, 'premiada');
    const bruno = await registerUser(ctx.base, 'invejoso');
    const character = await createCharacter(ctx.base, ana.token, 'Sortuda');
    const brunoCharacter = await createCharacter(ctx.base, bruno.token, 'Azarado');

    // Sem token de admin / com token errado: recusado.
    assert.equal((await req(ctx.base, 'POST', '/api/admin/rewards', {
      body: { user_id: ana.user.id, reward_type: 'currency', amount: 100 },
    })).status, 401);
    assert.equal((await req(ctx.base, 'POST', '/api/admin/rewards', {
      admin: 'token-errado',
      body: { user_id: ana.user.id, reward_type: 'currency', amount: 100 },
    })).status, 401);

    const created = await req(ctx.base, 'POST', '/api/admin/rewards', {
      admin: ADMIN_TOKEN,
      body: {
        user_id: ana.user.id, reward_type: 'currency', amount: 500,
        reason: 'evento de lançamento', idempotency_key: 'evento-0001',
      },
    });
    assert.equal(created.status, 201);
    const rewardId = created.json.reward.id;

    const duplicate = await req(ctx.base, 'POST', '/api/admin/rewards', {
      admin: ADMIN_TOKEN,
      body: {
        user_id: ana.user.id, reward_type: 'currency', amount: 500,
        idempotency_key: 'evento-0001',
      },
    });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.json.reward.id, rewardId);
    assert.equal(duplicate.json.duplicate, true);

    const itemReward = await req(ctx.base, 'POST', '/api/admin/rewards', {
      admin: ADMIN_TOKEN,
      body: { user_id: ana.user.id, reward_type: 'item', item_id: 'bola-prisma', quantity: 3 },
    });
    assert.equal(itemReward.status, 201);

    const mine = await req(ctx.base, 'GET', '/api/rewards', { token: ana.token });
    assert.equal(mine.json.rewards.length, 2);
    const brunoRewards = await req(ctx.base, 'GET', '/api/rewards', { token: bruno.token });
    assert.equal(brunoRewards.json.rewards.length, 0);

    // Bruno não resgata prêmio da Ana, nem para o personagem dele.
    assert.equal((await req(ctx.base, 'POST', `/api/rewards/${rewardId}/claim`, {
      token: bruno.token, body: { character_id: brunoCharacter.id },
    })).status, 404);
    // Ana não resgata para personagem de outro.
    assert.equal((await req(ctx.base, 'POST', `/api/rewards/${rewardId}/claim`, {
      token: ana.token, body: { character_id: brunoCharacter.id },
    })).status, 404);

    const claim = await req(ctx.base, 'POST', `/api/rewards/${rewardId}/claim`, {
      token: ana.token, body: { character_id: character.id },
    });
    assert.equal(claim.status, 200);
    assert.equal(claim.json.reward.status, 'claimed');
    assert.equal(claim.json.already_claimed, false);

    const claimAgain = await req(ctx.base, 'POST', `/api/rewards/${rewardId}/claim`, {
      token: ana.token, body: { character_id: character.id },
    });
    assert.equal(claimAgain.status, 200);
    assert.equal(claimAgain.json.already_claimed, true);

    const claimItem = await req(ctx.base, 'POST',
      `/api/rewards/${itemReward.json.reward.id}/claim`, {
        token: ana.token, body: { character_id: character.id },
      });
    assert.equal(claimItem.status, 200);

    const wallet = await req(ctx.base, 'GET', `/api/characters/${character.id}/wallet`,
      { token: ana.token });
    assert.equal(wallet.json.balances.prismas, 500); // creditado uma só vez
    const inventory = await req(ctx.base, 'GET',
      `/api/characters/${character.id}/inventory`, { token: ana.token });
    assert.deepEqual(inventory.json.items.map((i) => [i.item_id, i.quantity]),
      [['bola-prisma', 3]]);
  } finally { await ctx.close(); }
});

test('banimento bloqueia sessão e login; desbanir restaura; flag e auditoria', async () => {
  const ctx = await startApp();
  try {
    const cheater = await registerUser(ctx.base, 'trapa');
    const character = await createCharacter(ctx.base, cheater.token, 'Trapaceiro');

    const flagged = await req(ctx.base, 'POST', `/api/admin/users/${cheater.user.id}/flag`, {
      admin: ADMIN_TOKEN,
      body: {
        flag_type: 'suspeita_macro', severity: 'high',
        character_id: character.id, details: { origem: 'denuncia' },
      },
    });
    assert.equal(flagged.status, 201);

    const banned = await req(ctx.base, 'POST', `/api/admin/users/${cheater.user.id}/ban`, {
      admin: ADMIN_TOKEN, body: { reason: 'burla de moeda' },
    });
    assert.equal(banned.status, 200);
    assert.equal(banned.json.user.status, 'banned');

    // Sessão existente morre na hora e login é bloqueado.
    assert.equal((await req(ctx.base, 'GET', '/api/me', { token: cheater.token })).status, 401);
    const login = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'trapa', password: 'senha-segura-123' },
    });
    assert.equal(login.status, 403);
    assert.equal(login.json.error.code, 'account_banned');

    const flags = await req(ctx.base, 'GET',
      `/api/admin/flags?user_id=${cheater.user.id}`, { admin: ADMIN_TOKEN });
    assert.equal(flags.json.flags.length, 1);
    assert.equal(flags.json.flags[0].flag_type, 'suspeita_macro');

    // Auditoria só para admin.
    assert.equal((await req(ctx.base, 'GET', '/api/admin/audit')).status, 401);
    const audit = await req(ctx.base, 'GET', '/api/admin/audit?limit=100',
      { admin: ADMIN_TOKEN });
    assert.equal(audit.status, 200);
    const actions = audit.json.events.map((e) => e.action);
    for (const expected of ['auth.register', 'character.create', 'admin.flag', 'admin.ban']) {
      assert.ok(actions.includes(expected), `auditoria deveria conter ${expected}`);
    }
    const auditText = JSON.stringify(audit.json);
    assert.ok(!auditText.includes('senha-segura-123'));
    assert.ok(!auditText.includes(cheater.token));

    const unbanned = await req(ctx.base, 'POST',
      `/api/admin/users/${cheater.user.id}/unban`, { admin: ADMIN_TOKEN, body: {} });
    assert.equal(unbanned.status, 200);
    assert.equal(unbanned.json.user.status, 'active');
    const relogin = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'trapa', password: 'senha-segura-123' },
    });
    assert.equal(relogin.status, 200);
  } finally { await ctx.close(); }
});

test('admin desativado sem TYPEMON_ADMIN_TOKEN', async () => {
  const ctx = await startApp({ adminToken: null });
  try {
    const res = await req(ctx.base, 'GET', '/api/admin/audit', { admin: 'qualquer' });
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, 'admin_disabled');
  } finally { await ctx.close(); }
});

test('persistência: reiniciar com o mesmo banco mantém conta, personagem e saldo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-server-persist-'));
  const databasePath = path.join(dir, 'persist.db');
  try {
    const first = await startApp({ databasePath });
    const user = await registerUser(first.base, 'persistente');
    const character = await createCharacter(first.base, user.token, 'Duradouro');
    await grantReward(first.base, user, character, { reward_type: 'currency', amount: 777 });
    await first.app.close();

    const second = await startApp({ databasePath });
    try {
      const login = await req(second.base, 'POST', '/api/auth/login', {
        body: { username: 'persistente', password: 'senha-segura-123' },
      });
      assert.equal(login.status, 200);
      const characters = await req(second.base, 'GET', '/api/characters',
        { token: login.json.token });
      assert.equal(characters.json.characters.length, 1);
      const wallet = await req(second.base, 'GET',
        `/api/characters/${character.id}/wallet`, { token: login.json.token });
      assert.equal(wallet.json.balances.prismas, 777);
      // Sessão antiga (antes do reinício) continua válida até expirar/revogar.
      assert.equal((await req(second.base, 'GET', '/api/me', { token: user.token })).status, 200);
    } finally { await second.app.close(); }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rate limit de login e limite de tamanho do corpo', async () => {
  const ctx = await startApp({
    rateLimits: { login: { max: 3, windowMs: 60000 } },
    bodyLimitBytes: 200,
  });
  try {
    await registerUser(ctx.base, 'limitado');
    for (let i = 0; i < 3; i += 1) {
      const res = await req(ctx.base, 'POST', '/api/auth/login', {
        body: { username: 'limitado', password: 'errada-12345' },
      });
      assert.equal(res.status, 401);
    }
    const blocked = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'limitado', password: 'senha-segura-123' },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error.code, 'rate_limited');
    assert.ok(blocked.headers.get('retry-after'));

    const big = await fetch(`${ctx.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'x'.repeat(500) }),
    });
    assert.equal(big.status, 413);
  } finally { await ctx.close(); }
});

test('esquema contém todas as tabelas exigidas', async () => {
  const ctx = await startApp();
  try {
    const tables = ctx.app.db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all().map((row) => row.name);
    for (const expected of [
      'users', 'characters', 'typemon_instances', 'inventory', 'wallet_ledger',
      'sessions', 'audit_events', 'bans', 'flags', 'rewards',
    ]) {
      assert.ok(tables.includes(expected), `falta tabela ${expected}`);
    }
  } finally { await ctx.close(); }
});
