import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import worker from '../worker/index.js';

test('cloud source files require a Clerk session and isolate revisions by owner', async t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(readFileSync(new URL('../migrations/0001_source_files.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../migrations/0002_binary_attachments.sql', import.meta.url), 'utf8'));
  const objects = new Map();
  const BINARIES = {
    put: async (key, value) => objects.set(key, value),
    get: async key => objects.has(key) ? { json: async () => JSON.parse(objects.get(key)) } : null,
    delete: async key => objects.delete(key),
  };
  const DB = {
    prepare: sql => ({
      bind: (...args) => ({
        first: async () => database.prepare(sql).get(...args),
        all: async () => ({ results: database.prepare(sql).all(...args) }),
        run: async () => ({ meta: database.prepare(sql).run(...args) }),
      }),
    }),
  };
  const origin = 'https://easier68k.test';
  const issuer = 'https://clerk.test';
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'test-key' };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), issuer + '/.well-known/jwks.json');
    return Response.json({ keys: [jwk] });
  });
  const token = (sub, azp = origin) => new SignJWT({ azp, sid: 'sess_test' })
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
    .setIssuer(issuer).setSubject(sub).setNotBefore('0s').setExpirationTime('5m').sign(privateKey);
  const alice = await token('user_alice');
  const bob = await token('user_bob');
  const otherOrigin = await token('user_alice', 'https://other.test');
  const request = (access, path, options = {}) => worker.fetch(new Request(origin + '/api/files' + path, {
    ...options, headers: { ...(access && { Authorization: `Bearer ${access}` }), ...options.headers },
  }), { DB, BINARIES, CLERK_ISSUER: issuer });
  const create = (access, path, body) => request(access, path, { method: 'PUT', body,
    headers: { 'Content-Type': 'text/plain', 'If-None-Match': '*' } });

  assert.equal((await request(null, '')).status, 401);
  assert.equal((await request(otherOrigin, '')).status, 401);
  assert.equal((await create(alice, '/data.bin', 'data')).status, 400);
  assert.equal((await create(alice, '/large.asm', 'x'.repeat(262145))).status, 413);
  const path = '/My%20Source.X68';
  const initial = await create(alice, path, ' NOP');
  assert.equal(initial.status, 201);
  const { version } = await initial.json();
  assert.equal((await create(alice, path, ' SIMHALT')).status, 409);
  assert.deepEqual(await (await request(bob, '')).json(), { files: [] });
  assert.equal((await request(bob, path)).status, 404);
  assert.equal((await request(bob, path, { method: 'DELETE', headers: { 'If-Match': `"${version}"` } })).status, 409);
  const bundle = (path, binaries, match) => request(alice, path, {
    method: 'PUT', body: JSON.stringify({ content: ' SIMHALT', binaries }),
    headers: { 'Content-Type': 'application/json', ...(match ? { 'If-Match': `"${match}"` } : { 'If-None-Match': '*' }) },
  });
  const binary = Buffer.alloc(1024 * 1024, 255).toString('base64');
  assert.equal((await bundle(path, { 'large.BIN': Buffer.alloc(1024 * 1024 + 1).toString('base64') }, version)).status, 413);
  const maxed = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`part${i}.BIN`, binary]));
  assert.equal((await bundle(path, { ...maxed, 'extra.BIN': 'AA==' }, version)).status, 413);
  assert.equal((await bundle(path, { '../bad.BIN': 'AA==' }, version)).status, 400);
  const attachments = { 'Table.BIN': 'Ejb/', 'Empty.bin': '' };
  const attached = await bundle(path, attachments, version);
  assert.equal(attached.status, 200);
  assert.equal((await bundle(path, {}, version)).status, 409);
  assert.deepEqual((await (await request(alice, path)).json()).binaries, attachments);
  assert.equal((await request(bob, path)).status, 404);
  const attachedRevision = (await attached.json()).version;
  const update = () => request(alice, path, { method: 'PUT', body: ' SIMHALT',
    headers: { 'Content-Type': 'text/plain', 'If-Match': `"${attachedRevision}"` } });
  const updated = await update();
  assert.equal(updated.status, 200);
  assert.equal((await update()).status, 409);
  assert.equal((await (await request(alice, path)).json()).content, ' SIMHALT');
  assert.deepEqual((await (await request(alice, path)).json()).binaries, attachments);
  const next = await updated.json();
  assert.equal((await request(alice, path, { method: 'DELETE', headers: { 'If-Match': `"${next.version}"` } })).status, 204);
  assert.equal((await request(alice, path)).status, 404);
  assert.equal(objects.size, 0);
  const atLimit = await bundle('/ExactLimit.X68', maxed);
  assert.equal(atLimit.status, 201);
  assert.equal(Object.keys((await (await request(alice, '/ExactLimit.X68')).json()).binaries).length, 5);
  const removed = await bundle('/ExactLimit.X68', {}, (await atLimit.json()).version);
  assert.equal(removed.status, 200);
  assert.equal(objects.size, 0);
});
