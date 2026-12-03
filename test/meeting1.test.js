import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { computePicture, formatMoney, repairLegacySnapshot } from '../meeting1-calc.js';
import { verifyAuthorizationHeader } from '../lib/internal-auth.js';
import { handleCollection } from '../lib/meeting1-http.js';
import { listClients, redisEnv, saveClient } from '../lib/meeting1-store.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

function basic(user, pass) {
  return 'Basic ' + Buffer.from(`${user}:${pass}`, 'utf8').toString('base64');
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

test('retirement gap uses active income, healthcare, and the right survivor', () => {
  const picture = computePicture({
    isCouple: true,
    desired: 5000,
    healthcare: 0,
    income: [
      { src: 'Social Security', own: 'c1', amt: 2000, timing: 'now', death: 'ss_higher' },
      { src: 'Social Security', own: 'c2', amt: 1500, timing: 'now', death: 'ss_higher' },
      { src: 'Pension', own: 'c1', amt: 1000, timing: 'now', death: 'stops' },
    ],
  });
  assert.equal(picture.bothIncome, 4500);
  assert.equal(picture.bothGap.amount, 500);
  assert.equal(picture.ifC1Passes, 2000);
  assert.equal(picture.c1Gap.amount, 3000);
  assert.equal(picture.ifC2Passes, 3000);
  assert.equal(picture.c2Gap.amount, 2000);
  assert.equal(picture.bothGap.text, '$500');
});

test('a checked duplicate row still counts, and future income does not', () => {
  const picture = computePicture({
    desired: 2000,
    income: [
      { src: 'Pension', own: 'c1', amt: 800, timing: 'starts_age', death: 'cont', dup: true },
      { src: 'Social Security', own: 'c1', amt: 1200, timing: 'stops_age', death: 'cont', dup: true },
    ],
  });
  assert.equal(picture.bothIncome, 1200);
  assert.equal(picture.bothGap.amount, 800);
});

test('healthcare is part of the need and wages are not', () => {
  const picture = computePicture({
    desired: 1000,
    healthcare: 500,
    income: [{ src: 'Pension', own: 'c1', amt: 1000, timing: 'now', death: 'cont' }],
    jobs: [{ who: 'c1', amt: 4000 }, { who: 'c2', amt: 1000 }],
  });
  assert.equal(picture.need, 1500);
  assert.equal(picture.bothGap.amount, 500);
  assert.equal(picture.jobIncome, 5000);
  assert.equal(picture.bothGap.text, '$500');
});

test('single clients ignore client 2 rows', () => {
  const picture = computePicture({
    isCouple: false,
    desired: 1000,
    income: [
      { src: 'Social Security', own: 'c1', amt: 1000, timing: 'now', death: 'ss_higher' },
      { src: 'Social Security', own: 'c2', amt: 5000, timing: 'now', death: 'ss_higher' },
    ],
  });
  assert.equal(picture.bothIncome, 1000);
  assert.equal(picture.bothGap.covered, true);
  assert.equal(picture.ifC1Passes, 0);
});

test('joint income follows the death choice and unknown death is zero for the survivor', () => {
  const kept = computePicture({
    desired: 2000,
    income: [{ src: 'Rental Income', own: 'joint', amt: 2000, timing: 'now', death: 'cont' }],
  });
  assert.equal(kept.ifC1Passes, 2000);
  assert.equal(kept.ifC2Passes, 2000);
  const unknown = computePicture({
    desired: 2000,
    income: [{ src: 'Rental Income', own: 'joint', amt: 2000, timing: 'now', death: '' }],
  });
  assert.equal(unknown.bothIncome, 2000);
  assert.equal(unknown.ifC1Passes, 0);
});

test('pension survivorship is half or the entered reduced amount', () => {
  const half = computePicture({
    desired: 2000,
    income: [{ src: 'Pension', own: 'c1', amt: 2000, timing: 'now', death: 'js50' }],
  });
  assert.equal(half.ifC1Passes, 1000);
  assert.equal(half.ifC2Passes, 2000);
  const reduced = computePicture({
    desired: 2000,
    income: [{ src: 'Pension', own: 'c1', amt: 2000, timing: 'now', death: 'reduced', red: 400 }],
  });
  assert.equal(reduced.ifC1Passes, 400);
});

test('savings draw uses the older real age and otherwise says age 65', () => {
  const known = computePicture({ c1Age: 70, c2Age: 66, accounts: [{ balance: 120000 }] });
  assert.equal(known.drawAge, 70);
  assert.equal(known.drawYears, 20);
  assert.equal(Math.round(known.drawMonthly), 500);
  assert.equal(known.drawAssumed, false);
  const assumed = computePicture({ accounts: [{ balance: 300000 }] });
  assert.equal(assumed.drawAge, 65);
  assert.equal(assumed.drawAssumed, true);
  assert.equal(Math.round(assumed.drawMonthly), 1000);
});

test('negative money is ignored and zero still formats as dollars', () => {
  const picture = computePicture({
    desired: -50,
    income: [{ src: 'Pension', own: 'c1', amt: -20, timing: 'now', death: 'cont' }],
    liabilities: [{ pay: 250 }, { pay: -10 }],
  });
  assert.equal(picture.desired, 0);
  assert.equal(picture.bothIncome, 0);
  assert.equal(picture.liabilityMonthly, 250);
  assert.equal(picture.bothGap.text, '—');
  assert.equal(formatMoney(0), '$0');
  assert.equal(formatMoney(1200.4), '$1,200');
});

test('legacy current-income notes stored in the amount field are moved back', () => {
  const repaired = repairLegacySnapshot({
    ci: [{ src: 'School', amt: 'retires in June', stopAge: '', note: '' }],
  });
  assert.equal(repaired.ci[0].amt, '');
  assert.equal(repaired.ci[0].note, 'retires in June');
  const kept = repairLegacySnapshot({ ci: [{ amt: '2400', note: '' }] });
  assert.equal(kept.ci[0].amt, '2400');
});

test('basic auth accepts any username and only the hashed password', async () => {
  const previous = process.env.INTERNAL_PASSWORD_SHA256;
  process.env.INTERNAL_PASSWORD_SHA256 = await sha256('correct-horse');
  try {
    assert.equal(await verifyAuthorizationHeader(basic('holli', 'correct-horse')), true);
    assert.equal(await verifyAuthorizationHeader(basic('', 'correct-horse')), true);
    assert.equal(await verifyAuthorizationHeader(basic('holli', 'wrong')), false);
    assert.equal(await verifyAuthorizationHeader(null), false);
    assert.equal(await verifyAuthorizationHeader('Bearer token'), false);
  } finally {
    if (previous === undefined) delete process.env.INTERNAL_PASSWORD_SHA256;
    else process.env.INTERNAL_PASSWORD_SHA256 = previous;
  }
});

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  };
}

function mockRedis(store) {
  const original = global.fetch;
  global.fetch = async (_url, options) => {
    const command = JSON.parse(options.body);
    const [op, , field, value] = command;
    if (op === 'HGETALL') {
      const flat = [];
      for (const [id, record] of store) flat.push(id, JSON.stringify(record));
      return Response.json({ result: flat });
    }
    if (op === 'HGET') {
      return Response.json({ result: store.has(field) ? JSON.stringify(store.get(field)) : null });
    }
    if (op === 'HSET') {
      store.set(field, JSON.parse(value));
      return Response.json({ result: 1 });
    }
    if (op === 'HDEL') {
      const removed = store.delete(field) ? 1 : 0;
      return Response.json({ result: removed });
    }
    return Response.json({ error: 'bad command' }, { status: 400 });
  };
  return () => { global.fetch = original; };
}

test('Marketplace KV credentials are used before the Upstash names', () => {
  const keys = [
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.KV_REST_API_URL = 'https://kv.example/';
    process.env.KV_REST_API_TOKEN = 'kv-token';
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash.example';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-token';
    assert.deepEqual(redisEnv(), { url: 'https://kv.example', token: 'kv-token' });

    delete process.env.KV_REST_API_TOKEN;
    assert.deepEqual(redisEnv(), { url: 'https://upstash.example', token: 'upstash-token' });

    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    assert.equal(redisEnv(), null);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test('api requires auth, reports missing storage, and round-trips a record', async () => {
  const previousHash = process.env.INTERNAL_PASSWORD_SHA256;
  const previousUrl = process.env.UPSTASH_REDIS_REST_URL;
  const previousToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.KV_REST_API_URL;
  delete process.env.KV_REST_API_TOKEN;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.INTERNAL_PASSWORD_SHA256 = await sha256('correct-horse');
  const auth = { authorization: basic('advisor', 'correct-horse') };

  const missing = mockRes();
  await handleCollection({ method: 'GET', headers: auth, query: {}, url: '/api/meeting1-clients' }, missing);
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.body.error, 'storage_not_connected');

  const denied = mockRes();
  await handleCollection({ method: 'GET', headers: {}, query: {}, url: '/api/meeting1-clients' }, denied);
  assert.equal(denied.statusCode, 401);
  assert.match(denied.headers['www-authenticate'], /Banks Advantage Internal/);

  process.env.UPSTASH_REDIS_REST_URL = 'https://example.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'token';
  const store = new Map();
  const restore = mockRedis(store);
  try {
    const created = mockRes();
    await handleCollection({
      method: 'PUT',
      headers: auth,
      query: { id: 'c_testclient_abcd1234abcd1234' },
      url: '/api/meeting1-clients/c_testclient_abcd1234abcd1234',
      body: {
        data: {
          c1name: 'Ada Lovelace',
          c2name: 'Charles Babbage',
          isCouple: true,
          mdate: '12/3/2026',
          accounts: [{ type: 'annuity', balance: '50000', phase: 'gir', girIncome: '400' }],
          ci: [{ src: 'School', amt: '3000', stopAge: '65', note: 'retires' }],
        },
      },
    }, created);
    assert.equal(created.statusCode, 200);
    assert.equal(created.body.client.label, 'Ada Lovelace & Charles Babbage · 12/3/2026');
    assert.equal(created.body.client.data.accounts[0].girIncome, '400');

    const listed = await listClients();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].name, 'Ada Lovelace & Charles Babbage');

    const loaded = mockRes();
    await handleCollection({
      method: 'GET',
      headers: auth,
      query: { id: 'c_testclient_abcd1234abcd1234' },
      url: '/api/meeting1-clients/c_testclient_abcd1234abcd1234',
    }, loaded);
    assert.equal(loaded.body.client.data.ci[0].amt, '3000');

    const removed = mockRes();
    await handleCollection({
      method: 'DELETE',
      headers: auth,
      query: {},
      url: '/api/meeting1-clients/c_testclient_abcd1234abcd1234',
    }, removed);
    assert.equal(removed.statusCode, 200);
    assert.equal((await listClients()).length, 0);

    const nameless = mockRes();
    await saveClient('c_nonameclient_abcd1234abcd1234', { data: { c1name: '   ' } }).catch((error) => {
      nameless.body = { error: error.code };
    });
    assert.equal(nameless.body.error, 'invalid_record');
  } finally {
    restore();
    if (previousHash === undefined) delete process.env.INTERNAL_PASSWORD_SHA256;
    else process.env.INTERNAL_PASSWORD_SHA256 = previousHash;
    if (previousUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = previousUrl;
    if (previousToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = previousToken;
  }
});
