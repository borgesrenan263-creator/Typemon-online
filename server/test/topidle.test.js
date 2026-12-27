'use strict';
// 0.23.0 — TopIdle: webhook de recompensa por voto (docs oficiais
// https://topidle.com/integracao.html): HMAC-SHA256 {timestamp}.{corpo cru},
// eventId idempotente (409), vote.test sem prêmio, jogador não encontrado
// 404 sem gravar (reenvio corrigido paga), prêmio virtual via rewards.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

const SECRET = 'segredo-topidle-teste-023';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-023-test-'));
  const app = createApp(loadConfig({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(dir, 'test.db'),
    adminToken: 'test-admin-token-023',
    topidleWebhookSecret: SECRET,
    topidleGameId: 'typemon-online-teste',
    ...overrides,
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

async function webhook(base, event, { secret = SECRET, timestamp } = {}) {
  const raw = JSON.stringify(event);
  const ts = String(timestamp ?? Math.floor(Date.now() / 1000));
  const signature = crypto.createHmac('sha256', secret)
    .update(`${ts}.${raw}`).digest('hex');
  const res = await fetch(`${base}/api/webhooks/topidle`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TopIdle-Signature': `sha256=${signature}`,
      'X-TopIdle-Timestamp': ts,
      'X-TopIdle-Event': event.eventId || '',
      'Idempotency-Key': event.eventId || '',
      'User-Agent': 'TopIdle Webhook/1.0',
    },
    body: raw,
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* mantém {} */ }
  return { status: res.status, json, text };
}

test('0.23 TopIdle: voto válido paga uma vez, duplicado 409, teste não paga', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());

  const health = await req(ctx.base, 'GET', '/health');
  assert.equal(health.json.version, '0.34.0');
  assert.equal(health.json.payments_enabled, false);

  const reg = await req(ctx.base, 'POST', '/api/auth/register', {
    body: { username: 'votante023', email: 'votante023@exemplo.pt', password: 'senha-voto-023' },
  });
  assert.equal(reg.status, 201, reg.text);
  const token = reg.json.token;
  const character = await req(ctx.base, 'POST', '/api/characters', {
    token, body: { name: 'Renan Voto' },
  });
  assert.equal(character.status, 201, character.text);
  const characterId = character.json.character.id;

  const vote = {
    type: 'vote.created', eventId: 'evt_teste_023_a',
    gameId: 'typemon-online-teste',
    votedAt: new Date().toISOString(),
    nextVoteAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    playerIdentifier: characterId,
  };

  // Assinatura errada e evento velho são recusados sem pagar.
  const badSig = await webhook(ctx.base, vote, { secret: 'segredo-errado' });
  assert.equal(badSig.status, 401, badSig.text);
  const stale = await webhook(ctx.base, vote, {
    timestamp: Math.floor(Date.now() / 1000) - 600,
  });
  assert.equal(stale.status, 400, stale.text);

  // vote.test valida o caminho sem creditar prêmio.
  const testEvent = await webhook(ctx.base, {
    ...vote, type: 'vote.test', eventId: 'test_023',
  });
  assert.equal(testEvent.status, 200, testEvent.text);
  let rewards = await req(ctx.base, 'GET', '/api/rewards', { token });
  assert.equal(rewards.json.rewards.length, 0);

  // Jogador não encontrado: 404 e NÃO grava o eventId.
  const unknown = await webhook(ctx.base, {
    ...vote, eventId: 'evt_teste_023_b', playerIdentifier: 'NinguemAqui',
  });
  assert.equal(unknown.status, 404, unknown.text);
  // Reenvio corrigido com o MESMO eventId paga.
  const corrected = await webhook(ctx.base, {
    ...vote, eventId: 'evt_teste_023_b',
  });
  assert.equal(corrected.status, 200, corrected.text);
  assert.equal(corrected.json.rewards.length, 3); // 0.34: Prismas + Isca + Catchboll Rara

  // Voto válido paga; repetição do mesmo eventId -> 409 sem duplicar.
  const paid = await webhook(ctx.base, vote);
  assert.equal(paid.status, 200, paid.text);
  const duplicate = await webhook(ctx.base, vote);
  assert.equal(duplicate.status, 409, duplicate.text);

  rewards = await req(ctx.base, 'GET', '/api/rewards', { token });
  const pending = rewards.json.rewards.filter((r) => r.status === 'pending');
  assert.equal(pending.length, 6); // 2 votos × (Prismas + Isca + Catchboll)
  const catchbolls = pending.filter((r) => r.item_id === 'ball_rara');
  assert.equal(catchbolls.length, 2);
  assert.ok(catchbolls.every((r) => r.quantity === 2));
  const prismas = pending.filter((r) => r.currency === 'prismas');
  assert.equal(prismas.length, 2);
  assert.ok(prismas.every((r) => r.amount === 5 && r.reason === 'topidle_vote'));

  // Claim credita na carteira uma única vez (idempotente).
  const claim = await req(ctx.base, 'POST',
    `/api/rewards/${prismas[0].id}/claim`,
    { token, body: { character_id: characterId } });
  assert.equal(claim.status, 200, claim.text);
  const claimAgain = await req(ctx.base, 'POST',
    `/api/rewards/${prismas[0].id}/claim`,
    { token, body: { character_id: characterId } });
  assert.equal(claimAgain.status, 200, claimAgain.text);
  assert.equal(claimAgain.json.already_claimed, true);
  const wallet = await req(ctx.base, 'GET',
    `/api/characters/${characterId}/wallet`, { token });
  assert.equal(wallet.json.balances.prismas, 5);

  // Modo e-mail também resolve o jogador.
  const byEmail = await webhook(ctx.base, {
    type: 'vote.created', eventId: 'evt_teste_023_c',
    gameId: 'typemon-online-teste', email: 'votante023@exemplo.pt',
  });
  assert.equal(byEmail.status, 200, byEmail.text);

  // Outro jogo é recusado.
  const wrongGame = await webhook(ctx.base, {
    ...vote, eventId: 'evt_teste_023_d', gameId: 'outro-jogo',
  });
  assert.equal(wrongGame.status, 403, wrongGame.text);
});

test('0.23 TopIdle sem segredo configurado responde 503 e não credita', async (t) => {
  const ctx = await startApp({ topidleWebhookSecret: null });
  t.after(() => ctx.close());
  const res = await webhook(ctx.base, {
    type: 'vote.created', eventId: 'evt_sem_segredo', playerIdentifier: 'x',
  });
  assert.equal(res.status, 503, res.text);
});
