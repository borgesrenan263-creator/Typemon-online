'use strict';

/**
 * Entitlements VIP / Pacote Fundador (0.11.0) — estrutura preparatória.
 *
 * PAGAMENTOS REAIS ESTÃO DESATIVADOS. Não há Pix, checkout, webhook
 * processado, provedor ligado nem qualquer credencial/chave neste módulo.
 * Os preços abaixo são apenas referência de catálogo (BRL, em centavos).
 * Concessões só acontecem por admin/teste/recompensa (ver app.js), nunca
 * por pagamento, até existir regularização + provedor oficial e uma
 * decisão explícita de ativar — o que exigiria código novo, não uma flag.
 *
 * Variáveis futuras (apenas nomes documentados no README; NÃO são lidas
 * por este código e defini-las não ativa nada):
 *   TYPEMON_PAYMENT_PROVIDER, TYPEMON_PAYMENT_PUBLIC_KEY,
 *   TYPEMON_PAYMENT_WEBHOOK_SECRET
 */

// Constante, não configuração: nenhum env/override liga pagamentos.
const PAYMENTS_ENABLED = false;

const PRODUCTS = Object.freeze([
  Object.freeze({
    id: 'vip_7',
    name: 'VIP 7 dias',
    kind: 'vip',
    duration_days: 7,
    permanent: false,
    price_cents: 1000, // R$ 10,00 — só referência; não vendável
    currency: 'BRL',
  }),
  Object.freeze({
    id: 'vip_30',
    name: 'VIP 30 dias',
    kind: 'vip',
    duration_days: 30,
    permanent: false,
    price_cents: 3000, // R$ 30,00 — só referência; não vendável
    currency: 'BRL',
  }),
  Object.freeze({
    id: 'founder_pack',
    name: 'Pacote Fundador',
    kind: 'founder',
    duration_days: null,
    permanent: true,
    price_cents: 10000, // R$ 100,00 — só referência; não vendável
    currency: 'BRL',
  }),
]);

const PRODUCT_BY_ID = new Map(PRODUCTS.map((p) => [p.id, p]));

// Regra Renan 2026-12-27 19:46 WET: VIP teste grátis = 1 dia, uma única
// vez por conta (anti-abuso no backend). Fundador: NENHUM dia grátis —
// só pagando R$ 100 quando o checkout oficial ativar. Códigos internos
// de teste não são benefício público.
const VIP_TRIAL = Object.freeze({
  id: 'vip_trial_1', name: 'VIP teste — 1 dia', kind: 'vip',
  duration_days: 1, permanent: false, price_cents: 0, currency: 'BRL',
  trial: true, once_per_account: true,
});
const FOUNDER_TRIAL_DAYS = 0;

// Regra Renan 2026-12-27 19:54 WET: VIP 7 dias também se compra
// dentro do jogo por 10 Prismas VIRTUAIS ganhos a jogar (o prémio do
// dia 30 do calendário de login é exatamente 10 Prismas). Os pacotes
// R$ continuam referência de checkout futuro desligado; Fundador NÃO
// se compra por Prismas — só pagando R$ 100 no checkout oficial.
const VIP_7_PRISMA_PRICE = 10;

// Origens de concessão aceites hoje. 'future_provider' existe no schema
// para o futuro, mas é recusado nas rotas enquanto pagamentos estiverem
// desativados.
const GRANT_SOURCES = Object.freeze(['admin', 'test_code', 'reward', 'future_provider']);
const ALLOWED_GRANT_SOURCES = Object.freeze(['admin', 'test_code', 'reward']);

function getProduct(productId) {
  return PRODUCT_BY_ID.get(productId) || null;
}

function formatPriceBrl(priceCents) {
  const reais = Math.floor(priceCents / 100);
  const centavos = String(priceCents % 100).padStart(2, '0');
  return `R$ ${reais},${centavos}`;
}

/** Catálogo público: preços de referência, compra impossível. */
function publicCatalog() {
  return {
    payments_enabled: PAYMENTS_ENABLED,
    currency: 'BRL',
    vip_trial: { ...VIP_TRIAL, price_brl: 'R$ 0,00 (teste 1 dia, 1x por conta)',
      payments_enabled: PAYMENTS_ENABLED, purchasable: false },
    founder_trial_days: FOUNDER_TRIAL_DAYS,
    vip_7_prisma_price: VIP_7_PRISMA_PRICE,
    vip_prisma_note: 'VIP 7 dias por 10 Prismas virtuais ganhos no jogo '
      + '(calendário de login dia 30 dá 10). Fundador só R$ 100 no '
      + 'checkout oficial futuro; compra real continua desativada.',
    products: PRODUCTS.map((p) => ({
      trial_days: p.kind === 'founder' ? FOUNDER_TRIAL_DAYS : null,
      ...p,
      price_brl: formatPriceBrl(p.price_cents),
      payments_enabled: PAYMENTS_ENABLED,
      purchasable: false,
    })),
  };
}

module.exports = {
  PAYMENTS_ENABLED,
  PRODUCTS,
  GRANT_SOURCES,
  ALLOWED_GRANT_SOURCES,
  getProduct,
  publicCatalog,
  VIP_TRIAL,
  FOUNDER_TRIAL_DAYS,
  VIP_7_PRISMA_PRICE,
  formatPriceBrl,
};
