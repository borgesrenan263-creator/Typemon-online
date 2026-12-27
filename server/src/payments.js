'use strict';

/**
 * Pagamento oficial DESENHADO em sandbox/mock (0.35.0).
 *
 * DINHEIRO REAL CONTINUA DESLIGADO. `payments_enabled` é a constante
 * false e `payments_disabled` é true: nenhuma variável de ambiente,
 * pedido do cliente, papel GM ou botão do painel liga checkout real.
 * O que existe aqui é o desenho executável e testável localmente:
 * catálogo BRL, máquina de estados de ordens, adaptador genérico de
 * provedor (exemplos Stripe/Mercado Pago/PagSeguro só como desenho,
 * sem contas, sem chaves, sem chamadas de rede), webhook assinado
 * HMAC com anti-replay/idempotência, crédito só após webhook
 * confirmado ligado ao ledger 0.34, reembolso/chargeback mock,
 * reconciliação provedor↔ledger e fecho diário — tudo em modo
 * `sandbox_mock`, que só corre fora de produção (ver config.js).
 *
 * Ativação real (futura, decisão expressa do Renan) exige, por esta
 * ordem: regularização fiscal em Portugal + enquadramento BR,
 * provedor oficial Pix/cartão BRL contratado, termos/privacidade
 * revistos por advogado, segredos só em env do servidor, testes em
 * sandbox do provedor e só depois código novo que troque a
 * constante. Checklist completo em docs/pagamentos-0.35.md.
 * Nunca Pix pessoal. Nunca cash-out. Sem loot box paga. Sem
 * promessa de ganho: Prisma é moeda virtual sem resgate.
 */

const crypto = require('node:crypto');
const entitlements = require('./entitlements');

// Constantes, não configuração: ligar exige código novo + checklist.
const PAYMENTS_ENABLED = false;
const PAYMENTS_DISABLED = true;
const PAYMENTS_MODE = 'sandbox_mock_disabled';
const CURRENCY = 'BRL';

// Versões dos textos legais desenhados (docs/pagamentos-0.35.md e
// site/termos.html + site/privacidade.html). Consentimento registado
// por ordem guarda a versão aceite; mudar texto = nova versão.
const TERMS_VERSION = 'compra-2026-12-27-v1';
const REFUND_POLICY_VERSION = 'reembolso-2026-12-27-v1';
const PRIVACY_VERSION = 'privacidade-2026-12-27-v1';

// Limites de compra desenhados (anti-fraude/proteção do jogador).
// Valores de desenho para o checkout futuro; em sandbox mock os
// mesmos limites são aplicados e testados.
const PURCHASE_LIMITS = Object.freeze({
  min_age_years: 18, // menor só com responsável legal (desenho)
  daily_cap_cents: 20000, // R$ 200/dia por conta
  monthly_cap_cents: 50000, // R$ 500/mês por conta
  max_pending_orders: 3,
  pix_expiry_minutes: 30, // Pix expira; ordem expirada não credita
  card_expiry_minutes: 60,
  webhook_timestamp_tolerance_seconds: 300,
  no_loot_box: true, // pacotes fixos, conteúdo conhecido antes
  no_cash_out: true, // Prisma nunca volta a dinheiro
  no_earnings_promise: true,
});

/**
 * Estimativas de planeamento (NÃO são taxas reais de nenhum
 * provedor nem aconselhamento fiscal): reserva para taxa de
 * provedor e impostos, para o preço final já nascer com margem.
 * Confirmar valores reais com provedor + contabilista na ativação.
 */
const PLANNING_ESTIMATES = Object.freeze({
  provider_fee_pct: 5, // reserva genérica Pix/cartão
  tax_reserve_pct: 10, // reserva fiscal genérica PT/BR
  note: 'Estimativas de planeamento apenas; taxas e impostos '
    + 'reais dependem do provedor contratado e do enquadramento '
    + 'fiscal confirmado por contabilista antes da ativação.',
});

function priceBreakdown(priceCents) {
  const providerFee = Math.ceil(
    priceCents * PLANNING_ESTIMATES.provider_fee_pct / 100);
  const taxReserve = Math.ceil(
    priceCents * PLANNING_ESTIMATES.tax_reserve_pct / 100);
  return {
    gross_cents: priceCents,
    gross_brl: entitlements.formatPriceBrl(priceCents),
    estimated_provider_fee_cents: providerFee,
    estimated_tax_reserve_cents: taxReserve,
    estimated_net_cents: priceCents - providerFee - taxReserve,
    taxes_included: true, // preço final ao jogador, sem surpresas
    estimate_note: PLANNING_ESTIMATES.note,
  };
}

// Catálogo BRL desenhado: pacotes Prisma fixos (1 Prisma = R$ 1,00
// de referência, sem bónus escondido nem loot box), VIP e Fundador
// nos preços do Renan (R$ 10/7d, R$ 30/30d, R$ 100).
const CATALOG = Object.freeze([
  Object.freeze({ id: 'prisma_10', kind: 'prisma_pack',
    name: 'Pacote 10 Prismas', prismas: 10, price_cents: 1000 }),
  Object.freeze({ id: 'prisma_30', kind: 'prisma_pack',
    name: 'Pacote 30 Prismas', prismas: 30, price_cents: 3000 }),
  Object.freeze({ id: 'prisma_60', kind: 'prisma_pack',
    name: 'Pacote 60 Prismas', prismas: 60, price_cents: 6000 }),
  Object.freeze({ id: 'vip_7', kind: 'vip', name: 'VIP 7 dias',
    duration_days: 7, price_cents: 1000 }),
  Object.freeze({ id: 'vip_30', kind: 'vip', name: 'VIP 30 dias',
    duration_days: 30, price_cents: 3000 }),
  Object.freeze({ id: 'founder_pack', kind: 'founder',
    name: 'Pacote Fundador', permanent: true, price_cents: 10000 }),
].map((p) => Object.freeze({ ...p, currency: CURRENCY })));

const CATALOG_BY_ID = new Map(CATALOG.map((p) => [p.id, p]));

function getCatalogProduct(productId) {
  return CATALOG_BY_ID.get(productId) || null;
}

function publicCatalog({ sandboxMockAvailable = false } = {}) {
  return {
    payments_enabled: PAYMENTS_ENABLED,
    payments_disabled: PAYMENTS_DISABLED,
    mode: PAYMENTS_MODE,
    sandbox_mock_available: Boolean(sandboxMockAvailable),
    currency: CURRENCY,
    note: 'Loja em breve: pagamentos desativados. Nenhum botão '
      + 'cobra dinheiro real; VIP 7 dias por 10 Prismas virtuais '
      + 'e VIP teste de 1 dia (1x por conta) continuam no jogo. '
      + 'Fundador só R$ 100 no checkout oficial futuro, sem '
      + 'teste grátis e sem compra por Prismas.',
    limits: { ...PURCHASE_LIMITS },
    terms: {
      purchase_terms_version: TERMS_VERSION,
      refund_policy_version: REFUND_POLICY_VERSION,
      privacy_version: PRIVACY_VERSION,
      min_age_years: PURCHASE_LIMITS.min_age_years,
      summary: 'Compra futura só para maiores de 18 anos (ou '
        + 'com responsável legal), pacotes fixos sem loot box, '
        + 'Prismas sem resgate em dinheiro e sem promessa de '
        + 'ganho. Textos completos em docs/pagamentos-0.35.md.',
    },
    products: CATALOG.map((p) => ({
      ...p,
      price_brl: entitlements.formatPriceBrl(p.price_cents),
      price_breakdown: priceBreakdown(p.price_cents),
      payments_enabled: PAYMENTS_ENABLED,
      purchasable: false,
      status_label: 'Em breve — pagamentos desativados',
    })),
  };
}

// ---------- máquina de estados da ordem ----------
// criada -> pendente (checkout aberto) -> paga (webhook confirmado
// + crédito) | expirada | cancelada; paga -> reembolsada |
// chargeback. Nenhum outro salto é aceite; crédito só em 'paid'
// vindo de webhook assinado (nunca do cliente nem do retorno do
// checkout).
const ORDER_STATES = Object.freeze([
  'created', 'pending', 'paid', 'expired', 'cancelled',
  'refunded', 'chargeback',
]);

const ORDER_TRANSITIONS = Object.freeze({
  created: Object.freeze(['pending', 'cancelled', 'expired']),
  pending: Object.freeze(['paid', 'expired', 'cancelled']),
  paid: Object.freeze(['refunded', 'chargeback']),
  expired: Object.freeze([]),
  cancelled: Object.freeze([]),
  refunded: Object.freeze([]),
  chargeback: Object.freeze([]),
});

function canTransition(from, to) {
  return Boolean(ORDER_TRANSITIONS[from]
    && ORDER_TRANSITIONS[from].includes(to));
}

// Eventos de webhook desenhados (nomes genéricos do adaptador;
// cada provedor real mapeia os seus nomes para estes).
const WEBHOOK_EVENTS = Object.freeze({
  'payment.paid': 'paid',
  'payment.expired': 'expired',
  'payment.cancelled': 'cancelled',
  'payment.refunded': 'refunded',
  'payment.chargeback': 'chargeback',
});

// ---------- adaptadores de provedor (desenho) ----------
// Interface genérica que qualquer provedor oficial terá de cumprir:
//   createCheckout(order) -> { provider_ref, checkout_url, expires_at }
//   verifyWebhook(rawBody, headers) -> { event_id, type, order_ref,
//     amount_cents, currency }
//   refund(provider_ref, amount_cents, idempotency_key)
//   settlementFile(date) -> linhas p/ reconciliação
// Exemplos abaixo são só desenho de capacidades: nenhuma conta foi
// criada, nenhuma chave existe e nenhum código chama estas APIs.
const PROVIDER_DESIGNS = Object.freeze([
  Object.freeze({ id: 'mock', name: 'Mock local (sandbox)',
    status: 'implemented_local_only', network: false,
    methods: ['pix_mock', 'card_mock'],
    note: 'Único adaptador executável na 0.35; corre só fora de '
      + 'produção, sem rede, e nunca cobra dinheiro.' }),
  Object.freeze({ id: 'stripe', name: 'Stripe (exemplo de desenho)',
    status: 'design_only', network: false,
    methods: ['pix', 'card'],
    note: 'Exemplo: checkout hospedado + webhook assinado. '
      + 'Confirmar disponibilidade Pix/BRL e taxas na ativação.' }),
  Object.freeze({ id: 'mercado_pago',
    name: 'Mercado Pago (exemplo de desenho)',
    status: 'design_only', network: false,
    methods: ['pix', 'card', 'boleto'],
    note: 'Exemplo: Pix nativo BR + webhook. Confirmar conta '
      + 'empresarial, taxas e prazos na ativação.' }),
  Object.freeze({ id: 'pagseguro',
    name: 'PagSeguro (exemplo de desenho)',
    status: 'design_only', network: false,
    methods: ['pix', 'card', 'boleto'],
    note: 'Exemplo: Pix/cartão BR + webhook. Confirmar conta '
      + 'empresarial, taxas e prazos na ativação.' }),
]);

/**
 * Assinatura de webhook desenhada (estilo Stripe): header
 * `t=<unix>,v1=<hmac_sha256_hex>` sobre `${t}.${rawBody}`.
 * Segredo vive só em env do servidor (sandbox local); nunca no
 * cliente, repo ou logs.
 */
function signWebhook(rawBody, secret, timestampSeconds) {
  const t = Math.floor(timestampSeconds);
  const mac = crypto.createHmac('sha256', secret)
    .update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${mac}`;
}

function verifyWebhookSignature(rawBody, header, secret,
  nowSeconds, toleranceSeconds = PURCHASE_LIMITS
    .webhook_timestamp_tolerance_seconds) {
  if (!secret) return { ok: false, code: 'webhook_secret_missing' };
  if (typeof header !== 'string' || !header) {
    return { ok: false, code: 'signature_missing' };
  }
  const parts = {};
  for (const piece of header.split(',')) {
    const idx = piece.indexOf('=');
    if (idx > 0) parts[piece.slice(0, idx).trim()] = piece.slice(idx + 1).trim();
  }
  const t = Number.parseInt(parts.t, 10);
  if (!Number.isFinite(t) || !parts.v1) {
    return { ok: false, code: 'signature_malformed' };
  }
  // Anti-replay: timestamp fora da janela é recusado mesmo com
  // assinatura válida (captura antiga não volta a creditar).
  if (Math.abs(nowSeconds - t) > toleranceSeconds) {
    return { ok: false, code: 'signature_timestamp_out_of_tolerance' };
  }
  const expected = crypto.createHmac('sha256', secret)
    .update(`${t}.${rawBody}`).digest('hex');
  const given = Buffer.from(parts.v1, 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  if (given.length !== wanted.length
    || !crypto.timingSafeEqual(given, wanted)) {
    return { ok: false, code: 'signature_mismatch' };
  }
  return { ok: true, timestamp: t };
}

function payloadHash(rawBody) {
  return crypto.createHash('sha256').update(String(rawBody)).digest('hex');
}

/**
 * Adaptador mock local: cria referência de checkout fictícia e
 * assina eventos de teste. Sem rede, sem Pix real, sem QR de
 * pagamento — a referência é rotulada `mock_` e a instrução diz
 * explicitamente para não pagar nada.
 */
class MockProvider {
  constructor({ webhookSecret = null } = {}) {
    this.id = 'mock';
    this.webhookSecret = webhookSecret;
  }

  createCheckout(order, now = new Date()) {
    const minutes = order.method === 'card_mock'
      ? PURCHASE_LIMITS.card_expiry_minutes
      : PURCHASE_LIMITS.pix_expiry_minutes;
    return {
      provider: 'mock',
      provider_ref: `mock_${order.id}`,
      checkout_url: null, // nunca um URL de pagamento real
      method: order.method || 'pix_mock',
      expires_at: new Date(now.getTime() + minutes * 60000).toISOString(),
      instructions: 'SANDBOX MOCK LOCAL: nenhum Pix/cartão real, '
        + 'nenhum QR para pagar, nenhum dinheiro se move. O '
        + 'crédito de teste só acontece via webhook assinado '
        + 'local (ver docs/pagamentos-0.35.md).',
    };
  }

  signEvent(event, nowSeconds) {
    const rawBody = JSON.stringify(event);
    return {
      raw_body: rawBody,
      signature_header: signWebhook(rawBody, this.webhookSecret, nowSeconds),
    };
  }
}

// ---------- reconciliação provedor <-> ordens/ledger ----------
/**
 * Compara linhas de liquidação do provedor (ficheiro mock rotulado
 * ou, no futuro, settlement real) com as ordens locais. Divergência
 * nunca é escondida: cada uma é nomeada com tipo e valores.
 * providerRows: [{ provider_ref, amount_cents, status }]
 * orders: [{ id, provider_ref, amount_cents, status, credited }]
 */
function reconcileProvider(providerRows, orders) {
  const divergences = [];
  const byRef = new Map();
  for (const order of orders || []) {
    if (order.provider_ref) byRef.set(order.provider_ref, order);
  }
  const seenRefs = new Set();
  let providerPaidCents = 0;
  for (const row of providerRows || []) {
    const ref = row && row.provider_ref;
    if (!ref || seenRefs.has(ref)) {
      divergences.push({ type: 'provider_row_duplicate_or_invalid',
        provider_ref: ref || null });
      continue;
    }
    seenRefs.add(ref);
    const amount = Number(row.amount_cents);
    if (row.status === 'paid') providerPaidCents += amount || 0;
    const order = byRef.get(ref);
    if (!order) {
      divergences.push({ type: 'provider_row_without_order',
        provider_ref: ref, amount_cents: amount,
        provider_status: row.status || null });
      continue;
    }
    if (amount !== Number(order.amount_cents)) {
      divergences.push({ type: 'amount_mismatch', provider_ref: ref,
        order_id: order.id, provider_amount_cents: amount,
        order_amount_cents: Number(order.amount_cents) });
    }
    if (row.status === 'paid' && order.status !== 'paid'
      && order.status !== 'refunded' && order.status !== 'chargeback') {
      divergences.push({ type: 'provider_paid_order_not_paid',
        provider_ref: ref, order_id: order.id,
        order_status: order.status });
    }
    if (row.status === 'paid' && order.status === 'paid'
      && !order.credited) {
      divergences.push({ type: 'paid_not_credited',
        provider_ref: ref, order_id: order.id });
    }
  }
  let ordersPaidCents = 0;
  for (const order of orders || []) {
    if (order.status === 'paid') {
      ordersPaidCents += Number(order.amount_cents) || 0;
      if (order.provider_ref && !seenRefs.has(order.provider_ref)) {
        divergences.push({ type: 'paid_order_missing_in_provider_file',
          provider_ref: order.provider_ref, order_id: order.id,
          amount_cents: Number(order.amount_cents) });
      }
      if (!order.credited) {
        divergences.push({ type: 'paid_not_credited',
          provider_ref: order.provider_ref || null,
          order_id: order.id });
      }
    }
  }
  return {
    ok: divergences.length === 0,
    divergences,
    provider_rows: (providerRows || []).length,
    orders_checked: (orders || []).length,
    provider_paid_cents: providerPaidCents,
    orders_paid_cents: ordersPaidCents,
    diff_cents: providerPaidCents - ordersPaidCents,
    payments_enabled: PAYMENTS_ENABLED,
    note: 'Reconciliação de desenho com dados mock rotulados; '
      + 'nenhum dinheiro real foi liquidado.',
  };
}

/** Fecho diário desenhado: totais BRL por estado/dia (mock). */
function dailyClose(orders, dayKey) {
  const day = (orders || []).filter((o) =>
    String(o.created_at || '').slice(0, 10) === dayKey
    || String(o.paid_at || '').slice(0, 10) === dayKey);
  const byStatus = {};
  for (const status of ORDER_STATES) {
    byStatus[status] = { count: 0, amount_cents: 0 };
  }
  for (const order of day) {
    const bucket = byStatus[order.status]
      || (byStatus[order.status] = { count: 0, amount_cents: 0 });
    bucket.count += 1;
    bucket.amount_cents += Number(order.amount_cents) || 0;
  }
  const grossPaid = byStatus.paid.amount_cents
    + byStatus.refunded.amount_cents + byStatus.chargeback.amount_cents;
  return {
    day: dayKey,
    currency: CURRENCY,
    orders: day.length,
    by_status: byStatus,
    gross_paid_cents: grossPaid,
    refunded_cents: byStatus.refunded.amount_cents,
    chargeback_cents: byStatus.chargeback.amount_cents,
    net_cents: byStatus.paid.amount_cents,
    estimated_provider_fee_cents: Math.ceil(
      grossPaid * PLANNING_ESTIMATES.provider_fee_pct / 100),
    estimated_tax_reserve_cents: Math.ceil(
      grossPaid * PLANNING_ESTIMATES.tax_reserve_pct / 100),
    payments_enabled: PAYMENTS_ENABLED,
    mode: 'sandbox_mock',
    note: 'Fecho diário de desenho com ordens mock; não é '
      + 'contabilidade fiscal real nem substitui o contabilista.',
  };
}

// Checklist de ativação para o Renan (passo a passo; nenhum passo
// foi feito neste sprint). Espelhado no cliente e nos docs.
const ACTIVATION_CHECKLIST = Object.freeze([
  '1. Decisão expressa do Renan para ativar dinheiro real (sem isto, nada liga).',
  '2. Regularização fiscal em Portugal: atividade/empresa, IVA e faturação com contabilista.',
  '3. Enquadramento Brasil: vender em BRL a jogadores BR (impostos, nota, CDC) com advogado/contabilista.',
  '4. Escolher provedor oficial Pix/cartão BRL (Stripe, Mercado Pago, PagSeguro ou outro) e abrir conta empresarial em nome do negócio — nunca Pix pessoal.',
  '5. Rever termos de compra, reembolso, idade 18+ e privacidade (RGPD+LGPD) com advogado; publicar versões finais.',
  '6. Configurar segredos só em env do servidor (chave do provedor + segredo de webhook); nunca no cliente/repo.',
  '7. Testar em sandbox do provedor: ordem, Pix expirado, webhook assinado/idempotente/replay, reembolso e chargeback.',
  '8. Ligar reconciliação diária provedor↔ledger e relatórios fiscais com o contabilista.',
  '9. Ativar por código novo (trocar a constante payments_disabled) com deploy revisto — o cliente sozinho nunca liga.',
  '10. Monitorizar primeiras ordens, alertas GM e suporte; tetos diário/mensal ativos desde o dia 1.',
]);

const TERMS_TEXT_PT = Object.freeze({
  purchase: 'Termos de compra (desenho 0.35, pagamentos '
    + 'desativados): pacotes fixos em R$ com preço final e '
    + 'conteúdo conhecido antes da compra; sem loot box paga; '
    + 'Prismas são moeda virtual do jogo, sem resgate em '
    + 'dinheiro, sem transferência para fora do jogo e sem '
    + 'promessa de ganho; VIP/Fundador são benefícios dentro '
    + 'do jogo. Crédito só após confirmação do provedor '
    + '(webhook), nunca pelo ecrã de retorno. Compra futura '
    + 'só para maiores de 18 anos ou com responsável legal.',
  refund: 'Reembolso (desenho): pedido pelo suporte em até 7 '
    + 'dias da compra quando o benefício não foi consumido, '
    + 'conforme CDC/RGPD aplicável e revisão legal na '
    + 'ativação; reembolso aprovado reverte Prismas/'
    + 'benefícios no ledger e suspende o benefício comprado; '
    + 'chargeback reverte e pode suspender benefícios até '
    + 'regularização, com auditoria GM.',
  privacy: 'Privacidade (desenho RGPD+LGPD): dados de '
    + 'pagamento (cartão/Pix) ficam no provedor oficial, '
    + 'nunca no servidor do jogo; guardamos ordem, produto, '
    + 'valor, estado, consentimentos e auditoria pelo prazo '
    + 'fiscal/legal; sem venda de dados; direitos de acesso, '
    + 'exportação e eliminação pelo suporte/conta.',
  age: 'Idade/KYC (desenho): atestação 18+ ou responsável '
    + 'legal registada por ordem; verificação reforçada '
    + '(KYC) é do provedor oficial quando exigida; o jogo '
    + 'não recolhe documentos de identidade neste desenho.',
});

module.exports = {
  PAYMENTS_ENABLED,
  PAYMENTS_DISABLED,
  PAYMENTS_MODE,
  CURRENCY,
  TERMS_VERSION,
  REFUND_POLICY_VERSION,
  PRIVACY_VERSION,
  PURCHASE_LIMITS,
  PLANNING_ESTIMATES,
  priceBreakdown,
  CATALOG,
  getCatalogProduct,
  publicCatalog,
  ORDER_STATES,
  ORDER_TRANSITIONS,
  canTransition,
  WEBHOOK_EVENTS,
  PROVIDER_DESIGNS,
  signWebhook,
  verifyWebhookSignature,
  payloadHash,
  MockProvider,
  reconcileProvider,
  dailyClose,
  ACTIVATION_CHECKLIST,
  TERMS_TEXT_PT,
};
