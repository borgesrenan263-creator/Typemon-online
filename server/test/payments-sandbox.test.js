'use strict';
// 0.35.0 — Pagamento oficial DESENHADO em sandbox/mock atrás de
// payments_disabled: catálogo BRL, ordens/estados, webhook HMAC
// idempotente/anti-replay, crédito só pós-webhook ligado ao
// ledger, reembolso/chargeback mock, reconciliação/fecho, GM RBAC.
// Nenhum tráfego real, nenhuma conta/chave de provedor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');
const payments = require('../src/payments');
const gm = require('../src/gm');

const ADMIN_TOKEN = 'admin-token-teste-035';
const WEBHOOK_SECRET = 'segredo-webhook-sandbox-teste-035';

async function startApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typemon-035-test-'));
  const app = createApp(loadConfig({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(dir, 'test.db'),
    adminToken: ADMIN_TOKEN,
    paymentsSandboxMockEnabled: true,
    paymentsWebhookSecret: WEBHOOK_SECRET,
    ...overrides,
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

async function req(base, method, urlPath, { token, body, headers } = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}) },
    body: body === undefined ? undefined
      : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* csv/texto */ }
  return { status: res.status, json, text };
}

async function player(base, username, characterName) {
  const reg = await req(base, 'POST', '/api/auth/register', {
    body: { username, email: `${username}@example.com`,
      password: 'senha-segura-123' },
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.json));
  const created = await req(base, 'POST', '/api/characters', {
    token: reg.json.token, body: { name: characterName },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return { user: reg.json.user, token: reg.json.token,
    character: created.json.character };
}

async function ownerToken(base) {
  const res = await req(base, 'POST', '/api/admin/auth/login', {
    body: { admin_token: ADMIN_TOKEN },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json.token;
}

function consent() {
  return { age_18_or_guardian: true,
    terms_version: payments.TERMS_VERSION,
    refund_policy_version: payments.REFUND_POLICY_VERSION,
    privacy_version: payments.PRIVACY_VERSION };
}

let orderSeq = 0;
async function createOrder(base, p, productId, extra = {}) {
  orderSeq += 1;
  const res = await req(base, 'POST', '/api/payments/sandbox/orders', {
    token: p.token,
    body: { product_id: productId, character_id: p.character.id,
      idempotency_key: `ordem-teste-${orderSeq}-${productId}`,
      consent: consent(), ...extra },
  });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return res.json.order;
}

async function checkout(base, p, order) {
  const res = await req(base, 'POST',
    `/api/payments/sandbox/orders/${order.id}/checkout`,
    { token: p.token, body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json;
}

async function webhook(base, event, { secret = WEBHOOK_SECRET,
  timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const rawBody = JSON.stringify(event);
  return req(base, 'POST', '/api/payments/sandbox/webhook', {
    body: rawBody,
    headers: { 'x-typemon-signature':
      payments.signWebhook(rawBody, secret, timestamp) },
  });
}

function paidEvent(order, eventId) {
  return { event_id: eventId, type: 'payment.paid',
    provider_ref: order.provider_ref,
    amount_cents: order.amount_cents, currency: 'BRL' };
}

async function walletPrismas(base, p) {
  const res = await req(base, 'GET',
    `/api/characters/${p.character.id}/wallet`, { token: p.token });
  assert.equal(res.status, 200);
  return res.json.balances.prismas || 0;
}

test('0.35 puro: catálogo BRL, estados, HMAC anti-replay, reconciliação', () => {
  assert.equal(payments.PAYMENTS_ENABLED, false);
  assert.equal(payments.PAYMENTS_DISABLED, true);
  const catalog = payments.publicCatalog();
  assert.equal(catalog.payments_enabled, false);
  assert.ok(catalog.products.every((p) => !p.purchasable));
  assert.equal(payments.getCatalogProduct('vip_7').price_cents, 1000);
  assert.equal(payments.getCatalogProduct('vip_30').price_cents, 3000);
  assert.equal(payments.getCatalogProduct('founder_pack').price_cents, 10000);
  assert.equal(payments.getCatalogProduct('prisma_60').prismas, 60);
  const breakdown = payments.priceBreakdown(10000);
  assert.equal(breakdown.gross_brl, 'R$ 100,00');
  assert.ok(breakdown.estimated_net_cents < breakdown.gross_cents);
  assert.match(breakdown.estimate_note, /planeamento/);
  assert.equal(payments.canTransition('created', 'pending'), true);
  assert.equal(payments.canTransition('pending', 'paid'), true);
  assert.equal(payments.canTransition('paid', 'chargeback'), true);
  assert.equal(payments.canTransition('expired', 'paid'), false);
  assert.equal(payments.canTransition('created', 'paid'), false);
  assert.ok(payments.PROVIDER_DESIGNS.every((p) => p.network === false));
  assert.ok(payments.ACTIVATION_CHECKLIST.length >= 10);
  const now = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify({ event_id: 'evt-puro-1' });
  const header = payments.signWebhook(raw, WEBHOOK_SECRET, now);
  assert.equal(payments.verifyWebhookSignature(
    raw, header, WEBHOOK_SECRET, now).ok, true);
  assert.equal(payments.verifyWebhookSignature(
    raw, header, 'outro-segredo', now).ok, false);
  assert.equal(payments.verifyWebhookSignature(
    raw, header, WEBHOOK_SECRET, now + 3600).code,
  'signature_timestamp_out_of_tolerance');
  const report = payments.reconcileProvider(
    [{ provider_ref: 'mock_a', amount_cents: 1000, status: 'paid' },
      { provider_ref: 'mock_x', amount_cents: 500, status: 'paid' }],
    [{ id: 'o1', provider_ref: 'mock_a', amount_cents: 1000,
      status: 'paid', credited: true }]);
  assert.equal(report.ok, false);
  assert.ok(report.divergences.some(
    (d) => d.type === 'provider_row_without_order'));
  const close = payments.dailyClose([
    { status: 'paid', amount_cents: 1000,
      created_at: '2026-12-27T10:00:00Z', paid_at: '2026-12-27T10:01:00Z' },
    { status: 'refunded', amount_cents: 3000,
      created_at: '2026-12-27T11:00:00Z', paid_at: '2026-12-27T11:01:00Z' },
  ], '2026-12-27');
  assert.equal(close.gross_paid_cents, 4000);
  assert.equal(close.net_cents, 1000);
  assert.equal(gm.hasPermission('leitura', 'payments.read'), true);
  assert.equal(gm.hasPermission('suporte', 'payments.read'), false);
  assert.equal(gm.hasPermission('gm', 'payments.manage'), true);
  assert.equal(gm.hasPermission('leitura', 'payments.manage'), false);
});

test('0.35 flag desligada recusa checkout/ordem/webhook (cliente não liga)', async (t) => {
  const ctx = await startApp({ paymentsSandboxMockEnabled: false });
  t.after(() => ctx.close());
  const catalog = await req(ctx.base, 'GET', '/api/payments/catalog');
  assert.equal(catalog.status, 200);
  assert.equal(catalog.json.payments_enabled, false);
  assert.equal(catalog.json.sandbox_mock_available, false);
  assert.match(catalog.json.note, /em breve/i);
  const ana = await player(ctx.base, 'ana035off', 'Ana Off');
  for (const [method, urlPath, body] of [
    ['POST', '/api/payments/checkout', { payments_enabled: true }],
    ['POST', '/api/payments/webhook', {}],
    ['POST', '/api/payments/sandbox/orders',
      { product_id: 'prisma_10', character_id: ana.character.id,
        idempotency_key: 'ordem-off-1234', consent: consent(),
        payments_enabled: true }],
    ['POST', '/api/payments/sandbox/webhook', {}],
  ]) {
    const res = await req(ctx.base, method, urlPath,
      { token: ana.token, body });
    assert.equal(res.status, 501, `${urlPath} ${JSON.stringify(res.json)}`);
    assert.equal(res.json.error.code, 'payments_disabled');
  }
  const health = await req(ctx.base, 'GET', '/health');
  assert.equal(health.json.version, '0.35.0');
  assert.equal(health.json.payments_enabled, false);
  assert.equal(health.json.payments_design_sandbox_mock, true);
  const status = await req(ctx.base, 'GET', '/api/status');
  assert.equal(status.json.payments_design.payments_disabled, true);
  assert.equal(status.json.payments_design.sandbox_mock_available, false);
});

test('0.35 sandbox: ordem -> checkout -> webhook pago credita Prisma no ledger 1x', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());
  const ana = await player(ctx.base, 'ana035', 'Ana Prisma');
  // Sem consentimento 18+/termos: recusado, nada criado.
  const noConsent = await req(ctx.base, 'POST',
    '/api/payments/sandbox/orders', { token: ana.token, body: {
      product_id: 'prisma_10', character_id: ana.character.id,
      idempotency_key: 'ordem-sem-consentimento' } });
  assert.equal(noConsent.status, 422);
  assert.equal(noConsent.json.error.code, 'consent_required');
  const order = await createOrder(ctx.base, ana, 'prisma_30');
  assert.equal(order.status, 'created');
  assert.equal(order.amount_brl, 'R$ 30,00');
  // Idempotência da ordem: repetir devolve a mesma.
  const dup = await req(ctx.base, 'POST', '/api/payments/sandbox/orders', {
    token: ana.token,
    body: { product_id: 'prisma_30', character_id: ana.character.id,
      idempotency_key: order.id ? `ordem-teste-${orderSeq}-prisma_30` : 'x',
      consent: consent() },
  });
  assert.equal(dup.status, 200);
  assert.equal(dup.json.duplicate, true);
  assert.equal(dup.json.order.id, order.id);
  const co = await checkout(ctx.base, ana, order);
  assert.equal(co.order.status, 'pending');
  assert.match(co.checkout.instructions, /SANDBOX MOCK/);
  assert.equal(co.checkout.checkout_url, null);
  // Antes do webhook: saldo intacto (retorno do checkout não credita).
  assert.equal(await walletPrismas(ctx.base, ana), 0);
  // Assinatura errada e replay antigo: recusados.
  const badSig = await webhook(ctx.base,
    paidEvent(co.order, 'evt-ana-pago-1'), { secret: 'errado' });
  assert.equal(badSig.status, 401);
  const replay = await webhook(ctx.base,
    paidEvent(co.order, 'evt-ana-pago-1'),
    { timestamp: Math.floor(Date.now() / 1000) - 3600 });
  assert.equal(replay.status, 401);
  assert.equal(replay.json.error.code,
    'signature_timestamp_out_of_tolerance');
  // Valor divergente: 422, sem crédito.
  const wrongAmount = await webhook(ctx.base,
    { ...paidEvent(co.order, 'evt-ana-valor'), amount_cents: 999 });
  assert.equal(wrongAmount.status, 422);
  assert.equal(await walletPrismas(ctx.base, ana), 0);
  // Webhook válido credita 30 Prismas uma única vez.
  const paid = await webhook(ctx.base, paidEvent(co.order, 'evt-ana-pago-1'));
  assert.equal(paid.status, 200, JSON.stringify(paid.json));
  assert.equal(paid.json.order_status, 'paid');
  assert.equal(paid.json.credited, true);
  assert.equal(await walletPrismas(ctx.base, ana), 30);
  const again = await webhook(ctx.base, paidEvent(co.order, 'evt-ana-pago-1'));
  assert.equal(again.json.duplicate, true);
  const secondEvent = await webhook(ctx.base,
    paidEvent(co.order, 'evt-ana-pago-2'));
  assert.equal(secondEvent.json.duplicate, true);
  assert.equal(await walletPrismas(ctx.base, ana), 30);
  // Ledger: clearing -> personagem, reconciliação limpa.
  const owner = await ownerToken(ctx.base);
  const ledgerRes = await req(ctx.base, 'GET', '/api/admin/gm/ledger',
    { token: owner });
  assert.equal(ledgerRes.json.reconciliation.ok, true,
    JSON.stringify(ledgerRes.json.reconciliation.divergences));
  assert.ok(ledgerRes.json.reconciliation.accounts.some(
    (a) => a.account === 'sys:payment_clearing' && a.balance === -30));
  // Exportação de dados do jogador inclui ordem/consentimento.
  const exported = await req(ctx.base, 'GET', '/api/me/data-export',
    { token: ana.token });
  assert.equal(exported.json.payment_orders_sandbox_mock.length, 1);
  assert.equal(exported.json.payment_consents.length, 1);
});

test('0.35 sandbox: VIP/Fundador só pós-webhook; expiração/cancelamento sem crédito', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());
  const bia = await player(ctx.base, 'bia035', 'Bia Prisma');
  const vipOrder = await createOrder(ctx.base, bia, 'vip_7');
  const vipCo = await checkout(ctx.base, bia, vipOrder);
  let ent = await req(ctx.base, 'GET', '/api/me/entitlements',
    { token: bia.token });
  assert.equal(ent.json.vip.active, false, 'sem webhook, sem VIP');
  const paid = await webhook(ctx.base,
    paidEvent(vipCo.order, 'evt-bia-vip-1'));
  assert.equal(paid.json.credited, true);
  ent = await req(ctx.base, 'GET', '/api/me/entitlements',
    { token: bia.token });
  assert.equal(ent.json.vip.active, true);
  assert.equal(ent.json.vip.source, 'future_provider');
  // Fundador: serial único; segunda ordem recusada já na criação.
  const founderOrder = await createOrder(ctx.base, bia, 'founder_pack');
  const founderCo = await checkout(ctx.base, bia, founderOrder);
  await webhook(ctx.base, paidEvent(founderCo.order, 'evt-bia-fund-1'));
  ent = await req(ctx.base, 'GET', '/api/me/entitlements',
    { token: bia.token });
  assert.equal(ent.json.founder.active, true);
  assert.equal(ent.json.founder.serial, 1);
  orderSeq += 1;
  const secondFounder = await req(ctx.base, 'POST',
    '/api/payments/sandbox/orders', { token: bia.token, body: {
      product_id: 'founder_pack', character_id: bia.character.id,
      idempotency_key: `ordem-fundador-2-${orderSeq}`,
      consent: consent() } });
  assert.equal(secondFounder.status, 409);
  // Cancelamento e expiração Pix: sem crédito.
  const cancelOrder = await createOrder(ctx.base, bia, 'prisma_10');
  const cancelled = await req(ctx.base, 'POST',
    `/api/payments/sandbox/orders/${cancelOrder.id}/cancel`,
    { token: bia.token, body: {} });
  assert.equal(cancelled.json.order.status, 'cancelled');
  const expireOrder = await createOrder(ctx.base, bia, 'prisma_10');
  const expireCo = await checkout(ctx.base, bia, expireOrder);
  const expired = await webhook(ctx.base, {
    event_id: 'evt-bia-expira-1', type: 'payment.expired',
    provider_ref: expireCo.order.provider_ref,
    amount_cents: expireCo.order.amount_cents, currency: 'BRL' });
  assert.equal(expired.json.order_status, 'expired');
  const latePaid = await webhook(ctx.base,
    paidEvent(expireCo.order, 'evt-bia-tarde-1'));
  assert.equal(latePaid.json.ignored, true);
  assert.equal(await walletPrismas(ctx.base, bia), 0);
});

test('0.35 reembolso/chargeback mock: reversão, saldo insuficiente, suspensão', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());
  const caio = await player(ctx.base, 'caio035', 'Caio Prisma');
  const owner = await ownerToken(ctx.base);
  // Compra mock 60, gasta 50 via delta de loja, chargeback reverte 10
  // e regista falta de 50 sem saldo negativo.
  const order = await createOrder(ctx.base, caio, 'prisma_60');
  const co = await checkout(ctx.base, caio, order);
  await webhook(ctx.base, paidEvent(co.order, 'evt-caio-pago-1'));
  assert.equal(await walletPrismas(ctx.base, caio), 60);
  const spend = await req(ctx.base, 'POST',
    `/api/characters/${caio.character.id}/wallet/delta`,
    { token: caio.token, body: { currency: 'prismas', amount: -50,
      reason: 'shop', idempotency_key: 'caio-gasta-50' } });
  assert.equal(spend.status, 200, JSON.stringify(spend.json));
  const chargeback = await webhook(ctx.base, {
    event_id: 'evt-caio-cb-1', type: 'payment.chargeback',
    provider_ref: co.order.provider_ref,
    amount_cents: co.order.amount_cents, currency: 'BRL' });
  assert.equal(chargeback.json.order_status, 'chargeback');
  assert.equal(await walletPrismas(ctx.base, caio), 0);
  const detail = await req(ctx.base, 'GET',
    `/api/admin/gm/payments/orders/${order.id}`, { token: owner });
  assert.equal(detail.json.reversals[0].prismas_reversed, 10);
  assert.equal(detail.json.reversals[0].prismas_shortfall, 50);
  // VIP comprado e reembolsado pelo GM: benefício suspenso, auditado.
  const vipOrder = await createOrder(ctx.base, caio, 'vip_30');
  const vipCo = await checkout(ctx.base, caio, vipOrder);
  await webhook(ctx.base, paidEvent(vipCo.order, 'evt-caio-vip-1'));
  let ent = await req(ctx.base, 'GET', '/api/me/entitlements',
    { token: caio.token });
  assert.equal(ent.json.vip.active, true);
  const refund = await req(ctx.base, 'POST',
    `/api/admin/gm/payments/orders/${vipOrder.id}/reverse`,
    { token: owner, body: { kind: 'refund',
      reason: 'reembolso mock de teste', confirm: true } });
  assert.equal(refund.status, 200, JSON.stringify(refund.json));
  assert.equal(refund.json.order.status, 'refunded');
  assert.equal(refund.json.reversal.benefits_suspended, 1);
  ent = await req(ctx.base, 'GET', '/api/me/entitlements',
    { token: caio.token });
  assert.equal(ent.json.vip.active, false);
  // Decisão repetida: ordem já não está paga.
  const again = await req(ctx.base, 'POST',
    `/api/admin/gm/payments/orders/${vipOrder.id}/reverse`,
    { token: owner, body: { kind: 'refund',
      reason: 'repetir', confirm: true } });
  assert.equal(again.status, 409);
  const audit = await req(ctx.base, 'GET',
    '/api/admin/gm/audit?limit=50', { token: owner });
  assert.ok(audit.json.events.some(
    (e) => e.action === 'gm.payment_refund_mock'));
});

test('0.35 GM pagamentos: RBAC, reconciliação mock, fecho, export BRL', async (t) => {
  const ctx = await startApp();
  t.after(() => ctx.close());
  const duda = await player(ctx.base, 'duda035', 'Duda Prisma');
  const owner = await ownerToken(ctx.base);
  const order = await createOrder(ctx.base, duda, 'prisma_10');
  const co = await checkout(ctx.base, duda, order);
  await webhook(ctx.base, paidEvent(co.order, 'evt-duda-pago-1'));
  // Jogador não é GM; suporte não lê pagamentos.
  const asPlayer = await req(ctx.base, 'GET', '/api/admin/gm/payments',
    { token: duda.token });
  assert.ok([401, 403].includes(asPlayer.status));
  const createAdmin = await req(ctx.base, 'POST', '/api/admin/gm/admins', {
    token: owner,
    body: { username: 'suporte035', password: 'senha-admin-1234',
      role: 'suporte', reason: 'teste RBAC', confirm: true },
  });
  assert.equal(createAdmin.status, 201, JSON.stringify(createAdmin.json));
  const supportLogin = await req(ctx.base, 'POST',
    '/api/admin/auth/login',
    { body: { username: 'suporte035', password: 'senha-admin-1234' } });
  const asSupport = await req(ctx.base, 'GET', '/api/admin/gm/payments',
    { token: supportLogin.json.token });
  assert.equal(asSupport.status, 403);
  // Painel GM: contagens, checklist, alertas honestos.
  const panel = await req(ctx.base, 'GET', '/api/admin/gm/payments',
    { token: owner });
  assert.equal(panel.status, 200);
  assert.equal(panel.json.payments_enabled, false);
  assert.equal(panel.json.counts.paid.count, 1);
  assert.ok(panel.json.activation_checklist.length >= 10);
  assert.ok(panel.json.orders[0].username === 'duda035');
  // Reconciliação com ficheiro mock: limpa e com divergência.
  const clean = await req(ctx.base, 'POST',
    '/api/admin/gm/payments/reconciliation', { token: owner, body: {
      provider_rows: [{ provider_ref: co.order.provider_ref,
        amount_cents: 1000, status: 'paid' }] } });
  assert.equal(clean.json.reconciliation.ok, true,
    JSON.stringify(clean.json.reconciliation));
  const dirty = await req(ctx.base, 'POST',
    '/api/admin/gm/payments/reconciliation', { token: owner, body: {
      provider_rows: [{ provider_ref: 'mock_desconhecido',
        amount_cents: 777, status: 'paid' }] } });
  assert.equal(dirty.json.reconciliation.ok, false);
  assert.ok(dirty.json.reconciliation.divergences.length >= 2);
  // Fecho diário + exportações auditadas.
  const today = new Date().toISOString().slice(0, 10);
  const close = await req(ctx.base, 'POST',
    '/api/admin/gm/payments/daily-close', { token: owner, body: {
      day_key: today, reason: 'fecho mock de teste', confirm: true } });
  assert.equal(close.status, 200, JSON.stringify(close.json));
  assert.equal(close.json.daily_close.net_cents, 1000);
  const csv = await req(ctx.base, 'GET',
    '/api/admin/gm/payments/export?format=csv', { token: owner });
  assert.match(csv.text, /prisma_10/);
  assert.match(csv.text, /sandbox_mock/);
  const json = await req(ctx.base, 'GET',
    '/api/admin/gm/payments/export?format=json', { token: owner });
  assert.equal(json.json.format, 'typemon-payments-sandbox-mock-v1');
  // Tetos: pendentes e diário.
  await createOrder(ctx.base, duda, 'prisma_60');
  await createOrder(ctx.base, duda, 'prisma_60');
  await createOrder(ctx.base, duda, 'prisma_60');
  orderSeq += 1;
  const fourth = await req(ctx.base, 'POST',
    '/api/payments/sandbox/orders', { token: duda.token, body: {
      product_id: 'prisma_10', character_id: duda.character.id,
      idempotency_key: `ordem-quarta-${orderSeq}`, consent: consent() } });
  assert.equal(fourth.status, 422);
  assert.equal(fourth.json.error.code, 'too_many_pending_orders');
});
