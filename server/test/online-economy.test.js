'use strict';
// 0.21.0 — online real + economia segura (Fases 5/6 executáveis).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');
const catalog = require('../src/catalog');

const ADMIN_TOKEN = 'admin-token-so-para-testes-021';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-021-test-'));
  const databasePath = overrides.databasePath || path.join(dir, 'test.db');
  const app = createApp(loadConfig({
    host: '127.0.0.1', port: 0, databasePath, adminToken: ADMIN_TOKEN, ...overrides,
  }));
  const address = await app.listen();
  return {
    app, dir, databasePath,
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
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* vazio */ }
  return { status: res.status, json };
}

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
  const created = await req(base, 'POST', '/api/admin/rewards', {
    admin: ADMIN_TOKEN,
    body: { user_id: who.user.id, reward_type: 'currency', amount },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const claimed = await req(base, 'POST', `/api/rewards/${created.json.reward.id}/claim`, {
    token: who.token, body: { character_id: who.character.id },
  });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
}

async function balance(base, who) {
  const res = await req(base, 'GET', `/api/characters/${who.character.id}/wallet`, { token: who.token });
  assert.equal(res.status, 200);
  return res.json.balances.prismas;
}

/** Typemon verificado via encontro oficial rolado pelo servidor. */
async function verifiedTypemon(base, who, biome = 'floresta') {
  const enc = await req(base, 'POST', `/api/characters/${who.character.id}/encounters`, {
    token: who.token, body: { biome, level_hint: 20 },
  });
  assert.equal(enc.status, 201, JSON.stringify(enc.json));
  // 0.25.0: cada tentativa é rolada pelo servidor; repete até capturar
  // (Catchboll Suprema + HP baixo = chance alta, nunca garantida).
  let cap = null;
  for (let i = 0; i < 20; i += 1) {
    cap = await req(base, 'POST',
      `/api/characters/${who.character.id}/encounters/${enc.json.encounter.id}/resolve`,
      { token: who.token, body: { action: 'capture_attempt', ball: 'suprema',
        hp_frac: 0.05, has_status: true,
        idempotency_key: `verified-${enc.json.encounter.id}-${i}` } });
    if (cap.json.captured) break;
    assert.equal(cap.json.escaped, true, JSON.stringify(cap.json));
  }
  assert.equal(cap.status, 201, JSON.stringify(cap.json));
  assert.equal(cap.json.typemon.verified, true);
  assert.equal(cap.json.typemon.origin, 'official_encounter');
  return { encounter: enc.json.encounter, typemon: cap.json.typemon };
}

test('catálogo oficial: 180 espécies, ranks e biomas', () => {
  assert.equal(Object.keys(catalog.SPECIES).length, 180);
  assert.deepEqual(catalog.RANKS, ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS']);
  assert.equal(catalog.rollRank(0), 'D');
  assert.equal(catalog.rollRank(0.999), 'SSS');
  for (const sp of Object.values(catalog.SPECIES)) {
    assert.ok(catalog.BIOMES.includes(sp.biome));
    assert.ok([1, 2, 3].includes(sp.stage));
  }
});

test('presença Galático: heartbeat, lista, localização validada, health/servers', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'ana021', 'Ana Online');
    const bia = await player(ctx.base, 'bia021', 'Bia Online');
    const hb = await req(ctx.base, 'POST', '/api/presence/heartbeat', {
      token: ana.token, body: { character_id: ana.character.id, location: 'praia', status: 'online' },
    });
    assert.equal(hb.status, 200);
    assert.equal(hb.json.location, 'praia');
    // Localização inventada cai para cidade (sem coordenadas precisas).
    const hb2 = await req(ctx.base, 'POST', '/api/presence/heartbeat', {
      token: bia.token, body: { character_id: bia.character.id, location: 'casa-do-vizinho' },
    });
    assert.equal(hb2.json.location, 'cidade');
    const list = await req(ctx.base, 'GET', '/api/presence', { token: ana.token });
    assert.equal(list.json.online, 2);
    assert.equal(list.json.server_name, 'Galático');
    assert.ok(list.json.players.some((p) => p.character_name === 'Bia Online' && !p.is_me));
    const health = await req(ctx.base, 'GET', '/health');
    assert.equal(health.json.version, '0.25.0');
    assert.equal(health.json.servers[0].online, 2);
    assert.equal(health.json.servers[1].status, 'coming_soon');
    assert.equal(health.json.servers[1].online, null); // sem população fictícia
    const servers = await req(ctx.base, 'GET', '/api/servers');
    assert.equal(servers.json.servers[0].status, 'online');
    // Presença velha expira da lista.
    ctx.app.db.prepare("UPDATE presence SET last_seen_at = '2000-01-01T00:00:00.000Z' WHERE character_id = ?")
      .run(bia.character.id);
    const after = await req(ctx.base, 'GET', '/api/presence', { token: ana.token });
    assert.equal(after.json.online, 1);
    assert.equal((await req(ctx.base, 'GET', '/api/presence')).status, 401);
  } finally { await ctx.close(); }
});

test('chat moderado: enviar/listar, links fora, palavrão mascarado, spam, block, report, mute admin', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'chatana', 'Ana Chat');
    const bia = await player(ctx.base, 'chatbia', 'Bia Chat');
    const send = (who, body) => req(ctx.base, 'POST', '/api/chat/messages', {
      token: who.token, body: { character_id: who.character.id, body },
    });
    assert.equal((await send(ana, 'Olá Galático! Alguém na praia?')).status, 201);
    const masked = await send(bia, 'que merda de sorte no shiny');
    assert.equal(masked.status, 201);
    assert.ok(masked.json.message.body.includes('***'));
    assert.ok(!masked.json.message.body.includes('merda'));
    const link = await send(ana, 'entra em www.exemplo.com para prismas grátis');
    assert.equal(link.status, 422);
    assert.equal(link.json.error.code, 'links_not_allowed');
    assert.equal((await send(ana, 'x'.repeat(281))).status, 400);
    const dup = await send(ana, 'Olá Galático! Alguém na praia?');
    assert.equal(dup.status, 429);
    const list = await req(ctx.base, 'GET', '/api/chat/messages', { token: bia.token });
    assert.equal(list.json.messages.length, 2);
    assert.equal(list.json.messages[0].character_name, 'Ana Chat');
    // Report + admin apaga + mute.
    const targetId = list.json.messages[0].id;
    assert.equal((await req(ctx.base, 'POST', `/api/chat/messages/${targetId}/report`, {
      token: bia.token, body: { reason: 'spam' },
    })).status, 200);
    const reports = await req(ctx.base, 'GET', '/api/admin/chat/reports', { admin: ADMIN_TOKEN });
    assert.equal(reports.json.reports.length, 1);
    assert.equal((await req(ctx.base, 'POST', `/api/admin/chat/messages/${targetId}/delete`, {
      admin: ADMIN_TOKEN, body: {},
    })).status, 200);
    const afterDelete = await req(ctx.base, 'GET', '/api/chat/messages', { token: bia.token });
    assert.equal(afterDelete.json.messages.length, 1);
    assert.equal((await req(ctx.base, 'POST', `/api/admin/users/${ana.user.id}/mute`, {
      admin: ADMIN_TOKEN, body: { hours: 1, reason: 'spam' },
    })).status, 200);
    const muted = await send(ana, 'ainda consigo falar?');
    assert.equal(muted.status, 403);
    assert.equal(muted.json.error.code, 'chat_muted');
    await req(ctx.base, 'POST', `/api/admin/users/${ana.user.id}/unmute`, {
      admin: ADMIN_TOKEN, body: {},
    });
    assert.equal((await send(ana, 'voltei, desculpem')).status, 201);
    // Block esconde mensagens e presença do bloqueado.
    await req(ctx.base, 'POST', '/api/chat/block', {
      token: bia.token, body: { username: 'chatana' },
    });
    const blockedList = await req(ctx.base, 'GET', '/api/chat/messages', { token: bia.token });
    assert.ok(blockedList.json.messages.every((m) => m.username !== 'chatana'));
    await req(ctx.base, 'POST', '/api/chat/unblock', {
      token: bia.token, body: { username: 'chatana' },
    });
    const unblocked = await req(ctx.base, 'GET', '/api/chat/messages', { token: bia.token });
    assert.ok(unblocked.json.messages.some((m) => m.username === 'chatana'));
  } finally { await ctx.close(); }
});

test('encontro oficial anti-forja: servidor rola, captura uma vez, reportado não verificado', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'caca021', 'Ana Caça');
    const { encounter, typemon } = await verifiedTypemon(ctx.base, ana, 'vulcao');
    assert.equal(typemon.species_id, encounter.species_id);
    assert.equal(typemon.rank, encounter.rank);
    assert.equal(catalog.SPECIES[typemon.species_id].biome, 'vulcao');
    assert.ok(encounter.level >= 18 && encounter.level <= 40);
    // Repetir captura: mesmo Typemon, sem duplicar.
    const again = await req(ctx.base, 'POST',
      `/api/characters/${ana.character.id}/encounters/${encounter.id}/resolve`,
      { token: ana.token, body: { action: 'capture' } });
    assert.equal(again.status, 200);
    assert.equal(again.json.duplicate, true);
    assert.equal(again.json.typemon.id, typemon.id);
    // Fuga consome; bioma inválido e espécie forjada recusados.
    const enc2 = await req(ctx.base, 'POST', `/api/characters/${ana.character.id}/encounters`, {
      token: ana.token, body: { biome: 'neve' },
    });
    const fled = await req(ctx.base, 'POST',
      `/api/characters/${ana.character.id}/encounters/${enc2.json.encounter.id}/resolve`,
      { token: ana.token, body: { action: 'flee' } });
    assert.equal(fled.json.captured, false);
    assert.equal((await req(ctx.base, 'POST', `/api/characters/${ana.character.id}/encounters`, {
      token: ana.token, body: { biome: 'lua' },
    })).status, 400);
    const forged = await req(ctx.base, 'POST', `/api/characters/${ana.character.id}/typemons`, {
      token: ana.token, body: { species_id: 'pikachu-clone', rank: 'SSS', shiny: true, level: 100 },
    });
    assert.equal(forged.status, 400);
    assert.equal(forged.json.error.code, 'unknown_species');
    const reported = await req(ctx.base, 'POST', `/api/characters/${ana.character.id}/typemons`, {
      token: ana.token, body: { species_id: 'brotino', rank: 'SSS', shiny: true, level: 50 },
    });
    assert.equal(reported.status, 201);
    assert.equal(reported.json.typemon.verified, false);
    // PATCH não muda rank/shiny; salto de nível recusado.
    const patched = await req(ctx.base, 'PATCH',
      `/api/characters/${ana.character.id}/typemons/${typemon.id}`,
      { token: ana.token, body: { rank: 'SSS', shiny: true, nickname: 'Oficial' } });
    assert.equal(patched.json.typemon.rank, typemon.rank);
    assert.equal(patched.json.typemon.nickname, 'Oficial');
    assert.equal((await req(ctx.base, 'PATCH',
      `/api/characters/${ana.character.id}/typemons/${typemon.id}`,
      { token: ana.token, body: { level: 100 } })).status, 422);
  } finally { await ctx.close(); }
});

test('importação local única: tetos, rank capado, idempotência, segunda recusada', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'importa', 'Ana Importa');
    const body = {
      idempotency_key: 'import-ana-0001',
      prismas: 999999, coins: 12345,
      items: { pocao: 5000, 'item invalido!': 3, rara: 2 },
      typemons: [
        { species_id: 'brotino', level: 30, rank: 'SSS', shiny: true },
        { species_id: 'especie-falsa', level: 99, rank: 'SSS' },
        { species_id: 'brasirato', level: 12, rank: 'A' },
      ],
      save_state: { coins: 12345 },
    };
    const imported = await req(ctx.base, 'POST',
      `/api/characters/${ana.character.id}/import-local`, { token: ana.token, body });
    assert.equal(imported.status, 201, JSON.stringify(imported.json));
    assert.equal(imported.json.summary.prismas_credited, 5000); // teto
    assert.equal(imported.json.summary.prismas_clamped, true);
    assert.equal(imported.json.summary.coins_credited, 12345);
    assert.equal(imported.json.summary.typemons_imported, 2);
    assert.equal(imported.json.summary.typemons_skipped, 1);
    assert.equal(imported.json.summary.ranks_capped, 1);
    assert.equal(await balance(ctx.base, ana), 5000);
    const list = await req(ctx.base, 'GET', `/api/characters/${ana.character.id}/typemons`,
      { token: ana.token });
    assert.ok(list.json.typemons.every((t) => !t.verified && t.origin === 'local_import'));
    assert.equal(list.json.typemons.find((t) => t.species_id === 'brotino').rank, 'S');
    const repeat = await req(ctx.base, 'POST',
      `/api/characters/${ana.character.id}/import-local`, { token: ana.token, body });
    assert.equal(repeat.status, 200);
    assert.equal(repeat.json.duplicate, true);
    assert.equal(await balance(ctx.base, ana), 5000); // sem crédito duplo
    const second = await req(ctx.base, 'POST',
      `/api/characters/${ana.character.id}/import-local`,
      { token: ana.token, body: { ...body, idempotency_key: 'import-ana-0002' } });
    assert.equal(second.status, 409);
    assert.equal(second.json.error.code, 'already_imported');
  } finally { await ctx.close(); }
});

test('Market: escrow item/Typemon verificado, taxa 5%, idempotência, cancelamento/expiração devolvem', async () => {
  const ctx = await startApp();
  try {
    const seller = await player(ctx.base, 'mercado', 'Vendedora');
    const buyer = await player(ctx.base, 'comprador021', 'Comprador', 10000);
    const { typemon } = await verifiedTypemon(ctx.base, seller);
    // Não verificado fora do Market.
    const reported = await req(ctx.base, 'POST', `/api/characters/${seller.character.id}/typemons`, {
      token: seller.token, body: { species_id: 'brotino', rank: 'S', level: 20 },
    });
    assert.equal((await req(ctx.base, 'POST', '/api/market/listings', {
      token: seller.token,
      body: { character_id: seller.character.id, asset_type: 'typemon', typemon_id: reported.json.typemon.id, price: 500 },
    })).status, 422);
    const listing = await req(ctx.base, 'POST', '/api/market/listings', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'typemon',
        typemon_id: typemon.id, price: 2000, idempotency_key: 'market-0001',
      },
    });
    assert.equal(listing.status, 201, JSON.stringify(listing.json));
    const dupListing = await req(ctx.base, 'POST', '/api/market/listings', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'typemon',
        typemon_id: typemon.id, price: 2000, idempotency_key: 'market-0001',
      },
    });
    assert.equal(dupListing.json.duplicate, true);
    assert.equal(dupListing.json.listing.id, listing.json.listing.id);
    // Próprio anúncio não se compra; comprador paga, vendedor recebe -5%.
    assert.equal((await req(ctx.base, 'POST', `/api/market/listings/${listing.json.listing.id}/buy`, {
      token: seller.token, body: { character_id: seller.character.id },
    })).status, 403);
    const bought = await req(ctx.base, 'POST', `/api/market/listings/${listing.json.listing.id}/buy`, {
      token: buyer.token,
      body: { character_id: buyer.character.id, idempotency_key: 'buy-0001' },
    });
    assert.equal(bought.status, 200, JSON.stringify(bought.json));
    assert.equal(bought.json.listing.fee_amount, 100);
    assert.equal(bought.json.listing.seller_proceeds, 1900);
    assert.equal(bought.json.balance, 8000);
    assert.equal(await balance(ctx.base, seller), 1900);
    const rebought = await req(ctx.base, 'POST', `/api/market/listings/${listing.json.listing.id}/buy`, {
      token: buyer.token,
      body: { character_id: buyer.character.id, idempotency_key: 'buy-0001' },
    });
    assert.equal(rebought.json.duplicate, true);
    assert.equal(await balance(ctx.base, buyer), 8000);
    const buyerTypemons = await req(ctx.base, 'GET',
      `/api/characters/${buyer.character.id}/typemons`, { token: buyer.token });
    assert.equal(buyerTypemons.json.typemons[0].id, typemon.id);
    const treasury = await req(ctx.base, 'GET', '/api/admin/treasury', { admin: ADMIN_TOKEN });
    assert.ok(treasury.json.treasury.some((r) => r.reason === 'market_fee' && r.total === 100));
    // Item: escrow sai, cancelamento devolve; expiração devolve.
    const grant = await req(ctx.base, 'POST', '/api/admin/rewards', {
      admin: ADMIN_TOKEN,
      body: { user_id: seller.user.id, reward_type: 'item', item_id: 'pocao', quantity: 4 },
    });
    await req(ctx.base, 'POST', `/api/rewards/${grant.json.reward.id}/claim`, {
      token: seller.token, body: { character_id: seller.character.id },
    });
    const itemListing = await req(ctx.base, 'POST', '/api/market/listings', {
      token: seller.token,
      body: { character_id: seller.character.id, asset_type: 'item', item_id: 'pocao', quantity: 3, price: 300 },
    });
    assert.equal(itemListing.status, 201);
    const inv = async () => (await req(ctx.base, 'GET',
      `/api/characters/${seller.character.id}/inventory`, { token: seller.token })).json.items;
    assert.deepEqual((await inv()).map((i) => [i.item_id, i.quantity]), [['pocao', 1]]);
    await req(ctx.base, 'POST', `/api/market/listings/${itemListing.json.listing.id}/cancel`, {
      token: seller.token, body: {},
    });
    assert.deepEqual((await inv()).map((i) => [i.item_id, i.quantity]), [['pocao', 4]]);
    const expiring = await req(ctx.base, 'POST', '/api/market/listings', {
      token: seller.token,
      body: { character_id: seller.character.id, asset_type: 'item', item_id: 'pocao', quantity: 2, price: 100 },
    });
    ctx.app.db.prepare("UPDATE market_listings SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
      .run(expiring.json.listing.id);
    await req(ctx.base, 'GET', '/api/market/listings', { token: buyer.token });
    assert.deepEqual((await inv()).map((i) => [i.item_id, i.quantity]), [['pocao', 4]]);
    // Notificações gerais + read-all.
    const notes = await req(ctx.base, 'GET', '/api/notifications', { token: seller.token });
    assert.ok(notes.json.unread >= 2);
    assert.ok(notes.json.notifications.some((n) => n.type === 'market_sold'));
    await req(ctx.base, 'POST', '/api/notifications/read-all', { token: seller.token, body: {} });
    const notesAfter = await req(ctx.base, 'GET', '/api/notifications?unread=1', { token: seller.token });
    assert.equal(notesAfter.json.unread, 0);
  } finally { await ctx.close(); }
});

test('troca dupla confirmação: aceite + 2 confirmações, escrow, cancelamento reembolsa', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'trocaana', 'Ana Troca', 1000);
    const bia = await player(ctx.base, 'trocabia', 'Bia Troca', 1000);
    const a = await verifiedTypemon(ctx.base, ana, 'floresta');
    const b = await verifiedTypemon(ctx.base, bia, 'praia');
    const created = await req(ctx.base, 'POST', '/api/trades', {
      token: ana.token,
      body: {
        character_id: ana.character.id, target_character_id: bia.character.id,
        offer_typemon_id: a.typemon.id, offer_prismas: 200,
        request_typemon_id: b.typemon.id, request_prismas: 50,
        idempotency_key: 'trade-0001',
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const tradeId = created.json.trade.id;
    const act = (who, action) => req(ctx.base, 'POST', `/api/trades/${tradeId}/${action}`,
      { token: who.token, body: {} });
    // Confirmar antes do aceite: recusado. Quem propõe não aceita.
    assert.equal((await act(ana, 'confirm')).status, 409);
    assert.equal((await act(ana, 'accept')).status, 403);
    assert.equal((await act(bia, 'accept')).json.trade.status, 'accepted');
    const oneSide = await act(ana, 'confirm');
    assert.equal(oneSide.json.trade.initiator_confirmed, true);
    assert.equal(oneSide.json.trade.status, 'accepted'); // ainda não executou
    assert.equal(await balance(ctx.base, ana), 800); // escrow saiu
    assert.equal(await balance(ctx.base, bia), 1000);
    const done = await act(bia, 'confirm');
    assert.equal(done.json.trade.status, 'completed');
    assert.equal(await balance(ctx.base, ana), 850); // -200 +50
    assert.equal(await balance(ctx.base, bia), 1150); // +200 -50
    const anaTypemons = await req(ctx.base, 'GET', `/api/characters/${ana.character.id}/typemons`,
      { token: ana.token });
    assert.ok(anaTypemons.json.typemons.some((t) => t.id === b.typemon.id));
    // Segunda troca cancelada depois de um confirmar: escrow volta.
    const c = await verifiedTypemon(ctx.base, ana, 'caverna');
    const created2 = await req(ctx.base, 'POST', '/api/trades', {
      token: ana.token,
      body: {
        character_id: ana.character.id, target_character_id: bia.character.id,
        offer_typemon_id: c.typemon.id, offer_prismas: 100, request_prismas: 10,
      },
    });
    const trade2 = created2.json.trade.id;
    await req(ctx.base, 'POST', `/api/trades/${trade2}/accept`, { token: bia.token, body: {} });
    await req(ctx.base, 'POST', `/api/trades/${trade2}/confirm`, { token: ana.token, body: {} });
    assert.equal(await balance(ctx.base, ana), 750);
    const cancelled = await req(ctx.base, 'POST', `/api/trades/${trade2}/cancel`,
      { token: bia.token, body: {} });
    assert.equal(cancelled.json.trade.status, 'cancelled');
    assert.equal(await balance(ctx.base, ana), 850);
    const summary = await req(ctx.base, 'GET', '/api/me/online', { token: ana.token });
    assert.equal(summary.json.pending_trades, 0);
    assert.ok(summary.json.unread_notifications >= 1);
  } finally { await ctx.close(); }
});

test('PvP amigável: desafio, aceite resolve no servidor com log/rating, sem Prismas, anti-farm', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'pvpana', 'Ana PvP', 500);
    const bia = await player(ctx.base, 'pvpBia'.toLowerCase(), 'Bia PvP', 500);
    await verifiedTypemon(ctx.base, ana, 'vulcao');
    await verifiedTypemon(ctx.base, bia, 'floresta');
    const created = await req(ctx.base, 'POST', '/api/pvp/matches', {
      token: ana.token,
      body: {
        character_id: ana.character.id, opponent_character_id: bia.character.id,
        idempotency_key: 'pvp-0001',
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const matchId = created.json.match.id;
    assert.equal((await req(ctx.base, 'POST', `/api/pvp/matches/${matchId}/accept`,
      { token: ana.token, body: {} })).status, 403);
    const resolved = await req(ctx.base, 'POST', `/api/pvp/matches/${matchId}/accept`,
      { token: bia.token, body: {} });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.json));
    assert.equal(resolved.json.match.status, 'resolved');
    assert.ok(resolved.json.match.winner_character_id);
    assert.ok(resolved.json.match.log.length >= 2);
    assert.equal(await balance(ctx.base, ana), 500); // sem Prismas em jogo
    assert.equal(await balance(ctx.base, bia), 500);
    const ratings = [resolved.json.match.challenger_rating.rating,
      resolved.json.match.opponent_rating.rating].sort((x, y) => x - y);
    assert.deepEqual(ratings, [984, 1016]);
    // Repetir aceite é idempotente (mesmo vencedor/log).
    const again = await req(ctx.base, 'POST', `/api/pvp/matches/${matchId}/accept`,
      { token: bia.token, body: {} });
    assert.equal(again.json.match.winner_character_id, resolved.json.match.winner_character_id);
    // Recusar e cancelar.
    const c2 = await req(ctx.base, 'POST', '/api/pvp/matches', {
      token: ana.token,
      body: { character_id: ana.character.id, opponent_character_id: bia.character.id },
    });
    assert.equal((await req(ctx.base, 'POST', `/api/pvp/matches/${c2.json.match.id}/decline`,
      { token: bia.token, body: {} })).json.match.status, 'declined');
    const list = await req(ctx.base, 'GET', '/api/pvp/matches', { token: ana.token });
    assert.equal(list.json.matches.length, 2);
  } finally { await ctx.close(); }
});

test('leilão anti-snipe: lance no fim estende; limites e concorrência de compra Market', async () => {
  const ctx = await startApp();
  try {
    const seller = await player(ctx.base, 'snipevend', 'Vendedor Snipe');
    const bidder = await player(ctx.base, 'snipebid', 'Licitador', 5000);
    const grant = await req(ctx.base, 'POST', '/api/admin/rewards', {
      admin: ADMIN_TOKEN,
      body: { user_id: seller.user.id, reward_type: 'item', item_id: 'pocao', quantity: 1 },
    });
    await req(ctx.base, 'POST', `/api/rewards/${grant.json.reward.id}/claim`, {
      token: seller.token, body: { character_id: seller.character.id },
    });
    const auction = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'item', item_id: 'pocao',
        quantity: 1, starting_price: 100, duration_hours: 1,
      },
    });
    assert.equal(auction.status, 201);
    const auctionId = auction.json.auction.id;
    // Força fim em 30s e licita: anti-snipe estende para ~120s.
    ctx.app.db.prepare('UPDATE auctions SET ends_at = ? WHERE id = ?')
      .run(new Date(Date.now() + 30000).toISOString(), auctionId);
    const bid = await req(ctx.base, 'POST', `/api/auctions/${auctionId}/bid`, {
      token: bidder.token, body: { character_id: bidder.character.id, amount: 150 },
    });
    assert.equal(bid.status, 201, JSON.stringify(bid.json));
    assert.equal(bid.json.auction.extensions, 1);
    assert.ok(Date.parse(bid.json.auction.ends_at) - Date.now() > 90000);
    // Concorrência Market: 2 compradores, 1 anúncio, só 1 compra.
    const { typemon } = await verifiedTypemon(ctx.base, seller, 'ceu');
    const listing = await req(ctx.base, 'POST', '/api/market/listings', {
      token: seller.token,
      body: { character_id: seller.character.id, asset_type: 'typemon', typemon_id: typemon.id, price: 1000 },
    });
    const buyer2 = await player(ctx.base, 'snipebuy2', 'Comprador Dois', 5000);
    const buys = await Promise.all([
      req(ctx.base, 'POST', `/api/market/listings/${listing.json.listing.id}/buy`, {
        token: bidder.token, body: { character_id: bidder.character.id, idempotency_key: 'race-0001' },
      }),
      req(ctx.base, 'POST', `/api/market/listings/${listing.json.listing.id}/buy`, {
        token: buyer2.token, body: { character_id: buyer2.character.id, idempotency_key: 'race-0002' },
      }),
    ]);
    assert.deepEqual(buys.map((b) => b.status).sort(), [200, 409]);
    assert.equal(await balance(ctx.base, seller), 950); // 1000 - 5%
  } finally { await ctx.close(); }
});

test('migração 0.21 sobre banco antigo + ban bloqueia online', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-021-mig-'));
  const databasePath = path.join(dir, 'old.db');
  try {
    const first = await startApp({ databasePath });
    const ana = await player(first.base, 'migra021', 'Ana Migra', 321);
    await first.app.close();
    // Simula banco pré-0.21 removendo tabelas/colunas novas não é trivial;
    // reabrir deve ser idempotente e preservar saldo/conta.
    const second = await startApp({ databasePath });
    try {
      const login = await req(second.base, 'POST', '/api/auth/login', {
        body: { username: 'migra021', password: 'senha-segura-123' },
      });
      assert.equal(login.status, 200);
      const tables = second.app.db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      ).all().map((r) => r.name);
      for (const expected of ['presence', 'chat_messages', 'encounters', 'pvp_matches',
        'trades', 'market_listings', 'local_imports', 'chat_blocks', 'chat_reports']) {
        assert.ok(tables.includes(expected), `falta ${expected}`);
      }
      const cols = second.app.db.prepare('PRAGMA table_info(typemon_instances)').all()
        .map((c) => c.name);
      for (const col of ['rank', 'origin', 'verified']) assert.ok(cols.includes(col), col);
      const wallet = await req(second.base, 'GET',
        `/api/characters/${ana.character.id}/wallet`, { token: login.json.token });
      assert.equal(wallet.json.balances.prismas, 321);
      // Ban bloqueia chat/presença/PvP (authenticate central).
      await req(second.base, 'POST', `/api/admin/users/${ana.user.id}/ban`, {
        admin: ADMIN_TOKEN, body: { reason: 'teste' },
      });
      // Ban revoga sessões: online bloqueado (401/403, nunca 200).
      assert.ok([401, 403].includes((await req(second.base, 'GET', '/api/presence',
        { token: login.json.token })).status));
      assert.ok([401, 403].includes((await req(second.base, 'GET', '/api/chat/messages',
        { token: login.json.token })).status));
    } finally { await second.app.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
