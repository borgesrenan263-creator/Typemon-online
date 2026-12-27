'use strict';

/**
 * Registo de supremos limitados (0.9.0).
 *
 * Um "supremo" é uma variante rara identificada por
 *   variant_key = "<species_id>:<class>:<rank>:<shiny|normal>"
 * ex.: "aurorion:lendario:sss:shiny".
 *
 * O limite de oferta (supply_limit) é POR species/variant_key e depende
 * apenas da classe + ser SSS + ser shiny (tabela abaixo). Ranks abaixo de
 * SSS (SS/S/A) caem no tier "shiny" ou no tier base da classe, mas cada
 * variant_key tem o seu próprio contador — ex.: mitico SS shiny e mitico
 * S shiny são variantes distintas, cada uma com limite 15.
 *
 * Tabela de tiers (supply_limit por species/variant):
 *   classe     base  shiny  sss    sss+shiny
 *   lendario    50     25     25        10
 *   mitico      25     15     15         5
 *   galactico   15     10      8         3
 *
 * Ou seja: lendario_sss_shiny=10, mitico_sss_shiny=5,
 * galactico_sss_shiny=3, mitico=25, galactico=15 (valores pedidos).
 */

const SUPREME_CLASSES = {
  lendario: { base: 50, shiny: 25, sss: 25, sss_shiny: 10 },
  mitico: { base: 25, shiny: 15, sss: 15, sss_shiny: 5 },
  galactico: { base: 15, shiny: 10, sss: 8, sss_shiny: 3 },
};

// Aliases aceites (com/sem acentos, PT/EN) -> classe canónica.
const CLASS_ALIASES = {
  lendario: 'lendario', lendaria: 'lendario', legendary: 'lendario',
  mitico: 'mitico', mitica: 'mitico', mythic: 'mitico', mythical: 'mitico',
  galactico: 'galactico', galactica: 'galactico', galactic: 'galactico',
};

const SUPREME_RANKS = new Set(['SSS', 'SS', 'S', 'A']);
const SPECIES_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function stripAccents(text) {
  return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeClass(value) {
  if (typeof value !== 'string') return null;
  const key = stripAccents(value.trim().toLowerCase());
  return CLASS_ALIASES[key] || null;
}

function normalizeRank(value) {
  if (typeof value !== 'string') return null;
  const rank = value.trim().toUpperCase();
  return SUPREME_RANKS.has(rank) ? rank : null;
}

/** Tier + limite para (classe, rank, shiny). Assume classe/rank já normalizados. */
function tierFor(className, rank, shiny) {
  const table = SUPREME_CLASSES[className];
  const isSss = rank === 'SSS';
  let suffix;
  if (isSss && shiny) suffix = 'sss_shiny';
  else if (isSss) suffix = 'sss';
  else if (shiny) suffix = 'shiny';
  else suffix = 'base';
  return {
    tier: suffix === 'base' ? className : `${className}_${suffix}`,
    supplyLimit: table[suffix],
  };
}

/**
 * Normaliza um pedido de variante. Aceita {species_id, class, rank, shiny}
 * ou {variant_key}. Devolve null se inválido (o chamador traduz para 400).
 */
function normalizeSupremeVariant(input) {
  if (!input || typeof input !== 'object') return null;
  let { species_id: speciesId, class: classRaw, rank: rankRaw, shiny } = input;
  if (typeof input.variant_key === 'string' && input.variant_key.trim()) {
    const parsed = parseVariantKey(input.variant_key.trim());
    if (!parsed) return null;
    speciesId = parsed.species_id;
    classRaw = parsed.class;
    rankRaw = parsed.rank;
    shiny = parsed.shiny;
  }
  if (typeof speciesId !== 'string' || !SPECIES_ID_RE.test(speciesId)) return null;
  const className = normalizeClass(classRaw);
  const rank = normalizeRank(rankRaw);
  if (!className || !rank) return null;
  const isShiny = shiny === true || shiny === 1 || shiny === 'shiny' || shiny === 'true';
  const { tier, supplyLimit } = tierFor(className, rank, isShiny);
  return {
    species_id: speciesId,
    class: className,
    rank,
    shiny: isShiny,
    tier,
    supply_limit: supplyLimit,
    variant_key: `${speciesId}:${className}:${rank.toLowerCase()}:${isShiny ? 'shiny' : 'normal'}`,
  };
}

/** Parse estrito de variant_key; devolve null se não for uma variante válida. */
function parseVariantKey(variantKey) {
  if (typeof variantKey !== 'string') return null;
  const parts = variantKey.trim().toLowerCase().split(':');
  if (parts.length !== 4) return null;
  const [speciesId, classRaw, rankRaw, shinyRaw] = parts;
  if (!SPECIES_ID_RE.test(speciesId)) return null;
  const className = normalizeClass(classRaw);
  const rank = normalizeRank(rankRaw);
  if (!className || !rank) return null;
  if (shinyRaw !== 'shiny' && shinyRaw !== 'normal') return null;
  const shiny = shinyRaw === 'shiny';
  const { tier, supplyLimit } = tierFor(className, rank, shiny);
  return {
    species_id: speciesId,
    class: className,
    rank,
    shiny,
    tier,
    supply_limit: supplyLimit,
    variant_key: `${speciesId}:${className}:${rank.toLowerCase()}:${shinyRaw}`,
  };
}

/** "#01/10", "#03/3" — serial com zero à esquerda até à largura do limite. */
function serialLabel(serial, supplyLimit) {
  const width = Math.max(2, String(supplyLimit).length);
  return `#${String(serial).padStart(width, '0')}/${supplyLimit}`;
}

/** Catálogo público de tiers (para GET /supremes e documentação). */
function tierCatalog() {
  const catalog = [];
  for (const [className, table] of Object.entries(SUPREME_CLASSES)) {
    for (const suffix of ['base', 'shiny', 'sss', 'sss_shiny']) {
      catalog.push({
        tier: suffix === 'base' ? className : `${className}_${suffix}`,
        class: className,
        requires_rank_sss: suffix === 'sss' || suffix === 'sss_shiny',
        requires_shiny: suffix === 'shiny' || suffix === 'sss_shiny',
        supply_limit: table[suffix],
      });
    }
  }
  return catalog;
}

/**
 * 0.24.0 — variante suprema OFICIAL (encontro rolado pelo servidor).
 * Espelha a regra do jogo (data.gd supreme_tier_for): SSS+shiny de
 * qualquer classe é supremo; mítico/galáctico são sempre supremos;
 * lendário comum não é. A chave é por espécie+classe+tier (não por
 * rank/shiny soltos), para o limite global não fragmentar por rank.
 * Devolve null quando o exemplar não é supremo.
 */
function officialSupremeVariant(speciesId, className, rank, shiny) {
  const cls = normalizeClass(className || '');
  if (!cls || typeof speciesId !== 'string' || !SPECIES_ID_RE.test(speciesId)) return null;
  const rk = String(rank || '').trim().toUpperCase();
  const isShiny = shiny === true || shiny === 1;
  let tier = null;
  if (rk === 'SSS' && isShiny) tier = `${cls}_sss_shiny`;
  else if (cls === 'mitico' || cls === 'galactico') tier = cls;
  if (!tier) return null;
  const supplyLimit = { galactico_sss_shiny: 3, mitico_sss_shiny: 5,
    lendario_sss_shiny: 10, galactico: 15, mitico: 25 }[tier];
  return {
    species_id: speciesId, class: cls, rank: rk, shiny: isShiny, tier,
    supply_limit: supplyLimit,
    variant_key: `${speciesId}:${cls}:${tier}`,
  };
}

module.exports = {
  officialSupremeVariant,
  SUPREME_CLASSES,
  SUPREME_RANKS,
  normalizeClass,
  normalizeRank,
  tierFor,
  normalizeSupremeVariant,
  parseVariantKey,
  serialLabel,
  tierCatalog,
};
