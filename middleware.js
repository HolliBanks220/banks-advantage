/**
 * HTTP Basic Auth for internal Banks Advantage pages.
 *
 * Any username is accepted. The password is checked by comparing
 * SHA-256(password) to INTERNAL_PASSWORD_SHA256 when that env var is set,
 * otherwise to the built-in hash. The plaintext password is not stored.
 */
import { next } from '@vercel/functions';
import { unauthorizedResponse, verifyAuthorizationHeader } from './lib/internal-auth.js';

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

export default async function middleware(request) {
  const url = new URL(request.url);
  if (!isProtectedPath(url.pathname)) return next();
  if (!(await verifyAuthorizationHeader(request.headers.get('authorization')))) {
    return unauthorizedResponse();
  }
  return next();
}
