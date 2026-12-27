'use strict';

/**
 * Ledger Prisma + recompensas de presença/login/voto (0.34.0).
 *
 * Dinheiro real continua DESLIGADO (payments_disabled): Prismas são
 * moeda VIRTUAL ganha no jogo. A equivalência de referência é a do
 * Renan (2026-12-27 19:54 WET): 10 Prismas compram VIP 7 dias dentro
 * do jogo, o mesmo plano que no checkout futuro custará R$ 10,00
 * (VIP R$ 10/7d, R$ 30/30d, Fundador R$ 100 — só pagando, sem
 * compra por Prismas e sem dias grátis). 1 Prisma = R$ 1,00 é só
 * referência contabilística para relatórios BRL; Prisma NÃO é
 * resgatável em dinheiro, não sai do jogo e não tem valor de troca
 * fora dele. Ativação real exige regularização fiscal em Portugal,
 * provedor oficial Pix/cartão BRL, termos e decisão expressa.
 *
 * Dupla entrada: cada transação tem débitos = créditos por moeda.
 * Contas do sistema (por moeda):
 *  - sys:issuance      emissão (origem de saldos antigos/importação)
 *  - sys:rewards       recompensas (login/presença/voto/GM)
 *  - sys:escrow        escrow leilão/Market/trocas
 *  - sys:treasury_fees tesouraria: taxas 5% + VIP por Prismas
 *  - sys:burn          queima (loja/consumo)
 * Carteira do personagem: char:<character_id> (saldo = créditos −
 * débitos, nunca negativo; espelha wallet_ledger legado).
 */

const PRISMA_BRL_REFERENCE_CENTS = 100; // 1 Prisma = R$ 1,00 (referência)
const VIP_7_PRISMA_PRICE = 10; // Renan 19:54: 10 Prismas = VIP 7 dias
const MARKET_FEE_PERCENT = 5;
const AUCTION_FEE_PERCENT = 5;

const SYSTEM_ACCOUNTS = Object.freeze([
  { key: 'sys:issuance', name: 'Emissão', kind: 'issuance' },
  { key: 'sys:rewards', name: 'Recompensas', kind: 'rewards' },
  { key: 'sys:escrow', name: 'Escrow (leilão/Market/trocas)', kind: 'escrow' },
  { key: 'sys:treasury_fees', name: 'Tesouraria (taxas/VIP Prisma)', kind: 'treasury' },
  { key: 'sys:burn', name: 'Queima (loja/consumo)', kind: 'burn' },
  // 0.35.0 desenho sandbox/mock: emissão de Prismas de ordem paga
  // (webhook mock confirmado) e reversões reembolso/chargeback.
  { key: 'sys:payment_clearing', name: 'Pagamentos sandbox/mock (clearing)', kind: 'payment_clearing' },
]);

function characterAccount(characterId) {
  return `char:${characterId}`;
}

/**
 * Conta do sistema contrapartida de um movimento de carteira.
 * Crédito ao personagem debita a conta de origem; débito do
 * personagem credita a conta de destino. Escrow fecha o ciclo:
 * lance/compra debita personagem→escrow; venda/reembolso debita
 * escrow→personagem; taxa debita escrow→tesouraria.
 */
function counterpartyAccount(reason, amount) {
  const r = String(reason || '');
  if (r.includes('escrow') && amount < 0) return 'sys:escrow';
  if (['auction_buy_now', 'market_buy'].includes(r)) return 'sys:escrow';
  if (['auction_sale', 'market_sale', 'trade_receive',
    'auction_refund', 'trade_refund', 'market_refund'].includes(r)) {
    return 'sys:escrow';
  }
  if (['reward', 'gm_reward', 'login_calendar', 'presence_reward',
    'topidle_vote'].includes(r)) return 'sys:rewards';
  if (r === 'vip_prisma_purchase') return 'sys:treasury_fees';
  if (r === 'refund_case') return 'sys:treasury_fees';
  if (r === 'chargeback_case') return 'sys:treasury_fees';
  if (['payment_mock_credit', 'payment_mock_refund',
    'payment_mock_chargeback'].includes(r)) return 'sys:payment_clearing';
  if (amount > 0) return 'sys:issuance'; // importação/ajuste/gameplay
  return 'sys:burn'; // loja/consumo/débito genérico
}

/** Valida dupla entrada: por moeda, soma débitos = soma créditos > 0. */
function validateBalancedEntries(entries) {
  if (!Array.isArray(entries) || entries.length < 2) {
    throw new Error('ledger: transação precisa de pelo menos 2 lançamentos');
  }
  const totals = new Map();
  for (const entry of entries) {
    const debit = entry.debit || 0;
    const credit = entry.credit || 0;
    if (!entry.account || typeof entry.account !== 'string') {
      throw new Error('ledger: lançamento sem conta');
    }
    if (!Number.isInteger(debit) || !Number.isInteger(credit)
      || debit < 0 || credit < 0 || (debit > 0) === (credit > 0)) {
      throw new Error('ledger: cada lançamento é débito OU crédito inteiro > 0');
    }
    const currency = entry.currency || 'prismas';
    const total = totals.get(currency) || { debit: 0, credit: 0 };
    total.debit += debit;
    total.credit += credit;
    totals.set(currency, total);
  }
  for (const [currency, total] of totals) {
    if (total.debit !== total.credit || total.debit <= 0) {
      throw new Error(
        `ledger: transação desbalanceada em ${currency} `
        + `(débitos ${total.debit} != créditos ${total.credit})`);
    }
  }
  return true;
}

// ---------- recompensas: calendário de login 30 dias ----------
// Regra Renan 19:54 WET: Catchboll + moedas crescentes com o tempo de
// presença/login; ao completar 30 dias de login: 1 Typemon Lendário
// rank S + 10 Prismas (o suficiente para VIP 7 dias por Prismas).
// Sem FOMO punitivo: contam dias de login ACUMULADOS no ciclo (não
// precisam ser consecutivos; falhar um dia nunca reseta nem tira
// prémio). Uma reclamação por dia por conta (relógio do servidor,
// dia America/Sao_Paulo). Ao fechar o dia 30, o ciclo seguinte começa
// no próximo dia de login. Itens são ids do inventário do servidor
// (ball_* = Catchboll; isca/isca_rara do catálogo do Market).
const LOGIN_CALENDAR = Object.freeze([
  // dia, moedas, prismas, itens [item_id, qtd]
  [1, 200, 0, [['ball_comum', 3]]],
  [2, 250, 0, [['ball_comum', 5]]],
  [3, 300, 0, [['ball_comum', 5], ['isca', 1]]],
  [4, 350, 0, [['ball_comum', 8]]],
  [5, 400, 0, [['ball_comum', 8]]],
  [6, 500, 0, [['ball_comum', 10]]],
  [7, 800, 1, [['ball_rara', 2]]],
  [8, 900, 0, [['ball_rara', 2]]],
  [9, 950, 0, [['ball_rara', 3]]],
  [10, 1000, 0, [['ball_rara', 3], ['isca', 1]]],
  [11, 1100, 0, [['ball_rara', 4]]],
  [12, 1200, 0, [['ball_rara', 4]]],
  [13, 1300, 0, [['ball_rara', 5]]],
  [14, 1500, 2, [['ball_epica', 1]]],
  [15, 1600, 0, [['ball_epica', 1], ['ball_rara', 3]]],
  [16, 1700, 0, [['ball_epica', 1]]],
  [17, 1800, 0, [['ball_epica', 2]]],
  [18, 1900, 0, [['ball_epica', 2], ['isca_rara', 1]]],
  [19, 2000, 0, [['ball_epica', 2]]],
  [20, 2200, 0, [['ball_epica', 3]]],
  [21, 2500, 3, [['ball_epica', 3]]],
  [22, 2600, 0, [['ball_epica', 3], ['ball_rara', 5]]],
  [23, 2700, 0, [['ball_epica', 3]]],
  [24, 2800, 0, [['ball_epica', 4]]],
  [25, 3000, 0, [['ball_epica', 4], ['isca_rara', 1]]],
  [26, 3200, 0, [['ball_epica', 4]]],
  [27, 3400, 0, [['ball_epica', 5]]],
  [28, 3600, 0, [['ball_epica', 5], ['ball_rara', 5]]],
  [29, 4000, 0, [['ball_epica', 5]]],
  // Dia 30 (Renan): Lendário rank S + 10 Prismas (= VIP 7 dias).
  [30, 5000, 10, [['ball_epica', 5], ['ball_rara', 5]]],
].map(([day, moedas, prismas, items]) => Object.freeze({
  day, moedas, prismas,
  items: Object.freeze(items.map(([item_id, quantity]) => Object.freeze({ item_id, quantity }))),
  legendary_rank_s: day === 30,
})));

function loginRewardForDay(day) {
  return LOGIN_CALENDAR.find((entry) => entry.day === day) || null;
}

// Espécies lendárias (classe 'lendario' do catálogo oficial) em
// rotação determinística do servidor por ciclo/mês. Sem serial
// Supremo: lendário simples rank S não é Supremo (só SSS shiny de
// classe limitada entra no registo de Supremos) e não consome supply.
const LEGENDARY_ROTATION = Object.freeze(['bonec3', 'glac3', 'magm3', 'sal3', 'toco3']);
const LEGENDARY_REWARD_LEVEL = 50;
const LEGENDARY_REWARD_RANK = 'S';

function legendarySpeciesFor(cycle, date) {
  const monthIndex = date.getUTCFullYear() * 12 + date.getUTCMonth();
  const index = Math.abs(monthIndex + (cycle - 1)) % LEGENDARY_ROTATION.length;
  return LEGENDARY_ROTATION[index];
}

// ---------- recompensas: presença online ativa ----------
// Marcos crescentes por tempo de presença ATIVA no dia (heartbeat com
// interação real; app aberta/AFK não conta — ver app.js). Teto diário
// = último marco (240 min). Uma reclamação por marco/dia/conta.
const PRESENCE_MILESTONES = Object.freeze([
  { minutes: 15, moedas: 300, prismas: 0, items: [{ item_id: 'ball_comum', quantity: 3 }] },
  { minutes: 30, moedas: 500, prismas: 0, items: [{ item_id: 'ball_rara', quantity: 2 }] },
  { minutes: 60, moedas: 800, prismas: 0, items: [{ item_id: 'ball_rara', quantity: 3 }, { item_id: 'isca', quantity: 1 }] },
  { minutes: 120, moedas: 1200, prismas: 1, items: [{ item_id: 'ball_epica', quantity: 2 }] },
  { minutes: 240, moedas: 2000, prismas: 1, items: [{ item_id: 'ball_epica', quantity: 2 }, { item_id: 'isca_rara', quantity: 1 }] },
].map((m) => Object.freeze({
  ...m, items: Object.freeze(m.items.map((i) => Object.freeze(i))),
})));

// Anti-AFK: cada heartbeat credita no máximo este intervalo e exige
// interação declarada + atividade de jogo; heartbeat repetido sem
// interação ou rápido demais credita 0 (relógio é sempre do servidor).
const PRESENCE_HEARTBEAT_MAX_CREDIT_SECONDS = 45;
const PRESENCE_HEARTBEAT_MIN_GAP_SECONDS = 20;
const PRESENCE_DAILY_CAP_MINUTES = 240;

// ---------- recompensas: voto TopIdle ----------
// Renan 19:54: prémio de voto passa a incluir Catchboll além dos
// 5 Prismas + 1 Isca atuais (webhook assinado/idempotente existente).
const TOPIDLE_REWARD_BALL = Object.freeze({ item_id: 'ball_rara', quantity: 2 });

// Limites anti-abuso/erro do ledger (moeda virtual).
const LEDGER_LIMITS = Object.freeze({
  maxSingleTransactionPrismas: 1000000,
  refundCaseMaxPrismas: 100000,
  reportMaxRows: 5000,
});

/** Dia de recompensa no fuso oficial BRL (America/Sao_Paulo). */
function rewardDayKey(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function rewardText(reward) {
  const parts = [];
  if (reward.moedas) parts.push(`${reward.moedas} moedas`);
  if (reward.prismas) parts.push(`${reward.prismas} Prismas`);
  for (const item of reward.items || []) {
    parts.push(`${item.quantity}× ${item.item_id}`);
  }
  if (reward.legendary_rank_s) parts.push('1 Typemon Lendário rank S');
  return parts.join(' + ');
}

module.exports = {
  PRISMA_BRL_REFERENCE_CENTS,
  VIP_7_PRISMA_PRICE,
  MARKET_FEE_PERCENT,
  AUCTION_FEE_PERCENT,
  SYSTEM_ACCOUNTS,
  characterAccount,
  counterpartyAccount,
  validateBalancedEntries,
  LOGIN_CALENDAR,
  loginRewardForDay,
  LEGENDARY_ROTATION,
  LEGENDARY_REWARD_LEVEL,
  LEGENDARY_REWARD_RANK,
  legendarySpeciesFor,
  PRESENCE_MILESTONES,
  PRESENCE_HEARTBEAT_MAX_CREDIT_SECONDS,
  PRESENCE_HEARTBEAT_MIN_GAP_SECONDS,
  PRESENCE_DAILY_CAP_MINUTES,
  TOPIDLE_REWARD_BALL,
  LEDGER_LIMITS,
  rewardDayKey,
  rewardText,
};
