'use strict';
// 0.34.0 — Ledger Prisma (dupla entrada, escrow, taxa 5%,
// reconciliação, relatórios BRL, reembolso/chargeback mock) +
// recompensas de presença/login/voto (Renan 2026-12-27 19:54 WET):
// Catchboll+moedas crescentes, dia 30 = Lendário S + 10 Prismas,
// VIP 7 dias por 10 Prismas, presença ativa anti-AFK, voto com
// Catchboll. Dinheiro real DESLIGADO em tudo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');
const ledger = require('../src/ledger');
const catalog = require('../src/catalog');

const ADMIN_TOKEN = 'admin-token-034-teste';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-034-test-'));
  const app = createApp(loadConfig({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(dir, 'test.db'),
    adminToken: ADMIN_TOKEN, ...overrides,
  }));
  const address = await app.listen();
  return {
    app, base: `http://127.0.0.1:${address.port}`,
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
  let json = null;
  try { json = JSON.parse(text); } catch { /* csv/texto */ }
  return { status: res.status, json, text };
}

async function player(base, username, characterName) {
  const reg = await req(base, 'POST', '/api/auth/register', {
    body: { username, email: `${username}@example.com`, password: 'senha-segura-123' },
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.json));
  const created = await req(base, 'POST', '/api/characters', {
    token: reg.json.token, body: { name: characterName },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return { user: reg.json.user, token: reg.json.token, character: created.json.character };
}

async function ownerToken(base) {
  const res = await req(base, 'POST', '/api/admin/auth/login', {
    body: { admin_token: ADMIN_TOKEN },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json.token;
}

async function gmReward(base, owner, characterId, body) {
  const res = await req(base, 'POST', '/api/admin/gm/rewards', {
    token: owner,
    body: { character_id: characterId, reason: 'teste 0.34', confirm: true, ...body },
  });
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.json));
  return res;
}

test('0.34 puro: calendário 30 dias crescente, dia 30 exato, dupla entrada', () => {
  assert.equal(ledger.LOGIN_CALENDAR.length, 30);
  for (let i = 1; i < 30; i += 1) {
    assert.ok(ledger.LOGIN_CALENDAR[i].moedas
      >= ledger.LOGIN_CALENDAR[i - 1].moedas, 'moedas crescentes');
  }
  const day30 = ledger.loginRewardForDay(30);
  assert.equal(day30.prismas, 10);
  assert.equal(day30.legendary_rank_s, true);
  assert.ok(day30.items.some((i) => i.item_id === 'ball_epica'));
  assert.equal(ledger.VIP_7_PRISMA_PRICE, 10);
  // Catchboll escala comum -> rara -> épica ao longo do mês.
  assert.equal(ledger.loginRewardForDay(1).items[0].item_id, 'ball_comum');
  assert.equal(ledger.loginRewardForDay(7).items[0].item_id, 'ball_rara');
  assert.equal(ledger.loginRewardForDay(14).items[0].item_id, 'ball_epica');
  // Presença: marcos crescentes com teto diário.
  assert.deepEqual(ledger.PRESENCE_MILESTONES.map((m) => m.minutes),
    [15, 30, 60, 120, 240]);
  assert.equal(ledger.PRESENCE_DAILY_CAP_MINUTES, 240);
  // Lendários da rotação são classe lendario do catálogo oficial.
  for (const speciesId of ledger.LEGENDARY_ROTATION) {
    assert.equal(catalog.SPECIES[speciesId].class, 'lendario', speciesId);
  }
  // Dupla entrada: balanceado passa, desbalanceado falha.
  assert.equal(ledger.validateBalancedEntries([
    { account: 'sys:rewards', debit: 10 },
    { account: 'char:x', credit: 10 },
  ]), true);
  assert.throws(() => ledger.validateBalancedEntries([
    { account: 'sys:rewards', debit: 10 },
    { account: 'char:x', credit: 9 },
  ]), /desbalanceada/);
  assert.equal(ledger.rewardDayKey(new Date('2026-12-28T02:30:00Z')),
    '2026-12-27', 'dia America/Sao_Paulo');
});

test('0.34 login 30 dias + presença anti-AFK + VIP por 10 Prismas', async (t) => {
  let nowMs = Date.parse('2026-12-27T15:00:00Z'); // 12:00 São Paulo
  const ctx = await startApp({ rewardNowMs: () => nowMs });
  t.after(() => ctx.close());
  const ana = await player(ctx.base, 'ana034', 'Ana Prisma');
  const cid = ana.character.id;

  const status = await req(ctx.base, 'GET',
    `/api/rewards/status?character_id=${cid}`, { token: ana.token });
  assert.equal(status.status, 200, status.text);
  assert.equal(status.json.login.next_day, 1);
  assert.equal(status.json.login.calendar.length, 30);
  assert.equal(status.json.vip_prisma.price_prismas, 10);
  assert.equal(status.json.payments_enabled, false);

  // VIP por Prismas sem saldo: 422, nada debitado. Fundador: 403.
  const poor = await req(ctx.base, 'POST', '/api/entitlements/vip-prisma', {
    token: ana.token,
    body: { character_id: cid, idempotency_key: 'vip-pobre-0001' },
  });
  assert.equal(poor.status, 422, poor.text);
  const founder = await req(ctx.base, 'POST', '/api/entitlements/vip-prisma', {
    token: ana.token,
    body: { character_id: cid, product_id: 'founder_pack',
      idempotency_key: 'vip-fundador-01' },
  });
  assert.equal(founder.status, 403, founder.text);

  // Dia 1: moedas + Catchboll Comum; repetir no mesmo dia: 409.
  const day1 = await req(ctx.base, 'POST', '/api/rewards/login/claim', {
    token: ana.token, body: { character_id: cid },
  });
  assert.equal(day1.status, 201, day1.text);
  assert.equal(day1.json.day, 1);
  assert.equal(day1.json.granted.moedas, 200);
  assert.deepEqual(day1.json.granted.items,
    [{ item_id: 'ball_comum', quantity: 3 }]);
  const again = await req(ctx.base, 'POST', '/api/rewards/login/claim', {
    token: ana.token, body: { character_id: cid },
  });
  assert.equal(again.status, 409, again.text);

  // Dia seguinte = dia 2; saltar 5 dias NÃO reseta (dia 3 a seguir).
  nowMs += 86400 * 1000;
  const day2 = await req(ctx.base, 'POST', '/api/rewards/login/claim', {
    token: ana.token, body: { character_id: cid },
  });
  assert.equal(day2.json.day, 2);
  nowMs += 5 * 86400 * 1000;
  const day3 = await req(ctx.base, 'POST', '/api/rewards/login/claim', {
    token: ana.token, body: { character_id: cid },
  });
  assert.equal(day3.json.day, 3, 'sem reset punitivo');

  // Presença anti-AFK: sem interação não credita; rápido demais não
  // credita; heartbeat com interação credita no máx. 45s de cada vez.
  const beat = (interacted) => req(ctx.base, 'POST', '/api/presence/heartbeat', {
    token: ana.token,
    body: { character_id: cid, location: 'cidade', activity: 'explorar',
      status: 'online', interacted },
  });
  let res = await beat(true);
  assert.equal(res.json.presence_reward.credited_seconds, 0, 'baseline');
  nowMs += 120 * 1000;
  res = await beat(false);
  assert.equal(res.json.presence_reward.credited_seconds, 0, 'AFK não conta');
  assert.equal(res.json.presence_reward.active_seconds, 0);
  nowMs += 10 * 1000;
  res = await beat(true);
  assert.equal(res.json.presence_reward.credited_seconds, 0, 'rápido demais');
  for (let i = 0; i < 20; i += 1) {
    nowMs += 60 * 1000;
    res = await beat(true);
    assert.equal(res.json.presence_reward.credited_seconds, 45, 'teto/heartbeat');
  }
  assert.equal(res.json.presence_reward.active_seconds, 900);
  const claim15 = await req(ctx.base, 'POST', '/api/rewards/presence/claim', {
    token: ana.token, body: { character_id: cid, minutes: 15 },
  });
  assert.equal(claim15.status, 201, claim15.text);
  assert.equal(claim15.json.granted.moedas, 300);
  const claim15Again = await req(ctx.base, 'POST', '/api/rewards/presence/claim', {
    token: ana.token, body: { character_id: cid, minutes: 15 },
  });
  assert.equal(claim15Again.json.duplicate, true, 'idempotente');
  const claim30 = await req(ctx.base, 'POST', '/api/rewards/presence/claim', {
    token: ana.token, body: { character_id: cid, minutes: 30 },
  });
  assert.equal(claim30.status, 409, 'marco por atingir');

  // Completar o ciclo até ao dia 30 (um dia de login de cada vez).
  let last = null;
  for (let day = 4; day <= 30; day += 1) {
    nowMs += 86400 * 1000;
    last = await req(ctx.base, 'POST', '/api/rewards/login/claim', {
      token: ana.token, body: { character_id: cid },
    });
    assert.equal(last.status, 201, `dia ${day}: ${last.text}`);
    assert.equal(last.json.day, day);
  }
  assert.equal(last.json.granted.prismas, 10, 'dia 30 = 10 Prismas');
  assert.equal(last.json.granted.legendary.rank, 'S');
  assert.ok(ledger.LEGENDARY_ROTATION
    .includes(last.json.granted.legendary.species_id));
  assert.equal(last.json.granted.legendary.supreme_serial, null);
  // Saldo: 1+2+3 (dias 7/14/21) + 10 (dia 30) = 16 Prismas.
  assert.equal(last.json.balances.prismas, 16);
  const typemons = await req(ctx.base, 'GET',
    `/api/characters/${cid}/typemons`, { token: ana.token });
  const legendary = typemons.json.typemons
    .find((x) => x.id === last.json.granted.legendary.typemon_id);
  assert.equal(legendary.rank, 'S');
  assert.equal(legendary.verified, true);
  assert.equal(legendary.origin, 'login_calendar_30');

  // 10 Prismas = VIP 7 dias; repetir a mesma chave não debita de novo.
  const vip = await req(ctx.base, 'POST', '/api/entitlements/vip-prisma', {
    token: ana.token,
    body: { character_id: cid, idempotency_key: 'vip-dia30-0001' },
  });
  assert.equal(vip.status, 201, vip.text);
  assert.equal(vip.json.paid_prismas, 10);
  assert.equal(vip.json.balance_prismas, 6);
  assert.equal(vip.json.vip.active, true);
  assert.equal(vip.json.vip.source, 'prisma_purchase');
  assert.equal(vip.json.payments_enabled, false);
  const vipAgain = await req(ctx.base, 'POST', '/api/entitlements/vip-prisma', {
    token: ana.token,
    body: { character_id: cid, idempotency_key: 'vip-dia30-0001' },
  });
  assert.equal(vipAgain.json.duplicate, true);
  assert.equal(vipAgain.json.balances.prismas, 6, 'sem débito duplicado');

  // Novo ciclo começa no dia seguinte (dia 1 do ciclo 2).
  nowMs += 86400 * 1000;
  const cycle2 = await req(ctx.base, 'POST', '/api/rewards/login/claim', {
    token: ana.token, body: { character_id: cid },
  });
  assert.equal(cycle2.json.cycle, 2);
  assert.equal(cycle2.json.day, 1);
});

test('0.34 ledger: escrow/taxa Market, reconciliação, export BRL, RBAC', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());
  const owner = await ownerToken(ctx.base);
  const seller = await player(ctx.base, 'vend034', 'Vendedor');
  const buyer = await player(ctx.base, 'comp034', 'Comprador');
  await gmReward(ctx.base, owner, buyer.character.id, {
    currency: 'prismas', amount: 100, idempotency_key: 'gm-comp-034-01',
  });
  await gmReward(ctx.base, owner, seller.character.id, {
    item_id: 'ball_rara', quantity: 2, idempotency_key: 'gm-vend-034-01',
  });
  const listing = await req(ctx.base, 'POST', '/api/market/listings', {
    token: seller.token,
    body: { character_id: seller.character.id, asset_type: 'item',
      item_id: 'ball_rara', quantity: 2, price: 100,
      idempotency_key: 'market-034-01' },
  });
  assert.equal(listing.status, 201, listing.text);
  const bought = await req(ctx.base, 'POST',
    `/api/market/listings/${listing.json.listing.id}/buy`, {
      token: buyer.token,
      body: { character_id: buyer.character.id, idempotency_key: 'buy-034-01' },
    });
  assert.equal(bought.status, 200, bought.text);
  assert.equal(bought.json.listing.fee_amount, 5);
  assert.equal(bought.json.balance, 0);

  const ledgerRes = await req(ctx.base, 'GET', '/api/admin/gm/ledger',
    { token: owner });
  assert.equal(ledgerRes.status, 200, ledgerRes.text);
  const rec = ledgerRes.json.reconciliation;
  assert.equal(rec.ok, true, JSON.stringify(rec.divergences));
  assert.equal(rec.total_debits, rec.total_credits, 'dupla entrada fecha');
  assert.equal(rec.escrow.ledger_balance, 0);
  assert.equal(rec.treasury.ledger_balance, 5, 'taxa 5% na tesouraria');
  assert.equal(rec.treasury.brl_reference_cents, 500);
  assert.equal(rec.payments_enabled, false);

  const csv = await req(ctx.base, 'GET',
    '/api/admin/gm/ledger/export?format=csv', { token: owner });
  assert.equal(csv.status, 200);
  assert.ok(csv.text.includes('brl_reference_cents'));
  assert.ok(csv.text.includes('market_fee'));
  const json = await req(ctx.base, 'GET',
    '/api/admin/gm/ledger/export?format=json', { token: owner });
  assert.equal(json.json.currency_official, 'BRL');
  assert.ok(json.json.entries.length >= 6);

  // RBAC: leitura lê/exporta, mas não reconcilia nem gere reembolsos.
  const created = await req(ctx.base, 'POST', '/api/admin/gm/admins', {
    token: owner,
    body: { username: 'leitura034', password: 'senha-admin-forte-1',
      role: 'leitura', reason: 'teste', confirm: true },
  });
  assert.equal(created.status, 201, created.text);
  const login = await req(ctx.base, 'POST', '/api/admin/auth/login', {
    body: { username: 'leitura034', password: 'senha-admin-forte-1' },
  });
  const read = login.json.token;
  assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/ledger',
    { token: read })).status, 200);
  assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/ledger/reconcile', {
    token: read, body: { reason: 'teste', confirm: true },
  })).status, 403);
  assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/refunds', {
    token: read,
    body: { user_id: buyer.user.id, character_id: buyer.character.id,
      kind: 'refund', amount_prismas: 5, reason: 'teste', confirm: true },
  })).status, 403);
  // Jogador comum não entra no ledger GM.
  assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/ledger',
    { token: buyer.token })).status, 401);
});

test('0.34 abertura/migração sem perder nem duplicar + reembolsos mock', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());
  const owner = await ownerToken(ctx.base);
  const ana = await player(ctx.base, 'mig034', 'Migração');
  // Saldo legado pré-0.34 escrito direto na carteira (sem ledger).
  await ctx.app.db.run(`INSERT INTO wallet_ledger
    (id, character_id, currency, amount, balance_after, reason,
     idempotency_key, created_at)
    VALUES ('legado-034-1', ?, 'prismas', 77, 77, 'reward',
     'legado-034-1', ?)`, [ana.character.id, new Date().toISOString()]);
  const first = await ctx.app.migrateLedgerOpening();
  assert.equal(first.character_openings, 1);
  const second = await ctx.app.migrateLedgerOpening();
  assert.equal(second.character_openings, 0, 'reexecutar é no-op');
  const wallet = await req(ctx.base, 'GET',
    `/api/characters/${ana.character.id}/wallet`, { token: ana.token });
  assert.equal(wallet.json.balances.prismas, 77, 'saldo preservado');
  const rec = await ctx.app.reconcileLedger();
  assert.equal(rec.ok, true, JSON.stringify(rec.divergences));

  // Reembolso mock aprovado credita; decisão repetida é 409.
  const created = await req(ctx.base, 'POST', '/api/admin/gm/refunds', {
    token: owner,
    body: { user_id: ana.user.id, character_id: ana.character.id,
      kind: 'refund', amount_prismas: 5, reason: 'bug de compra virtual',
      confirm: true, idempotency_key: 'refund-034-0001' },
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.refund.amount_brl, 'R$ 5,00');
  assert.equal(created.json.refund.mode, 'virtual_mock');
  const refundId = created.json.refund.id;
  const approved = await req(ctx.base, 'POST',
    `/api/admin/gm/refunds/${refundId}/decide`, {
      token: owner,
      body: { decision: 'approve', reason: 'confirmado', confirm: true },
    });
  assert.equal(approved.json.refund.status, 'completed');
  assert.ok(approved.json.refund.ledger_transaction_id);
  const decideAgain = await req(ctx.base, 'POST',
    `/api/admin/gm/refunds/${refundId}/decide`, {
      token: owner,
      body: { decision: 'approve', reason: 'outra vez', confirm: true },
    });
  assert.equal(decideAgain.status, 409);
  let walletNow = await req(ctx.base, 'GET',
    `/api/characters/${ana.character.id}/wallet`, { token: ana.token });
  assert.equal(walletNow.json.balances.prismas, 82);

  // Chargeback sem saldo falha sem fechar o caso; rejeitar fecha.
  const cb = await req(ctx.base, 'POST', '/api/admin/gm/refunds', {
    token: owner,
    body: { user_id: ana.user.id, character_id: ana.character.id,
      kind: 'chargeback', amount_prismas: 9999, reason: 'mock',
      confirm: true, idempotency_key: 'chargeback-034-1' },
  });
  const cbApprove = await req(ctx.base, 'POST',
    `/api/admin/gm/refunds/${cb.json.refund.id}/decide`, {
      token: owner,
      body: { decision: 'approve', reason: 'mock', confirm: true },
    });
  assert.equal(cbApprove.status, 422, cbApprove.text);
  const cbReject = await req(ctx.base, 'POST',
    `/api/admin/gm/refunds/${cb.json.refund.id}/decide`, {
      token: owner,
      body: { decision: 'reject', reason: 'sem saldo/sem prova', confirm: true },
    });
  assert.equal(cbReject.json.refund.status, 'rejected');
  walletNow = await req(ctx.base, 'GET',
    `/api/characters/${ana.character.id}/wallet`, { token: ana.token });
  assert.equal(walletNow.json.balances.prismas, 82, 'sem débito indevido');
  const recFinal = await ctx.app.reconcileLedger();
  assert.equal(recFinal.ok, true, JSON.stringify(recFinal.divergences));

  // Status público anuncia ledger/recompensas sem segredos.
  const st = await req(ctx.base, 'GET', '/api/status');
  assert.equal(st.json.version, '0.34.0');
  assert.equal(st.json.ledger_rewards.login_day_30_prismas, 10);
  assert.equal(st.json.ledger_rewards.vip_7_prisma_price, 10);
  assert.equal(st.json.topidle.reward.catchboll.item_id, 'ball_rara');
  assert.equal(st.json.payments_enabled, false);
});
