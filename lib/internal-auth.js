/**
 * Shared Basic Auth check for middleware and /api routes.
 * Any username is accepted. The password is compared as SHA-256 hex.
 * INTERNAL_PASSWORD_SHA256 overrides the built-in hash when it is set.
 * The plaintext password is never stored.
 */

export const REALM = 'Banks Advantage Internal';

export const DEFAULT_PASSWORD_SHA256 =
  '9f557a1f18a64decf62672a04a1f85041c82217f2acc95969b3684030ac3e8da';

export function expectedPasswordHash() {
  const fromEnv = process.env.INTERNAL_PASSWORD_SHA256;
  const value =
    typeof fromEnv === 'string' && fromEnv.trim() !== ''
      ? fromEnv.trim().toLowerCase()
      : DEFAULT_PASSWORD_SHA256;
  return /^[0-9a-f]{64}$/.test(value) ? value : null;
}

export function passwordBytesFromHeader(header) {
  if (!header || typeof header !== 'string') return null;
  const match = /^Basic\s+([A-Za-z0-9+/_=-]+)\s*$/i.exec(header);
  if (!match) return null;
  let binary;
  try {
    binary = atob(match[1]);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 0xff;
  const separator = bytes.indexOf(0x3a);
  if (separator === -1) return null;
  return bytes.subarray(separator + 1);
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, '0');
  return hex;
}

function hashesMatch(actual, expected) {
  if (actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < actual.length; i++) {
    mismatch |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function verifyAuthorizationHeader(header) {
  const expected = expectedPasswordHash();
  const password = passwordBytesFromHeader(header);
  if (!expected || !password) return false;
  const actual = await sha256Hex(password);
  return hashesMatch(actual, expected);
}

export function unauthorizedResponse() {
  return new Response('Authentication required', {
    status: 401,
    headers: {
      'WWW-Authenticate': `Basic realm="${REALM}"`,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function rejectUnauthorized(res) {
  res.setHeader('WWW-Authenticate', `Basic realm="${REALM}"`);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(401).send('Authentication required');
}
