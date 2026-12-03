import { rejectUnauthorized, verifyAuthorizationHeader } from './internal-auth.js';
import {
  deleteClient,
  getClient,
  isValidClientId,
  listClients,
  redisEnv,
  saveClient,
} from './meeting1-store.js';

function send(res, status, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}

function storageFailure(res, error) {
  if (error?.code === 'storage_not_connected') {
    send(res, 503, {
      ok: false,
      error: 'storage_not_connected',
      message: 'Storage not connected. Client records stay on this device until Redis is connected in Vercel.',
    });
    return;
  }
  send(res, 502, {
    ok: false,
    error: 'storage_error',
    message: 'Storage could not be reached. The record is still on this device.',
  });
}

async function readJson(req) {
  if (Buffer.isBuffer(req.body)) {
    try {
      return JSON.parse(req.body.toString('utf8'));
    } catch {
      return null;
    }
  }
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

function headerOf(req) {
  const headers = req.headers || {};
  return headers.authorization || headers.Authorization || '';
}

export function idFromRequest(req) {
  const queryId = req.query?.id;
  if (typeof queryId === 'string' && queryId) return queryId;
  if (Array.isArray(queryId) && queryId[0]) return String(queryId[0]);
  const path = String(req.url || '').split('?')[0];
  const parts = path.split('/').filter(Boolean);
  const idx = parts.indexOf('meeting1-clients');
  if (idx >= 0 && parts[idx + 1]) return decodeURIComponent(parts[idx + 1]);
  return '';
}

async function guard(req, res) {
  if (await verifyAuthorizationHeader(headerOf(req))) return true;
  rejectUnauthorized(res);
  return false;
}

export async function handleCollection(req, res) {
  if (!(await guard(req, res))) return;
  const method = String(req.method || 'GET').toUpperCase();
  if (!redisEnv() && method !== 'OPTIONS') {
    storageFailure(res, { code: 'storage_not_connected' });
    return;
  }
  try {
    if (method === 'GET') {
      const id = idFromRequest(req);
      if (id) {
        const client = await getClient(id);
        if (!client) {
          send(res, 404, { ok: false, error: 'not_found' });
          return;
        }
        send(res, 200, { ok: true, storage: 'connected', client });
        return;
      }
      const clients = await listClients();
      send(res, 200, { ok: true, storage: 'connected', clients });
      return;
    }
    if (method === 'POST' || method === 'PUT') {
      const body = await readJson(req);
      if (body == null) {
        send(res, 400, { ok: false, error: 'invalid_json' });
        return;
      }
      const requested = typeof body.id === 'string' ? body.id : idFromRequest(req);
      const id = isValidClientId(requested) ? requested : newClientId();
      const client = await saveClient(id, body);
      send(res, method === 'POST' ? 201 : 200, { ok: true, storage: 'connected', client });
      return;
    }
    if (method === 'DELETE') {
      const id = idFromRequest(req);
      if (!isValidClientId(id)) {
        send(res, 400, { ok: false, error: 'invalid_id' });
        return;
      }
      const removed = await deleteClient(id);
      send(res, removed ? 200 : 404, { ok: removed, error: removed ? undefined : 'not_found' });
      return;
    }
    send(res, 405, { ok: false, error: 'method_not_allowed' });
  } catch (error) {
    storageFailure(res, error);
  }
}

export async function handleItem(req, res) {
  return handleCollection(req, res);
}

export function newClientId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return `c_${Date.now().toString(36)}_${hex}`;
}
