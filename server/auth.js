// Password hashing and signed login tokens, using only Node's crypto.
import { randomBytes, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, 'hex'));
}

const sign = (text, secret) => createHmac('sha256', secret).update(text).digest('base64url');

export function createToken(userId, secret, ttlMs = 24 * 60 * 60 * 1000) {
  const body = Buffer.from(JSON.stringify({ id: userId, exp: Date.now() + ttlMs })).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

// Returns the user id, or null if the token is fake or expired.
export function readToken(token, secret) {
  const [body, signature] = String(token).split('.');
  if (!body || !signature) return null;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const { id, exp } = JSON.parse(Buffer.from(body, 'base64url'));
  return exp > Date.now() ? id : null;
}
