'use strict';

const path = require('node:path');

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Aceita TOKEN_TTL em segundos ("604800") ou com sufixo s/m/h/d ("7d", "12h").
function parseTtlSeconds(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const match = String(value).trim().match(/^(\d+)\s*([smhd])?$/i);
  if (!match) return fallback;
  const amount = Number.parseInt(match[1], 10);
  const unit = (match[2] || 's').toLowerCase();
  const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[unit];
  const seconds = amount * multiplier;
  return seconds > 0 ? seconds : fallback;
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

// ALLOWED_ORIGINS: lista separada por vírgulas ("https://jogo.exemplo,http://localhost:8060").
// '*' (ou ausente) mantém o comportamento aberto: a app móvel não envia Origin
// e a autenticação é por Bearer token, sem cookies — CORS aberto não expõe
// credenciais. Em produção web, definir as origens reais é o mais restrito.
function parseAllowedOrigins(value) {
  if (value === undefined || value === null || String(value).trim() === '') return ['*'];
  const origins = String(value).split(',').map((o) => o.trim()).filter(Boolean);
  return origins.length ? origins : ['*'];
}

/**
 * Configuração por variáveis de ambiente, com overrides para testes.
 * Nenhum segredo tem valor padrão: TYPEMON_ADMIN_TOKEN/ADMIN_TOKEN ausente
 * desativa o admin; DATABASE_URL ausente usa SQLite local (só dev/testes).
 *
 * Produção (NODE_ENV=production, ex.: Render):
 *  - PORT vem do ambiente (Render injeta; default 10000), host 0.0.0.0.
 *  - DATABASE_URL (Postgres persistente) é obrigatório: o filesystem do
 *    Render Free é efémero e SQLite local perderia contas/personagens.
 *    Sem DATABASE_URL o arranque falha com mensagem clara, salvo opt-in
 *    explícito TYPEMON_ALLOW_SQLITE=1 (simulação local; NUNCA no Render).
 *  - TRUST_PROXY ligado por omissão (Render termina HTTPS e envia
 *    x-forwarded-for/proto); desligar só atrás de proxy não confiável.
 */
function loadConfig(overrides = {}) {
  const env = process.env;
  const serverRoot = path.resolve(__dirname, '..');
  const nodeEnv = overrides.nodeEnv || env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const databasePath = overrides.databasePath
    || env.DATABASE_PATH
    || path.join(serverRoot, 'data', 'typemon.db');

  const databaseUrl = overrides.databaseUrl !== undefined
    ? overrides.databaseUrl
    : (env.DATABASE_URL || null);

  const allowSqliteInProduction = overrides.allowSqliteInProduction !== undefined
    ? overrides.allowSqliteInProduction
    : parseBoolean(env.TYPEMON_ALLOW_SQLITE, false);

  if (isProduction && !databaseUrl && !allowSqliteInProduction
    && overrides.databasePath === undefined) {
    throw new Error(
      'DATABASE_URL em falta em produção. Defina DATABASE_URL com um Postgres '
      + 'persistente (ex.: Neon Free) — SQLite local no Render é apagado a cada '
      + 'restart/deploy. Para simulação local apenas: TYPEMON_ALLOW_SQLITE=1.',
    );
  }

  const serverName = overrides.serverName || env.TYPEMON_SERVER_NAME || 'Galático';
  const allowedOrigins = overrides.allowedOrigins !== undefined
    ? parseAllowedOrigins(Array.isArray(overrides.allowedOrigins)
      ? overrides.allowedOrigins.join(',') : overrides.allowedOrigins)
    : parseAllowedOrigins(env.ALLOWED_ORIGINS || env.CORS_ORIGIN);

  return {
    nodeEnv,
    isProduction,
    // Render exige escutar em 0.0.0.0 na PORT injetada; local fica em loopback.
    host: overrides.host || env.HOST || (isProduction ? '0.0.0.0' : '127.0.0.1'),
    port: overrides.port !== undefined
      ? overrides.port
      : parsePositiveInt(env.PORT, isProduction ? 10000 : 8787),
    databaseUrl,
    databasePath: databasePath === ':memory:' ? ':memory:' : path.resolve(databasePath),
    allowSqliteInProduction,
    trustProxy: overrides.trustProxy !== undefined
      ? overrides.trustProxy
      : parseBoolean(env.TRUST_PROXY, isProduction),
    allowedOrigins,
    // Compatibilidade: primeiro valor / '*' (app.js usa allowedOrigins).
    corsOrigin: allowedOrigins.includes('*') ? '*' : allowedOrigins[0],
    tokenTtlSeconds: overrides.tokenTtlSeconds !== undefined
      ? overrides.tokenTtlSeconds
      : parseTtlSeconds(env.TOKEN_TTL_SECONDS || env.TOKEN_TTL, 7 * 24 * 3600),
    adminToken: overrides.adminToken !== undefined
      ? overrides.adminToken
      : (env.TYPEMON_ADMIN_TOKEN || env.ADMIN_TOKEN || null),
    // 0.33.0 GM: sessão admin separada, curta (8h por omissão).
    adminSessionTtlSeconds: overrides.adminSessionTtlSeconds !== undefined
      ? overrides.adminSessionTtlSeconds
      : parseTtlSeconds(env.TYPEMON_ADMIN_SESSION_TTL, 8 * 3600),
    bodyLimitBytes: overrides.bodyLimitBytes !== undefined
      ? overrides.bodyLimitBytes
      : parsePositiveInt(env.BODY_LIMIT_BYTES, 256 * 1024),
    // Limites básicos anti-abuso (por IP, janela deslizante).
    rateLimits: {
      login: { max: 30, windowMs: 15 * 60 * 1000 },
      adminLogin: { max: 10, windowMs: 15 * 60 * 1000 },
      register: { max: 20, windowMs: 60 * 60 * 1000 },
      ...(overrides.rateLimits || {}),
    },
    // Tetos anti-burla para deltas vindos do cliente.
    limits: {
      maxInventoryDelta: 10000,
      maxWalletDelta: 100000,
      maxCharactersPerUser: 6,
      // Leilão 0.9.0 (só Prismas virtuais; sem dinheiro real).
      auctionFeePercent: 5,
      maxAuctionPrice: 10000000,
      maxAuctionQuantity: 10000,
      defaultAuctionDurationHours: 48,
      maxAuctionDurationHours: 24 * 30,
      // 0.21.0 online/economia segura.
      auctionAntiSnipeSeconds: 120,
      auctionAntiSnipeMaxExtensions: 10,
      maxActiveAuctionsPerCharacter: 10,
      maxActiveMarketListingsPerCharacter: 10,
      maxMarketPrice: 10000000,
      marketFeePercent: 5,
      defaultMarketDurationHours: 72,
      maxTradePrismas: 1000000,
      maxActiveTradesPerCharacter: 5,
      presenceTtlSeconds: 90,
      chatMaxLength: 280,
      encounterTtlSeconds: 600,
      maxOpenEncountersPerCharacter: 3,
      // 0.24.0 captura oficial: tentativas por encontro e ritmo.
      maxCaptureAttemptsPerEncounter: 20,
      encounterCreatePerHour: 120,
      captureAttemptPerHour: 300,
      importMaxPrismas: 5000,
      importMaxCoins: 50000,
      importMaxTypemons: 120,
      importMaxItemQuantity: 999,
      ...(overrides.limits || {}),
    },
    // Pagamentos reais DESATIVADOS (0.11.0→0.35.0): constante, sem
    // env/override que ligue. Definir TYPEMON_PAYMENT_* nunca ativa
    // Pix/checkout real; ativação exige código novo + checklist
    // (docs/pagamentos-0.35.md) + decisão expressa do Renan.
    paymentsEnabled: false,
    // 0.35.0 sandbox/mock LOCAL do desenho de pagamentos: só fora
    // de produção (testes/dev), com segredo de webhook só do
    // servidor. Em produção é sempre false, mesmo com env ligada —
    // o cliente e o painel GM nunca ligam pagamentos.
    payments: {
      enabled: false,
      disabled: true,
      mode: 'sandbox_mock_disabled',
      sandboxMockEnabled: !isProduction && (overrides.paymentsSandboxMockEnabled !== undefined
        ? Boolean(overrides.paymentsSandboxMockEnabled)
        : parseBoolean(env.TYPEMON_PAYMENTS_SANDBOX_MOCK, false)),
      webhookSecret: overrides.paymentsWebhookSecret !== undefined
        ? overrides.paymentsWebhookSecret
        : (env.TYPEMON_PAYMENT_WEBHOOK_SECRET || null),
      provider: 'mock', // desenho; nenhum provedor real ligado
    },
    // 0.23.0 TopIdle (ranking/diretório, não hospedagem): recompensa por
    // voto via webhook assinado. Sem segredo configurado, a rota responde
    // 503 e nada é creditado. Segredo só no servidor (env), nunca no cliente.
    topidle: {
      webhookSecret: overrides.topidleWebhookSecret !== undefined
        ? overrides.topidleWebhookSecret
        : (env.TOPIDLE_WEBHOOK_SECRET || null),
      gameId: overrides.topidleGameId !== undefined
        ? overrides.topidleGameId
        : (env.TOPIDLE_GAME_ID || null),
      rewardPrismas: Math.min(50, parsePositiveInt(
        overrides.topidleRewardPrismas !== undefined
          ? overrides.topidleRewardPrismas : env.TOPIDLE_REWARD_PRISMAS, 5)),
      rewardItem: overrides.topidleRewardItem !== undefined
        ? overrides.topidleRewardItem : (env.TOPIDLE_REWARD_ITEM || 'isca'),
      rewardItemQuantity: Math.min(10, parsePositiveInt(
        overrides.topidleRewardItemQuantity !== undefined
          ? overrides.topidleRewardItemQuantity : env.TOPIDLE_REWARD_ITEM_QTY, 1)),
    },
    serverId: 'galatico',
    serverName,
    servers: [
      { id: 'galatico', name: serverName, status: 'online' },
      { id: 'mercurio', name: 'Mercúrio', status: 'coming_soon' },
      { id: 'venus', name: 'Vênus', status: 'coming_soon' },
      { id: 'terra', name: 'Terra', status: 'coming_soon' },
      { id: 'marte', name: 'Marte', status: 'coming_soon' },
      { id: 'jupiter', name: 'Júpiter', status: 'coming_soon' },
      { id: 'saturno', name: 'Saturno', status: 'coming_soon' },
      { id: 'urano', name: 'Urano', status: 'coming_soon' },
      { id: 'netuno', name: 'Netuno', status: 'coming_soon' },
    ],
    // 0.24.0 lançamento: URL pública oficial (só depois do deploy do
    // Renan; vazia = não anunciada, nunca inventada) e modo manutenção
    // (bloqueia mutações de jogadores; health/status/admin continuam).
    publicSiteUrl: overrides.publicSiteUrl !== undefined
      ? overrides.publicSiteUrl : (env.PUBLIC_SITE_URL || null),
    maintenanceMode: overrides.maintenanceMode !== undefined
      ? Boolean(overrides.maintenanceMode)
      : parseBoolean(env.MAINTENANCE_MODE, false),
    // Só para testes locais (nunca lido do ambiente): força o sorteio
    // do encontro/captura para casos determinísticos (ex.: Supremo).
    encounterRollOverride: typeof overrides.encounterRollOverride === 'function'
      ? overrides.encounterRollOverride : null,
    captureRandom: typeof overrides.captureRandom === 'function'
      ? overrides.captureRandom : null,
    // Só para testes locais (nunca lido do ambiente): relógio das
    // recompensas login/presença/VIP-Prisma (dia America/Sao_Paulo).
    rewardNowMs: typeof overrides.rewardNowMs === 'function'
      ? overrides.rewardNowMs : null,
    logger: overrides.logger || null, // função (linha string) opcional; nunca recebe segredos
  };
}

module.exports = { loadConfig, parseTtlSeconds, parseAllowedOrigins };
