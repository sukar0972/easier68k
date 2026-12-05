// Client for the `drive` session daemon (test/driver/daemon.js).
//
// A session lives in a private directory (0700) scoped to this checkout:
//   session.json  {id, pid, port, token, app, work}, 0600, written atomically by the daemon
//   lock/         held while a session starts, so only one daemon is launched
//   daemon.log    the last daemon's output
//   work-<id>/    the daemon's build, downloads and scratch files
// Every request carries the session token; a record counts as live only if its
// daemon answers /health with the same id, so a reused PID is never trusted.
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const daemonPath = join(here, 'daemon.js');
const checkout = resolve(here, '../..');
const sleep = ms => new Promise(done => setTimeout(done, ms));

/** The session directory. DRIVE_SESSION picks another one, e.g. for parallel sessions. */
export function sessionDir() {
  if (process.env.DRIVE_SESSION) return resolve(process.env.DRIVE_SESSION);
  const user = process.getuid?.() ?? userInfo().username;
  const scope = createHash('sha256').update(checkout).digest('hex').slice(0, 12);
  return join(tmpdir(), `easier68k-drive-${user}-${scope}`);
}

function privateDir() {
  const dir = sessionDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    const info = statSync(dir);
    if (info.uid !== process.getuid()) throw new Error(`${dir} belongs to another user`);
    if (info.mode & 0o077) chmodSync(dir, 0o700);
  }
  return dir;
}

function readRecord(dir = sessionDir()) {
  try { return JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')); } catch { return null; }
}

const authHeaders = record => ({ authorization: `Bearer ${record.token}` });

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether `record.pid` is still this session's daemon (not exited, not a reused pid). */
function daemonRunning(record) {
  try { process.kill(record.pid, 0); } catch { return false; } // ESRCH: exited; EPERM: another user's process
  // The daemon was started with DRIVE_ID=<id>; a reused pid was not. No /proc: trust the pid.
  try { return readFileSync(`/proc/${record.pid}/environ`, 'utf8').split('\0').includes(`DRIVE_ID=${record.id}`); }
  catch (error) { return error.code === 'ENOENT' && !existsSync('/proc/self'); }
}

/**
 * 'ready'; 'stopping' (cleaning up; it closes its port last, then exits);
 * 'dead' (process gone or reused, or the port refuses or answers as someone else:
 *   nothing runs this session any more, so its leftovers are safe to delete);
 * or 'unknown' (no answer: busy, paused or unreachable), which proves nothing.
 */
async function probe(record) {
  // An authenticated answer with our id is proof of life; check it first.
  let response, body;
  try {
    response = await fetch(`http://127.0.0.1:${record.port}/health`, { headers: authHeaders(record), signal: AbortSignal.timeout(2000) });
    // A connection lost mid-body is a transport error (below), not a foreign reply.
    const text = await response.text();
    try { body = JSON.parse(text); } catch { body = null; }
  } catch (error) {
    if (!daemonRunning(record)) return 'dead';
    // The daemon closes its port last, after cleanup.
    return error.cause?.code === 'ECONNREFUSED' ? 'dead' : 'unknown';
  }
  if (body?.id === record.id) return response.ok ? 'ready' : body.closing ? 'stopping' : 'unknown';
  // Something else answers on the port, so the daemon has closed it (or died).
  return 'dead';
}
const healthy = async record => await probe(record) === 'ready';

/** Deletes what a dead session left behind (after a crash or SIGKILL). */
function reap(record, dir = sessionDir()) {
  // The path comes from the id and the daemon's naming, never from the record's `work` field.
  if (typeof record.id === 'string' && ID.test(record.id)) rmSync(join(dir, `work-${record.id}`), { recursive: true, force: true });
  if (readRecord(dir)?.id === record.id) rmSync(join(dir, 'session.json'), { force: true });
}

/**
 * Waits until the session is 'ready' or 'dead' (and reaped), or `ms` passes ('timeout').
 * `onReady` may act on a ready session (e.g. ask it to stop) and keep waiting.
 */
async function settle(record, { ms = 60_000, onReady } = {}) {
  // Deadlines use the clock: a probe that gets no answer takes 2 s, not 100 ms.
  for (const end = Date.now() + ms; Date.now() < end;) {
    const state = await probe(record);
    if (state === 'dead') { reap(record); return 'dead'; }
    if (state === 'ready') { if (!onReady) return 'ready'; await onReady(); }
    await sleep(100);
  }
  return 'timeout';
}

/** The live session record, or null. */
export async function current() {
  const record = readRecord();
  return record && await healthy(record) ? record : null;
}

async function withLock(dir, fn) {
  const lock = join(dir, 'lock');
  for (const end = Date.now() + 180_000; ;) {
    try { mkdirSync(lock); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // A starter that died mid-launch leaves the lock; startup never takes this long.
      try { if (Date.now() - statSync(lock).mtimeMs > 180_000) { rmSync(lock, { recursive: true, force: true }); continue; } } catch {}
      if (Date.now() > end) throw new Error(`drive: ${lock} is held by another starter`);
      await sleep(200);
    }
  }
  try { return await fn(); }
  finally { rmSync(lock, { recursive: true, force: true }); }
}

/** Starts a session (build + server + Chromium) unless one is running. */
export async function start({ headed = false } = {}) {
  const dir = privateDir();
  return withLock(dir, async () => {
    const running = await current();
    if (running) return running;
    // A session that is stopping or not answering owns its work dir until it is ready again or dead.
    const previous = readRecord(dir);
    if (previous) {
      const state = await settle(previous);
      if (state === 'ready') return previous;
      if (state === 'timeout') throw new Error(`drive: session ${previous.id} (pid ${previous.pid}) is not answering; it may still be stopping`);
    }
    // No live daemon owns this directory, so its record and work dirs are leftovers.
    rmSync(join(dir, 'session.json'), { force: true });
    for (const name of readdirSync(dir)) if (name.startsWith('work-')) rmSync(join(dir, name), { recursive: true, force: true });

    const id = randomUUID(), token = randomBytes(32).toString('hex');
    const logFile = join(dir, 'daemon.log');
    const out = openSync(logFile, 'w', 0o600);
    const child = spawn(process.execPath, [daemonPath], {
      detached: true,
      stdio: ['ignore', out, out],
      env: { ...process.env, DRIVE_DIR: dir, DRIVE_ID: id, DRIVE_TOKEN: token, DRIVE_HEADED: headed ? '1' : '' },
    });
    closeSync(out);
    let exited = false;
    child.on('exit', () => { exited = true; });
    child.unref();
    const log = () => existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
    for (const end = Date.now() + 150_000; Date.now() < end;) {
      const record = readRecord(dir);
      if (record?.id === id && await healthy(record)) return record;
      if (exited) throw new Error(`drive session failed to start:\n${log()}`);
      await sleep(100);
    }
    child.kill('SIGTERM'); // our own child: its pid cannot have been reused while we hold it
    throw new Error(`drive session did not start within 150 s:\n${log()}`);
  });
}

/** Sends one command. Resolves to its result; rejects with the driver's error message. */
export async function send(cmd, ...args) {
  const record = await current() ?? await start();
  let response, text;
  try {
    response = await fetch(`http://127.0.0.1:${record.port}/`, {
      method: 'POST',
      headers: { ...authHeaders(record), 'content-type': 'application/json' },
      body: JSON.stringify({ cmd, args: args.map(String) }),
    });
    text = await response.text();
  } catch (error) {
    // Not retried: the command may already have run.
    throw new Error(`lost the session while sending "${cmd}" (${error.cause?.code ?? error.message}); it may or may not have run`);
  }
  let reply;
  try { reply = JSON.parse(text); } catch { reply = { ok: false, error: `HTTP ${response.status}: ${text.slice(0, 200)}` }; }
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
}

/** Stops the session; the daemon deletes its build, browser profile and downloads. */
export async function stop() {
  const record = readRecord();
  if (!record) return 'no session';
  if (await probe(record) === 'dead') { reap(record); return 'no session'; }
  // Ask a ready session to stop (again, if it was paused through the first request);
  // one that is already stopping, e.g. for another `stop`, is waited for.
  const ask = () => fetch(`http://127.0.0.1:${record.port}/stop`, { method: 'POST', headers: authHeaders(record), signal: AbortSignal.timeout(2000) }).catch(() => {});
  // 'stopped' means cleanup finished: by the daemon, or by us if it died part-way.
  if (await settle(record, { onReady: ask }) === 'dead') return 'stopped';
  throw new Error(`session ${record.id} (pid ${record.pid}) did not stop`);
}
