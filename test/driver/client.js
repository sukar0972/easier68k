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

/**
 * 'ready'; 'stopping' (cleaning up; its port closes when done); 'gone' (port refused,
 * or something else answers on it: the daemon closes its port last, so cleanup is over);
 * or 'unknown' (no answer, e.g. the daemon is busy or paused), which proves nothing.
 */
async function probe(record) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${record.port}/health`, { headers: authHeaders(record), signal: AbortSignal.timeout(2000) });
  } catch (error) { return error.cause?.code === 'ECONNREFUSED' ? 'gone' : 'unknown'; }
  const body = await response.json().catch(() => null);
  if (body?.id !== record.id) return 'gone';
  return response.ok ? 'ready' : body.closing ? 'stopping' : 'unknown';
}
const healthy = async record => await probe(record) === 'ready';

/** Waits until the daemon has finished cleaning up and closed its port. */
async function waitGone(record, ms = 60_000) {
  // Deadlines use the clock: a probe that gets no answer takes 2 s, not 100 ms.
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (await probe(record) === 'gone') return true;
    await sleep(100);
  }
  return false;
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
    // A session that is still stopping owns its work dir until its port closes.
    const previous = readRecord(dir);
    if (previous && !await waitGone(previous)) throw new Error(`drive: session ${previous.id} is still stopping`);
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
  const response = await fetch(`http://127.0.0.1:${record.port}/`, {
    method: 'POST',
    headers: { ...authHeaders(record), 'content-type': 'application/json' },
    body: JSON.stringify({ cmd, args: args.map(String) }),
  });
  const reply = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }));
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
}

/** Stops the session; the daemon deletes its build, browser profile and downloads. */
export async function stop() {
  const record = readRecord();
  const state = record ? await probe(record) : 'gone';
  if (state === 'gone') return 'no session';
  // A session that is already stopping (e.g. another `stop`) is waited for, not skipped.
  if (state !== 'stopping') await fetch(`http://127.0.0.1:${record.port}/stop`, { method: 'POST', headers: authHeaders(record), signal: AbortSignal.timeout(2000) }).catch(() => {});
  // 'stopped' means cleanup finished: the daemon closes its port last.
  if (await waitGone(record)) return 'stopped';
  throw new Error(`session ${record.id} (pid ${record.pid}) did not stop`);
}
