'use strict';

/**
 * GM / Concierge 0.33.0 — RBAC, limites e categorias de suporte.
 *
 * Dinheiro real continua DESLIGADO (payments_disabled): este módulo só
 * governa administração do jogo e moeda VIRTUAL (Prismas/moedas/itens).
 * Nenhum segredo vive aqui; senhas de admin são scrypt (security.js) e
 * sessões admin guardam só o hash do token (db.js: admin_sessions).
 * O ADMIN_TOKEN do ambiente continua como bootstrap "owner" para o Renan
 * criar os primeiros utilizadores admin — nunca vai para o cliente/repo.
 */

const ROLES = Object.freeze(['owner', 'gm', 'moderador', 'suporte', 'leitura']);

const ROLE_LABELS = Object.freeze({
  owner: 'Owner (Renan)',
  gm: 'GM',
  moderador: 'Moderador',
  suporte: 'Suporte',
  leitura: 'Leitura (só ver)',
});

// Permissão -> papéis que a têm. Tudo o que não estiver aqui é negado.
const PERMISSIONS = Object.freeze({
  'dashboard.read': ['owner', 'gm', 'moderador', 'suporte', 'leitura'],
  'players.read': ['owner', 'gm', 'moderador', 'suporte', 'leitura'],
  'players.moderate': ['owner', 'gm', 'moderador'], // ban/mute/flag/chat
  'flags.resolve': ['owner', 'gm', 'moderador'],
  'rewards.grant': ['owner', 'gm', 'suporte'],
  'supremes.read': ['owner', 'gm', 'moderador', 'suporte', 'leitura'],
  'supremes.manage': ['owner', 'gm'], // revogar/transferir: permissão alta
  'market.read': ['owner', 'gm', 'moderador', 'suporte', 'leitura'],
  'market.cancel': ['owner', 'gm', 'moderador'],
  'entitlements.read': ['owner', 'gm', 'moderador', 'suporte', 'leitura'],
  'entitlements.manage': ['owner', 'gm'],
  'announcements.read': ['owner', 'gm', 'moderador', 'suporte', 'leitura'],
  'announcements.manage': ['owner', 'gm'],
  'tickets.read': ['owner', 'gm', 'suporte'],
  'tickets.reply': ['owner', 'gm', 'suporte'],
  'audit.read': ['owner', 'gm', 'leitura'],
  'admins.manage': ['owner'],
  'metrics.read': ['owner', 'gm', 'leitura'],
  // 0.34.0 ledger/recompensas: leitura ampla, escrita só owner/gm.
  'ledger.read': ['owner', 'gm', 'moderador', 'suporte', 'leitura'],
  'ledger.reconcile': ['owner', 'gm'],
  'ledger.export': ['owner', 'gm', 'leitura'],
  'refunds.manage': ['owner', 'gm'],
  // 0.35.0 pagamentos desenhados (sandbox/mock): leitura financeira
  // restrita; gerir reversões/fecho só owner/gm; export auditado.
  'payments.read': ['owner', 'gm', 'leitura'],
  'payments.manage': ['owner', 'gm'],
  'payments.export': ['owner', 'gm', 'leitura'],
});

function permissionsFor(role) {
  return Object.keys(PERMISSIONS).filter((perm) => PERMISSIONS[perm].includes(role));
}

function hasPermission(role, permission) {
  if (!permission) return ROLES.includes(role);
  const allowed = PERMISSIONS[permission];
  return Boolean(allowed && allowed.includes(role));
}

// Tetos por concessão GM direta a personagem (moeda virtual apenas).
// Acima disto: recusado, mesmo para owner — anti-erro/anti-fraude.
const REWARD_LIMITS = Object.freeze({
  owner: { prismas: 10000, moedas: 100000, item_quantity: 100 },
  gm: { prismas: 5000, moedas: 50000, item_quantity: 100 },
  suporte: { prismas: 500, moedas: 5000, item_quantity: 10 },
  moderador: { prismas: 0, moedas: 0, item_quantity: 0 },
  leitura: { prismas: 0, moedas: 0, item_quantity: 0 },
});

// Recompensa pendente legada (claim pelo jogador): teto por papel também.
const PENDING_REWARD_LIMITS = Object.freeze({
  owner: 100000, gm: 50000, suporte: 1000, moderador: 0, leitura: 0,
});

const TICKET_CATEGORIES = Object.freeze([
  'conta', 'bug', 'economia', 'moderacao', 'sugestao', 'outro',
]);

const TICKET_CATEGORY_LABELS = Object.freeze({
  conta: 'Conta / login',
  bug: 'Bug / erro do jogo',
  economia: 'Economia (Prismas, leilão, Market)',
  moderacao: 'Moderação / denúncia',
  sugestao: 'Sugestão',
  outro: 'Outro',
});

const TICKET_LIMITS = Object.freeze({
  maxOpenPerUser: 3,
  maxCreatedPerDay: 5,
  subjectMaxLength: 80,
  bodyMaxLength: 1000,
  messageMaxLength: 1000,
});

const ANNOUNCEMENT_LIMITS = Object.freeze({
  titleMaxLength: 80,
  bodyMaxLength: 280,
  maxWindowDays: 90,
});

// Alertas anti-fraude simples do dashboard (só leitura; nunca punem sozinhos).
const FRAUD_THRESHOLDS = Object.freeze({
  anomalousPrismaBalance: 100000,
  rewardsLast24hCount: 20,
  rewardsLast24hPrismas: 50000,
});

module.exports = {
  ROLES,
  ROLE_LABELS,
  PERMISSIONS,
  permissionsFor,
  hasPermission,
  REWARD_LIMITS,
  PENDING_REWARD_LIMITS,
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_LIMITS,
  ANNOUNCEMENT_LIMITS,
  FRAUD_THRESHOLDS,
};
