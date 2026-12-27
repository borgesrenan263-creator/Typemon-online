'use strict';
// 0.26.0 — Online Público Validado + Lançamento Online Pronto: captura oficial no mundo (servidor
// rola encontro e cada tentativa), Supremo atómico, status/métricas,
// manutenção e headers. Sem publicar, sem dinheiro real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');
const supremes = require('../src/supremes');

const ADMIN_TOKEN = 'admin-teste-024';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-024-test-'));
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
  return { status: res.status, json, headers: res.headers };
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

test('0.24 status público honesto + headers de segurança', async () => {
  const ctx = await startApp();
  try {
    const st = await req(ctx.base, 'GET', '/api/status');
    assert.equal(st.status, 200);
    assert.equal(st.json.version, '0.35.0');
    assert.equal(st.json.payments_enabled, false);
    assert.equal(st.json.maintenance, false);
    assert.equal(st.json.public_site_url, null); // sem URL inventada
    assert.equal(st.json.topidle.configured, false);
    assert.equal(st.json.capture.official_encounters, true);
    assert.equal(st.json.min_client_version, '0.21.0');
    assert.ok(st.json.features.includes('captura_oficial'));
    assert.ok(st.json.features.includes('chat_moderado'));
    assert.match(st.json.cold_start_note, /dorme/);
    // 0.27.0 social polish + TopIdle kit final (público, sem segredos).
    assert.equal(st.json.social.presence_ttl_seconds, 90);
    assert.equal(st.json.social.chat_max_length, 280);
    assert.equal(st.json.social.chat_links_allowed, false);
    assert.equal(st.json.social.pvp_prismas_at_stake, false);
    assert.equal(st.json.social.trades_double_confirmation, true);
    assert.equal(st.json.social.market_fee_percent, 5);
    assert.equal(st.json.topidle.reward.prismas, 5);
    assert.equal(st.json.topidle.reward.virtual_only, true);
    assert.match(st.json.topidle.vote_note, /bónus/);
    assert.ok(st.json.features.includes('social_polish_confirmacao_2_toques'));
    // 0.28.0 conteúdo vivo: Rota Viva determinística, sem FOMO/segredos.
    assert.equal(st.json.live_content.rota_viva, true);
    assert.equal(st.json.live_content.no_fomo, true);
    assert.match(st.json.live_content.week_key, /^\d{4}-W\d{2}$/);
    assert.ok(['floresta', 'praia', 'caverna', 'vulcao', 'neve', 'ceu']
      .includes(st.json.live_content.biome));
    assert.ok(st.json.live_content.route_name.startsWith('Rota '));
    assert.notEqual(st.json.live_content.next_biome, st.json.live_content.biome);
    assert.ok(st.json.features.includes('rota_viva_semanal'));
    assert.ok(st.json.features.includes('topidle_pronto'));
    // 0.29.0 mundo habitado: presença no mapa honesta no status.
    assert.equal(st.json.world_presence.positions, true);
    assert.equal(st.json.world_presence.position_optional, true);
    assert.equal(st.json.world_presence.ttl_seconds, 90);
    assert.ok(st.json.world_presence.activities.includes('rota_viva'));
    assert.ok(st.json.features.includes('mundo_habitado_presenca_mapa'));
    assert.ok(st.json.features.includes('convites_pvp_troca_mapa'));
    // 0.30.0 1.0-beta: jornada de estreia/auditoria no status.
    assert.equal(st.json.public_beta.label, '1.0-beta');
    assert.equal(st.json.public_beta.journey, true);
    assert.equal(st.json.public_beta.milestones.length, 8);
    assert.ok(st.json.public_beta.milestones.includes('primeira_captura'));
    assert.ok(st.json.public_beta.milestones.includes('primeiro_ginasio'));
    assert.equal(st.json.public_beta.tutorial_skippable, true);
    assert.equal(st.json.public_beta.retention_no_fomo, true);
    assert.equal(st.json.public_beta.payments_enabled, false);
    assert.ok(st.json.features.includes('public_beta_1_0'));
    assert.ok(st.json.features.includes('jornada_estreia'));
    assert.ok(!JSON.stringify(st.json).includes('WEBHOOK_SECRET'));
    assert.equal(st.headers.get('x-content-type-options'), 'nosniff');
    assert.match(st.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(st.headers.get('permissions-policy'), /payment=\(\)/);
    const health = await req(ctx.base, 'GET', '/health');
    assert.equal(health.json.version, '0.35.0');
    assert.ok(health.json.uptime_seconds >= 0);
    assert.equal(health.json.min_client_version, '0.21.0');
  } finally { await ctx.close(); }
});

test('0.24 captura oficial: escape idempotente, forja ignorada, captura verificada', async () => {
  let roll = 0.999; // primeiro escapa, depois captura
  const ctx = await startApp({ captureRandom: () => roll });
  try {
    const ana = await player(ctx.base, 'caca024', 'Ana Oficial');
    const enc = await req(ctx.base, 'POST',
      `/api/characters/${ana.character.id}/encounters`,
      { token: ana.token, body: { biome: 'floresta', level_hint: 10,
        source: 'auto_hunt',
        // Forja: o servidor ignora espécie/rank/shiny do cliente.
        species_id: 'drag3', rank: 'SSS', shiny: true } });
    assert.equal(enc.status, 201, JSON.stringify(enc.json));
    assert.equal(enc.json.encounter.source, 'auto_hunt');
    assert.equal(enc.json.encounter.verified, true);
    assert.ok(enc.json.encounter.max_attempts >= 1);
    const url = `/api/characters/${ana.character.id}/encounters/${enc.json.encounter.id}/resolve`;
    const esc = await req(ctx.base, 'POST', url, { token: ana.token,
      body: { action: 'capture_attempt', ball: 'comum', hp_frac: 1,
        idempotency_key: 'tentativa-024-a' } });
    assert.equal(esc.status, 200);
    assert.equal(esc.json.captured, false);
    assert.equal(esc.json.escaped, true);
    assert.equal(esc.json.attempts, 1);
    assert.ok(esc.json.chance > 0 && esc.json.chance <= 0.96);
    // Repetir a mesma chave: mesmo resultado, sem nova tentativa.
    roll = 0; // mesmo que agora capturasse, a repetição não rola
    const dup = await req(ctx.base, 'POST', url, { token: ana.token,
      body: { action: 'capture_attempt', ball: 'suprema', hp_frac: 0.05,
        idempotency_key: 'tentativa-024-a' } });
    assert.equal(dup.json.duplicate, true);
    assert.equal(dup.json.escaped, true);
    assert.equal(dup.json.attempts, 1);
    // Ball inválida recusada sem gastar tentativa.
    const bad = await req(ctx.base, 'POST', url, { token: ana.token,
      body: { action: 'capture_attempt', ball: 'mestra' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'invalid_ball');
    const cap = await req(ctx.base, 'POST', url, { token: ana.token,
      body: { action: 'capture_attempt', ball: 'epica', hp_frac: 0.2,
        has_status: true, idempotency_key: 'tentativa-024-b' } });
    assert.equal(cap.status, 201, JSON.stringify(cap.json));
    assert.equal(cap.json.captured, true);
    assert.equal(cap.json.attempts, 2);
    assert.equal(cap.json.typemon.verified, true);
    assert.equal(cap.json.typemon.origin, 'official_encounter');
    assert.equal(cap.json.typemon.species_id, enc.json.encounter.species_id);
    assert.equal(cap.json.typemon.rank, enc.json.encounter.rank);
    assert.equal(cap.json.typemon.shiny, enc.json.encounter.shiny);
  } finally { await ctx.close(); }
});

test('0.24 Supremo oficial: serial atómico na captura, sem claim do cliente', async () => {
  // auror3 é mítico (neve); qualquer rank é Supremo, limite 25.
  assert.equal(supremes.officialSupremeVariant('auror3', 'mitico', 'D', false).supply_limit, 25);
  assert.equal(supremes.officialSupremeVariant('auror3', 'mitico', 'SSS', true).supply_limit, 5);
  assert.equal(supremes.officialSupremeVariant('toco3', 'lendario', 'SS', true), null);
  const ctx = await startApp({
    captureRandom: () => 0,
    encounterRollOverride: () => ({ species_id: 'auror3', rank: 'S', shiny: false, level: 40 }),
  });
  try {
    const bia = await player(ctx.base, 'sup024', 'Bia Suprema');
    const enc = await req(ctx.base, 'POST',
      `/api/characters/${bia.character.id}/encounters`,
      { token: bia.token, body: { biome: 'neve', level_hint: 40 } });
    assert.equal(enc.json.encounter.species_id, 'auror3');
    assert.equal(enc.json.encounter.supreme.tier, 'mitico');
    assert.equal(enc.json.encounter.supreme.supply_limit, 25);
    const cap = await req(ctx.base, 'POST',
      `/api/characters/${bia.character.id}/encounters/${enc.json.encounter.id}/resolve`,
      { token: bia.token, body: { action: 'capture_attempt', ball: 'epica',
        hp_frac: 0.3, idempotency_key: 'supremo-024-a' } });
    assert.equal(cap.json.captured, true, JSON.stringify(cap.json));
    assert.equal(cap.json.supreme.claimed, true);
    assert.equal(cap.json.supreme.serial, 1);
    assert.equal(cap.json.supreme.serial_label, '#01/25');
    assert.equal(cap.json.supreme.remaining, 24);
    const mine = await req(ctx.base, 'GET', '/api/supremes?mine=1', { token: bia.token });
    assert.equal(mine.json.mine.length, 1);
    assert.equal(mine.json.mine[0].serial, 1);
  } finally { await ctx.close(); }
});

test('0.24 limite de tentativas fecha o encontro; fuga regista', async () => {
  const ctx = await startApp({
    captureRandom: () => 0.999,
    limits: { maxCaptureAttemptsPerEncounter: 2 },
  });
  try {
    const caio = await player(ctx.base, 'lim024', 'Caio Limite');
    const enc = await req(ctx.base, 'POST',
      `/api/characters/${caio.character.id}/encounters`,
      { token: caio.token, body: { biome: 'praia', level_hint: 12 } });
    const url = `/api/characters/${caio.character.id}/encounters/${enc.json.encounter.id}/resolve`;
    for (let i = 0; i < 2; i += 1) {
      const esc = await req(ctx.base, 'POST', url, { token: caio.token,
        body: { action: 'capture_attempt', ball: 'comum', hp_frac: 1,
          idempotency_key: `limite-024-${i}` } });
      assert.equal(esc.json.escaped, true);
    }
    const over = await req(ctx.base, 'POST', url, { token: caio.token,
      body: { action: 'capture_attempt', ball: 'comum', hp_frac: 1,
        idempotency_key: 'limite-024-c' } });
    assert.equal(over.status, 409);
    assert.equal(over.json.error.code, 'capture_attempts_exhausted');
  } finally { await ctx.close(); }
});

test('0.24 manutenção bloqueia mutações, métricas só admin', async () => {
  const ctx = await startApp({ maintenanceMode: true });
  try {
    const st = await req(ctx.base, 'GET', '/api/status');
    assert.equal(st.json.status, 'maintenance');
    const reg = await req(ctx.base, 'POST', '/api/auth/register', {
      body: { username: 'manut024', email: 'manut024@example.com', password: 'senha-segura-123' },
    });
    assert.equal(reg.status, 503);
    assert.equal(reg.json.error.code, 'maintenance');
    assert.equal((await req(ctx.base, 'GET', '/api/admin/metrics')).status, 401);
    const metrics = await req(ctx.base, 'GET', '/api/admin/metrics', { admin: ADMIN_TOKEN });
    assert.equal(metrics.status, 200);
    assert.equal(metrics.json.maintenance, true);
    assert.ok(metrics.json.requests >= 2);
    assert.ok(!JSON.stringify(metrics.json).includes('senha'));
  } finally { await ctx.close(); }
});

test('0.29 mundo habitado: posição consentida/clamped, privacidade e atividade', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'mapa029a', 'Ana Mapa');
    const bob = await player(ctx.base, 'mapa029b', 'Bob Mapa');
    // Ana partilha posição (fora do mundo -> clamped) + atividade válida.
    let hb = await req(ctx.base, 'POST', '/api/presence/heartbeat', {
      token: ana.token,
      body: { character_id: ana.character.id, location: 'floresta',
        x: 99999, y: -99999, activity: 'cacar', share_position: true },
    });
    assert.equal(hb.status, 200, JSON.stringify(hb.json));
    assert.equal(hb.json.position_shared, true);
    assert.equal(hb.json.activity, 'cacar');
    // Bob não partilha: fica na lista sem coordenadas; atividade inválida cai.
    hb = await req(ctx.base, 'POST', '/api/presence/heartbeat', {
      token: bob.token,
      body: { character_id: bob.character.id, location: 'cidade',
        x: 100, y: 200, activity: 'texto livre <script>', share_position: false },
    });
    assert.equal(hb.json.position_shared, false);
    assert.equal(hb.json.activity, 'explorar');
    const list = await req(ctx.base, 'GET', '/api/presence', { token: ana.token });
    assert.equal(list.status, 200);
    const anaRow = list.json.players.find((r) => r.character_id === ana.character.id);
    const bobRow = list.json.players.find((r) => r.character_id === bob.character.id);
    assert.equal(anaRow.x, 4340); assert.equal(anaRow.y, -1860);
    assert.equal(anaRow.activity, 'cacar');
    assert.equal(bobRow.x, null); assert.equal(bobRow.y, null);
    // Cliente antigo sem x/y: presença continua, sem marcador inventado.
    hb = await req(ctx.base, 'POST', '/api/presence/heartbeat', {
      token: bob.token,
      body: { character_id: bob.character.id, location: 'praia' },
    });
    assert.equal(hb.json.position_shared, false);
    const list2 = await req(ctx.base, 'GET', '/api/presence', { token: ana.token });
    const bob2 = list2.json.players.find((r) => r.character_id === bob.character.id);
    assert.equal(bob2.x, null); assert.equal(bob2.location, 'praia');
    // Posição não-numérica nunca rebenta nem vira coordenada.
    hb = await req(ctx.base, 'POST', '/api/presence/heartbeat', {
      token: ana.token,
      body: { character_id: ana.character.id, x: 'abc', y: null },
    });
    assert.equal(hb.status, 200);
    assert.equal(hb.json.position_shared, false);
  } finally { await ctx.close(); }
});

test('0.31 comunidade viva: objetivo global real, idempotente e com teto', async () => {
  const ctx = await startApp();
  try {
    const st = await req(ctx.base, 'GET', '/api/status');
    assert.equal(st.status, 200);
    assert.ok(st.json.community);
    assert.match(st.json.community.week_key, /^\d{4}-W\d{2}$/);
    assert.ok(['festival_capturas', 'mutirao_vitorias',
      'semana_exploracao', 'colheita_prisma'].includes(st.json.community.event_id));
    assert.equal(st.json.community.total, 0);
    assert.equal(st.json.community.contributors, 0);
    assert.equal(st.json.community.no_fomo, true);
    assert.equal(st.json.community.idempotent, true);
    assert.ok(st.json.features.includes('comunidade_viva'));
    assert.ok(st.json.features.includes('objetivo_global'));
    const pub = await req(ctx.base, 'GET', '/api/community');
    assert.equal(pub.status, 200);
    assert.equal(pub.json.community.total, 0);
    // Sem sessão não envia.
    const anon = await req(ctx.base, 'POST', '/api/community/contribute', {
      body: { character_id: 'x', amount: 5 },
    });
    assert.equal(anon.status, 401);
    const ana = await player(ctx.base, 'ana_comunidade', 'Ana Comunidade');
    const bob = await player(ctx.base, 'bob_comunidade', 'Bob Comunidade');
    // Personagem de outro jogador: 404 sem revelar.
    const alheio = await req(ctx.base, 'POST', '/api/community/contribute', {
      token: ana.token, body: { character_id: bob.character.id, amount: 5 },
    });
    assert.equal(alheio.status, 404);
    // Valor inválido recusado.
    const invalido = await req(ctx.base, 'POST', '/api/community/contribute', {
      token: ana.token, body: { character_id: ana.character.id, amount: -3 },
    });
    assert.equal(invalido.status, 422);
    const cap = st.json.community.cap_per_character;
    const send1 = await req(ctx.base, 'POST', '/api/community/contribute', {
      token: ana.token, body: { character_id: ana.character.id, amount: 7 },
    });
    assert.equal(send1.status, 200);
    assert.equal(send1.json.community.your_amount, 7);
    assert.equal(send1.json.community.total, 7);
    assert.equal(send1.json.community.contributors, 1);
    // Reenvio igual/menor nunca duplica nem reduz.
    const send2 = await req(ctx.base, 'POST', '/api/community/contribute', {
      token: ana.token, body: { character_id: ana.character.id, amount: 7 },
    });
    assert.equal(send2.json.community.total, 7);
    const send3 = await req(ctx.base, 'POST', '/api/community/contribute', {
      token: ana.token, body: { character_id: ana.character.id, amount: 2 },
    });
    assert.equal(send3.json.community.your_amount, 7);
    // Teto por personagem/semana aplicado.
    const send4 = await req(ctx.base, 'POST', '/api/community/contribute', {
      token: ana.token, body: { character_id: ana.character.id, amount: 99999 },
    });
    assert.equal(send4.json.community.your_amount, cap);
    assert.equal(send4.json.community.total, cap);
    // Segundo treinador soma ao objetivo global real.
    const send5 = await req(ctx.base, 'POST', '/api/community/contribute', {
      token: bob.token, body: { character_id: bob.character.id, amount: 3 },
    });
    assert.equal(send5.json.community.total, cap + 3);
    assert.equal(send5.json.community.contributors, 2);
    const st2 = await req(ctx.base, 'GET', '/api/status');
    assert.equal(st2.json.community.total, cap + 3);
  } finally { await ctx.close(); }
});
