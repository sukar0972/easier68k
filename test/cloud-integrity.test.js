// What the Worker leaves in D1 and R2 when requests race, fail partway, or meet rows
// written by an earlier Worker. Each test uses its own in-memory database and store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fakeD1 } from './d1-fake.js';
import { handleFiles } from '../worker/index.js';

const MIGRATIONS = ['0001_source_files.sql', '0002_binary_attachments.sql', '0003_source_history.sql',
  '0004_attachment_bytes.sql', '0005_attachment_size_known.sql', '0006_attachment_measured_key.sql'];
const migration = file => readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
const mib = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`P${i}.BIN`, Buffer.alloc(1024 * 1024).toString('base64')]));

function store(t, { files = MIGRATIONS, hooks = {} } = {}) {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  for (const file of files) database.exec(migration(file));
  const DB = fakeD1(database, hooks);
  const objects = new Map();
  const r2 = { unreadable: new Set(), beforePut: null, beforeDelete: null };
  const BINARIES = {
    put: async (key, value) => { await r2.beforePut?.(key); objects.set(key, value); },
    get: async key => {
      if (r2.unreadable.has(key)) throw new Error('R2 temporarily unavailable');
      return objects.has(key) ? { json: async () => JSON.parse(objects.get(key)) } : null;
    },
    delete: async key => { await r2.beforeDelete?.(key); objects.delete(key); },
  };
  const env = { DB, BINARIES, CLERK_ISSUER: 'https://clerk.test' };
  const call = (path, options = {}) => handleFiles(new Request('https://easier68k.test/api/files' + path, options), env, async () => 'user_alice');
  const save = (name, content, { binaries, version, reviewed } = {}) => call('/' + name, {
    method: 'PUT', body: binaries ? JSON.stringify({ content, binaries }) : content,
    headers: { 'Content-Type': binaries ? 'application/json' : 'text/plain',
      ...(version ? { 'If-Match': `"${version}"`, ...(reviewed && { 'X-Replace-Reviewed': '1' }) } : { 'If-None-Match': '*' }) },
  });
  const remove = (name, version) => call('/' + name, { method: 'DELETE', headers: { 'If-Match': `"${version}"` } });
  const row = name => database.prepare("SELECT * FROM source_files WHERE owner_id = 'user_alice' AND name = ?").get(name);
  const history = name => database.prepare("SELECT version FROM source_file_history WHERE owner_id = 'user_alice' AND name = ?").all(name).map(r => r.version);
  const usage = async () => (await (await call('')).json()).usage;
  /** A row as the Worker before size tracking writes it: the attachment key only. */
  const legacy = (name, key, binaries) => {
    if (binaries) objects.set(key, JSON.stringify(binaries));
    database.prepare("INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key) VALUES ('user_alice', ?, ' NOP', ?, 1, ?)")
      .run(name, crypto.randomUUID(), key);
  };
  return { database, DB, objects, r2, call, save, remove, row, history, usage, legacy };
}
const json = async response => { assert.ok(response.ok, `status ${response.status}`); return response.json(); };

test('deleting a file never removes the history of a file created again under its name', async t => {
  const s = store(t);
  const { version } = await json(await s.save('A.X68', ' NOP', { binaries: { 'T.BIN': 'AAAA' } }));
  // Hold the delete at its attachment cleanup, and meanwhile create the file again and
  // replace it after review, which keeps the replaced copy in History.
  let release, reached;
  const held = new Promise(resolve => { release = resolve; });
  const atCleanup = new Promise(resolve => { reached = resolve; });
  s.r2.beforeDelete = async () => { s.r2.beforeDelete = null; reached(); await held; };
  const deleting = s.remove('A.X68', version);
  await atCleanup;
  const again = await json(await s.save('A.X68', ' MOVE'));
  await json(await s.save('A.X68', ' ADD', { version: again.version, reviewed: true }));
  release();
  assert.equal((await deleting).status, 204);
  assert.deepEqual(s.history('A.X68'), [again.version], 'the new file keeps its history');
});

test('a delete that fails partway leaves the file and its attachments', async t => {
  // Cleaning up history fails: with a full schema (injected), and before migration 0003.
  for (const [label, options] of [
    ['history cleanup fails', { hooks: { fail: sql => /DELETE FROM source_file_history/.test(sql) } }],
    ['schema before 0003', { files: MIGRATIONS.slice(0, 2) }],
  ]) {
    const s = store(t, options);
    s.legacy('A.X68', 'user_alice/a', { 'T.BIN': 'AAAA' });
    await assert.rejects(s.remove('A.X68', s.row('A.X68').version), undefined, label);
    assert.ok(s.row('A.X68'), `${label}: file kept`);
    assert.ok(s.objects.has('user_alice/a'), `${label}: attachments kept`);
  }
});

test('attachments cannot pass the account limit while an earlier set cannot be read', async t => {
  const s = store(t);
  s.legacy('OLD.X68', 'user_alice/old', mib(5));
  s.r2.unreadable.add('user_alice/old');
  assert.equal((await s.usage()).attachmentsIncomplete, true);
  const refused = await s.save('N0.X68', ' NOP', { binaries: mib(5) });
  assert.equal(refused.status, 503);
  assert.match((await refused.json()).error, /cannot be read right now/);
  assert.equal(s.objects.size, 1, 'nothing staged is left behind');
  // Saves that cannot add to the total still work, including replacing the unread set.
  assert.equal((await s.save('PLAIN.X68', ' NOP')).status, 201);
  assert.equal((await s.save('EMPTY.X68', ' NOP', { binaries: {} })).status, 201);
  assert.equal((await s.save('OLD.X68', ' NOP', { binaries: { 'S.BIN': 'AAAA' }, version: s.row('OLD.X68').version })).status, 200);
  const usage = await s.usage();
  assert.equal(usage.attachments, 3);
  assert.equal(usage.attachmentsIncomplete, undefined);
  assert.equal((await s.save('N0.X68', ' NOP', { binaries: mib(5) })).status, 201);
});

test('the attachment limit holds when an unmeasured set appears during a save', async t => {
  const s = store(t);
  // Arrives after the early budget check and before the write: only the write's own
  // guard can catch it.
  s.r2.beforePut = async () => { s.r2.beforePut = null; s.legacy('LATE.X68', 'user_alice/late', mib(5)); s.r2.unreadable.add('user_alice/late'); };
  const response = await s.save('NEW.X68', ' NOP', { binaries: mib(1) });
  assert.equal(response.status, 503);
  assert.equal(s.row('NEW.X68'), undefined);
  assert.deepEqual([...s.objects.keys()], ['user_alice/late'], 'the staged set is removed');
});

test('listing measures earlier attachment sets a few at a time, within D1 query limits', async t => {
  const s = store(t);
  for (let i = 0; i < 48; i++) s.legacy(`L${i}.X68`, `user_alice/l${i}`, { 'T.BIN': 'AAAA' });
  let lists = 0, usage;
  do {
    const before = s.DB.stats.queries;
    usage = await s.usage();
    assert.ok(s.DB.stats.queries - before <= 50, `${s.DB.stats.queries - before} queries in one request`);
    lists++;
  } while (usage.attachmentsIncomplete && lists < 10);
  assert.equal(usage.attachments, 48 * 3);
  assert.equal(lists, 5);
});

test('a save commits its revision and its history together', async t => {
  // A statement after the revision update fails: nothing of the save remains in D1.
  for (const [label, sql] of [['history trim fails', /version NOT IN/], ['revision update fails', /UPDATE source_files SET content/]]) {
    const failing = store(t, { hooks: { fail: text => sql.test(text) } });
    const first = await json(await failing.save('A.X68', ' NOP'));
    await assert.rejects(failing.save('A.X68', ' MOVE', { binaries: { 'T.BIN': 'AAAA' }, version: first.version, reviewed: true }), undefined, label);
    assert.equal(failing.row('A.X68').version, first.version, `${label}: revision unchanged`);
    assert.deepEqual(failing.history('A.X68'), [], `${label}: no history kept for it`);
    assert.equal(failing.row('A.X68').attachment_key, null, `${label}: no attachments linked`);
  }
  // The write commits but its reply is lost: the save is reported as done, not failed.
  const lost = store(t, { hooks: { failAfter: text => /UPDATE source_files SET content/.test(text) } });
  const first = await json(await lost.save('A.X68', ' NOP'));
  const saved = await json(await lost.save('A.X68', ' MOVE', { binaries: { 'T.BIN': 'AAAA' }, version: first.version, reviewed: true }));
  assert.equal(lost.row('A.X68').version, saved.version);
  assert.deepEqual(lost.history('A.X68'), [first.version]);
  assert.deepEqual((await json(await lost.call('/A.X68'))).binaries, { 'T.BIN': 'AAAA' }, 'its attachments are kept');
});

test('a save that fails with an error keeps its staged attachments', async t => {
  // The Worker cannot tell an error before commit from a commit that lands after it
  // checks. Here the batch reports an error and nothing is found; the commit then lands.
  const s = store(t, { hooks: { fail: text => /UPDATE source_files SET content/.test(text) && s.armed } });
  const first = await json(await s.save('A.X68', ' NOP'));
  s.armed = true;
  await assert.rejects(s.save('A.X68', ' MOVE', { binaries: { 'T.BIN': 'AAAA' }, version: first.version }));
  s.armed = false;
  assert.equal(s.objects.size, 1, 'the staged set is kept');
  const [staged] = s.objects.keys();
  s.database.prepare("UPDATE source_files SET content = ' MOVE', version = ?, attachment_key = ?, attachment_bytes = 3, attachment_measured_key = ? WHERE name = 'A.X68'")
    .run(crypto.randomUUID(), staged, staged);
  assert.deepEqual((await json(await s.call('/A.X68'))).binaries, { 'T.BIN': 'AAAA' }, 'the late commit still has its attachments');

  // A refused write is a definite answer: its staged set is removed.
  const refused = await s.save('A.X68', ' ADD', { binaries: { 'U.BIN': 'AAAA' }, version: first.version });
  assert.equal(refused.status, 409);
  assert.deepEqual([...s.objects.keys()], [staged]);
});

test('a save whose reply was lost keeps attachments that a later save still uses', async t => {
  // The reply to an attachment save is lost after it commits, and a plain save from
  // another tab lands before the Worker checks: the file now has a newer revision that
  // still uses those attachments.
  let s;
  const hooks = {
    failAfter: text => /UPDATE source_files SET content/.test(text) && hooks.armed,
    lostReply: async () => {
      hooks.armed = false;
      await json(await s.save('A.X68', ' LATER', { version: s.row('A.X68').version }));
    },
  };
  s = store(t, { hooks });
  const first = await json(await s.save('A.X68', ' NOP'));
  hooks.armed = true;
  const response = await s.save('A.X68', ' MOVE', { binaries: { 'T.BIN': 'AAAA' }, version: first.version });
  assert.equal(response.status, 200, 'the save committed, so it is reported as saved');
  const file = await json(await s.call('/A.X68'));
  assert.equal(file.content, ' LATER');
  assert.deepEqual(file.binaries, { 'T.BIN': 'AAAA' }, 'the attachments the file uses are kept');

  // When the Worker cannot tell whether its save committed, it keeps the attachments.
  const unsure = store(t, { hooks: {
    failAfter: text => /UPDATE source_files SET content/.test(text),
    fail: text => /AS found/.test(text),
  } });
  const v = (await json(await unsure.save('B.X68', ' NOP'))).version;
  await assert.rejects(unsure.save('B.X68', ' MOVE', { binaries: { 'T.BIN': 'AAAA' }, version: v }));
  assert.deepEqual(JSON.parse(unsure.objects.get(unsure.row('B.X68').attachment_key)), { 'T.BIN': 'AAAA' });
});

test('attachments replaced by an earlier Worker after a rollback are measured again', async t => {
  const s = store(t);
  await json(await s.save('A.X68', ' NOP', { binaries: { 'T.BIN': 'AA==' } }));
  assert.equal((await s.usage()).attachments, 1);
  // The Worker on main before this change: it replaces the key and leaves the size alone.
  const oldWorkerSave = key => s.database.prepare(`UPDATE source_files SET content = ?, version = ?, updated_at = ?,
      attachment_key = CASE WHEN ? THEN ? ELSE attachment_key END
    WHERE owner_id = ? AND name = ? AND version = ?`).run(' MOVE', crypto.randomUUID(), 2, 1, key, 'user_alice', 'A.X68', s.row('A.X68').version);
  s.objects.set('user_alice/three', JSON.stringify({ 'T.BIN': 'AAAA' }));
  oldWorkerSave('user_alice/three');
  assert.equal((await s.usage()).attachments, 3);
  oldWorkerSave(null);
  assert.equal((await s.usage()).attachments, 0);
});

test('migration 0006 keeps sizes already measured', async t => {
  const s = store(t, { files: MIGRATIONS.slice(0, 5) });
  s.database.prepare(`INSERT INTO source_files (owner_id, name, content, version, updated_at, attachment_key, attachment_bytes, attachment_size_known)
    VALUES ('user_alice', 'A.X68', ' NOP', ?, 1, 'user_alice/gone', 7, 1)`).run(crypto.randomUUID());
  s.legacy('B.X68', null);
  s.database.exec(migration('0006_attachment_measured_key.sql'));
  const usage = await s.usage();
  assert.equal(usage.attachments, 7, 'counted without reading storage again');
  assert.equal(usage.attachmentsIncomplete, undefined);
});
