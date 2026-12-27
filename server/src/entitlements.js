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
    products: PRODUCTS.map((p) => ({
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
};
