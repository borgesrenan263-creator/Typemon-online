'use strict';

/**
 * Persistência do Typemon Online — dois adaptadores atrás da mesma
 * interface async { get, all, run, transaction, ping, close }:
 *
 *  - SQLite (node:sqlite): desenvolvimento/local e testes. Ficheiro local.
 *  - Postgres (driver `pg`, via DATABASE_URL): produção (Render + Neon ou
 *    outro Postgres persistente). O filesystem do Render Free é efémero,
 *    por isso SQLite em produção perderia os dados a cada restart/deploy.
 *
 * As queries do app.js são escritas em SQL comum aos dois motores
 * (placeholders `?`, INSERT OR IGNORE, LIKE). O adaptador Postgres traduz:
 * `?` -> `$n`, INSERT OR IGNORE -> INSERT ... ON CONFLICT DO NOTHING,
 * LIKE -> ILIKE (case-insensitive como no SQLite). Comparações de
 * username/email/nome usam lower(...) nos dois motores, com índices únicos
 * equivalentes (COLLATE NOCASE no SQLite, lower() no Postgres).
 *
 * Transações: o contexto da transação viaja por AsyncLocalStorage, para os
 * helpers (audit, carteira, ...) chamados dentro de db.transaction(...)
 * usarem a mesma ligação. Transações aninhadas juntam-se à exterior.
 * No Postgres cada transação toma pg_advisory_xact_lock: serializa
 * escritas transacionais mesmo com mais de uma instância (serial do
 * Fundador, claimed_count dos supremos, escrow do leilão).
 * O app.js também serializa os pedidos HTTP (ver app.js), preservando a
 * semântica original do código síncrono SQLite.
 */

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

// node:sqlite ainda emite ExperimentalWarning no Node 24; silencia só esse aviso.
const originalEmitWarning = process.emitWarning;
process.emitWarning = function emitWarning(warning, ...args) {
  const text = typeof warning === 'string' ? warning : (warning && warning.message) || '';
  if (/SQLite is an experimental feature/i.test(text)) return undefined;
  return originalEmitWarning.call(this, warning, ...args);
};
let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} finally {
  process.emitWarning = originalEmitWarning;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL COLLATE NOCASE,
  email         TEXT NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'banned')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_login_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS characters (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name           TEXT NOT NULL COLLATE NOCASE,
  server_id      TEXT NOT NULL DEFAULT 'galatico',
  save_state_json TEXT NOT NULL DEFAULT '{}',
  save_version   INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_characters_user ON characters (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_user_name ON characters (user_id, name);

CREATE TABLE IF NOT EXISTS typemon_instances (
  id           TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  species_id   TEXT NOT NULL,
  nickname     TEXT,
  level        INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1 AND level <= 100),
  xp           INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  shiny        INTEGER NOT NULL DEFAULT 0 CHECK (shiny IN (0, 1)),
  data_json    TEXT NOT NULL DEFAULT '{}',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_typemon_character ON typemon_instances (character_id);

CREATE TABLE IF NOT EXISTS inventory (
  character_id TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  item_id      TEXT NOT NULL,
  quantity     INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (character_id, item_id)
);

-- Livro-razão da carteira: saldo é sempre a soma dos lançamentos (nunca editado direto).
CREATE TABLE IF NOT EXISTS wallet_ledger (
  id              TEXT PRIMARY KEY,
  character_id    TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  currency        TEXT NOT NULL DEFAULT 'prismas',
  amount          INTEGER NOT NULL CHECK (amount <> 0),
  balance_after   INTEGER NOT NULL CHECK (balance_after >= 0),
  reason          TEXT NOT NULL DEFAULT 'adjustment',
  idempotency_key TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wallet_character ON wallet_ledger (character_id, currency, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_idempotency
  ON wallet_ledger (character_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Só o hash SHA-256 do token é guardado; o token em si nunca toca o disco.
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  last_seen_at TEXT,
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS bans (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reason     TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_bans_user ON bans (user_id, revoked_at);

CREATE TABLE IF NOT EXISTS flags (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
  flag_type    TEXT NOT NULL,
  severity     TEXT NOT NULL DEFAULT 'low' CHECK (severity IN ('low', 'medium', 'high')),
  details_json TEXT NOT NULL DEFAULT '{}',
  created_by   TEXT NOT NULL DEFAULT 'system',
  created_at   TEXT NOT NULL,
  resolved_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_flags_user ON flags (user_id, created_at);

CREATE TABLE IF NOT EXISTS rewards (
  id                   TEXT PRIMARY KEY,
  user_id              TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reward_type          TEXT NOT NULL CHECK (reward_type IN ('currency', 'item')),
  currency             TEXT,
  amount               INTEGER,
  item_id              TEXT,
  quantity             INTEGER,
  reason               TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'revoked')),
  created_by           TEXT NOT NULL DEFAULT 'admin',
  created_at           TEXT NOT NULL,
  claimed_at           TEXT,
  claimed_character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
  idempotency_key      TEXT
);
CREATE INDEX IF NOT EXISTS idx_rewards_user ON rewards (user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rewards_idempotency
  ON rewards (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit_events (
  id           TEXT PRIMARY KEY,
  actor_type   TEXT NOT NULL CHECK (actor_type IN ('user', 'admin', 'system')),
  actor_id     TEXT,
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  ip           TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_events (target_type, target_id);

-- Respostas guardadas para repetir pedidos com a mesma chave sem duplicar efeitos.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  scope         TEXT NOT NULL,
  key           TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, scope, key)
);

-- ===== 0.9.0: supremos limitados + leilão com escrow (Prismas virtuais) =====
-- Migração idempotente: CREATE ... IF NOT EXISTS sobre bancos 0.8 existentes.

-- Uma linha por variante rara; claimed_count nunca passa supply_limit
-- (CHECK + UPDATE condicional dentro de BEGIN IMMEDIATE no claim).
CREATE TABLE IF NOT EXISTS supreme_registry (
  variant_key   TEXT PRIMARY KEY,
  species_id    TEXT NOT NULL,
  tier          TEXT NOT NULL,
  class_name    TEXT NOT NULL,
  rank          TEXT NOT NULL,
  shiny         INTEGER NOT NULL DEFAULT 0 CHECK (shiny IN (0, 1)),
  supply_limit  INTEGER NOT NULL CHECK (supply_limit > 0),
  claimed_count INTEGER NOT NULL DEFAULT 0
                CHECK (claimed_count >= 0 AND claimed_count <= supply_limit),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supreme_registry_species
  ON supreme_registry (species_id, tier);

-- Exemplar concreto (#serial/supply_limit). instance_key é a chave de
-- idempotência do claim: repetir o claim devolve o mesmo exemplar.
CREATE TABLE IF NOT EXISTS supreme_instances (
  id                 TEXT PRIMARY KEY,
  instance_key       TEXT NOT NULL UNIQUE,
  variant_key        TEXT NOT NULL REFERENCES supreme_registry (variant_key),
  serial             INTEGER NOT NULL CHECK (serial >= 1),
  owner_user_id      TEXT NOT NULL REFERENCES users (id),
  owner_character_id TEXT NOT NULL REFERENCES characters (id),
  species_id         TEXT NOT NULL,
  tier               TEXT NOT NULL,
  class_name         TEXT NOT NULL,
  rank               TEXT NOT NULL,
  shiny              INTEGER NOT NULL DEFAULT 0 CHECK (shiny IN (0, 1)),
  status             TEXT NOT NULL DEFAULT 'owned' CHECK (status IN ('owned', 'listed')),
  specs_json         TEXT NOT NULL DEFAULT '{}',
  history_json       TEXT NOT NULL DEFAULT '[]',
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (variant_key, serial)
);
CREATE INDEX IF NOT EXISTS idx_supreme_instances_owner
  ON supreme_instances (owner_user_id, owner_character_id);
CREATE INDEX IF NOT EXISTS idx_supreme_instances_variant
  ON supreme_instances (variant_key, serial);

CREATE TABLE IF NOT EXISTS auctions (
  id                        TEXT PRIMARY KEY,
  seller_user_id            TEXT NOT NULL REFERENCES users (id),
  seller_character_id       TEXT NOT NULL REFERENCES characters (id),
  asset_type                TEXT NOT NULL CHECK (asset_type IN ('supreme', 'typemon', 'item')),
  supreme_instance_id       TEXT REFERENCES supreme_instances (id),
  typemon_id                TEXT REFERENCES typemon_instances (id),
  item_id                   TEXT,
  quantity                  INTEGER CHECK (quantity IS NULL OR quantity > 0),
  snapshot_json             TEXT NOT NULL DEFAULT '{}',
  currency                  TEXT NOT NULL DEFAULT 'prismas',
  starting_price            INTEGER NOT NULL CHECK (starting_price > 0),
  current_price             INTEGER CHECK (current_price IS NULL OR current_price > 0),
  buy_now_price             INTEGER CHECK (buy_now_price IS NULL OR buy_now_price > 0),
  status                    TEXT NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'sold', 'cancelled', 'expired')),
  highest_bid_id            TEXT,
  highest_bidder_user_id    TEXT REFERENCES users (id),
  highest_bidder_character_id TEXT REFERENCES characters (id),
  winner_user_id            TEXT REFERENCES users (id),
  winner_character_id       TEXT REFERENCES characters (id),
  final_price               INTEGER,
  fee_amount                INTEGER,
  seller_proceeds           INTEGER,
  idempotency_key           TEXT,
  buy_now_idempotency_key   TEXT,
  starts_at                 TEXT NOT NULL,
  ends_at                   TEXT NOT NULL,
  settled_at                TEXT,
  created_at                TEXT NOT NULL,
  updated_at                TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auctions_status_ends ON auctions (status, ends_at);
CREATE INDEX IF NOT EXISTS idx_auctions_seller ON auctions (seller_user_id, status);
-- Um ativo só pode estar num leilão ativo de cada vez.
CREATE UNIQUE INDEX IF NOT EXISTS idx_auctions_active_supreme
  ON auctions (supreme_instance_id)
  WHERE status = 'active' AND supreme_instance_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_auctions_active_typemon
  ON auctions (typemon_id)
  WHERE status = 'active' AND typemon_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_auctions_create_idempotency
  ON auctions (seller_character_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Lance com escrow: o valor sai da carteira ao licitar (wallet_ledger
-- 'auction_escrow'), volta ao ser ultrapassado ('auction_refund') e, se
-- vencer, é a fonte do pagamento ao vendedor (sem novo débito).
CREATE TABLE IF NOT EXISTS auction_bids (
  id                  TEXT PRIMARY KEY,
  auction_id          TEXT NOT NULL REFERENCES auctions (id),
  bidder_user_id      TEXT NOT NULL REFERENCES users (id),
  bidder_character_id TEXT NOT NULL REFERENCES characters (id),
  amount              INTEGER NOT NULL CHECK (amount > 0),
  bid_type            TEXT NOT NULL DEFAULT 'bid' CHECK (bid_type IN ('bid', 'buy_now')),
  status              TEXT NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'outbid', 'won', 'refunded')),
  escrow_amount       INTEGER NOT NULL DEFAULT 0 CHECK (escrow_amount >= 0),
  idempotency_key     TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auction_bids_auction ON auction_bids (auction_id, created_at);
CREATE INDEX IF NOT EXISTS idx_auction_bids_bidder ON auction_bids (bidder_user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_auction_bids_idempotency
  ON auction_bids (bidder_character_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS auction_history (
  id            TEXT PRIMARY KEY,
  auction_id    TEXT NOT NULL REFERENCES auctions (id),
  actor_user_id TEXT REFERENCES users (id),
  event_type    TEXT NOT NULL,
  details_json  TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auction_history_auction
  ON auction_history (auction_id, created_at);
CREATE INDEX IF NOT EXISTS idx_auction_history_actor
  ON auction_history (actor_user_id, created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
  type         TEXT NOT NULL,
  message      TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  read_at      TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user
  ON notifications (user_id, read_at, created_at);

-- Taxa de leilão (5%) para a tesouraria do jogo. Moeda virtual apenas;
-- nunca dinheiro real. idempotency_key impede taxa duplicada na liquidação.
CREATE TABLE IF NOT EXISTS treasury_ledger (
  id              TEXT PRIMARY KEY,
  currency        TEXT NOT NULL DEFAULT 'prismas',
  amount          INTEGER NOT NULL CHECK (amount > 0),
  reason          TEXT NOT NULL DEFAULT 'auction_fee',
  auction_id      TEXT REFERENCES auctions (id),
  idempotency_key TEXT UNIQUE,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_treasury_created ON treasury_ledger (created_at);

-- ===== 0.11.0: entitlements VIP + Pacote Fundador (pagamentos DESATIVADOS) =====
-- Migração idempotente sobre bancos anteriores. Sem Pix/checkout/webhook
-- real: concessões só por admin/teste/recompensa. Preços de catálogo são
-- referência (src/entitlements.js); nenhum valor real entra nestas tabelas.
-- VIP e Fundador são da CONTA (user_id); character_id é só contexto opcional
-- da concessão (personagem em uso), nunca o dono do entitlement.

-- Estado atual do VIP: uma linha por conta. Renovação acumula a partir de
-- max(agora, expires_at) e atualiza esta linha; o histórico fica em
-- entitlement_grants. status 'expired' é calculado na leitura/varredura.
CREATE TABLE IF NOT EXISTS vip_entitlements (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  character_id    TEXT REFERENCES characters (id) ON DELETE SET NULL,
  product_id      TEXT NOT NULL CHECK (product_id IN ('vip_7', 'vip_30', 'vip_trial_1')),
  status          TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'expired', 'revoked')),
  starts_at       TEXT NOT NULL,
  expires_at      TEXT NOT NULL,
  source          TEXT NOT NULL DEFAULT 'admin'
                  CHECK (source IN ('test_code', 'admin', 'reward', 'future_provider', 'prisma_purchase')),
  external_ref    TEXT,
  idempotency_key TEXT,
  metadata_json   TEXT NOT NULL DEFAULT '{}',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vip_entitlements_status_expires
  ON vip_entitlements (status, expires_at);

-- Fundador: permanente (expires_at NULL), um por conta, serial sequencial
-- único atribuído dentro de BEGIN IMMEDIATE (nunca reutilizado).
CREATE TABLE IF NOT EXISTS founder_entitlements (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  character_id    TEXT REFERENCES characters (id) ON DELETE SET NULL,
  product_id      TEXT NOT NULL DEFAULT 'founder_pack'
                  CHECK (product_id IN ('founder_pack')),
  serial          INTEGER NOT NULL UNIQUE CHECK (serial >= 1),
  status          TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'revoked')),
  starts_at       TEXT NOT NULL,
  expires_at      TEXT,
  source          TEXT NOT NULL DEFAULT 'admin'
                  CHECK (source IN ('test_code', 'admin', 'reward', 'future_provider', 'prisma_purchase')),
  external_ref    TEXT,
  idempotency_key TEXT,
  metadata_json   TEXT NOT NULL DEFAULT '{}',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

-- Livro de concessões (preparatório de "purchases"): uma linha por concessão
-- efetiva. idempotency_key única global é a rede de idempotência da concessão;
-- external_ref única (quando presente) reserva o id futuro do provedor.
CREATE TABLE IF NOT EXISTS entitlement_grants (
  id                   TEXT PRIMARY KEY,
  user_id              TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id         TEXT REFERENCES characters (id) ON DELETE SET NULL,
  product_id           TEXT NOT NULL
                       CHECK (product_id IN ('vip_7', 'vip_30', 'vip_trial_1', 'founder_pack')),
  source               TEXT NOT NULL DEFAULT 'admin'
                       CHECK (source IN ('test_code', 'admin', 'reward', 'future_provider', 'prisma_purchase')),
  external_ref         TEXT,
  idempotency_key      TEXT NOT NULL UNIQUE,
  duration_days        INTEGER CHECK (duration_days IS NULL OR duration_days > 0),
  resulting_expires_at TEXT,
  founder_serial       INTEGER CHECK (founder_serial IS NULL OR founder_serial >= 1),
  metadata_json        TEXT NOT NULL DEFAULT '{}',
  created_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entitlement_grants_user
  ON entitlement_grants (user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entitlement_grants_external_ref
  ON entitlement_grants (external_ref) WHERE external_ref IS NOT NULL;

-- ===== 0.21.0: online real + economia segura (Fases 5/6 executáveis) =====
-- Presença efémera (heartbeat), chat moderado, PvP amigável autoritativo,
-- trocas com dupla confirmação, Market preço fixo com escrow, encontros
-- oficiais anti-forja e importação única do save local. Prismas virtuais.
CREATE TABLE IF NOT EXISTS presence (
  character_id TEXT PRIMARY KEY REFERENCES characters (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  server_id    TEXT NOT NULL DEFAULT 'galatico',
  location     TEXT NOT NULL DEFAULT 'cidade',
  status       TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online','busy','away')),
  pos_x        REAL,
  pos_y        REAL,
  activity     TEXT NOT NULL DEFAULT 'explorar',
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_presence_seen ON presence (server_id, last_seen_at);

CREATE TABLE IF NOT EXISTS chat_messages (
  id           TEXT PRIMARY KEY,
  channel      TEXT NOT NULL DEFAULT 'galatico',
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  body         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','deleted')),
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_channel_created ON chat_messages (channel, created_at, id);

CREATE TABLE IF NOT EXISTS chat_blocks (
  blocker_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  blocked_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at      TEXT NOT NULL,
  PRIMARY KEY (blocker_user_id, blocked_user_id)
);

CREATE TABLE IF NOT EXISTS chat_reports (
  id           TEXT PRIMARY KEY,
  reporter_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  message_id   TEXT NOT NULL REFERENCES chat_messages (id) ON DELETE CASCADE,
  reason       TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at   TEXT NOT NULL,
  UNIQUE (reporter_user_id, message_id)
);

CREATE TABLE IF NOT EXISTS chat_mutes (
  user_id    TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  reason     TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT 'admin'
);

-- Encontro rolado pelo servidor: espécie/rank/shiny/nivel nascem aqui;
-- a captura consome o encontro uma única vez e cria Typemon verificado.
CREATE TABLE IF NOT EXISTS encounters (
  id           TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  biome        TEXT NOT NULL,
  species_id   TEXT NOT NULL,
  rank         TEXT NOT NULL,
  shiny        INTEGER NOT NULL DEFAULT 0 CHECK (shiny IN (0,1)),
  level        INTEGER NOT NULL CHECK (level >= 1 AND level <= 100),
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','captured','fled','expired')),
  typemon_id   TEXT,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  source       TEXT NOT NULL DEFAULT 'manual',
  last_attempt_key TEXT,
  last_attempt_json TEXT,
  resolved_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_encounters_character ON encounters (character_id, status, expires_at);

CREATE TABLE IF NOT EXISTS pvp_matches (
  id                TEXT PRIMARY KEY,
  challenger_user_id TEXT NOT NULL REFERENCES users (id),
  challenger_character_id TEXT NOT NULL REFERENCES characters (id),
  opponent_user_id  TEXT NOT NULL REFERENCES users (id),
  opponent_character_id TEXT NOT NULL REFERENCES characters (id),
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','declined','cancelled','resolved','expired')),
  winner_character_id TEXT REFERENCES characters (id),
  seed              TEXT,
  log_json          TEXT NOT NULL DEFAULT '[]',
  idempotency_key   TEXT,
  expires_at        TEXT NOT NULL,
  resolved_at       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pvp_opponent ON pvp_matches (opponent_user_id, status);
CREATE INDEX IF NOT EXISTS idx_pvp_challenger ON pvp_matches (challenger_user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pvp_idempotency
  ON pvp_matches (challenger_character_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS pvp_ratings (
  character_id TEXT PRIMARY KEY REFERENCES characters (id) ON DELETE CASCADE,
  rating       INTEGER NOT NULL DEFAULT 1000,
  wins         INTEGER NOT NULL DEFAULT 0,
  losses       INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT NOT NULL
);

-- Troca: proposta -> aceite do alvo -> confirmação dos DOIS -> execução
-- atómica. Prismas entram em escrow na confirmação de cada lado.
CREATE TABLE IF NOT EXISTS trades (
  id                TEXT PRIMARY KEY,
  initiator_user_id TEXT NOT NULL REFERENCES users (id),
  initiator_character_id TEXT NOT NULL REFERENCES characters (id),
  target_user_id    TEXT NOT NULL REFERENCES users (id),
  target_character_id TEXT NOT NULL REFERENCES characters (id),
  offer_typemon_id  TEXT REFERENCES typemon_instances (id),
  offer_prismas     INTEGER NOT NULL DEFAULT 0 CHECK (offer_prismas >= 0),
  request_typemon_id TEXT REFERENCES typemon_instances (id),
  request_prismas   INTEGER NOT NULL DEFAULT 0 CHECK (request_prismas >= 0),
  status            TEXT NOT NULL DEFAULT 'proposed'
                    CHECK (status IN ('proposed','accepted','completed','declined','cancelled','expired')),
  initiator_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (initiator_confirmed IN (0,1)),
  target_confirmed    INTEGER NOT NULL DEFAULT 0 CHECK (target_confirmed IN (0,1)),
  initiator_escrow  INTEGER NOT NULL DEFAULT 0 CHECK (initiator_escrow >= 0),
  target_escrow     INTEGER NOT NULL DEFAULT 0 CHECK (target_escrow >= 0),
  idempotency_key   TEXT,
  expires_at        TEXT NOT NULL,
  completed_at      TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trades_target ON trades (target_user_id, status);
CREATE INDEX IF NOT EXISTS idx_trades_initiator ON trades (initiator_user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_trades_idempotency
  ON trades (initiator_character_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS market_listings (
  id                TEXT PRIMARY KEY,
  seller_user_id    TEXT NOT NULL REFERENCES users (id),
  seller_character_id TEXT NOT NULL REFERENCES characters (id),
  asset_type        TEXT NOT NULL CHECK (asset_type IN ('typemon','item')),
  typemon_id        TEXT REFERENCES typemon_instances (id),
  item_id           TEXT,
  quantity          INTEGER CHECK (quantity IS NULL OR quantity > 0),
  snapshot_json     TEXT NOT NULL DEFAULT '{}',
  price             INTEGER NOT NULL CHECK (price > 0),
  status            TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active','sold','cancelled','expired')),
  buyer_user_id     TEXT REFERENCES users (id),
  buyer_character_id TEXT REFERENCES characters (id),
  fee_amount        INTEGER,
  seller_proceeds   INTEGER,
  idempotency_key   TEXT,
  buy_idempotency_key TEXT,
  expires_at        TEXT NOT NULL,
  sold_at           TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_market_status ON market_listings (status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_market_active_typemon
  ON market_listings (typemon_id) WHERE status = 'active' AND typemon_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_market_idempotency
  ON market_listings (seller_character_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Importação do save local: uma vez por personagem, com tetos e auditoria.
-- 0.23.0 TopIdle: um registo por eventId pago (idempotência do webhook).
-- Só se grava quando o prêmio sai; jogador não encontrado não grava, para
-- o reenvio corrigido com o mesmo eventId ainda poder pagar (docs TopIdle).
CREATE TABLE IF NOT EXISTS topidle_vote_events (
  event_id       TEXT PRIMARY KEY,
  game_id        TEXT,
  user_id        TEXT REFERENCES users (id) ON DELETE SET NULL,
  character_id   TEXT REFERENCES characters (id) ON DELETE SET NULL,
  identifier_hash TEXT,
  voted_at       TEXT,
  next_vote_at   TEXT,
  reward_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_topidle_user ON topidle_vote_events (user_id, created_at);

-- 0.31.0 Comunidade viva: contribuição semanal por personagem para o
-- objetivo global (máximo guardado, envio idempotente, teto no app).
CREATE TABLE IF NOT EXISTS community_contributions (
  character_id TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  week_key     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  amount       INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (character_id, week_key)
);
CREATE INDEX IF NOT EXISTS idx_community_week ON community_contributions (week_key);

-- 0.32.0 Comunidade Online Real: clãs de jogadores reais (um por
-- personagem), chat de clã moderado e visibilidade opt-in do ranked
-- online. Tudo aditivo; pontos semanais derivam de
-- community_contributions (sem farm novo nem jogadores fictícios).
CREATE TABLE IF NOT EXISTS clans (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  name_key            TEXT NOT NULL UNIQUE,
  emblem              TEXT NOT NULL DEFAULT '◆',
  color               TEXT NOT NULL DEFAULT 'prisma',
  motto               TEXT NOT NULL DEFAULT '',
  leader_character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
  open_join           INTEGER NOT NULL DEFAULT 1 CHECK (open_join IN (0,1)),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS clan_members (
  character_id TEXT PRIMARY KEY REFERENCES characters (id) ON DELETE CASCADE,
  clan_id      TEXT NOT NULL REFERENCES clans (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('leader','member')),
  joined_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_clan_members_clan ON clan_members (clan_id, joined_at);
CREATE TABLE IF NOT EXISTS clan_messages (
  id           TEXT PRIMARY KEY,
  clan_id      TEXT NOT NULL REFERENCES clans (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  body         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','deleted')),
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_clan_messages_clan ON clan_messages (clan_id, created_at);
-- Ranked online seguro: leaderboard só com opt-in explícito do jogador.
CREATE TABLE IF NOT EXISTS ranked_visibility (
  character_id TEXT PRIMARY KEY REFERENCES characters (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  visible      INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0,1)),
  updated_at   TEXT NOT NULL
);

-- ===== 0.33.0: GM / Concierge seguro (RBAC, auditoria hash-chain,
-- tickets de suporte, anúncios, estado GM de supremos) =====
-- Dinheiro real DESLIGADO: nada aqui guarda dados de pagamento.
-- Senhas admin: scrypt. Sessões admin: só hash SHA-256 do token.
CREATE TABLE IF NOT EXISTS admin_users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('owner','gm','moderador','suporte','leitura')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_by    TEXT NOT NULL DEFAULT 'bootstrap',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_login_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_username ON admin_users (username);

-- Sessão admin separada da sessão de jogador. admin_user_id NULL =
-- sessão bootstrap (ADMIN_TOKEN do ambiente, papel owner).
CREATE TABLE IF NOT EXISTS admin_sessions (
  id            TEXT PRIMARY KEY,
  admin_user_id TEXT REFERENCES admin_users (id) ON DELETE CASCADE,
  username      TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('owner','gm','moderador','suporte','leitura')),
  token_hash    TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  revoked_at    TEXT,
  last_seen_at  TEXT,
  ip            TEXT,
  user_agent    TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_user ON admin_sessions (admin_user_id);

-- Auditoria GM append-only com hash-chain: cada linha liga à anterior
-- (prev_hash/entry_hash, seq a partir de gm_audit_head). Sem endpoint
-- de apagar/alterar; adulteração quebra a verificação da cadeia.
CREATE TABLE IF NOT EXISTS gm_audit_head (
  id        INTEGER PRIMARY KEY CHECK (id = 1),
  last_seq  INTEGER NOT NULL DEFAULT 0,
  last_hash TEXT NOT NULL DEFAULT 'GENESIS'
);
CREATE TABLE IF NOT EXISTS gm_audit_log (
  id          TEXT PRIMARY KEY,
  seq         INTEGER NOT NULL UNIQUE,
  actor_id    TEXT,
  actor_name  TEXT NOT NULL,
  actor_role  TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  reason      TEXT NOT NULL DEFAULT '',
  before_json TEXT NOT NULL DEFAULT '{}',
  after_json  TEXT NOT NULL DEFAULT '{}',
  details_json TEXT NOT NULL DEFAULT '{}',
  ip          TEXT,
  prev_hash   TEXT NOT NULL,
  entry_hash  TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gm_audit_target ON gm_audit_log (target_type, target_id, seq);
CREATE INDEX IF NOT EXISTS idx_gm_audit_action ON gm_audit_log (action, seq);

CREATE TABLE IF NOT EXISTS support_tickets (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
  category     TEXT NOT NULL CHECK (category IN ('conta','bug','economia','moderacao','sugestao','outro')),
  subject      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  assigned_to  TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  closed_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON support_tickets (user_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON support_tickets (status, updated_at);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id          TEXT PRIMARY KEY,
  ticket_id   TEXT NOT NULL REFERENCES support_tickets (id) ON DELETE CASCADE,
  author_type TEXT NOT NULL CHECK (author_type IN ('user','admin')),
  author_id   TEXT,
  author_name TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_messages ON support_ticket_messages (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS announcements (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  starts_at  TEXT NOT NULL,
  ends_at    TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_announcements_window ON announcements (enabled, starts_at, ends_at);

-- Estado GM sobre exemplar supremo (revogação sem mexer no CHECK antigo
-- de supreme_instances nem no supply: claimed_count nunca desce).
CREATE TABLE IF NOT EXISTS gm_supreme_state (
  instance_id TEXT PRIMARY KEY REFERENCES supreme_instances (id) ON DELETE CASCADE,
  state       TEXT NOT NULL DEFAULT 'owned' CHECK (state IN ('owned','revoked')),
  reason      TEXT NOT NULL DEFAULT '',
  updated_by  TEXT NOT NULL DEFAULT 'admin',
  updated_at  TEXT NOT NULL
);

-- ===== 0.34.0: Ledger Prisma (dupla entrada) + recompensas
-- presença/login/voto. Dinheiro real DESLIGADO: Prismas virtuais;
-- BRL é só referência contabilística (1 Prisma = R$ 1,00). =====
-- Contas: sistema (sys:issuance/rewards/escrow/treasury_fees/burn) e
-- carteira por personagem (char:<id>), por moeda.
CREATE TABLE IF NOT EXISTS ledger_accounts (
  account_key  TEXT NOT NULL,
  currency     TEXT NOT NULL DEFAULT 'prismas',
  kind         TEXT NOT NULL,
  character_id TEXT REFERENCES characters (id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (account_key, currency)
);
-- Ordem/transação: débitos = créditos por moeda (validado no app).
-- idempotency_key única global: repetir nunca duplica o movimento.
CREATE TABLE IF NOT EXISTS ledger_transactions (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  reason          TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  reference_type  TEXT,
  reference_id    TEXT,
  actor_type      TEXT NOT NULL DEFAULT 'system',
  actor_id        TEXT,
  metadata_json   TEXT NOT NULL DEFAULT '{}',
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_tx_created ON ledger_transactions (created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_tx_kind ON ledger_transactions (kind, created_at);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id             TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES ledger_transactions (id) ON DELETE CASCADE,
  account_key    TEXT NOT NULL,
  character_id   TEXT REFERENCES characters (id) ON DELETE CASCADE,
  currency       TEXT NOT NULL DEFAULT 'prismas',
  debit          INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit         INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  created_at     TEXT NOT NULL,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_account
  ON ledger_entries (account_key, currency, created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON ledger_entries (transaction_id);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_character
  ON ledger_entries (character_id, currency);

-- Reclamações de recompensa (login 30 dias / presença / voto):
-- claim_key única = idempotência por conta/ciclo/dia ou marco/dia.
CREATE TABLE IF NOT EXISTS reward_claims (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id  TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  claim_type    TEXT NOT NULL CHECK (claim_type IN ('login', 'presence', 'vote')),
  claim_key     TEXT NOT NULL UNIQUE,
  cycle         INTEGER NOT NULL DEFAULT 1,
  day_number    INTEGER,
  milestone     INTEGER,
  claim_date    TEXT NOT NULL,
  rewards_json  TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reward_claims_user
  ON reward_claims (user_id, claim_type, created_at);

-- Presença ATIVA por dia (anti-AFK): segundos creditados só com
-- heartbeat + interação, relógio do servidor, teto diário no app.
CREATE TABLE IF NOT EXISTS presence_activity (
  user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id      TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  day_key           TEXT NOT NULL,
  active_seconds    INTEGER NOT NULL DEFAULT 0 CHECK (active_seconds >= 0),
  heartbeat_count   INTEGER NOT NULL DEFAULT 0,
  interaction_count INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at TEXT,
  last_activity     TEXT NOT NULL DEFAULT '',
  updated_at        TEXT NOT NULL,
  PRIMARY KEY (user_id, day_key)
);

-- Workflow reembolso/chargeback em modo VIRTUAL/mock (sem dinheiro
-- real): caso -> decisão GM (motivo+confirmação) -> lançamento no
-- ledger. amount_brl_cents é referência (Prismas x R$ 1,00).
CREATE TABLE IF NOT EXISTS refund_cases (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id     TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN ('refund', 'chargeback')),
  amount_prismas   INTEGER NOT NULL CHECK (amount_prismas > 0),
  amount_brl_cents INTEGER NOT NULL CHECK (amount_brl_cents > 0),
  status           TEXT NOT NULL DEFAULT 'requested'
                   CHECK (status IN ('requested', 'approved', 'rejected', 'completed')),
  reason           TEXT NOT NULL DEFAULT '',
  created_by       TEXT NOT NULL DEFAULT 'gm',
  decided_by       TEXT,
  decision_reason  TEXT NOT NULL DEFAULT '',
  ledger_transaction_id TEXT REFERENCES ledger_transactions (id),
  idempotency_key  TEXT UNIQUE,
  metadata_json    TEXT NOT NULL DEFAULT '{}',
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refund_cases_status ON refund_cases (status, created_at);

-- ===== 0.35.0: pagamento oficial DESENHADO em sandbox/mock =====
-- Dinheiro real DESLIGADO (payments_disabled): ordens só existem em
-- sandbox local fora de produção, provider='mock', sem dados de
-- cartão/Pix, sem segredos. Crédito só após webhook assinado.
-- Estados: created/pending/paid/expired/cancelled/refunded/chargeback.
CREATE TABLE IF NOT EXISTS payment_orders (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id     TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  product_id       TEXT NOT NULL
                   CHECK (product_id IN ('prisma_10','prisma_30','prisma_60',
                                         'vip_7','vip_30','founder_pack')),
  kind             TEXT NOT NULL CHECK (kind IN ('prisma_pack','vip','founder')),
  method           TEXT NOT NULL DEFAULT 'pix_mock'
                   CHECK (method IN ('pix_mock','card_mock')),
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  currency         TEXT NOT NULL DEFAULT 'BRL' CHECK (currency = 'BRL'),
  prismas          INTEGER NOT NULL DEFAULT 0 CHECK (prismas >= 0),
  duration_days    INTEGER CHECK (duration_days IS NULL OR duration_days > 0),
  status           TEXT NOT NULL DEFAULT 'created'
                   CHECK (status IN ('created','pending','paid','expired',
                                     'cancelled','refunded','chargeback')),
  provider         TEXT NOT NULL DEFAULT 'mock' CHECK (provider = 'mock'),
  provider_ref     TEXT UNIQUE,
  idempotency_key  TEXT NOT NULL UNIQUE,
  checkout_expires_at TEXT,
  paid_at          TEXT,
  credited_at      TEXT,
  ledger_transaction_id TEXT REFERENCES ledger_transactions (id),
  entitlement_grant_id  TEXT REFERENCES entitlement_grants (id),
  metadata_json    TEXT NOT NULL DEFAULT '{}',
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_orders_user
  ON payment_orders (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status
  ON payment_orders (status, created_at);

-- Eventos de webhook mock: idempotência por (provider, event_id),
-- hash do payload (nunca o corpo cru nem segredo), assinatura e
-- resultado do processamento para auditoria/replay.
CREATE TABLE IF NOT EXISTS payment_events (
  id                 TEXT PRIMARY KEY,
  provider           TEXT NOT NULL DEFAULT 'mock',
  event_id           TEXT NOT NULL,
  event_type         TEXT NOT NULL,
  order_id           TEXT REFERENCES payment_orders (id) ON DELETE SET NULL,
  provider_ref       TEXT,
  payload_hash       TEXT NOT NULL,
  signature_verified INTEGER NOT NULL DEFAULT 0 CHECK (signature_verified IN (0,1)),
  result             TEXT NOT NULL DEFAULT 'processed'
                     CHECK (result IN ('processed','duplicate','ignored')),
  created_at         TEXT NOT NULL,
  UNIQUE (provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_payment_events_order
  ON payment_events (order_id, created_at);

-- Consentimentos registados por ordem (idade 18+/responsável,
-- termos de compra, reembolso, privacidade) com versões aceites.
-- Sem documentos reais: KYC reforçado seria do provedor oficial.
CREATE TABLE IF NOT EXISTS payment_consents (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  order_id              TEXT REFERENCES payment_orders (id) ON DELETE CASCADE,
  age_18_or_guardian    INTEGER NOT NULL CHECK (age_18_or_guardian IN (0,1)),
  terms_version         TEXT NOT NULL,
  refund_policy_version TEXT NOT NULL,
  privacy_version       TEXT NOT NULL,
  accepted_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_consents_user
  ON payment_consents (user_id, accepted_at);

-- Reversões mock (reembolso/chargeback) ligadas à ordem e ao
-- ledger: Prismas revertidos, falta por saldo insuficiente e
-- suspensão de benefícios ficam registados/auditáveis.
CREATE TABLE IF NOT EXISTS payment_reversals (
  id                    TEXT PRIMARY KEY,
  order_id              TEXT NOT NULL REFERENCES payment_orders (id) ON DELETE CASCADE,
  user_id               TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id          TEXT NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
  kind                  TEXT NOT NULL CHECK (kind IN ('refund','chargeback')),
  amount_cents          INTEGER NOT NULL CHECK (amount_cents > 0),
  prismas_reversed      INTEGER NOT NULL DEFAULT 0 CHECK (prismas_reversed >= 0),
  prismas_shortfall     INTEGER NOT NULL DEFAULT 0 CHECK (prismas_shortfall >= 0),
  benefits_suspended    INTEGER NOT NULL DEFAULT 0 CHECK (benefits_suspended IN (0,1)),
  source                TEXT NOT NULL DEFAULT 'webhook_mock'
                        CHECK (source IN ('webhook_mock','gm_mock')),
  reason                TEXT NOT NULL DEFAULT '',
  decided_by            TEXT,
  ledger_transaction_id TEXT REFERENCES ledger_transactions (id),
  idempotency_key       TEXT NOT NULL UNIQUE,
  created_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_reversals_order
  ON payment_reversals (order_id, created_at);

-- Fecho diário desenhado (mock): totais BRL por dia, auditado GM.
CREATE TABLE IF NOT EXISTS payment_daily_closes (
  day_key      TEXT PRIMARY KEY,
  summary_json TEXT NOT NULL DEFAULT '{}',
  closed_by    TEXT NOT NULL DEFAULT 'gm',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_imports (
  character_id TEXT PRIMARY KEY REFERENCES characters (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}',
  created_at   TEXT NOT NULL
);
`;

// Schema Postgres: mesmo desenho, sem COLLATE NOCASE (não existe no PG) e
// com unicidade case-insensitive via índices sobre lower(...).
const PG_SCHEMA = SCHEMA
  .replace(/ COLLATE NOCASE/g, '')
  .replace('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (lower(username));')
  .replace('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (email);',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (lower(email));')
  .replace('CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_username ON admin_users (username);',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_username ON admin_users (lower(username));')
  .replace('CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_user_name ON characters (user_id, name);',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_characters_user_name ON characters (user_id, lower(name));');

/** Traduz SQL comum (estilo SQLite) para Postgres. Exportado p/ testes. */
function translateSqlForPostgres(sql) {
  let out = String(sql);
  let ignore = false;
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(out)) {
    out = out.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
    ignore = true;
  }
  out = out.replace(/\bLIKE\b/g, 'ILIKE');
  out = out.replace(/MAX\(100,/g, 'GREATEST(100,'); // rating PvP (escalar)
  let n = 0;
  out = out.replace(/\?/g, () => `$${++n}`);
  if (ignore) out = `${out.trimEnd()} ON CONFLICT DO NOTHING`;
  return out;
}

/**
 * Converte DATABASE_URL em config do driver pg, sem nunca a registar em log.
 * SSL: respeita sslmode da URL (Neon usa sslmode=require); sem sslmode,
 * hosts locais/internos vão sem SSL e hosts públicos com SSL.
 * sslmode=verify-full valida o certificado; require só cifra (semântica libpq).
 */
function parseDatabaseUrl(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL inválida (não é um URL). Verifique o valor copiado do fornecedor Postgres.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL deve começar por postgres:// ou postgresql://.');
  }
  const sslmode = (url.searchParams.get('sslmode') || '').toLowerCase();
  const host = url.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1'
    || host.endsWith('.internal');
  let ssl = false;
  if (sslmode === 'verify-full' || sslmode === 'verify-ca') {
    ssl = { rejectUnauthorized: true };
  } else if (sslmode === 'require' || sslmode === 'prefer' || sslmode === 'allow') {
    ssl = { rejectUnauthorized: false };
  } else if (sslmode !== 'disable' && !isLocal) {
    ssl = { rejectUnauthorized: false };
  }
  return {
    host,
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username || ''),
    password: decodeURIComponent(url.password || ''),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    ssl,
  };
}

/** Remove credenciais de texto destinado a logs (URLs postgres, tokens). */
function redactSecrets(text) {
  return String(text == null ? '' : text)
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgres://[redigido]')
    .replace(/(password|senha|token|secret)\s*[=:]\s*[^\s,;]+/gi, '$1=[redigido]');
}

class SqliteDb {
  constructor(databasePath) {
    this.kind = 'sqlite';
    this.txContext = new AsyncLocalStorage();
    if (databasePath !== ':memory:') {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.raw = new DatabaseSync(databasePath);
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
    this.raw.exec(SCHEMA);
    // 0.11.0: personagens antigos migram para o servidor Galático.
    const characterCols = this.raw.prepare('PRAGMA table_info(characters)').all();
    if (!characterCols.some((c) => c.name === 'server_id')) {
      this.raw.exec("ALTER TABLE characters ADD COLUMN server_id TEXT NOT NULL DEFAULT 'galatico'");
    }

    // 0.21.0: colunas aditivas (bancos 0.8–0.11 existentes).
    const addCol = (table, col, ddl) => {
      const cols = this.raw.prepare(`PRAGMA table_info(${table})`).all();
      if (!cols.some((c) => c.name === col)) this.raw.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    };
    addCol('typemon_instances', 'rank', "rank TEXT NOT NULL DEFAULT 'B'");
    addCol('typemon_instances', 'origin', "origin TEXT NOT NULL DEFAULT 'client_reported'");
    addCol('typemon_instances', 'verified', 'verified INTEGER NOT NULL DEFAULT 0');
    addCol('treasury_ledger', 'listing_id', 'listing_id TEXT');
    addCol('auctions', 'extensions', 'extensions INTEGER NOT NULL DEFAULT 0');
    // 0.24.0: tentativas de captura oficiais idempotentes.
    addCol('encounters', 'attempts', 'attempts INTEGER NOT NULL DEFAULT 0');
    addCol('encounters', 'source', "source TEXT NOT NULL DEFAULT 'manual'");
    addCol('encounters', 'last_attempt_key', 'last_attempt_key TEXT');
    addCol('encounters', 'last_attempt_json', 'last_attempt_json TEXT');
    addCol('encounters', 'resolved_at', 'resolved_at TEXT');
    // 0.29.0 mundo habitado: posição/atividade de presença (aditivo;
    // NULL = jogador não partilha posição ou cliente antigo).
    addCol('presence', 'pos_x', 'pos_x REAL');
    addCol('presence', 'pos_y', 'pos_y REAL');
    addCol('presence', 'activity', "activity TEXT NOT NULL DEFAULT 'explorar'");
    // 0.33.0 GM: quem resolveu a flag (aditivo).
    addCol('flags', 'resolved_by', 'resolved_by TEXT');
    // 0.33.0 VIP teste 1 dia + 0.34.0 VIP por Prismas: alargar CHECKs
    // (rebuild idempotente só quando a tabela antiga ainda não conhece
    // 'prisma_purchase'; preserva todas as linhas).
    const rebuildForTrial = (table, createSql, columns) => {
      const row = this.raw.prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
      ).get(table);
      if (!row || String(row.sql).includes('prisma_purchase')) return;
      this.raw.exec('PRAGMA foreign_keys = OFF;');
      try {
        this.raw.exec('BEGIN IMMEDIATE;');
        this.raw.exec(`ALTER TABLE ${table} RENAME TO ${table}_pre_trial;`);
        this.raw.exec(createSql);
        this.raw.exec(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${table}_pre_trial;`);
        this.raw.exec(`DROP TABLE ${table}_pre_trial;`);
        this.raw.exec('COMMIT;');
      } catch (err) {
        try { this.raw.exec('ROLLBACK;'); } catch { /* sem transação */ }
        throw err;
      } finally {
        this.raw.exec('PRAGMA foreign_keys = ON;');
      }
    };
    rebuildForTrial('vip_entitlements', `CREATE TABLE vip_entitlements (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
      character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
      product_id TEXT NOT NULL CHECK (product_id IN ('vip_7', 'vip_30', 'vip_trial_1')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
      starts_at TEXT NOT NULL, expires_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'admin'
        CHECK (source IN ('test_code', 'admin', 'reward', 'future_provider', 'prisma_purchase')),
      external_ref TEXT, idempotency_key TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
      'id, user_id, character_id, product_id, status, starts_at, expires_at, source, external_ref, idempotency_key, metadata_json, created_at, updated_at');
    this.raw.exec(`CREATE INDEX IF NOT EXISTS idx_vip_entitlements_status_expires
      ON vip_entitlements (status, expires_at)`);
    rebuildForTrial('entitlement_grants', `CREATE TABLE entitlement_grants (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
      product_id TEXT NOT NULL
        CHECK (product_id IN ('vip_7', 'vip_30', 'vip_trial_1', 'founder_pack')),
      source TEXT NOT NULL DEFAULT 'admin'
        CHECK (source IN ('test_code', 'admin', 'reward', 'future_provider', 'prisma_purchase')),
      external_ref TEXT, idempotency_key TEXT NOT NULL UNIQUE,
      duration_days INTEGER CHECK (duration_days IS NULL OR duration_days > 0),
      resulting_expires_at TEXT,
      founder_serial INTEGER CHECK (founder_serial IS NULL OR founder_serial >= 1),
      metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL)`,
      'id, user_id, character_id, product_id, source, external_ref, idempotency_key, duration_days, resulting_expires_at, founder_serial, metadata_json, created_at');
    this.raw.exec(`CREATE INDEX IF NOT EXISTS idx_entitlement_grants_user
      ON entitlement_grants (user_id, created_at)`);
    this.raw.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_entitlement_grants_external_ref
      ON entitlement_grants (external_ref) WHERE external_ref IS NOT NULL`);
    this.raw.exec("UPDATE characters SET server_id = 'galatico' WHERE server_id IS NULL OR server_id = ''");
  }

  // Passthrough síncrono só para testes/ops locais (não usar no app.js).
  prepare(sql) { return this.raw.prepare(sql); }

  async init() { return this; }

  async get(sql, params = []) {
    return this.raw.prepare(sql).get(...params) || undefined;
  }

  async all(sql, params = []) {
    return this.raw.prepare(sql).all(...params);
  }

  async run(sql, params = []) {
    const result = this.raw.prepare(sql).run(...params);
    return { changes: Number(result.changes) };
  }

  async transaction(fn) {
    if (this.txContext.getStore()) return fn(); // junta-se à transação exterior
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = await this.txContext.run(true, fn);
      this.raw.exec('COMMIT');
      return result;
    } catch (err) {
      try { this.raw.exec('ROLLBACK'); } catch { /* já sem transação */ }
      throw err;
    }
  }

  async ping() { this.raw.prepare('SELECT 1').get(); return true; }

  async close() { try { this.raw.close(); } catch { /* já fechado */ } }
}

class PostgresDb {
  constructor(databaseUrl) {
    this.kind = 'postgres';
    this.txContext = new AsyncLocalStorage();
    // require preguiçoso: modo local/SQLite não precisa do driver instalado.
    const { Pool, types } = require('pg');
    // COUNT/SUM voltam como int8/numeric (string) no pg; o app espera Number.
    types.setTypeParser(20, (value) => Number(value)); // int8
    types.setTypeParser(1700, (value) => Number(value)); // numeric
    this.pool = new Pool({
      ...parseDatabaseUrl(databaseUrl),
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      query_timeout: 15000,
    });
    // Erros de ligações idle não devem derrubar o processo nem vazar a URL.
    this.pool.on('error', (err) => {
      console.error(`[typemon-server] erro no pool Postgres: ${redactSecrets(err && err.message)}`);
    });
    this.ready = null;
  }

  async init() {
    if (!this.ready) {
      this.ready = (async () => {
        await this.pool.query(PG_SCHEMA);
        await this.pool.query(
          "ALTER TABLE characters ADD COLUMN IF NOT EXISTS server_id TEXT NOT NULL DEFAULT 'galatico'",
        );

        // 0.21.0: colunas aditivas com paridade SQLite.
        await this.pool.query("ALTER TABLE typemon_instances ADD COLUMN IF NOT EXISTS rank TEXT NOT NULL DEFAULT 'B'");
        await this.pool.query("ALTER TABLE typemon_instances ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'client_reported'");
        await this.pool.query('ALTER TABLE typemon_instances ADD COLUMN IF NOT EXISTS verified INTEGER NOT NULL DEFAULT 0');
        await this.pool.query('ALTER TABLE treasury_ledger ADD COLUMN IF NOT EXISTS listing_id TEXT');
        await this.pool.query('ALTER TABLE auctions ADD COLUMN IF NOT EXISTS extensions INTEGER NOT NULL DEFAULT 0');
        await this.pool.query('ALTER TABLE encounters ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0');
        await this.pool.query("ALTER TABLE encounters ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual'");
        await this.pool.query('ALTER TABLE encounters ADD COLUMN IF NOT EXISTS last_attempt_key TEXT');
        await this.pool.query('ALTER TABLE encounters ADD COLUMN IF NOT EXISTS last_attempt_json TEXT');
        await this.pool.query('ALTER TABLE encounters ADD COLUMN IF NOT EXISTS resolved_at TEXT');
        // 0.29.0 mundo habitado: paridade Postgres da presença no mapa.
        await this.pool.query('ALTER TABLE presence ADD COLUMN IF NOT EXISTS pos_x DOUBLE PRECISION');
        await this.pool.query('ALTER TABLE presence ADD COLUMN IF NOT EXISTS pos_y DOUBLE PRECISION');
        await this.pool.query("ALTER TABLE presence ADD COLUMN IF NOT EXISTS activity TEXT NOT NULL DEFAULT 'explorar'");
        await this.pool.query('ALTER TABLE flags ADD COLUMN IF NOT EXISTS resolved_by TEXT');
        // 0.33.0 VIP teste + 0.34.0 VIP por Prismas: alargar CHECKs no
        // Postgres (idempotente: só troca se não conhecer 'prisma_purchase').
        for (const [table, checks] of [
          ['vip_entitlements', [
            "product_id IN ('vip_7', 'vip_30', 'vip_trial_1')",
            "source IN ('test_code', 'admin', 'reward', 'future_provider', 'prisma_purchase')",
          ]],
          ['entitlement_grants', [
            "product_id IN ('vip_7', 'vip_30', 'vip_trial_1', 'founder_pack')",
            "source IN ('test_code', 'admin', 'reward', 'future_provider', 'prisma_purchase')",
          ]],
        ]) {
          const existing = await this.pool.query(
            `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
             WHERE conrelid = $1::regclass AND contype = 'c'
               AND (pg_get_constraintdef(oid) LIKE '%product_id%'
                 OR pg_get_constraintdef(oid) LIKE '%source%')`, [table]);
          if (existing.rows.some((r) => String(r.def).includes('prisma_purchase'))) continue;
          for (const row of existing.rows) {
            await this.pool.query(
              `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS "${row.conname}"`);
          }
          for (const [i, check] of checks.entries()) {
            await this.pool.query(
              `ALTER TABLE ${table} ADD CONSTRAINT ${table}_check_034_${i} CHECK (${check})`);
          }
        }
        await this.pool.query(
          "UPDATE characters SET server_id = 'galatico' WHERE server_id IS NULL OR server_id = ''",
        );
        return this;
      })();
    }
    return this.ready;
  }

  executor() {
    return this.txContext.getStore() || this.pool;
  }

  async query(sql, params) {
    try {
      return await this.executor().query(translateSqlForPostgres(sql), params);
    } catch (err) {
      // 23505 = unique_violation. O app.js reconhece /UNIQUE constraint/i
      // (mensagem do SQLite); normaliza sem perder o código original.
      if (err && err.code === '23505') {
        const wrapped = new Error(`UNIQUE constraint failed: ${err.constraint || 'unique'}`);
        wrapped.code = err.code;
        wrapped.constraint = err.constraint;
        throw wrapped;
      }
      throw err;
    }
  }

  async get(sql, params = []) {
    const result = await this.query(sql, params);
    return result.rows[0];
  }

  async all(sql, params = []) {
    const result = await this.query(sql, params);
    return result.rows;
  }

  async run(sql, params = []) {
    const result = await this.query(sql, params);
    return { changes: result.rowCount || 0 };
  }

  async transaction(fn) {
    if (this.txContext.getStore()) return fn(); // junta-se à transação exterior
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serializa transações entre instâncias (serial Fundador, supremos, escrow).
      await client.query('SELECT pg_advisory_xact_lock(727272)');
      const result = await this.txContext.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ligação perdida */ }
      throw err;
    } finally {
      client.release();
    }
  }

  async ping() {
    await this.executor().query('SELECT 1');
    return true;
  }

  async close() { await this.pool.end(); }
}

/** DATABASE_URL definido -> Postgres persistente; senão SQLite local. */
function createDatabase(config) {
  if (config.databaseUrl) return new PostgresDb(config.databaseUrl);
  return new SqliteDb(config.databasePath);
}

module.exports = {
  createDatabase,
  SqliteDb,
  PostgresDb,
  translateSqlForPostgres,
  parseDatabaseUrl,
  redactSecrets,
  SCHEMA,
  PG_SCHEMA,
};
