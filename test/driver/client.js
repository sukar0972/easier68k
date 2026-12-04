// Client for the `drive` session daemon (test/driver/daemon.js).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const daemonPath = join(dirname(fileURLToPath(import.meta.url)), 'daemon.js');

/** Where the session is recorded. DRIVE_SESSION selects another, for parallel sessions. */
export const sessionPath = () => process.env.DRIVE_SESSION || join(tmpdir(), 'easier68k-drive', 'session.json');

function alive(session) {
  try { process.kill(session.pid, 0); return true; } catch { return false; }
}

/** The running session, or null. Removes a stale session file. */
export function current() {
  const file = sessionPath();
  if (!existsSync(file)) return null;
  const session = JSON.parse(readFileSync(file, 'utf8'));
  if (alive(session)) return session;
  try { unlinkSync(file); } catch {}
  return null;
}

/** Starts a session (build + server + Chromium) unless one is running. */
export async function start({ headed = false } = {}) {
  const running = current();
  if (running) return running;
  const file = sessionPath();
  mkdirSync(dirname(file), { recursive: true });
  const logFile = join(dirname(file), 'daemon.log');
  const out = openSync(logFile, 'w');
  const child = spawn(process.execPath, [daemonPath, file, ...(headed ? ['--headed'] : [])], { detached: true, stdio: ['ignore', out, out] });
  child.unref();
  for (let i = 0; i < 1200; i++) {
    const session = current();
    if (session) return session;
    if (child.exitCode !== null) break;
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error(`drive session did not start; see ${logFile}:\n${readFileSync(logFile, 'utf8')}`);
}

/** Sends one command. Resolves to its result; rejects with the driver's error message. */
export async function send(cmd, ...args) {
  const session = current() ?? await start();
  const response = await fetch(`http://127.0.0.1:${session.port}/`, { method: 'POST', body: JSON.stringify({ cmd, args: args.map(String) }) });
  const reply = await response.json();
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
}

/** Stops the session and deletes its build, browser profile and downloads. */
export async function stop() {
  const session = current();
  if (!session) return 'no session';
  await send('stop').catch(() => process.kill(session.pid, 'SIGTERM'));
  for (let i = 0; i < 100 && alive(session); i++) await new Promise(done => setTimeout(done, 100));
  return 'stopped';
}
