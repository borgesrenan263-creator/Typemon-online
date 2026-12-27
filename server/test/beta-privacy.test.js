'use strict';
// 0.22.0 — beta fechado: exportação RGPD e apagamento/anonimização da conta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

async function startApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-022-test-'));
  const app = createApp(loadConfig({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(dir, 'test.db'),
    adminToken: 'test-admin-token-022',
  }));
  const address = await app.listen();
  return {
    app, dir, base: `http://127.0.0.1:${address.port}`,
    async close() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function req(base, method, urlPath, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${urlPath}`, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* mantém {} */ }
  return { status: res.status, json, text };
}

test('0.22 health, exportação RGPD sem segredos e apagamento da conta', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());

  const health = await req(ctx.base, 'GET', '/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.version, '0.25.0');
  assert.equal(health.json.payments_enabled, false);

  const reg = await req(ctx.base, 'POST', '/api/auth/register', {
    body: { username: 'beta022', email: 'beta022@exemplo.pt', password: 'senha-beta-022' },
  });
  assert.equal(reg.status, 201, reg.text);
  const token = reg.json.token;
  assert.ok(token);

  const character = await req(ctx.base, 'POST', '/api/characters', {
    token, body: { name: 'Renan Beta' },
  });
  assert.equal(character.status, 201, character.text);

  // Exportação exige autenticação e não traz segredos.
  const anon = await req(ctx.base, 'GET', '/api/me/data-export');
  assert.equal(anon.status, 401);
  const exported = await req(ctx.base, 'GET', '/api/me/data-export', { token });
  assert.equal(exported.status, 200, exported.text);
  assert.equal(exported.json.user.email, 'beta022@exemplo.pt');
  assert.equal(exported.json.characters.length, 1);
  assert.ok(!exported.text.includes('password_hash'));
  assert.ok(!exported.text.includes('senha-beta-022'));
  assert.ok(!exported.text.includes(token));

  // Apagar exige confirmação explícita + palavra-passe certa.
  const noConfirm = await req(ctx.base, 'POST', '/api/me/delete-account', {
    token, body: { password: 'senha-beta-022' },
  });
  assert.equal(noConfirm.status, 400);
  const wrongPassword = await req(ctx.base, 'POST', '/api/me/delete-account', {
    token, body: { confirm: 'APAGAR', password: 'errada-errada' },
  });
  assert.equal(wrongPassword.status, 401);

  const deleted = await req(ctx.base, 'POST', '/api/me/delete-account', {
    token, body: { confirm: 'APAGAR', password: 'senha-beta-022' },
  });
  assert.equal(deleted.status, 200, deleted.text);
  assert.equal(deleted.json.deleted, true);

  // Sessão revogada e login antigo impossível (anonimizado).
  const meAfter = await req(ctx.base, 'GET', '/api/me', { token });
  assert.equal(meAfter.status, 401);
  const loginAfter = await req(ctx.base, 'POST', '/api/auth/login', {
    body: { identifier: 'beta022@exemplo.pt', password: 'senha-beta-022' },
  });
  assert.equal(loginAfter.status, 401);

  // O e-mail libertado pode registar de novo (sem colisão com o anonimizado).
  const regAgain = await req(ctx.base, 'POST', '/api/auth/register', {
    body: { username: 'beta022b', email: 'beta022@exemplo.pt', password: 'outra-senha-022' },
  });
  assert.equal(regAgain.status, 201, regAgain.text);
});
