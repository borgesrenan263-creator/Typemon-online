'use strict';
// 0.33.0 — Painel GM / Concierge seguro: RBAC (owner/gm/moderador/
// suporte/leitura), sessões admin separadas, dashboard real, moderação
// com motivo+confirmação, auditoria append-only hash-chain, recompensas
// idempotentes com limites por papel, supremos, cancelamento de
// leilão/Market com escrow, entitlements, anúncios, tickets e RGPD.
// Dinheiro real DESLIGADO em tudo (payments_enabled=false).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');
const gm = require('../src/gm');

const ADMIN_TOKEN = 'test-admin-token-033';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-033-test-'));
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
  try { json = JSON.parse(text); } catch { /* html/texto */ }
  return { status: res.status, json, text, headers: res.headers };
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

async function bootstrapLogin(base) {
  const res = await req(base, 'POST', '/api/admin/auth/login', {
    body: { admin_token: ADMIN_TOKEN },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.admin.role, 'owner');
  assert.equal(res.json.payments_enabled, false);
  return res.json.token;
}

async function createAdmin(base, ownerToken, username, role) {
  const res = await req(base, 'POST', '/api/admin/gm/admins', {
    token: ownerToken,
    body: {
      username, password: 'senha-admin-forte-1', role,
      reason: 'equipa GM de teste', confirm: true,
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const login = await req(base, 'POST', '/api/admin/auth/login', {
    body: { username, password: 'senha-admin-forte-1' },
  });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  assert.equal(login.json.admin.role, role);
  return { ...res.json.admin, token: login.json.token };
}

async function balance(base, who) {
  const res = await req(base, 'GET', `/api/characters/${who.character.id}/wallet`,
    { token: who.token });
  assert.equal(res.status, 200);
  return res.json.balances.prismas;
}

test('0.33 status/painel: shell sem dados, dashboard real vazio honesto', async () => {
  const ctx = await startApp();
  try {
    const st = await req(ctx.base, 'GET', '/api/status');
    assert.equal(st.json.version, '0.33.0');
    assert.equal(st.json.gm.panel, true);
    assert.equal(st.json.gm.rbac, true);
    assert.equal(st.json.gm.audit_hash_chain, true);
    assert.equal(st.json.gm.support_tickets, true);
    assert.equal(st.json.gm.payments_enabled, false);
    assert.deepEqual(st.json.announcements, []);
    assert.ok(st.json.features.includes('painel_gm_rbac'));

    const shell = await req(ctx.base, 'GET', '/admin');
    assert.equal(shell.status, 200);
    assert.match(shell.headers.get('content-type'), /text\/html/);
    assert.match(shell.text, /Painel GM/);
    assert.match(shell.text, /pagamentos reais desligados/);
    assert.ok(!shell.text.includes(ADMIN_TOKEN), 'shell nunca tem segredo');

    // Sem login: nenhum dado admin.
    assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/dashboard')).status, 401);
    assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/players')).status, 401);

    const owner = await bootstrapLogin(ctx.base);
    const dash = await req(ctx.base, 'GET', '/api/admin/gm/dashboard', { token: owner });
    assert.equal(dash.status, 200, JSON.stringify(dash.json));
    assert.equal(dash.json.metrics.accounts, 0);
    assert.equal(dash.json.metrics.online, 0);
    assert.deepEqual(dash.json.online_players, []);
    assert.equal(dash.json.payments_enabled, false);
    // Moeda oficial BRL (Renan 19:43 WET): referência em R$, sem checkout.
    assert.equal(dash.json.currency.code, 'BRL');
    assert.equal(dash.json.currency.symbol, 'R$');
    assert.ok(dash.json.currency.reference_products.some(
      (prod) => prod.id === 'vip_30' && prod.price_brl === 'R$ 30,00'
        && prod.purchasable === false));

    // ADMIN_TOKEN direto continua a funcionar como owner/bootstrap.
    const legacy = await req(ctx.base, 'GET', '/api/admin/gm/dashboard',
      { admin: ADMIN_TOKEN });
    assert.equal(legacy.status, 200);
  } finally { await ctx.close(); }
});

test('RBAC: papéis, permissões negadas, sessão separada, desativar revoga', async () => {
  const ctx = await startApp();
  try {
    const owner = await bootstrapLogin(ctx.base);
    const ana = await player(ctx.base, 'rbacana', 'Ana Rbac');
    const gmUser = await createAdmin(ctx.base, owner, 'gm_renan', 'gm');
    const mod = await createAdmin(ctx.base, owner, 'mod_1', 'moderador');
    const sup = await createAdmin(ctx.base, owner, 'sup_1', 'suporte');
    const read = await createAdmin(ctx.base, owner, 'leitura_1', 'leitura');

    // Matriz de permissões (gm.js) coerente com a API.
    assert.equal(gm.hasPermission('leitura', 'players.moderate'), false);
    assert.equal(gm.hasPermission('suporte', 'rewards.grant'), true);
    assert.equal(gm.hasPermission('moderador', 'rewards.grant'), false);
    assert.equal(gm.hasPermission('gm', 'supremes.manage'), true);
    assert.equal(gm.hasPermission('gm', 'admins.manage'), false);

    // Leitura vê dashboard/jogadores/auditoria, mas não modera nem recompensa.
    assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/dashboard',
      { token: read.token })).status, 200);
    assert.equal((await req(ctx.base, 'POST',
      `/api/admin/gm/players/${ana.user.id}/ban`,
      { token: read.token, body: { reason: 'teste', confirm: true } })).status, 403);
    // Suporte não bane; moderador não dá recompensa; GM não gere admins.
    assert.equal((await req(ctx.base, 'POST',
      `/api/admin/gm/players/${ana.user.id}/ban`,
      { token: sup.token, body: { reason: 'teste', confirm: true } })).status, 403);
    assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/rewards', {
      token: mod.token,
      body: {
        character_id: ana.character.id, currency: 'prismas', amount: 10,
        reason: 'teste', confirm: true, idempotency_key: 'rbac-mod-0001',
      },
    })).status, 403);
    assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/admins',
      { token: gmUser.token })).status, 403);
    // Tickets: leitura/moderador sem acesso (privacidade).
    assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/tickets',
      { token: read.token })).status, 403);
    assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/tickets',
      { token: sup.token })).status, 200);

    // Sessão de jogador NÃO é sessão admin.
    assert.equal((await req(ctx.base, 'GET', '/api/admin/gm/dashboard',
      { token: ana.token })).status, 401);
    // Senha errada / utilizador inexistente: 401 sem enumerar.
    assert.equal((await req(ctx.base, 'POST', '/api/admin/auth/login', {
      body: { username: 'gm_renan', password: 'errada-errada-1' },
    })).status, 401);
    assert.equal((await req(ctx.base, 'POST', '/api/admin/auth/login', {
      body: { username: 'ninguem', password: 'errada-errada-1' },
    })).status, 401);

    // Desativar revoga sessões na hora; reativar não ressuscita a sessão.
    const disabled = await req(ctx.base, 'POST',
      `/api/admin/gm/admins/${sup.id}/disable`,
      { token: owner, body: { reason: 'pausa', confirm: true } });
    assert.equal(disabled.status, 200);
    assert.equal((await req(ctx.base, 'GET', '/api/admin/auth/me',
      { token: sup.token })).status, 401);
    assert.equal((await req(ctx.base, 'POST', '/api/admin/auth/login', {
      body: { username: 'sup_1', password: 'senha-admin-forte-1' },
    })).status, 401);
  } finally { await ctx.close(); }
});

test('moderação GM: ban/mute/flag com motivo+confirmação; banido não entra', async () => {
  const ctx = await startApp();
  try {
    const owner = await bootstrapLogin(ctx.base);
    const mod = await createAdmin(ctx.base, owner, 'mod_ban', 'moderador');
    const cheater = await player(ctx.base, 'batoteiro', 'Batoteiro Um');

    // Sem motivo/confirmação: recusado.
    assert.equal((await req(ctx.base, 'POST',
      `/api/admin/gm/players/${cheater.user.id}/ban`,
      { token: mod.token, body: { confirm: true } })).status, 400);
    assert.equal((await req(ctx.base, 'POST',
      `/api/admin/gm/players/${cheater.user.id}/ban`,
      { token: mod.token, body: { reason: 'burla' } })).status, 400);

    const flagged = await req(ctx.base, 'POST',
      `/api/admin/gm/players/${cheater.user.id}/flag`, {
        token: mod.token,
        body: {
          reason: 'rever economia', confirm: true,
          flag_type: 'economia_suspeita', severity: 'high',
        },
      });
    assert.equal(flagged.status, 201, JSON.stringify(flagged.json));
    const resolved = await req(ctx.base, 'POST',
      `/api/admin/gm/flags/${flagged.json.flag.id}/resolve`,
      { token: mod.token, body: { reason: 'revisto, sem prova', confirm: true } });
    assert.equal(resolved.status, 200);

    const muted = await req(ctx.base, 'POST',
      `/api/admin/gm/players/${cheater.user.id}/mute`,
      { token: mod.token, body: { reason: 'spam no chat', confirm: true, hours: 2 } });
    assert.equal(muted.status, 200);
    assert.equal(muted.json.muted, true);
    const unmuted = await req(ctx.base, 'POST',
      `/api/admin/gm/players/${cheater.user.id}/unmute`,
      { token: mod.token, body: { reason: 'aprendeu', confirm: true } });
    assert.equal(unmuted.json.muted, false);

    const banned = await req(ctx.base, 'POST',
      `/api/admin/gm/players/${cheater.user.id}/ban`, {
        token: mod.token,
        body: { reason: 'burla de moeda', confirm: true, duration_days: 7 },
      });
    assert.equal(banned.status, 200, JSON.stringify(banned.json));
    assert.equal(banned.json.user.status, 'banned');
    // Sessão existente cai e login novo é recusado.
    assert.equal((await req(ctx.base, 'GET', '/api/me',
      { token: cheater.token })).status, 401);
    const relogin = await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'batoteiro', password: 'senha-segura-123' },
    });
    assert.equal(relogin.status, 403);
    assert.equal(relogin.json.error.code, 'account_banned');

    // Busca/detalhe mostram estado + histórico GM.
    const search = await req(ctx.base, 'GET',
      '/api/admin/gm/players?search=batoteiro', { token: mod.token });
    assert.equal(search.json.players[0].banned, true);
    const detail = await req(ctx.base, 'GET',
      `/api/admin/gm/players/${cheater.user.id}`, { token: mod.token });
    assert.ok(detail.json.player.history.some((h) => h.action === 'admin.ban'));
    assert.ok(detail.json.player.bans[0].reason === 'burla de moeda');

    const unbanned = await req(ctx.base, 'POST',
      `/api/admin/gm/players/${cheater.user.id}/unban`,
      { token: mod.token, body: { reason: 'recurso aceite', confirm: true } });
    assert.equal(unbanned.json.user.status, 'active');
    assert.equal((await req(ctx.base, 'POST', '/api/auth/login', {
      body: { username: 'batoteiro', password: 'senha-segura-123' },
    })).status, 200);
  } finally { await ctx.close(); }
});

test('recompensas GM idempotentes com limites por papel + auditoria hash-chain', async () => {
  const ctx = await startApp();
  try {
    const owner = await bootstrapLogin(ctx.base);
    const sup = await createAdmin(ctx.base, owner, 'sup_rew', 'suporte');
    const ana = await player(ctx.base, 'rewana', 'Ana Recompensa');

    const body = {
      character_id: ana.character.id, currency: 'prismas', amount: 250,
      reason: 'compensação de bug', confirm: true,
      idempotency_key: 'gm-reward-ana-0001',
    };
    const first = await req(ctx.base, 'POST', '/api/admin/gm/rewards',
      { token: owner, body });
    assert.equal(first.status, 201, JSON.stringify(first.json));
    assert.equal(first.json.balance, 250);
    const again = await req(ctx.base, 'POST', '/api/admin/gm/rewards',
      { token: owner, body });
    assert.equal(again.status, 200);
    assert.equal(again.json.duplicate, true);
    assert.equal(await balance(ctx.base, ana), 250, 'sem duplicação');

    // Item direto + idempotência.
    const itemBody = {
      character_id: ana.character.id, item_id: 'pocao', quantity: 3,
      reason: 'compensação', confirm: true, idempotency_key: 'gm-reward-item-01',
    };
    assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/rewards',
      { token: owner, body: itemBody })).status, 201);
    assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/rewards',
      { token: owner, body: itemBody })).json.duplicate, true);
    const inv = await req(ctx.base, 'GET',
      `/api/characters/${ana.character.id}/inventory`, { token: ana.token });
    assert.deepEqual(inv.json.items.map((i) => [i.item_id, i.quantity]),
      [['pocao', 3]]);

    // Limite do suporte (500 Prismas) e do owner (10000).
    assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/rewards', {
      token: sup.token,
      body: { ...body, amount: 501, idempotency_key: 'gm-reward-sup-001' },
    })).status, 422);
    assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/rewards', {
      token: owner,
      body: { ...body, amount: 10001, idempotency_key: 'gm-reward-big-001' },
    })).status, 422);
    assert.equal(await balance(ctx.base, ana), 250);

    // Auditoria: cadeia íntegra; adulterar uma linha quebra a verificação.
    const audit = await req(ctx.base, 'GET', '/api/admin/gm/audit?limit=100',
      { token: owner });
    assert.ok(audit.json.events.some((e) => e.action === 'gm.reward_grant'
      && e.reason === 'compensação de bug' && e.actor_role === 'owner'));
    const verify = await req(ctx.base, 'GET', '/api/admin/gm/audit/verify',
      { token: owner });
    assert.equal(verify.json.valid, true, JSON.stringify(verify.json));
    assert.ok(verify.json.checked >= 3);
    ctx.app.db.prepare(
      "UPDATE gm_audit_log SET reason = 'adulterado' WHERE seq = 2").run();
    const broken = await req(ctx.base, 'GET', '/api/admin/gm/audit/verify',
      { token: owner });
    assert.equal(broken.json.valid, false);
    assert.equal(broken.json.broken_at_seq, 2);
    // Sem endpoint de apagar/alterar auditoria.
    assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/audit/delete',
      { token: owner, body: {} })).status, 404);
  } finally { await ctx.close(); }
});

test('tickets + anúncios: jogador abre, GM responde, jogador vê; anti-spam', async () => {
  const ctx = await startApp();
  try {
    const owner = await bootstrapLogin(ctx.base);
    const sup = await createAdmin(ctx.base, owner, 'sup_ticket', 'suporte');
    const ana = await player(ctx.base, 'ticketana', 'Ana Ticket');

    const created = await req(ctx.base, 'POST', '/api/support/tickets', {
      token: ana.token,
      body: {
        character_id: ana.character.id, category: 'bug',
        subject: 'Preso na caverna', body: 'Fiquei preso num cristal, ajuda.',
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const ticketId = created.json.ticket.id;
    assert.equal(created.json.ticket.status, 'open');
    // Link no ticket: recusado. Categoria inválida: recusada.
    assert.equal((await req(ctx.base, 'POST', '/api/support/tickets', {
      token: ana.token,
      body: { category: 'bug', subject: 'x', body: 'vê https://exemplo.com' },
    })).status, 422);
    assert.equal((await req(ctx.base, 'POST', '/api/support/tickets', {
      token: ana.token,
      body: { category: 'pix', subject: 'x', body: 'y' },
    })).status, 400);

    const list = await req(ctx.base, 'GET', '/api/admin/gm/tickets?status=open',
      { token: sup.token });
    assert.equal(list.json.tickets.length, 1);
    const reply = await req(ctx.base, 'POST',
      `/api/admin/gm/tickets/${ticketId}/reply`,
      { token: sup.token, body: { body: 'Já te tirámos daí. Testa de novo!' } });
    assert.equal(reply.status, 201);
    assert.equal(reply.json.ticket.status, 'answered');

    const mine = await req(ctx.base, 'GET', `/api/support/tickets/${ticketId}`,
      { token: ana.token });
    assert.equal(mine.json.ticket.messages.length, 2);
    assert.match(mine.json.ticket.messages[1].body, /tirámos/);
    // Outro jogador não vê o ticket.
    const bia = await player(ctx.base, 'ticketbia', 'Bia Ticket');
    assert.equal((await req(ctx.base, 'GET', `/api/support/tickets/${ticketId}`,
      { token: bia.token })).status, 404);

    const closed = await req(ctx.base, 'POST',
      `/api/admin/gm/tickets/${ticketId}/close`,
      { token: sup.token, body: { reason: 'resolvido', confirm: true } });
    assert.equal(closed.json.ticket.status, 'closed');

    // Anti-spam: máximo 3 abertos.
    for (let i = 0; i < 3; i += 1) {
      assert.equal((await req(ctx.base, 'POST', '/api/support/tickets', {
        token: ana.token,
        body: { category: 'outro', subject: `Assunto ${i}`, body: 'texto' },
      })).status, 201);
    }
    assert.equal((await req(ctx.base, 'POST', '/api/support/tickets', {
      token: ana.token,
      body: { category: 'outro', subject: 'Quarto', body: 'texto' },
    })).status, 429);

    // Anúncio in-game: criar, público/status, desligar.
    const ann = await req(ctx.base, 'POST', '/api/admin/gm/announcements', {
      token: owner,
      body: {
        title: 'Manutenção domingo', body: 'Galático em manutenção às 10h.',
        reason: 'aviso à comunidade', confirm: true,
      },
    });
    assert.equal(ann.status, 201, JSON.stringify(ann.json));
    assert.equal(ann.json.announcement.active_now, true);
    const pub = await req(ctx.base, 'GET', '/api/announcements');
    assert.equal(pub.json.announcements[0].title, 'Manutenção domingo');
    const st = await req(ctx.base, 'GET', '/api/status');
    assert.equal(st.json.announcements[0].title, 'Manutenção domingo');
    const off = await req(ctx.base, 'POST',
      `/api/admin/gm/announcements/${ann.json.announcement.id}/toggle`,
      { token: owner, body: { enabled: false, reason: 'já passou', confirm: true } });
    assert.equal(off.json.announcement.active_now, false);
    assert.deepEqual((await req(ctx.base, 'GET', '/api/announcements'))
      .json.announcements, []);
    // Anúncio com link: recusado.
    assert.equal((await req(ctx.base, 'POST', '/api/admin/gm/announcements', {
      token: owner,
      body: {
        title: 'Promo', body: 'vai a www.exemplo.com',
        reason: 'teste', confirm: true,
      },
    })).status, 422);
  } finally { await ctx.close(); }
});

test('supremos/leilão/market/entitlements GM: escrow devolvido, sem duplicar', async () => {
  const ctx = await startApp();
  try {
    const owner = await bootstrapLogin(ctx.base);
    const seller = await player(ctx.base, 'gmseller', 'Vendedor Gm');
    const buyer = await player(ctx.base, 'gmbuyer', 'Comprador Gm');
    // Financia comprador via recompensa GM direta (virtual).
    await req(ctx.base, 'POST', '/api/admin/gm/rewards', {
      token: owner,
      body: {
        character_id: buyer.character.id, currency: 'prismas', amount: 5000,
        reason: 'teste leilão', confirm: true, idempotency_key: 'gm-fund-buyer-01',
      },
    });
    const claim = await req(ctx.base, 'POST', '/api/supremes/claim', {
      token: seller.token,
      body: {
        character_id: seller.character.id,
        instance_key: 'gm-supreme-claim-1',
        variant_key: 'aurorion:lendario:sss:shiny',
      },
    });
    assert.equal(claim.status, 201, JSON.stringify(claim.json));
    const supremeId = claim.json.supreme.id;

    const auction = await req(ctx.base, 'POST', '/api/auctions', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'supreme',
        supreme_instance_id: supremeId, starting_price: 1000,
        idempotency_key: 'gm-auction-0001',
      },
    });
    assert.equal(auction.status, 201, JSON.stringify(auction.json));
    const bid = await req(ctx.base, 'POST',
      `/api/auctions/${auction.json.auction.id}/bid`, {
        token: buyer.token,
        body: {
          character_id: buyer.character.id, amount: 1500,
          idempotency_key: 'gm-bid-0001',
        },
      });
    assert.equal(bid.status, 201, JSON.stringify(bid.json));
    assert.equal(await balance(ctx.base, buyer), 3500, 'escrow saiu');

    // Revogar listado: bloqueado. Cancelar leilão: escrow volta, ativo volta.
    assert.equal((await req(ctx.base, 'POST',
      `/api/admin/gm/supremes/${supremeId}/revoke`,
      { token: owner, body: { reason: 'fraude', confirm: true } })).status, 409);
    const cancelled = await req(ctx.base, 'POST',
      `/api/admin/gm/auctions/${auction.json.auction.id}/cancel`,
      { token: owner, body: { reason: 'listagem fraudulenta', confirm: true } });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
    assert.equal(cancelled.json.escrow_refunded, 1500);
    assert.equal(await balance(ctx.base, buyer), 5000, 'escrow devolvido sem duplicar');
    // Cancelar outra vez: 409, nada duplica.
    assert.equal((await req(ctx.base, 'POST',
      `/api/admin/gm/auctions/${auction.json.auction.id}/cancel`,
      { token: owner, body: { reason: 'outra vez', confirm: true } })).status, 409);
    assert.equal(await balance(ctx.base, buyer), 5000);

    // Revogar -> jogador não transfere nem leiloa; restaurar -> transfere GM.
    const revoked = await req(ctx.base, 'POST',
      `/api/admin/gm/supremes/${supremeId}/revoke`,
      { token: owner, body: { reason: 'exemplar obtido por burla', confirm: true } });
    assert.equal(revoked.json.gm_state, 'revoked');
    assert.equal((await req(ctx.base, 'POST', '/api/supremes/transfer', {
      token: seller.token,
      body: {
        supreme_instance_id: supremeId, to_character_id: buyer.character.id,
      },
    })).status, 409);
    await req(ctx.base, 'POST', `/api/admin/gm/supremes/${supremeId}/restore`,
      { token: owner, body: { reason: 'recurso aceite', confirm: true } });
    const transferred = await req(ctx.base, 'POST',
      `/api/admin/gm/supremes/${supremeId}/transfer`, {
        token: owner,
        body: {
          to_character_id: buyer.character.id,
          reason: 'correção de posse', confirm: true,
        },
      });
    assert.equal(transferred.status, 200, JSON.stringify(transferred.json));
    const supremes = await req(ctx.base, 'GET', '/api/admin/gm/supremes',
      { token: owner });
    assert.equal(supremes.json.supremes[0].owner_username, 'gmbuyer');
    assert.equal(supremes.json.supremes[0].serial_label, '#01/10');

    // Market item: cancelar GM devolve inventário.
    await req(ctx.base, 'POST', '/api/admin/gm/rewards', {
      token: owner,
      body: {
        character_id: seller.character.id, item_id: 'pocao', quantity: 4,
        reason: 'teste market', confirm: true, idempotency_key: 'gm-item-seller-1',
      },
    });
    const listing = await req(ctx.base, 'POST', '/api/market/listings', {
      token: seller.token,
      body: {
        character_id: seller.character.id, asset_type: 'item',
        item_id: 'pocao', quantity: 3, price: 300,
      },
    });
    assert.equal(listing.status, 201);
    assert.equal((await req(ctx.base, 'POST',
      `/api/admin/gm/market/${listing.json.listing.id}/cancel`,
      { token: owner, body: { reason: 'preço fraudulento', confirm: true } })).status, 200);
    const inv = await req(ctx.base, 'GET',
      `/api/characters/${seller.character.id}/inventory`, { token: seller.token });
    assert.deepEqual(inv.json.items.map((i) => [i.item_id, i.quantity]),
      [['pocao', 4]]);

    // VIP/Fundador: conceder (teste) e revogar com auditoria.
    const grant = await req(ctx.base, 'POST', '/api/admin/entitlements/grant', {
      token: owner,
      body: {
        user_id: seller.user.id, product_id: 'vip_30', source: 'admin',
        reason: 'teste GM', idempotency_key: 'gm-vip-seller-001',
      },
    });
    assert.equal(grant.status, 201, JSON.stringify(grant.json));
    assert.equal(grant.json.vip.status, 'active');
    const revoke = await req(ctx.base, 'POST',
      '/api/admin/gm/entitlements/revoke', {
        token: owner,
        body: {
          user_id: seller.user.id, kind: 'vip',
          reason: 'fim do teste', confirm: true,
        },
      });
    assert.equal(revoke.json.vip.status, 'revoked');
    assert.equal(revoke.json.payments_enabled, false);
  } finally { await ctx.close(); }
});

test('RGPD 0.33: export inclui tickets/moderação; apagar remove tickets', async () => {
  const ctx = await startApp();
  try {
    const owner = await bootstrapLogin(ctx.base);
    const ana = await player(ctx.base, 'rgpdgm', 'Ana Rgpd Gm');
    await req(ctx.base, 'POST', '/api/support/tickets', {
      token: ana.token,
      body: { category: 'conta', subject: 'Dúvida', body: 'Como mudo a senha?' },
    });
    await req(ctx.base, 'POST', `/api/admin/gm/players/${ana.user.id}/flag`, {
      token: owner,
      body: {
        reason: 'revisão', confirm: true, flag_type: 'revisao', severity: 'low',
      },
    });
    const exp = await req(ctx.base, 'GET', '/api/me/data-export', { token: ana.token });
    assert.equal(exp.status, 200);
    assert.equal(exp.json.support_tickets.length, 1);
    assert.equal(exp.json.support_tickets[0].messages.length, 1);
    assert.ok(exp.json.moderation_history.some((h) => h.action === 'admin.flag'));
    assert.match(exp.json.nota_auditoria, /pseudonimizada/);

    const del = await req(ctx.base, 'POST', '/api/me/delete-account', {
      token: ana.token,
      body: { confirm: 'APAGAR', password: 'senha-segura-123' },
    });
    assert.equal(del.status, 200, JSON.stringify(del.json));
    const ticketsLeft = ctx.app.db.prepare(
      'SELECT COUNT(*) AS n FROM support_tickets').get().n;
    assert.equal(ticketsLeft, 0, 'tickets apagados');
    const auditLeft = ctx.app.db.prepare(
      'SELECT COUNT(*) AS n FROM gm_audit_log').get().n;
    assert.ok(auditLeft > 0, 'auditoria pseudonimizada retida');
    const verify = await req(ctx.base, 'GET', '/api/admin/gm/audit/verify',
      { token: owner });
    assert.equal(verify.json.valid, true);
  } finally { await ctx.close(); }
});

test('VIP teste 1 dia uma vez por conta; Fundador sem grátis (19:46 WET)', async () => {
  const ctx = await startApp();
  try {
    const a = await player(ctx.base, 'trialuser', 'Trial Um');
    const b = await player(ctx.base, 'trialuser2', 'Trial Dois');
    const cat = await req(ctx.base, 'GET', '/api/entitlements/products');
    assert.equal(cat.json.vip_trial.duration_days, 1);
    assert.equal(cat.json.vip_trial.once_per_account, true);
    assert.equal(cat.json.founder_trial_days, 0);
    assert.equal(cat.json.payments_enabled, false);
    const t1 = await req(ctx.base, 'POST', '/api/entitlements/vip-trial',
      { token: a.token, body: {} });
    assert.equal(t1.status, 201);
    assert.equal(t1.json.vip.product_id, 'vip_trial_1');
    assert.equal(t1.json.vip_trial.used, true);
    assert.equal(t1.json.vip_trial.available, false);
    const secs = Math.round((Date.parse(t1.json.expires_at) - Date.now()) / 1000);
    assert.ok(secs > 86000 && secs <= 86400, `trial ~1 dia: ${secs}`);
    // Segunda tentativa (mesma conta) recusada — anti-abuso.
    const t2 = await req(ctx.base, 'POST', '/api/entitlements/vip-trial',
      { token: a.token, body: {} });
    assert.equal(t2.status, 409);
    assert.equal(t2.json.error.code, 'vip_trial_already_used');
    // Outra conta tem o seu teste único.
    const t3 = await req(ctx.base, 'POST', '/api/entitlements/vip-trial',
      { token: b.token, body: {} });
    assert.equal(t3.status, 201);
    // Sem autenticação não há teste; Fundador continua sem caminho grátis
    // (só admin interno/checkout futuro; checkout 501).
    const anon = await req(ctx.base, 'POST', '/api/entitlements/vip-trial',
      { body: {} });
    assert.equal(anon.status, 401);
    const checkout = await req(ctx.base, 'POST', '/api/payments/checkout',
      { token: a.token, body: { product_id: 'founder_pack' } });
    assert.equal(checkout.status, 501);
  } finally { await ctx.close(); }
});
