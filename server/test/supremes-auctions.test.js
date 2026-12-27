'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');
const supremes = require('../src/supremes');

const ADMIN_TOKEN = 'test-admin-token-0123456789abcdef';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-09-test-'));
  const databasePath = overrides.databasePath || path.join(dir, 'test.db');
  const app = createApp(loadConfig({
    host: '127.0.0.1', port: 0, databasePath, adminToken: ADMIN_TOKEN, ...overrides,
  }));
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

async function req(base, method, urlPath, { token, admin, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (admin) headers['X-Admin-Token'] = admin;
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* corpo vazio */ }
  return { status: res.status, json };
}

/** Conta + personagem prontos a usar. */
async function player(base, username, characterName, prismas = 0) {
  const reg = await req(base, 'POST', '/api/auth/register', {
    body: { username, email: `${username}@example.com`, password: 'senha-segura-123' },
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.json));
  const created = await req(base, 'POST', '/api/characters', {
    token: reg.json.token, body: { name: characterName },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const me = { user: reg.json.user, token: reg.json.token, character: created.json.character };
  if (prismas > 0) await fund(base, me, prismas);
  return me;
}

async function fund(base, who, amount) {
  // 0.21.0 anti-forja: financiamento de teste via recompensa admin + claim.
  const created = await req(base, 'POST', '/api/admin/rewards', {
    admin: ADMIN_TOKEN,
    body: { user_id: who.user.id, reward_type: 'currency', amount },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const claimed = await req(base, 'POST', `/api/rewards/${created.json.reward.id}/claim`, {
    token: who.token, body: { character_id: who.character.id },
  });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
  return balance(base, who);
}

async function grantItem(base, who, itemId, quantity) {
  const created = await req(base, 'POST', '/api/admin/rewards', {
    admin: ADMIN_TOKEN,
    body: { user_id: who.user.id, reward_type: 'item', item_id: itemId, quantity },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const claimed = await req(base, 'POST', `/api/rewards/${created.json.reward.id}/claim`, {
    token: who.token, body: { character_id: who.character.id },
  });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
}

async function balance(base, who) {
  const res = await req(base, 'GET', `/api/characters/${who.character.id}/wallet`,
    { token: who.token });
  assert.equal(res.status, 200);
  return res.json.balances.prismas;
}

async function claim(base, who, variant, instanceKey, extra = {}) {
  return req(base, 'POST', '/api/supremes/claim', {
    token: who.token,
    body: { character_id: who.character.id, instance_key: instanceKey, ...variant, ...extra },
  });
}

test('tiers: limites documentados por classe/SSS/shiny', () => {
  const limit = (cls, rank, shiny) => supremes.tierFor(cls, rank, shiny).supplyLimit;
  assert.equal(limit('lendario', 'SSS', true), 10);
  assert.equal(limit('mitico', 'SSS', true), 5);
  assert.equal(limit('galactico', 'SSS', true), 3);
  assert.equal(limit('mitico', 'A', false), 25);
  assert.equal(limit('galactico', 'A', false), 15);
  assert.equal(limit('lendario', 'A', false), 50);
  assert.equal(supremes.tierFor('mitico', 'SSS', true).tier, 'mitico_sss_shiny');
  assert.equal(supremes.serialLabel(1, 10), '#01/10');
  assert.equal(supremes.serialLabel(3, 3), '#03/3');
  assert.equal(
    supremes.normalizeSupremeVariant({ species_id: 'aurorion', class: 'Lendário', rank: 'sss', shiny: true }).variant_key,
    'aurorion:lendario:sss:shiny',
  );
  assert.equal(supremes.parseVariantKey('aurorion:lendario:sss:shiny').supply_limit, 10);
  assert.equal(supremes.parseVariantKey('lixo'), null);
});

test('claim: serial #01/10, contador, idempotência e isolamento de specs', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'ana09', 'Ana Suprema');
    const bruno = await player(ctx.base, 'bruno09', 'Bruno Curioso');
    const variantKey = 'aurorion:lendario:sss:shiny';

    // Antes do primeiro claim o contador já existe (virtual).
    const before = await req(ctx.base, 'GET',
      `/api/supremes/${encodeURIComponent(variantKey)}`, { token: ana.token });
    assert.equal(before.status, 200);
    assert.deepEqual(
      [before.json.supreme.captured, before.json.supreme.remaining, before.json.supreme.total],
      [0, 10, 10],
    );

    const first = await claim(ctx.base, ana,
      { species_id: 'aurorion', class: 'lendario', rank: 'SSS', shiny: true },
      'claim-ana-aurorion-1', { specs: { hp: 999, moves: ['aurora'] } });
    assert.equal(first.status, 201, JSON.stringify(first.json));
    assert.equal(first.json.supreme.serial, 1);
    assert.equal(first.json.supreme.serial_label, '#01/10');
    assert.equal(first.json.supreme.tier, 'lendario_sss_shiny');
    assert.deepEqual(
      [first.json.registry.captured, first.json.registry.remaining, first.json.registry.total],
      [1, 9, 10],
    );
    assert.equal(first.json.duplicate, false);

    // Repetir com a mesma instance_key devolve o mesmo exemplar, sem gastar vaga.
    const repeat = await claim(ctx.base, ana, { variant_key: variantKey }, 'claim-ana-aurorion-1');
    assert.equal(repeat.status, 200);
    assert.equal(repeat.json.duplicate, true);
    assert.equal(repeat.json.supreme.id, first.json.supreme.id);
    assert.equal(repeat.json.registry.captured, 1);

    // Outro jogador com a mesma instance_key: conflito, sem revelar dono.
    const stolen = await claim(ctx.base, bruno, { variant_key: variantKey }, 'claim-ana-aurorion-1');
    assert.equal(stolen.status, 409);
    assert.equal(stolen.json.error.code, 'instance_key_taken');

    // Mesma chave para outra variante: conflito de idempotência.
    const conflict = await claim(ctx.base, ana,
      { species_id: 'aurorion', class: 'mitico', rank: 'SSS', shiny: true },
      'claim-ana-aurorion-1');
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.error.code, 'idempotency_conflict');

    // Validações: variante inválida, sem instance_key, personagem alheio, sem auth.
    assert.equal((await claim(ctx.base, ana,
      { species_id: 'aurorion', class: 'comum', rank: 'SSS', shiny: true }, 'claim-invalido-1')).status, 400);
    assert.equal((await req(ctx.base, 'POST', '/api/supremes/claim', {
      token: ana.token,
      body: { character_id: ana.character.id, variant_key: variantKey },
    })).status, 400);
    assert.equal((await req(ctx.base, 'POST', '/api/supremes/claim', {
      token: bruno.token,
      body: { character_id: ana.character.id, variant_key: variantKey, instance_key: 'claim-bruno-0001' },
    })).status, 404);
    assert.equal((await req(ctx.base, 'GET', '/api/supremes')).status, 401);
    assert.equal((await req(ctx.base, 'GET', '/supremes', { token: ana.token })).status, 200);

    // Lista + tiers + mine; Bruno vê proveniência pública, não specs/histórico.
    const list = await req(ctx.base, 'GET', '/api/supremes?mine=1', { token: ana.token });
    assert.equal(list.json.supremes.length, 1);
    assert.equal(list.json.mine.length, 1);
    assert.ok(list.json.tiers.some((t) => t.tier === 'galactico_sss_shiny' && t.supply_limit === 3));

    const brunoView = await req(ctx.base, 'GET',
      `/api/supremes/${encodeURIComponent(variantKey)}`, { token: bruno.token });
    assert.equal(brunoView.json.instances.length, 1);
    assert.equal(brunoView.json.instances[0].serial_label, '#01/10');
    assert.equal(brunoView.json.instances[0].specs, undefined);
    assert.equal(brunoView.json.instances[0].history, undefined);
    assert.equal(brunoView.json.mine.length, 0);
    const brunoMine = await req(ctx.base, 'GET', '/api/supremes/mine', { token: bruno.token });
    assert.equal(brunoMine.json.supremes.length, 0);
  } finally { await ctx.close(); }
});

test('concorrência: 10 claims simultâneos por 3 vagas nunca ultrapassam o limite', async () => {
  const ctx = await startApp();
  try {
    const players = [];
    for (let i = 0; i < 10; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      players.push(await player(ctx.base, `corrida${i}`, `Corredor ${i}`));
    }
    const variant = { species_id: 'cometao', class: 'galactico', rank: 'SSS', shiny: true };
    const results = await Promise.all(players.map((who, i) => claim(
      ctx.base, who, variant, `claim-cometao-${i}`,
    )));
    const created = results.filter((r) => r.status === 201);
    const soldOut = results.filter((r) => r.status === 409);
    assert.equal(created.length, 3, JSON.stringify(results.map((r) => r.status)));
    assert.equal(soldOut.length, 7);
    assert.ok(soldOut.every((r) => r.json.error.code === 'supreme_sold_out'));
    assert.deepEqual(created.map((r) => r.json.supreme.serial).sort(), [1, 2, 3]);
    assert.deepEqual(
      created.map((r) => r.json.supreme.serial_label).sort(), ['#01/3', '#02/3', '#03/3'],
    );

    const view = await req(ctx.base, 'GET',
      `/api/supremes/${encodeURIComponent('cometao:galactico:sss:shiny')}`,
      { token: players[0].token });
    assert.deepEqual(
      [view.json.supreme.captured, view.json.supreme.remaining, view.json.supreme.total],
      [3, 0, 3],
    );
    const row = ctx.app.db.prepare(
      "SELECT claimed_count, supply_limit FROM supreme_registry WHERE variant_key = 'cometao:galactico:sss:shiny'",
    ).get();
    assert.equal(row.claimed_count, 3);
    assert.equal(ctx.app.db.prepare(
      "SELECT COUNT(*) AS n FROM supreme_instances WHERE variant_key = 'cometao:galactico:sss:shiny'",
    ).get().n, 3);

    // Mesmo jogador, mesma instance_key, 5 pedidos em paralelo: 1 exemplar.
    const solo = players[0];
    const repeats = await Promise.all(Array.from({ length: 5 }, () => claim(
      ctx.base, solo,
      { species_id: 'nebular', class: 'mitico', rank: 'SSS', shiny: true },
      'claim-nebular-solo',
    )));
    assert.equal(repeats.filter((r) => r.status === 201).length, 1);
    assert.equal(repeats.filter((r) => r.status === 200 && r.json.duplicate).length, 4);
    assert.equal(new Set(repeats.map((r) => r.json.supreme.id)).size, 1);
    assert.equal(ctx.app.db.prepare(
      "SELECT claimed_count FROM supreme_registry WHERE variant_key = 'nebular:mitico:sss:shiny'",
    ).get().claimed_count, 1);
  } finally { await ctx.close(); }
});

test('transferência: muda dono/histórico sem criar exemplar nem gastar vaga', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'dadora', 'Dadora');
    const bruno = await player(ctx.base, 'recetor', 'Recetor');
    const claimed = await claim(ctx.base, ana,
      { species_id: 'orbe', class: 'mitico', rank: 'A', shiny: false }, 'claim-orbe-0001');
    assert.equal(claimed.status, 201);
    assert.equal(claimed.json.supreme.serial_label, '#01/25');

    // Bruno não transfere o que não é dele.
    assert.equal((await req(ctx.base, 'POST', '/api/supremes/transfer', {
      token: bruno.token,
      body: { instance_key: 'claim-orbe-0001', to_character_id: bruno.character.id },
    })).status, 404);

    const moved = await req(ctx.base, 'POST', '/api/supremes/transfer', {
      token: ana.token,
      body: {
        instance_key: 'claim-orbe-0001',
        to_username: 'recetor',
        to_character_name: 'Recetor',
      },
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.json));
    assert.equal(moved.json.supreme.owner_username, 'recetor');
    assert.equal(moved.json.supreme.owner_character_id, bruno.character.id);
    assert.deepEqual(moved.json.supreme.history.map((h) => h.event), ['claimed', 'transfer']);
    assert.equal(moved.json.registry.captured, 1); // contador intacto

    const anaMine = await req(ctx.base, 'GET', '/api/supremes/mine', { token: ana.token });
    const brunoMine = await req(ctx.base, 'GET', '/api/supremes/mine', { token: bruno.token });
    assert.equal(anaMine.json.supremes.length, 0);
    assert.equal(brunoMine.json.supremes.length, 1);
    assert.equal(brunoMine.json.supremes[0].id, claimed.json.supreme.id);

    const notes = await req(ctx.base, 'GET', '/api/auctions/notifications', { token: bruno.token });
    assert.ok(notes.json.notifications.some((n) => n.type === 'supreme_received'));

    // Destinatário banido não recebe.
    const carla = await player(ctx.base, 'banida09', 'Banida');
    await req(ctx.base, 'POST', `/api/admin/users/${carla.user.id}/ban`, {
      admin: ADMIN_TOKEN, body: { reason: 'teste' },
    });
    const toBanned = await req(ctx.base, 'POST', '/api/supremes/transfer', {
      token: bruno.token,
      body: { instance_key: 'claim-orbe-0001', to_character_id: carla.character.id },
    });
    assert.equal(toBanned.status, 403);
    assert.equal(toBanned.json.error.code, 'recipient_banned');
  } finally { await ctx.close(); }
});

test('leilão: escrow, outbid com reembolso, buy-now, taxa 5% e transferência', async () => {
  const ctx = await startApp();
  try {
    const seller = await player(ctx.base, 'vendedora', 'Vendedora');
    const bia = await player(ctx.base, 'licitante1', 'Bia', 2000);
    const caio = await player(ctx.base, 'licitante2', 'Caio', 2000);
    const pobre = await player(ctx.base, 'licitante3', 'Pobre', 100);

    const claimed = await claim(ctx.base, seller,
      { species_id: 'aurorion', class: 'lendario', rank: 'SSS', shiny: true },
      'claim-leilao-aurorion');
    assert.equal(claimed.status, 201);

    // Terceiro não lista exemplar alheio.
    assert.equal((await req(ctx.base, 'POST', '/api/auctions', {
      token: bia.token,
      body: {
        character_id: bia.character.id, asset_type: 'supreme',
        instance_key: 'claim-leilao-aurorion', starting_price: 500,
      },
    })).status, 404);

    const created = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        seller_character_id: seller.character.id, asset_type: 'supreme',
        instance_key: 'claim-leilao-aurorion',
        starting_price: 500, buy_now_price: 1000, duration_hours: 24,
        idempotency_key: 'leilao-aurorion-1',
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const auctionId = created.json.auction.id;
    assert.equal(created.json.auction.snapshot.serial_label, '#01/10');
    assert.equal(created.json.auction.snapshot.species_id, 'aurorion');

    // Criar de novo com a mesma chave devolve o mesmo leilão.
    const dupCreate = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        seller_character_id: seller.character.id, asset_type: 'supreme',
        instance_key: 'claim-leilao-aurorion', starting_price: 500,
        idempotency_key: 'leilao-aurorion-1',
      },
    });
    assert.equal(dupCreate.status, 200);
    assert.equal(dupCreate.json.auction.id, auctionId);
    assert.equal(dupCreate.json.duplicate, true);

    // Listado: não transfere nem lista outra vez.
    assert.equal((await req(ctx.base, 'POST', '/api/supremes/transfer', {
      token: seller.token,
      body: { instance_key: 'claim-leilao-aurorion', to_character_id: bia.character.id },
    })).status, 409);
    assert.equal((await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        seller_character_id: seller.character.id, asset_type: 'supreme',
        instance_key: 'claim-leilao-aurorion', starting_price: 600,
      },
    })).status, 409);

    // Vendedor não licita no próprio leilão; lance abaixo do mínimo falha.
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: seller.token, body: { character_id: seller.character.id, amount: 600 },
    })).status, 403);
    const low = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: bia.token, body: { character_id: bia.character.id, amount: 499 },
    });
    assert.equal(low.status, 422);
    assert.equal(low.json.error.minimum_bid, 500);

    // Bia licita 600: escrow sai da carteira.
    const bid1 = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: bia.token,
      body: { character_id: bia.character.id, amount: 600, idempotency_key: 'lance-bia-0001' },
    });
    assert.equal(bid1.status, 201, JSON.stringify(bid1.json));
    assert.equal(bid1.json.balance, 1400);
    // Repetir o lance (idempotência) não debita outra vez.
    const bid1Repeat = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: bia.token,
      body: { character_id: bia.character.id, amount: 600, idempotency_key: 'lance-bia-0001' },
    });
    assert.equal(bid1Repeat.status, 200);
    assert.equal(bid1Repeat.json.duplicate, true);
    assert.equal(await balance(ctx.base, bia), 1400);

    // Caio ultrapassa com 700: Bia é reembolsada na hora + notificada.
    const bid2 = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: caio.token, body: { character_id: caio.character.id, amount: 700 },
    });
    assert.equal(bid2.status, 201);
    assert.equal(bid2.json.balance, 1300);
    assert.equal(await balance(ctx.base, bia), 2000);
    const biaNotes = await req(ctx.base, 'GET', '/api/auctions/notifications', { token: bia.token });
    assert.ok(biaNotes.json.notifications.some((n) => n.type === 'auction_outbid'));

    // Lance sem saldo falha e NÃO reembolsa/destrói o escrow atual.
    const broke = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: pobre.token, body: { character_id: pobre.character.id, amount: 800 },
    });
    assert.equal(broke.status, 422);
    assert.equal(broke.json.error.code, 'insufficient_balance');
    assert.equal(await balance(ctx.base, caio), 1300);
    const detail = await req(ctx.base, 'GET', `/api/auctions/${auctionId}`, { token: bia.token });
    assert.equal(detail.json.auction.current_price, 700);
    assert.equal(detail.json.auction.highest_bidder_username, 'licitante2');
    assert.equal(detail.json.bids.filter((b) => b.status === 'outbid').length, 1);

    // Com lances, o vendedor já não cancela; terceiro também não (404).
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/cancel`, {
      token: seller.token, body: {},
    })).status, 409);
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/cancel`, {
      token: bia.token, body: {},
    })).status, 404);

    // Bia compra já por 1000: Caio reembolsado, vendedor recebe 950, taxa 50.
    const bought = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/buy-now`, {
      token: bia.token,
      body: { character_id: bia.character.id, idempotency_key: 'compra-bia-0001' },
    });
    assert.equal(bought.status, 200, JSON.stringify(bought.json));
    assert.equal(bought.json.auction.status, 'sold');
    assert.equal(bought.json.auction.final_price, 1000);
    assert.equal(bought.json.auction.fee_amount, 50);
    assert.equal(bought.json.auction.seller_proceeds, 950);
    assert.equal(bought.json.balance, 1000);
    assert.equal(await balance(ctx.base, caio), 2000);
    assert.equal(await balance(ctx.base, seller), 950);

    const treasury = ctx.app.db.prepare(
      'SELECT COALESCE(SUM(amount), 0) AS total FROM treasury_ledger',
    ).get();
    assert.equal(treasury.total, 50);

    // Exemplar mudou de dono, mesmo serial, contador do registo intacto.
    const biaMine = await req(ctx.base, 'GET', '/api/supremes/mine', { token: bia.token });
    assert.equal(biaMine.json.supremes.length, 1);
    assert.equal(biaMine.json.supremes[0].serial_label, '#01/10');
    assert.equal(biaMine.json.supremes[0].status, 'owned');
    assert.deepEqual(biaMine.json.supremes[0].history.map((h) => h.event),
      ['claimed', 'auction_sale']);
    const sellerMine = await req(ctx.base, 'GET', '/api/supremes/mine', { token: seller.token });
    assert.equal(sellerMine.json.supremes.length, 0);

    // Repetir buy-now com a mesma chave: duplicado, sem novo débito.
    const boughtAgain = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/buy-now`, {
      token: bia.token,
      body: { character_id: bia.character.id, idempotency_key: 'compra-bia-0001' },
    });
    assert.equal(boughtAgain.status, 200);
    assert.equal(boughtAgain.json.duplicate, true);
    assert.equal(await balance(ctx.base, bia), 1000);
    // Outro comprador depois de vendido: 409.
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/buy-now`, {
      token: caio.token, body: { character_id: caio.character.id },
    })).status, 409);
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: caio.token, body: { character_id: caio.character.id, amount: 1100 },
    })).status, 409);

    // Histórico do vendedor e do comprador regista a venda.
    const history = await req(ctx.base, 'GET', '/api/auctions/history', { token: seller.token });
    assert.ok(history.json.events.some((e) => e.event_type === 'sold'));
    assert.ok(history.json.auctions.some((a) => a.id === auctionId && a.status === 'sold'));
    const sellerNotes = await req(ctx.base, 'GET', '/api/auctions/notifications',
      { token: seller.token });
    assert.ok(sellerNotes.json.notifications.some((n) => n.type === 'auction_sold'));
  } finally { await ctx.close(); }
});

test('leilão de item: escrow de inventário, cancelamento sem lances e auto-lance', async () => {
  const ctx = await startApp();
  try {
    const seller = await player(ctx.base, 'lojista', 'Lojista');
    const bia = await player(ctx.base, 'compradora', 'Compradora', 1000);
    await grantItem(ctx.base, seller, 'pocao', 5);

    const created = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'item',
        item_id: 'pocao', quantity: 3, starting_price: 100, duration_hours: 12,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const auctionId = created.json.auction.id;
    const inventoryOf = async (who) => (await req(ctx.base, 'GET',
      `/api/characters/${who.character.id}/inventory`, { token: who.token })).json.items;
    assert.deepEqual((await inventoryOf(seller)).map((i) => [i.item_id, i.quantity]),
      [['pocao', 2]]); // 3 em escrow

    // Bia licita 600 e sobe o próprio lance para 800 pagando só a diferença.
    const bid = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: bia.token, body: { character_id: bia.character.id, amount: 600 },
    });
    assert.equal(bid.json.balance, 400);
    const raised = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: bia.token, body: { character_id: bia.character.id, amount: 800 },
    });
    assert.equal(raised.status, 201, JSON.stringify(raised.json));
    assert.equal(raised.json.balance, 200);

    // Sem buy_now_price, buy-now é recusado.
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/buy-now`, {
      token: bia.token, body: { character_id: bia.character.id },
    })).status, 422);

    // Expira com lance: liquidação usa o escrow (sem debitar de novo).
    ctx.app.db.prepare("UPDATE auctions SET ends_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
      .run(auctionId);
    const listed = await req(ctx.base, 'GET', '/api/auctions?status=sold', { token: bia.token });
    const sold = listed.json.auctions.find((a) => a.id === auctionId);
    assert.ok(sold, 'leilão expirado devia ter sido liquidado');
    assert.equal(sold.final_price, 800);
    assert.equal(sold.fee_amount, 40);
    assert.equal(sold.seller_proceeds, 760);
    assert.equal(await balance(ctx.base, bia), 200);
    assert.equal(await balance(ctx.base, seller), 760);
    assert.deepEqual((await inventoryOf(bia)).map((i) => [i.item_id, i.quantity]),
      [['pocao', 3]]);

    // Liquidar outra vez é no-op (sem taxa/crédito duplicados).
    await req(ctx.base, 'GET', '/api/auctions', { token: bia.token });
    assert.equal(await balance(ctx.base, seller), 760);
    assert.equal(ctx.app.db.prepare(
      'SELECT COALESCE(SUM(amount), 0) AS total FROM treasury_ledger',
    ).get().total, 40);

    // Cancelamento sem lances devolve o item em escrow.
    const second = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'item',
        item_id: 'pocao', quantity: 2, starting_price: 50,
      },
    });
    assert.equal(second.status, 201);
    assert.deepEqual((await inventoryOf(seller)).map((i) => [i.item_id, i.quantity]), []);
    const cancelled = await req(ctx.base, 'POST',
      `/api/auctions/${second.json.auction.id}/cancel`, { token: seller.token, body: {} });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.auction.status, 'cancelled');
    assert.deepEqual((await inventoryOf(seller)).map((i) => [i.item_id, i.quantity]),
      [['pocao', 2]]);
  } finally { await ctx.close(); }
});

test('leilão de typemon: expiração sem lances devolve; com lance transfere', async () => {
  const ctx = await startApp();
  try {
    const seller = await player(ctx.base, 'treinadora', 'Treinadora');
    const bia = await player(ctx.base, 'adotante', 'Adotante', 5000);
    const typemon = await req(ctx.base, 'POST',
      `/api/characters/${seller.character.id}/typemons`, {
        token: seller.token,
        body: { species_id: 'brot3', nickname: 'Verde', level: 42, shiny: true, rank: 'S' },
      });
    assert.equal(typemon.status, 201);
    const typemonId = typemon.json.typemon.id;
    // Não verificado não entra em leilão; admin verifica após revisão.
    assert.equal((await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: { character_id: seller.character.id, asset_type: 'typemon', typemon_id: typemonId, starting_price: 1000 },
    })).status, 422);
    assert.equal((await req(ctx.base, 'POST', `/api/admin/typemons/${typemonId}/verify`, {
      admin: ADMIN_TOKEN, body: {},
    })).status, 200);

    const created = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'typemon',
        typemon_id: typemonId, starting_price: 1000, buy_now_price: 4000,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.auction.snapshot.level, 42);
    assert.equal(created.json.auction.snapshot.rank, 'S');
    assert.equal(created.json.auction.snapshot.verified, true);
    const auctionId = created.json.auction.id;

    // Listado: não apaga nem altera.
    assert.equal((await req(ctx.base, 'DELETE',
      `/api/characters/${seller.character.id}/typemons/${typemonId}`,
      { token: seller.token })).status, 409);
    assert.equal((await req(ctx.base, 'PATCH',
      `/api/characters/${seller.character.id}/typemons/${typemonId}`,
      { token: seller.token, body: { level: 43 } })).status, 409);

    // Expira sem lances -> expired, typemon continua do vendedor e pode relistar.
    ctx.app.db.prepare("UPDATE auctions SET ends_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
      .run(auctionId);
    const expired = await req(ctx.base, 'GET', `/api/auctions/${auctionId}`, { token: seller.token });
    assert.equal(expired.json.auction.status, 'expired');

    const relisted = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'typemon',
        typemon_id: typemonId, starting_price: 1000,
      },
    });
    assert.equal(relisted.status, 201);
    const bid = await req(ctx.base, 'POST', `/api/auctions/${relisted.json.auction.id}/bid`, {
      token: bia.token, body: { character_id: bia.character.id, amount: 1000 },
    });
    assert.equal(bid.status, 201);
    ctx.app.db.prepare("UPDATE auctions SET ends_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
      .run(relisted.json.auction.id);
    const settled = await req(ctx.base, 'GET', `/api/auctions/${relisted.json.auction.id}`,
      { token: bia.token });
    assert.equal(settled.json.auction.status, 'sold');
    assert.equal(settled.json.auction.seller_proceeds, 950);

    const biaTypemons = await req(ctx.base, 'GET',
      `/api/characters/${bia.character.id}/typemons`, { token: bia.token });
    assert.equal(biaTypemons.json.typemons.length, 1);
    assert.equal(biaTypemons.json.typemons[0].id, typemonId);
    const sellerTypemons = await req(ctx.base, 'GET',
      `/api/characters/${seller.character.id}/typemons`, { token: seller.token });
    assert.equal(sellerTypemons.json.typemons.length, 0);
  } finally { await ctx.close(); }
});

test('banimento e isolamento no leilão/supremos', async () => {
  const ctx = await startApp();
  try {
    const seller = await player(ctx.base, 'honesta', 'Honesta');
    const cheater = await player(ctx.base, 'batoteiro', 'Batoteiro', 5000);
    await grantItem(ctx.base, seller, 'bola-prisma', 1);
    const created = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'item',
        item_id: 'bola-prisma', quantity: 1, starting_price: 100,
      },
    });
    const auctionId = created.json.auction.id;

    // Sem token: nada de supremos/leilões.
    assert.equal((await req(ctx.base, 'GET', '/api/auctions')).status, 401);
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      body: { character_id: cheater.character.id, amount: 200 },
    })).status, 401);
    // Licitar com personagem de outro: 404.
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: cheater.token, body: { character_id: seller.character.id, amount: 200 },
    })).status, 404);

    // Banido: sessão morre e login bloqueia — sem claim, lance nem listagem.
    await req(ctx.base, 'POST', `/api/admin/users/${cheater.user.id}/ban`, {
      admin: ADMIN_TOKEN, body: { reason: 'burla' },
    });
    assert.equal((await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: cheater.token, body: { character_id: cheater.character.id, amount: 200 },
    })).status, 401);
    assert.equal((await claim(ctx.base, cheater,
      { species_id: 'orbe', class: 'mitico', rank: 'SSS', shiny: true },
      'claim-batoteiro-1')).status, 401);
    assert.equal((await req(ctx.base, 'GET', '/api/auctions', { token: cheater.token })).status, 401);
    const login = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'batoteiro', password: 'senha-segura-123' },
    });
    assert.equal(login.status, 403);

    // O leilão da vendedora continua intacto e sem lances.
    const detail = await req(ctx.base, 'GET', `/api/auctions/${auctionId}`, { token: seller.token });
    assert.equal(detail.json.auction.status, 'active');
    assert.equal(detail.json.auction.bid_count, 0);
  } finally { await ctx.close(); }
});

test('schema 0.9 e migração idempotente ao reabrir o mesmo banco', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-09-migrate-'));
  const databasePath = path.join(dir, 'persist.db');
  try {
    const first = await startApp({ databasePath });
    const ana = await player(first.base, 'migra', 'Migra');
    const claimed = await claim(first.base, ana,
      { species_id: 'aurorion', class: 'lendario', rank: 'SSS', shiny: true },
      'claim-migra-0001');
    assert.equal(claimed.json.supreme.serial, 1);
    const tables = first.app.db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all().map((row) => row.name);
    for (const expected of [
      'supreme_registry', 'supreme_instances', 'auctions', 'auction_bids',
      'auction_history', 'notifications', 'treasury_ledger',
    ]) {
      assert.ok(tables.includes(expected), `falta tabela ${expected}`);
    }
    await first.app.close();

    // Reabrir corre a migração outra vez sem erro e mantém contador/serial.
    const second = await startApp({ databasePath });
    try {
      const login = await req(second.base, 'POST', '/api/auth/login', {
        body: { username: 'migra', password: 'senha-segura-123' },
      });
      assert.equal(login.status, 200);
      const characters = await req(second.base, 'GET', '/api/characters',
        { token: login.json.token });
      const character = characters.json.characters[0];
      const next = await req(second.base, 'POST', '/api/supremes/claim', {
        token: login.json.token,
        body: {
          character_id: character.id,
          variant_key: 'aurorion:lendario:sss:shiny',
          instance_key: 'claim-migra-0002',
        },
      });
      assert.equal(next.status, 201, JSON.stringify(next.json));
      assert.equal(next.json.supreme.serial, 2);
      assert.equal(next.json.registry.captured, 2);
    } finally { await second.app.close(); }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
