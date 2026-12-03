/**
 * Client records for Meeting 1, stored in Upstash Redis over REST.
 * The Vercel Marketplace integration is preferred:
 * KV_REST_API_URL and KV_REST_API_TOKEN.
 * If that pair is missing, UPSTASH_REDIS_REST_URL and
 * UPSTASH_REDIS_REST_TOKEN are used instead.
 * The URL and token always come from the same pair.
 */

const HASH_KEY = 'banks-advantage:meeting1:records';
const ID_RE = /^c_[A-Za-z0-9_-]{4,80}$/;
const MAX_BYTES = 400_000;

function pair(urlName, tokenName) {
  const url = String(process.env[urlName] || '').trim();
  const token = String(process.env[tokenName] || '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

export function redisEnv() {
  return pair('KV_REST_API_URL', 'KV_REST_API_TOKEN')
    || pair('UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN');
}

export function isValidClientId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function summarizeData(data) {
  const name = String(data?.c1name || '').trim().slice(0, 200);
  if (!name) return null;
  const partner = String(data?.c2name || '').trim().slice(0, 200);
  const couple = data?.isCouple !== false && partner !== '';
  const who = couple ? `${name} & ${partner}` : name;
  const date = String(data?.mdate || '').trim().slice(0, 40);
  const label = date ? `${who} · ${date}` : who;
  return { name: who, date, label };
}

function parseStored(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function pairsToMap(result) {
  if (!result) return {};
  if (Array.isArray(result)) {
    const out = {};
    for (let i = 0; i < result.length; i += 2) {
      out[result[i]] = result[i + 1];
    }
    return out;
  }
  if (typeof result === 'object') return result;
  return {};
}

async function command(args) {
  const env = redisEnv();
  if (!env) {
    const err = new Error('storage_not_connected');
    err.code = 'storage_not_connected';
    throw err;
  }
  let res;
  try {
    res = await fetch(env.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
  } catch {
    const err = new Error('storage_error');
    err.code = 'storage_error';
    throw err;
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok || !payload || payload.error) {
    const err = new Error('storage_error');
    err.code = 'storage_error';
    throw err;
  }
  return payload.result;
}

export function normalizeIncoming(body) {
  const data = body?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  let encoded;
  try {
    encoded = JSON.stringify(data);
  } catch {
    return null;
  }
  if (encoded.length > MAX_BYTES) return null;
  const summary = summarizeData(data);
  if (!summary) return null;
  return { data, ...summary };
}

export async function listClients() {
  const map = pairsToMap(await command(['HGETALL', HASH_KEY]));
  const clients = [];
  for (const [id, raw] of Object.entries(map)) {
    if (!isValidClientId(id)) continue;
    const record = parseStored(raw);
    if (!record) continue;
    clients.push({
      id,
      label: record.label || 'Client',
      name: record.name || '',
      date: record.date || '',
      updatedAt: record.updatedAt || '',
      createdAt: record.createdAt || '',
    });
  }
  clients.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return clients;
}

export async function getClient(id) {
  if (!isValidClientId(id)) return null;
  const record = parseStored(await command(['HGET', HASH_KEY, id]));
  if (!record) return null;
  return { id, ...record };
}

export async function saveClient(id, body) {
  if (!isValidClientId(id)) {
    const err = new Error('invalid_id');
    err.code = 'invalid_id';
    throw err;
  }
  const incoming = normalizeIncoming(body);
  if (!incoming) {
    const err = new Error('invalid_record');
    err.code = 'invalid_record';
    throw err;
  }
  const existing = parseStored(await command(['HGET', HASH_KEY, id]));
  const now = new Date().toISOString();
  const record = {
    id,
    label: incoming.label,
    name: incoming.name,
    date: incoming.date,
    data: incoming.data,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  await command(['HSET', HASH_KEY, id, JSON.stringify(record)]);
  return record;
}

export async function deleteClient(id) {
  if (!isValidClientId(id)) return false;
  const removed = await command(['HDEL', HASH_KEY, id]);
  return Number(removed) > 0;
}
