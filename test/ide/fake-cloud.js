// The cloud-files API for the test build: the real Worker handler (worker/index.js)
// over an in-memory SQLite database and attachment store. Only token verification is
// replaced: it accepts the tokens test/ide/fake-clerk.js mints instead of Clerk JWTs.
//
//   GET  /__fake-cloud         { owners: { user_x: { NAME: content } }, conflicts, writes }
//   POST /__fake-cloud/reset   empties the store and the counters
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { Readable } from 'node:stream';
import { handleFiles } from '../../worker/index.js';

const migrations = new URL('../../migrations/', import.meta.url);
const authenticate = async request =>
  /^Bearer fake\.(user_[a-zA-Z0-9]+)\.sess_[a-zA-Z0-9]+$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;

/** latencyMs: each API reply is delayed by a random 0..latencyMs, to give concurrent saves room to race. */
export function createFakeCloud({ latencyMs = 0 } = {}) {
  let database, objects, stats, env, seq = 0;
  // A reset makes a new store; a request delayed across it keeps writing to the old one.
  function reset() {
    database?.close();
    database = new DatabaseSync(':memory:');
    for (const file of readdirSync(migrations).filter(f => f.endsWith('.sql')).sort())
      database.exec(readFileSync(new URL(file, migrations), 'utf8'));
    objects = new Map();
    stats = { conflicts: 0, writes: 0 };
    env = storeEnv(database, objects);
  }
  const storeEnv = (database, objects) => ({
    CLERK_ISSUER: 'https://fake-clerk.invalid',
    DB: {
      prepare: sql => ({
        bind: (...args) => ({
          first: async () => database.prepare(sql).get(...args) ?? null,
          all: async () => ({ results: database.prepare(sql).all(...args) }),
          run: async () => ({ meta: database.prepare(sql).run(...args) }),
        }),
      }),
    },
    BINARIES: {
      put: async (key, value) => { objects.set(key, value); },
      get: async key => objects.has(key) ? { json: async () => JSON.parse(objects.get(key)) } : null,
      delete: async key => { objects.delete(key); },
    },
  });
  reset();

  function snapshot() {
    const owners = {};
    for (const { owner_id, name, content } of database.prepare('SELECT owner_id, name, content FROM source_files ORDER BY name').all())
      (owners[owner_id] ??= {})[name] = content;
    // seq orders snapshots by when the server took them.
    return { owners, ...stats, seq: ++seq };
  }

  async function api(request, env) {
    const path = new URL(request.url).pathname;
    // Mirrors the Worker's own routing in worker/index.js.
    if (path === '/api/files' && request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405 });
    try { return await handleFiles(request, env, authenticate); }
    catch { return Response.json({ error: 'Cloud storage is temporarily unavailable.' }, { status: 503 }); }
  }

  /** Handles /api/files and /__fake-cloud requests; resolves false for anything else. */
  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = async response => {
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    };
    if (url.pathname === '/__fake-cloud' && req.method === 'GET') { await send(Response.json(snapshot())); return true; }
    if (url.pathname === '/__fake-cloud/reset' && req.method === 'POST') { reset(); await send(new Response(null, { status: 204 })); return true; }
    if (url.pathname !== '/api/files' && !url.pathname.startsWith('/api/files/')) return false;
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req);
    const request = new Request(url, { method: req.method, headers: req.headers, body, duplex: 'half' });
    const store = env, counts = stats;
    if (latencyMs) await new Promise(done => setTimeout(done, Math.random() * latencyMs));
    if (store !== env) { await send(Response.json({ error: 'Cloud storage was reset.' }, { status: 503 })); return true; }
    const response = await api(request, store);
    if (response.status === 409) counts.conflicts++;
    if (req.method === 'PUT' && response.ok) counts.writes++;
    await send(response);
    return true;
  }

  return { handle, reset, snapshot, close: () => database.close() };
}
