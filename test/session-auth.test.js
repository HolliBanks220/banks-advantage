import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import {
  createSessionValue,
  handleAuth,
  passwordMatches,
  readCookie,
  safeNext,
  sessionValueIsValid,
} from '../lib/session-auth.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const TEST_PASSWORD = 'session-test-secret';

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function withTestPassword(fn) {
  const previous = process.env.INTERNAL_PASSWORD_SHA256;
  const previousSecret = process.env.INTERNAL_SESSION_SECRET;
  delete process.env.INTERNAL_SESSION_SECRET;
  process.env.INTERNAL_PASSWORD_SHA256 = await sha256(TEST_PASSWORD);
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.INTERNAL_PASSWORD_SHA256;
    else process.env.INTERNAL_PASSWORD_SHA256 = previous;
    if (previousSecret === undefined) delete process.env.INTERNAL_SESSION_SECRET;
    else process.env.INTERNAL_SESSION_SECRET = previousSecret;
  }
}

function locationOf(response) {
  return response.headers.get('location');
}

test('login form gate redirects without a browser password prompt', async () => {
  await withTestPassword(async () => {
    const response = await handleAuth(new Request('https://banksadvantage.com/cwc'));
    assert.equal(response.status, 303);
    assert.equal(locationOf(response), '/login?next=%2Fcwc');
    assert.equal(response.headers.get('www-authenticate'), null);
  });
});

test('a wrong password does not set a session', async () => {
  await withTestPassword(async () => {
    const body = new URLSearchParams({ username: 'sophie', password: 'not-the-password', next: '/cwc' });
    const response = await handleAuth(new Request('https://banksadvantage.com/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    }));
    assert.equal(response.status, 303);
    assert.equal(locationOf(response), '/login?error=1&next=%2Fcwc');
    assert.equal(response.headers.get('set-cookie'), null);
  });
});

test('a correct password sets a 30-day cookie and returns to the requested page', async () => {
  await withTestPassword(async () => {
    const body = new URLSearchParams({ username: 'sophie', password: TEST_PASSWORD, next: '/cwc?tab=leads' });
    const response = await handleAuth(new Request('https://banksadvantage.com/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    }));
    assert.equal(response.status, 303);
    assert.equal(locationOf(response), '/cwc?tab=leads');
    const setCookie = response.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Max-Age=2592000/);
    const value = readCookie(setCookie, 'ba_session');
    assert.equal(await sessionValueIsValid(value), true);

    const again = await handleAuth(new Request('https://banksadvantage.com/cwc', {
      headers: { cookie: `ba_session=${value}` },
    }));
    assert.equal(again.continue, true);
    assert.equal(await passwordMatches(TEST_PASSWORD), true);
    assert.equal(await passwordMatches('not-the-password'), false);
  });
});

test('public pages and logout stay available', async () => {
  await withTestPassword(async () => {
    const home = await handleAuth(new Request('https://banksadvantage.com/'));
    const privacy = await handleAuth(new Request('https://banksadvantage.com/privacy-policy'));
    const sms = await handleAuth(new Request('https://banksadvantage.com/sms-terms'));
    assert.equal(home.continue, true);
    assert.equal(privacy.continue, true);
    assert.equal(sms.continue, true);
    const logout = await handleAuth(new Request('https://banksadvantage.com/logout'));
    assert.equal(locationOf(logout), '/login');
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  });
});

test('session cookies expire and external redirects are ignored', async () => {
  await withTestPassword(async () => {
    const value = await createSessionValue(1_000);
    assert.equal(await sessionValueIsValid(value, 1_000 + 60 * 60 * 24 * 31), false);
    assert.equal(safeNext('https://evil.example/cwc'), '/cwc');
    assert.equal(safeNext('//evil.example'), '/cwc');
    assert.equal(safeNext('/guide'), '/guide');
  });
});
