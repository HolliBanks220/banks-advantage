/**
 * HTTP Basic Auth for internal Banks Advantage pages.
 *
 * Any username is accepted. The password is checked by comparing
 * SHA-256(password) to INTERNAL_PASSWORD_SHA256 when that env var is set,
 * otherwise to the built-in hash. The plaintext password is not stored.
 */
import { next } from '@vercel/functions';

const DEFAULT_PASSWORD_SHA256 =
  'd5791f41b8968a5d43cb44f3ab37300f3a52b233f24c8b2056c0e3dca763c4ac';

const REALM = 'Banks Advantage Internal';

const PROTECTED_PAGES = [
  'cwc',
  'cwc_b715h306',
  'cwc_chiara',
  'cwc_devon',
  'design',
  'guide',
  'meeting1_v8',
  'salesdraft-tickets',
  'smith-review',
];

// Literal matcher so Vercel can analyze it at build time. The handler below
// is the source of truth and also covers .html forms, nested paths, and /api.
export const config = {
  runtime: 'nodejs',
  matcher: [
    '/cwc',
    '/cwc.html',
    '/cwc/:path*',
    '/cwc_b715h306',
    '/cwc_b715h306.html',
    '/cwc_b715h306/:path*',
    '/cwc_chiara',
    '/cwc_chiara.html',
    '/cwc_chiara/:path*',
    '/cwc_devon',
    '/cwc_devon.html',
    '/cwc_devon/:path*',
    '/design',
    '/design.html',
    '/design/:path*',
    '/guide',
    '/guide.html',
    '/guide/:path*',
    '/meeting1_v8',
    '/meeting1_v8.html',
    '/meeting1_v8/:path*',
    '/salesdraft-tickets',
    '/salesdraft-tickets.html',
    '/salesdraft-tickets/:path*',
    '/smith-review',
    '/smith-review.html',
    '/smith-review/:path*',
    '/api',
    '/api/:path*',
  ],
};

function expectedPasswordHash() {
  const fromEnv = process.env.INTERNAL_PASSWORD_SHA256;
  const value =
    typeof fromEnv === 'string' && fromEnv.trim() !== ''
      ? fromEnv.trim().toLowerCase()
      : DEFAULT_PASSWORD_SHA256;
  return /^[0-9a-f]{64}$/.test(value) ? value : null;
}

function normalizePath(pathname) {
  let path = pathname || '/';
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw path when it is not valid percent-encoding.
  }
  const segments = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return '/' + segments.join('/').toLowerCase();
}

function isPublicPath(path) {
  if (path === '/' || path === '/index' || path === '/index.html') return true;
  if (
    path === '/privacy-policy' ||
    path === '/privacy-policy.html' ||
    path.startsWith('/privacy-policy/')
  ) {
    return true;
  }
  if (
    path === '/sms-terms' ||
    path === '/sms-terms.html' ||
    path.startsWith('/sms-terms/')
  ) {
    return true;
  }
  return false;
}

function isProtectedPath(pathname) {
  const path = normalizePath(pathname);
  if (isPublicPath(path)) return false;
  if (path === '/api' || path.startsWith('/api/')) return true;
  return PROTECTED_PAGES.some(
    (name) =>
      path === `/${name}` ||
      path === `/${name}.html` ||
      path.startsWith(`/${name}/`),
  );
}

function passwordBytes(request) {
  const header = request.headers.get('authorization');
  if (!header) return null;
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
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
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

function unauthorized() {
  return new Response('Authentication required', {
    status: 401,
    headers: {
      'WWW-Authenticate': `Basic realm="${REALM}"`,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default async function middleware(request) {
  const url = new URL(request.url);
  if (!isProtectedPath(url.pathname)) return next();

  const expected = expectedPasswordHash();
  const password = passwordBytes(request);
  if (!expected || !password) return unauthorized();

  const actual = await sha256Hex(password);
  if (!hashesMatch(actual, expected)) return unauthorized();
  return next();
}
