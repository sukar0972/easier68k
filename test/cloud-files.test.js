import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import worker, { handleFiles, HISTORY_CHECKPOINT_MS, HISTORY_KEEP, MAX_ACCOUNT_SOURCE_BYTES } from '../worker/index.js';
import { MAX_ACCOUNT_ATTACHMENT_BYTES } from '../src/cloud-binaries.js';

test('cloud source files require a Clerk session and isolate revisions by owner', async t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(readFileSync(new URL('../migrations/0001_source_files.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../migrations/0002_binary_attachments.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../migrations/0003_source_history.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../migrations/0004_attachment_bytes.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../migrations/0005_attachment_size_known.sql', import.meta.url), 'utf8'));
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
  const bobList = await (await request(bob, '')).json();
  assert.deepEqual(bobList.files, []);
  assert.deepEqual(bobList.usage, { source: 0, history: 0, sourceLimit: MAX_ACCOUNT_SOURCE_BYTES, attachments: 0, attachmentLimit: MAX_ACCOUNT_ATTACHMENT_BYTES });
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

test('cloud history keeps reviewed replacements and occasional checkpoints, per owner', async t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  for (const file of ['0001_source_files.sql', '0002_binary_attachments.sql', '0003_source_history.sql', '0004_attachment_bytes.sql', '0005_attachment_size_known.sql'])
    database.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  const DB = {
    prepare: sql => ({
      bind: (...args) => ({
        first: async () => database.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: database.prepare(sql).all(...args) }),
        run: async () => ({ meta: database.prepare(sql).run(...args) }),
      }),
    }),
  };
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const env = { DB, CLERK_ISSUER: 'https://clerk.test' };
  const call = (owner, path, options = {}) => handleFiles(new Request('https://easier68k.test/api/files' + path, options), env, async () => owner);
  const json = async response => { assert.ok(response.ok, `status ${response.status}`); return response.json(); };
  let version;
  const put = async (owner, content, { reviewed = false } = {}) => {
    const headers = { 'Content-Type': 'text/plain', ...(version ? { 'If-Match': `"${version}"` } : { 'If-None-Match': '*' }), ...(reviewed && { 'X-Replace-Reviewed': '1' }) };
    ({ version } = await json(await call(owner, '/A.X68', { method: 'PUT', body: content, headers })));
  };
  const history = async (owner = 'user_alice') => (await json(await call(owner, '/A.X68?history'))).versions;
  const earlier = async (v, owner = 'user_alice') => call(owner, `/A.X68?version=${v}`);

  await put('user_alice', 'v1');
  assert.deepEqual(await history(), [], 'creating keeps nothing');
  now += 1000; await put('user_alice', 'v2');
  assert.equal((await history()).length, 1, 'the first change after a quiet period is a checkpoint');
  now += 1000; await put('user_alice', 'v3');
  assert.equal((await history()).length, 1, 'ordinary saves within the checkpoint interval are not kept');
  now += 1000; await put('user_alice', 'v3', { reviewed: true });
  assert.equal((await history()).length, 1, 'unchanged content is never kept');
  now += 1000; await put('user_alice', 'v4', { reviewed: true });
  let versions = await history();
  assert.equal(versions.length, 2, 'a reviewed replacement is always kept');
  assert.equal((await json(await earlier(versions[0].version))).content, 'v3');
  assert.equal((await json(await earlier(versions[1].version))).content, 'v1');
  assert.equal((await earlier(versions[0].version, 'user_bob')).status, 404, 'another owner cannot read it');
  assert.deepEqual(await history('user_bob'), []);
  now += HISTORY_CHECKPOINT_MS + 1; await put('user_alice', 'v5');
  assert.equal((await history()).length, 3, 'a later checkpoint');
  for (let i = 6; i < 6 + HISTORY_KEEP; i++) { now += 1000; await put('user_alice', `v${i}`, { reviewed: true }); }
  versions = await history();
  assert.equal(versions.length, HISTORY_KEEP, 'only the newest versions are kept');
  assert.equal((await json(await earlier(versions[0].version))).content, `v${4 + HISTORY_KEEP}`);
  assert.equal((await call('user_alice', '/A.X68', { method: 'DELETE', headers: { 'If-Match': `"${version}"` } })).status, 204);
  assert.equal(database.prepare('SELECT count(*) AS n FROM source_file_history').get().n, 0, 'deleting the file removes its history');
  assert.equal((await earlier(versions[0].version)).status, 404);
});

test('each account stays within its source text and attachment budgets', async t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  for (const file of ['0001_source_files.sql', '0002_binary_attachments.sql', '0003_source_history.sql', '0004_attachment_bytes.sql', '0005_attachment_size_known.sql'])
    database.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  const DB = {
    prepare: sql => ({
      bind: (...args) => ({
        first: async () => database.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: database.prepare(sql).all(...args) }),
        run: async () => ({ meta: database.prepare(sql).run(...args) }),
      }),
    }),
  };
  const objects = new Map();
  const BINARIES = { put: async (k, v) => objects.set(k, v), get: async () => null, delete: async k => objects.delete(k) };
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const env = { DB, BINARIES, CLERK_ISSUER: 'https://clerk.test' };
  const call = (owner, path, options = {}) => handleFiles(new Request('https://easier68k.test/api/files' + path, options), env, async () => owner);
  const versions = new Map();
  const put = async (owner, name, content, binaries) => {
    const key = owner + name, version = versions.get(key);
    const response = await call(owner, '/' + name, { method: 'PUT',
      body: binaries ? JSON.stringify({ content, binaries }) : content,
      headers: { 'Content-Type': binaries ? 'application/json' : 'text/plain',
        ...(version ? { 'If-Match': `"${version}"`, 'X-Replace-Reviewed': '1' } : { 'If-None-Match': '*' }) } });
    if (response.ok) versions.set(key, (await response.json()).version);
    return response;
  };
  const usage = async owner => (await (await call(owner, '')).json()).usage;
  const chunk = 200 * 1024; // under the 256 KiB per-file limit
  const text = (fill, bytes = chunk) => fill.repeat(bytes);

  // Source text: 51 files of 200 KiB is 10,200 KiB, just under 10 MiB (10,240 KiB).
  for (let i = 0; i < 51; i++) assert.equal((await put('user_alice', `F${i}.X68`, text('a'))).status, 201);
  const full = await put('user_alice', 'F51.X68', text('a'));
  assert.equal(full.status, 413);
  assert.match((await full.json()).error, /up to 10\.0 MiB of source text/);
  assert.equal((await put('user_bob', 'F0.X68', text('b'))).status, 201, 'another account has its own budget');
  // Replacing a file is measured without its old text, and history is trimmed to fit.
  now += 1000;
  assert.equal((await put('user_alice', 'F0.X68', text('c'))).status, 200);
  assert.ok((await usage('user_alice')).source <= MAX_ACCOUNT_SOURCE_BYTES, 'history trimmed to the budget');
  const kept = database.prepare("SELECT count(*) AS n FROM source_file_history WHERE owner_id = 'user_alice'").get().n;
  assert.equal(kept, 0, 'no room left for history at this size');
  // Shrinking a file makes room for its history again.
  now += 1000;
  assert.equal((await put('user_alice', 'F1.X68', 'small')).status, 200);
  assert.equal(database.prepare("SELECT count(*) AS n FROM source_file_history WHERE owner_id = 'user_alice'").get().n, 1);

  // Attachments: 4 sources × 5 MiB fill 20 MiB; a fifth is refused, replacing one is not.
  const fiveMiB = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`P${i}.BIN`, Buffer.alloc(1024 * 1024).toString('base64')]));
  for (let i = 0; i < 4; i++) assert.equal((await put('user_carol', `S${i}.X68`, ' NOP', fiveMiB)).status, 201);
  assert.equal((await usage('user_carol')).attachments, MAX_ACCOUNT_ATTACHMENT_BYTES);
  const over = await put('user_carol', 'S4.X68', ' NOP', { 'X.BIN': 'AAAA' });
  assert.equal(over.status, 413);
  assert.match((await over.json()).error, /Attachments for your account can total up to 20\.0 MiB/);
  assert.equal((await put('user_carol', 'S0.X68', ' NOP', { 'Small.BIN': 'AAAA' })).status, 200, 'replacing a set frees its old size');
  assert.equal((await usage('user_carol')).attachments, 4 * 5 * 1024 * 1024 - 5 * 1024 * 1024 + 3);
  assert.equal((await put('user_carol', 'S0.X68', ' MOVE')).status, 200, 'a plain save keeps the attachment size');
  assert.equal((await usage('user_carol')).attachments, 3 * 5 * 1024 * 1024 + 3);
  assert.equal((await put('user_carol', 'S4.X68', ' NOP', { 'X.BIN': 'AAAA' })).status, 201);
});

/** An in-memory store with the Worker's migrations, for the budget tests below. */
function budgetStore(t) {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  for (const file of ['0001_source_files.sql', '0002_binary_attachments.sql', '0003_source_history.sql', '0004_attachment_bytes.sql', '0005_attachment_size_known.sql'])
    database.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  const DB = {
    prepare: sql => ({
      bind: (...args) => ({
        first: async () => database.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: database.prepare(sql).all(...args) }),
        run: async () => ({ meta: database.prepare(sql).run(...args) }),
      }),
    }),
  };
  const objects = new Map();
  const BINARIES = {
    put: async (k, v) => { objects.set(k, v); },
    get: async k => objects.has(k) ? { json: async () => JSON.parse(objects.get(k)) } : null,
    delete: async k => { objects.delete(k); },
  };
  const env = { DB, BINARIES, CLERK_ISSUER: 'https://clerk.test' };
  const call = (path, options = {}) => handleFiles(new Request('https://easier68k.test/api/files' + path, options), env, async () => 'user_alice');
  const create = (name, content, binaries) => call('/' + name, { method: 'PUT',
    body: binaries ? JSON.stringify({ content, binaries }) : content,
    headers: { 'Content-Type': binaries ? 'application/json' : 'text/plain', 'If-None-Match': '*' } });
  const sum = sql => database.prepare(sql).get().n;
  return { database, objects, call, create, sum };
}

test('two saves at once from one account still stay within its budgets', async t => {
  const { create, sum } = budgetStore(t);
  const kib = 1024;
  // 39 files of 256 KiB leave 256 KiB of the 10 MiB source budget: room for one more
  // 200 KiB file, not two. Two tabs saving at the same moment must not both fit.
  for (let i = 0; i < 39; i++) assert.equal((await create(`F${i}.X68`, 'a'.repeat(256 * kib))).status, 201);
  const sources = await Promise.all([create('A.X68', 'b'.repeat(200 * kib)), create('B.X68', 'c'.repeat(200 * kib))]);
  assert.deepEqual(sources.map(r => r.status).sort(), [201, 413]);
  assert.ok(sum('SELECT sum(length(CAST(content AS BLOB))) AS n FROM source_files') <= MAX_ACCOUNT_SOURCE_BYTES);

  // Attachments: 3 sources × 5 MiB leave 5 MiB of 20 MiB; two 4 MiB sets cannot both fit.
  const mib = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`P${i}.BIN`, Buffer.alloc(1024 * 1024).toString('base64')]));
  for (let i = 0; i < 3; i++) assert.equal((await create(`S${i}.ASM`, ' NOP', mib(5))).status, 201);
  const attached = await Promise.all([create('T1.ASM', ' NOP', mib(4)), create('T2.ASM', ' NOP', mib(4))]);
  assert.deepEqual(attached.map(r => r.status).sort(), [201, 413]);
  assert.ok(sum('SELECT sum(attachment_bytes) AS n FROM source_files') <= MAX_ACCOUNT_ATTACHMENT_BYTES);
});

test('attachments saved before size tracking are measured when the account is listed', async t => {
  const { database, objects, call } = budgetStore(t);
  // Rows as an earlier version of the Worker left them: attachments in storage, size not
  // yet measured (attachment_size_known 0 after migration 0005).
  objects.set('user_alice/legacy', JSON.stringify({ 'T.BIN': 'AAAA' }));
  database.prepare(`INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key)
    VALUES ('user_alice', 'OLD.X68', ' NOP', '00000000-0000-0000-0000-000000000001', 1, 'user_alice/legacy')`).run();
  database.prepare(`INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key)
    VALUES ('user_alice', 'GONE.X68', ' NOP', '00000000-0000-0000-0000-000000000002', 1, 'user_alice/missing')`).run();
  const { usage } = await (await call('')).json();
  assert.equal(usage.attachments, 3, 'measured from storage');
  assert.equal(usage.attachmentsIncomplete, true, 'one set could not be read yet');
  assert.equal(database.prepare("SELECT attachment_bytes AS n FROM source_files WHERE name = 'OLD.X68'").get().n, 3, 'remembered');
  assert.equal(usage.history, 0);
});

test('attachment sizes are counted after any history of the 0004 migration', async t => {
  const migration = file => readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
  // 0004 as first committed (cb0d0fa) and as later edited in place (6b038d0); either may
  // have been applied somewhere, so the forward migration must work after both.
  const original0004 = 'ALTER TABLE source_files ADD COLUMN attachment_bytes INTEGER NOT NULL DEFAULT 0;';
  const edited0004 = 'ALTER TABLE source_files ADD COLUMN attachment_bytes INTEGER;\nUPDATE source_files SET attachment_bytes = 0 WHERE attachment_key IS NULL;';
  const legacy = (database, name, key, bytes) => database.prepare(
    `INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key${bytes === undefined ? '' : ', attachment_bytes'})
     VALUES ('user_alice', ?, ' NOP', ?, 1, ?${bytes === undefined ? '' : ', ?'})`
  ).run(...[name, crypto.randomUUID(), key, ...(bytes === undefined ? [] : [bytes])]);
  const histories = {
    'rows from before 0004, then 0004 as first committed': db => {
      legacy(db, 'OLD.X68', 'user_alice/old');
      legacy(db, 'PLAIN.X68', null);
      db.exec(original0004);
    },
    '0004 as first committed, then rows written with it': db => {
      legacy(db, 'OLD.X68', 'user_alice/old');
      db.exec(original0004);
      legacy(db, 'NEWER.X68', 'user_alice/newer', 6);
      legacy(db, 'PLAIN.X68', null, 0);
    },
    '0004 as edited in place': db => {
      legacy(db, 'OLD.X68', 'user_alice/old');
      legacy(db, 'PLAIN.X68', null);
      db.exec(edited0004);
    },
  };
  for (const [history, apply] of Object.entries(histories)) {
    const database = new DatabaseSync(':memory:');
    t.after(() => database.close());
    for (const file of ['0001_source_files.sql', '0002_binary_attachments.sql', '0003_source_history.sql']) database.exec(migration(file));
    apply(database);
    database.exec(migration('0005_attachment_size_known.sql'));
    const objects = new Map([
      ['user_alice/old', JSON.stringify({ 'A.BIN': 'AAAA' })],                 // 3 bytes
      ['user_alice/newer', JSON.stringify({ 'B.BIN': 'AAAAAAAA' })],           // 6 bytes
    ]);
    const DB = { prepare: sql => ({ bind: (...args) => ({
      first: async () => database.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: database.prepare(sql).all(...args) }),
      run: async () => ({ meta: database.prepare(sql).run(...args) }),
    }) }) };
    const env = { DB, BINARIES: { get: async k => objects.has(k) ? { json: async () => JSON.parse(objects.get(k)) } : null, put: async () => {}, delete: async () => {} }, CLERK_ISSUER: 'https://clerk.test' };
    const call = (path, options) => handleFiles(new Request('https://easier68k.test/api/files' + path, options), env, async () => 'user_alice');
    const expected = database.prepare("SELECT count(*) AS n FROM source_files WHERE name = 'NEWER.X68'").get().n ? 9 : 3;
    const { usage } = await (await call('')).json();
    assert.equal(usage.attachments, expected, history);
    assert.equal(usage.attachmentsIncomplete, undefined, history);
    // A plain save keeps the measured size; saving attachments replaces it.
    const { version } = (await (await call('')).json()).files.find(f => f.name === 'OLD.X68');
    const saved = await call('/OLD.X68', { method: 'PUT', body: ' MOVE', headers: { 'Content-Type': 'text/plain', 'If-Match': `"${version}"` } });
    assert.equal(saved.status, 200, history);
    assert.equal((await (await call('')).json()).usage.attachments, expected, history);
  }
});
