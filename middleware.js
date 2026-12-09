/**
 * Gates internal pages with a signed session cookie.
 * The login form is a normal HTML form so a password manager can fill it.
 * Username and password rules are unchanged: any username, and the password
 * is checked against INTERNAL_PASSWORD_SHA256 or the built-in hash.
 */
import { next } from '@vercel/functions';
import { handleAuth } from './lib/session-auth.js';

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
    '/login',
    '/login.html',
    '/logout',
  ],
};

export default async function middleware(request) {
  const result = await handleAuth(request);
  if (result instanceof Response) return result;
  if (result?.headers) return next({ headers: result.headers });
  return next();
}
