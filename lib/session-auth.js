/**
 * Form login for internal pages.
 * Any non-empty username is accepted. The password is checked the same way
 * as before: SHA-256 compared with INTERNAL_PASSWORD_SHA256, or the built-in
 * hash when that env var is unset. The plaintext password is never stored.
 * A signed cookie replaces the browser's Basic Auth prompt.
 */

const DEFAULT_PASSWORD_SHA256 =
  'd5791f41b8968a5d43cb44f3ab37300f3a52b233f24c8b2056c0e3dca763c4ac';

const COOKIE_NAME = 'ba_session';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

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

export function expectedPasswordHash() {
  const fromEnv = process.env.INTERNAL_PASSWORD_SHA256;
  const value =
    typeof fromEnv === 'string' && fromEnv.trim() !== ''
      ? fromEnv.trim().toLowerCase()
      : DEFAULT_PASSWORD_SHA256;
  return /^[0-9a-f]{64}$/.test(value) ? value : null;
}

function sessionKey() {
  const fromEnv = process.env.INTERNAL_SESSION_SECRET;
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim();
  return expectedPasswordHash();
}

export function normalizePath(pathname) {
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

export function isPublicPath(pathname) {
  const path = normalizePath(pathname);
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
  if (path === '/login' || path === '/login.html' || path === '/logout') return true;
  return false;
}

export function isProtectedPath(pathname) {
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

export function safeNext(value) {
  if (typeof value !== 'string') return '/cwc';
  const trimmed = value.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return '/cwc';
  if (trimmed.includes('://') || /[\r\n]/.test(trimmed)) return '/cwc';
  return trimmed;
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

export async function passwordMatches(password) {
  const expected = expectedPasswordHash();
  if (!expected || typeof password !== 'string' || password.length === 0) return false;
  const actual = await sha256Hex(new TextEncoder().encode(password));
  return hashesMatch(actual, expected);
}

async function hmacHex(message) {
  const keyMaterial = sessionKey();
  if (!keyMaterial) return '';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(keyMaterial),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  const view = new Uint8Array(sig);
  let hex = '';
  for (let i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, '0');
  return hex;
}

export async function createSessionValue(nowSeconds = Math.floor(Date.now() / 1000)) {
  const exp = nowSeconds + MAX_AGE_SECONDS;
  const sig = await hmacHex(String(exp));
  return `${exp}.${sig}`;
}

export async function sessionValueIsValid(value, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/i.exec(value);
  if (!match) return false;
  const exp = Number(match[1]);
  if (!Number.isSafeInteger(exp)) return false;
  if (exp <= nowSeconds) return false;
  if (exp - nowSeconds > MAX_AGE_SECONDS + 120) return false;
  const expected = await hmacHex(String(exp));
  return hashesMatch(expected.toLowerCase(), match[2].toLowerCase());
}

export function readCookie(header, name) {
  if (!header) return '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
}

function cookieAttributes(maxAge) {
  return `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

export function sessionCookieHeader(value) {
  return `${COOKIE_NAME}=${value}; ${cookieAttributes(MAX_AGE_SECONDS)}`;
}

export function clearSessionCookieHeader() {
  return `${COOKIE_NAME}=; ${cookieAttributes(0)}`;
}

function redirect(location, setCookie) {
  const headers = new Headers({
    Location: location,
    'Cache-Control': 'no-store',
  });
  if (setCookie) headers.set('Set-Cookie', setCookie);
  return new Response(null, { status: 303, headers });
}

function continueResult(headers) {
  return headers ? { continue: true, headers } : { continue: true };
}

export async function requestHasSession(request) {
  const value = readCookie(request.headers.get('cookie'), COOKIE_NAME);
  return sessionValueIsValid(value);
}

async function passwordFromBasicHeader(header) {
  if (!header) return '';
  const match = /^Basic\s+([A-Za-z0-9+/_=-]+)\s*$/i.exec(header);
  if (!match) return '';
  let binary;
  try {
    binary = atob(match[1]);
  } catch {
    return '';
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 0xff;
  const separator = bytes.indexOf(0x3a);
  if (separator === -1) return '';
  return new TextDecoder().decode(bytes.subarray(separator + 1));
}

export async function handleAuth(request) {
  const url = new URL(request.url);
  const path = normalizePath(url.pathname);

  if (path === '/logout') {
    return redirect('/login', clearSessionCookieHeader());
  }

  if (path === '/login' || path === '/login.html') {
    if (request.method === 'POST') return submitLogin(request, url);
    return continueResult({ 'cache-control': 'no-store' });
  }

  if (!isProtectedPath(path)) return continueResult();

  if (await requestHasSession(request)) return continueResult();

  const basicPassword = await passwordFromBasicHeader(request.headers.get('authorization'));
  if (basicPassword && (await passwordMatches(basicPassword))) return continueResult();

  if (path === '/api' || path.startsWith('/api/')) {
    return new Response('Sign in required', {
      status: 401,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  const nextPath = safeNext(url.pathname + url.search);
  return redirect(`/login?next=${encodeURIComponent(nextPath)}`);
}

async function submitLogin(request, url) {
  let username = '';
  let password = '';
  let nextValue = url.searchParams.get('next') || '';
  try {
    const form = await request.formData();
    username = String(form.get('username') || '');
    password = String(form.get('password') || '');
    if (form.get('next')) nextValue = String(form.get('next'));
  } catch {
    username = '';
    password = '';
  }
  const destination = safeNext(nextValue);
  if (!username.trim() || !(await passwordMatches(password))) {
    return redirect(`/login?error=1&next=${encodeURIComponent(destination)}`);
  }
  const session = await createSessionValue();
  return redirect(destination, sessionCookieHeader(session));
}
