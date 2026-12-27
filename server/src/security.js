'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(crypto.scrypt);

// Parâmetros scrypt (OWASP: N=2^14, r=8, p=1 é o mínimo recomendado).
const SCRYPT = { N: 16384, r: 8, p: 1, keyLen: 64, saltLen: 16 };

/** Hash de senha: scrypt com salt aleatório por usuário. Formato: scrypt$N$r$p$salt$hash (base64). */
async function hashPassword(password) {
  const salt = crypto.randomBytes(SCRYPT.saltLen);
  const derived = await scryptAsync(password, salt, SCRYPT.keyLen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p,
    salt.toString('base64'), Buffer.from(derived).toString('base64')].join('$');
}

/** Verificação em tempo constante. Retorna false para qualquer formato inválido. */
async function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, 'base64');
    const derived = Buffer.from(await scryptAsync(
      password, Buffer.from(saltB64, 'base64'), expected.length,
      { N: Number(n), r: Number(r), p: Number(p) },
    ));
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// Hash descartável para igualar o tempo de resposta quando o usuário não existe
// (evita enumerar contas pelo tempo de login). Gerado uma vez, sem senha real.
let dummyHashPromise = null;
function dummyPasswordHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(crypto.randomBytes(24).toString('base64'));
  }
  return dummyHashPromise;
}

/** Token opaco de sessão: 256 bits aleatórios. Só o hash SHA-256 vai para o banco. */
function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

/** Comparação em tempo constante de segredos (ex.: token de admin), via hash. */
function secretEquals(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(hashToken(provided), 'hex');
  const b = Buffer.from(hashToken(expected), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function newId() {
  return crypto.randomUUID();
}

module.exports = {
  hashPassword,
  verifyPassword,
  dummyPasswordHash,
  generateToken,
  hashToken,
  secretEquals,
  newId,
};
