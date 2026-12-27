'use strict';
// 0.32.0 — Comunidade Online Real: clãs de jogadores reais (fundar/
// entrar/sair/liderança/chat moderado/pontos da semana) e ranked
// online seguro (opt-in, sem Prismas). Sem jogadores fictícios.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-032-test-'));
  const app = createApp(loadConfig({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(dir, 'test.db'), ...overrides,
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
  try { json = JSON.parse(text); } catch { /* vazio */ }
  return { status: res.status, json };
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

async function verifiedTypemon(base, who, biome = 'floresta') {
  const enc = await req(base, 'POST', `/api/characters/${who.character.id}/encounters`, {
    token: who.token, body: { biome, level_hint: 10 },
  });
  assert.equal(enc.status, 201, JSON.stringify(enc.json));
  let cap = null;
  for (let i = 0; i < 20; i += 1) {
    cap = await req(base, 'POST',
      `/api/characters/${who.character.id}/encounters/${enc.json.encounter.id}/resolve`,
      { token: who.token, body: { action: 'capture_attempt', ball: 'suprema',
        hp_frac: 0.05, has_status: true,
        idempotency_key: `v032-${enc.json.encounter.id}-${i}` } });
    if (cap.json.captured) break;
  }
  assert.equal(cap.json.captured, true, JSON.stringify(cap.json));
}

test('0.32 status anuncia clãs/ranked e evento com progresso', async () => {
  const ctx = await startApp();
  try {
    const st = await req(ctx.base, 'GET', '/api/status');
    assert.equal(st.json.version, '0.33.0');
    assert.equal(st.json.online_community.clans, true);
    assert.equal(st.json.online_community.clan_chat_moderated, true);
    assert.equal(st.json.online_community.clan_capacity, 30);
    assert.equal(st.json.online_community.ranked_online, true);
    assert.equal(st.json.online_community.ranked_opt_in, true);
    assert.equal(st.json.online_community.ranked_prismas_at_stake, false);
    assert.ok(st.json.features.includes('cla_online'));
    assert.ok(st.json.features.includes('ranked_online_seguro'));
    assert.equal(st.json.community.progress_pct, 0);
    assert.equal(st.json.community.remaining, st.json.community.goal);
    assert.match(st.json.community.ends_at, /T00:00:00\.000Z$/);
    const health = await req(ctx.base, 'GET', '/health');
    assert.equal(health.json.version, '0.33.0');
  } finally { await ctx.close(); }
});

test('clã online real: fundar, entrar, pontos, chat, liderança, sair', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'claana', 'Ana Cla');
    const bia = await player(ctx.base, 'clabia', 'Bia Cla');
    const caio = await player(ctx.base, 'clacaio', 'Caio Cla');

    // Lista vazia honesta + anon recusado.
    assert.equal((await req(ctx.base, 'GET', '/api/clans')).status, 401);
    const empty = await req(ctx.base, 'GET',
      `/api/clans?character_id=${ana.character.id}`, { token: ana.token });
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json.clans, []);
    assert.equal(empty.json.my_clan, null);

    // Validação: nome curto/link/palavra bloqueada recusados.
    for (const name of ['ab', 'visita www.exemplo.com', 'clã merda']) {
      const bad = await req(ctx.base, 'POST', '/api/clans', {
        token: ana.token, body: { character_id: ana.character.id, name },
      });
      assert.ok([400, 422].includes(bad.status), name);
    }
    // Personagem alheio = 404 (não revela).
    assert.equal((await req(ctx.base, 'POST', '/api/clans', {
      token: ana.token,
      body: { character_id: bia.character.id, name: 'Clã Alheio' },
    })).status, 404);

    const created = await req(ctx.base, 'POST', '/api/clans', {
      token: ana.token,
      body: { character_id: ana.character.id, name: 'Guardiões da Brisa',
        emblem: '✦', color: 'dourado', motto: 'Juntos na brisa' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const clan = created.json.clan;
    assert.equal(clan.my_role, 'leader');
    assert.equal(clan.member_count, 1);
    assert.equal(clan.weekly_points, 0);
    assert.equal(clan.members[0].character_name, 'Ana Cla');

    // Um clã por personagem + nome único (case-insensitive).
    assert.equal((await req(ctx.base, 'POST', '/api/clans', {
      token: ana.token, body: { character_id: ana.character.id, name: 'Outro Clã' },
    })).status, 409);
    assert.equal((await req(ctx.base, 'POST', '/api/clans', {
      token: bia.token,
      body: { character_id: bia.character.id, name: 'guardiões da brisa' },
    })).status, 409);

    // Entrar (idempotente no reenvio) + notificação ao líder.
    const joined = await req(ctx.base, 'POST', `/api/clans/${clan.id}/join`, {
      token: bia.token, body: { character_id: bia.character.id },
    });
    assert.equal(joined.status, 201, JSON.stringify(joined.json));
    assert.equal(joined.json.clan.member_count, 2);
    assert.equal(joined.json.clan.my_role, 'member');
    const rejoin = await req(ctx.base, 'POST', `/api/clans/${clan.id}/join`, {
      token: bia.token, body: { character_id: bia.character.id },
    });
    assert.equal(rejoin.status, 200);
    assert.equal(rejoin.json.duplicate, true);
    assert.equal(rejoin.json.clan.member_count, 2);
    const notifs = await req(ctx.base, 'GET', '/api/notifications', { token: ana.token });
    assert.ok(notifs.json.notifications.some((n) => n.type === 'clan_join'));

    // Pontos da semana derivam das contribuições comunitárias reais.
    await req(ctx.base, 'POST', '/api/community/contribute', {
      token: ana.token, body: { character_id: ana.character.id, amount: 5 },
    });
    await req(ctx.base, 'POST', '/api/community/contribute', {
      token: bia.token, body: { character_id: bia.character.id, amount: 7 },
    });
    const mine = await req(ctx.base, 'GET',
      `/api/clans/me?character_id=${bia.character.id}`, { token: bia.token });
    assert.equal(mine.json.clan.weekly_points, 12);
    assert.equal(mine.json.clan.members
      .find((m) => m.character_name === 'Bia Cla').weekly_points, 7);
    const list = await req(ctx.base, 'GET',
      `/api/clans?character_id=${caio.character.id}`, { token: caio.token });
    assert.equal(list.json.clans.length, 1);
    assert.equal(list.json.clans[0].weekly_points, 12);
    assert.equal(list.json.clans[0].is_member, false);

    // Chat de clã: só membros, moderação igual ao global.
    assert.equal((await req(ctx.base, 'GET',
      `/api/clans/${clan.id}/messages?character_id=${caio.character.id}`,
      { token: caio.token })).status, 403);
    const msg = await req(ctx.base, 'POST', `/api/clans/${clan.id}/messages`, {
      token: bia.token,
      body: { character_id: bia.character.id, body: 'Olá clã, boa semana!' },
    });
    assert.equal(msg.status, 201, JSON.stringify(msg.json));
    assert.equal((await req(ctx.base, 'POST', `/api/clans/${clan.id}/messages`, {
      token: bia.token,
      body: { character_id: bia.character.id, body: 'vê www.exemplo.com' },
    })).status, 422);
    const msgs = await req(ctx.base, 'GET',
      `/api/clans/${clan.id}/messages?character_id=${ana.character.id}`,
      { token: ana.token });
    assert.equal(msgs.json.messages.length, 1);
    assert.equal(msgs.json.messages[0].character_name, 'Bia Cla');

    // Só líder edita/expulsa/transfere; fechar entradas funciona.
    assert.equal((await req(ctx.base, 'POST', `/api/clans/${clan.id}/update`, {
      token: bia.token,
      body: { character_id: bia.character.id, motto: 'hack' },
    })).status, 403);
    const closed = await req(ctx.base, 'POST', `/api/clans/${clan.id}/update`, {
      token: ana.token,
      body: { character_id: ana.character.id, open_join: false, motto: 'Porta fechada' },
    });
    assert.equal(closed.json.clan.open_join, false);
    assert.equal((await req(ctx.base, 'POST', `/api/clans/${clan.id}/join`, {
      token: caio.token, body: { character_id: caio.character.id },
    })).status, 403);
    await req(ctx.base, 'POST', `/api/clans/${clan.id}/update`, {
      token: ana.token, body: { character_id: ana.character.id, open_join: true },
    });
    await req(ctx.base, 'POST', `/api/clans/${clan.id}/join`, {
      token: caio.token, body: { character_id: caio.character.id },
    });

    // Transferir liderança e expulsar.
    const transferred = await req(ctx.base, 'POST', `/api/clans/${clan.id}/transfer`, {
      token: ana.token,
      body: { character_id: ana.character.id, target_character_id: bia.character.id },
    });
    assert.equal(transferred.json.clan.my_role, 'member');
    assert.equal(transferred.json.clan.leader_character_name, 'Bia Cla');
    const kicked = await req(ctx.base, 'POST', `/api/clans/${clan.id}/kick`, {
      token: bia.token,
      body: { character_id: bia.character.id, target_character_id: caio.character.id },
    });
    assert.equal(kicked.json.clan.member_count, 2);
    const caioMine = await req(ctx.base, 'GET',
      `/api/clans/me?character_id=${caio.character.id}`, { token: caio.token });
    assert.equal(caioMine.json.clan, null);

    // Líder sair transfere para o mais antigo; último dissolve.
    const left = await req(ctx.base, 'POST', '/api/clans/leave', {
      token: bia.token, body: { character_id: bia.character.id },
    });
    assert.equal(left.json.dissolved, false);
    const anaMine = await req(ctx.base, 'GET',
      `/api/clans/me?character_id=${ana.character.id}`, { token: ana.token });
    assert.equal(anaMine.json.clan.my_role, 'leader');
    const dissolved = await req(ctx.base, 'POST', '/api/clans/leave', {
      token: ana.token, body: { character_id: ana.character.id },
    });
    assert.equal(dissolved.json.dissolved, true);
    const after = await req(ctx.base, 'GET', '/api/clans', { token: ana.token });
    assert.deepEqual(after.json.clans, []);
  } finally { await ctx.close(); }
});

test('ranked online seguro: opt-in, leaderboard real, sem fictícios', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'rankana', 'Ana Rank');
    const bia = await player(ctx.base, 'rankbia', 'Bia Rank');

    // Vazio honesto antes de jogos/opt-in.
    const empty = await req(ctx.base, 'GET',
      `/api/ranked/leaderboard?character_id=${ana.character.id}`,
      { token: ana.token });
    assert.deepEqual(empty.json.entries, []);
    assert.equal(empty.json.me.rating, 1000);
    assert.equal(empty.json.me.visible, false);
    assert.equal(empty.json.me.position, null);
    assert.equal(empty.json.me.tier.id, 'bronze');

    await verifiedTypemon(ctx.base, ana, 'vulcao');
    await verifiedTypemon(ctx.base, bia, 'floresta');
    const created = await req(ctx.base, 'POST', '/api/pvp/matches', {
      token: ana.token,
      body: { character_id: ana.character.id,
        opponent_character_id: bia.character.id, idempotency_key: 'rank-0001' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const resolved = await req(ctx.base, 'POST',
      `/api/pvp/matches/${created.json.match.id}/accept`,
      { token: bia.token, body: {} });
    assert.equal(resolved.json.match.status, 'resolved');

    // Sem opt-in ninguém aparece, mesmo com rating.
    const hidden = await req(ctx.base, 'GET',
      `/api/ranked/leaderboard?character_id=${ana.character.id}`,
      { token: ana.token });
    assert.deepEqual(hidden.json.entries, []);
    assert.notEqual(hidden.json.me.rating, 1000);

    // Opt-in dos dois: leaderboard ordenado, posição e escalão reais.
    for (const who of [ana, bia]) {
      const vis = await req(ctx.base, 'POST', '/api/ranked/visibility', {
        token: who.token, body: { character_id: who.character.id, visible: true },
      });
      assert.equal(vis.json.ranked.visible, true);
    }
    const board = await req(ctx.base, 'GET',
      `/api/ranked/leaderboard?character_id=${ana.character.id}`,
      { token: ana.token });
    assert.equal(board.json.entries.length, 2);
    assert.deepEqual(board.json.entries.map((e) => e.rating).sort((a, b) => a - b),
      [984, 1016]);
    assert.equal(board.json.entries[0].position, 1);
    assert.equal(board.json.entries[0].wins, 1);
    assert.ok(board.json.me.position === 1 || board.json.me.position === 2);
    assert.match(board.json.note, /opt-in/);

    // Opt-out remove na hora; visibilidade inválida/alheia recusada.
    await req(ctx.base, 'POST', '/api/ranked/visibility', {
      token: bia.token, body: { character_id: bia.character.id, visible: false },
    });
    const after = await req(ctx.base, 'GET', '/api/ranked/leaderboard',
      { token: ana.token });
    assert.equal(after.json.entries.length, 1);
    assert.equal(after.json.entries[0].character_name, 'Ana Rank');
    assert.equal((await req(ctx.base, 'POST', '/api/ranked/visibility', {
      token: ana.token, body: { character_id: ana.character.id, visible: 'sim' },
    })).status, 400);
    assert.equal((await req(ctx.base, 'POST', '/api/ranked/visibility', {
      token: ana.token, body: { character_id: bia.character.id, visible: true },
    })).status, 404);
  } finally { await ctx.close(); }
});

test('RGPD 0.32: export inclui clã/ranked; apagar sai do clã', async () => {
  const ctx = await startApp();
  try {
    const ana = await player(ctx.base, 'rgpdana', 'Ana Rgpd');
    const bia = await player(ctx.base, 'rgpdbia', 'Bia Rgpd');
    const created = await req(ctx.base, 'POST', '/api/clans', {
      token: ana.token,
      body: { character_id: ana.character.id, name: 'Clã RGPD' },
    });
    const clanId = created.json.clan.id;
    await req(ctx.base, 'POST', `/api/clans/${clanId}/join`, {
      token: bia.token, body: { character_id: bia.character.id },
    });
    await req(ctx.base, 'POST', `/api/clans/${clanId}/messages`, {
      token: ana.token,
      body: { character_id: ana.character.id, body: 'Mensagem do clã RGPD' },
    });
    await req(ctx.base, 'POST', '/api/ranked/visibility', {
      token: ana.token, body: { character_id: ana.character.id, visible: true },
    });
    const exported = await req(ctx.base, 'GET', '/api/me/data-export',
      { token: ana.token });
    assert.equal(exported.json.clan_memberships.length, 1);
    assert.equal(exported.json.clan_memberships[0].clan_name, 'Clã RGPD');
    assert.equal(exported.json.clan_messages.length, 1);

    const deleted = await req(ctx.base, 'POST', '/api/me/delete-account', {
      token: ana.token, body: { confirm: 'APAGAR', password: 'senha-segura-123' },
    });
    assert.equal(deleted.status, 200, JSON.stringify(deleted.json));
    // Bia herda a liderança; chat da Ana apagado.
    const biaMine = await req(ctx.base, 'GET',
      `/api/clans/me?character_id=${bia.character.id}`, { token: bia.token });
    assert.equal(biaMine.json.clan.my_role, 'leader');
    assert.equal(biaMine.json.clan.member_count, 1);
    const msgs = await req(ctx.base, 'GET',
      `/api/clans/${clanId}/messages?character_id=${bia.character.id}`,
      { token: bia.token });
    assert.deepEqual(msgs.json.messages, []);
  } finally { await ctx.close(); }
});
