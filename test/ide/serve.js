// Build the app with a fake Clerk and serve it, with a fake cloud-files API, on an
// ephemeral 127.0.0.1 port. Used by test/bombadil/run.sh (CLI form) and the `drive`
// daemon (import form), so random or scripted clicks never reach a real auth instance
// or real user data:
//   - src/clerk.js is swapped for test/ide/fake-clerk.js (two test users, no network);
//   - /api/files runs the real Worker handler over in-memory SQLite (test/ide/fake-cloud.js).
//
//   node test/ide/serve.js <workDir>   builds into <workDir>/dist, writes <workDir>/port, serves until killed
import { writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { createFakeCloud } from './fake-cloud.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** Cloud autosave interval in the test build (30 s in production). */
export const TEST_AUTOSAVE_INTERVAL_MS = 2000;

const realClerk = join(root, 'src', 'clerk.js');
const fakeClerk = join(root, 'test', 'ide', 'fake-clerk.js');
/** Vite plugin: every import of src/clerk.js gets test/ide/fake-clerk.js instead. */
const swapClerk = {
  name: 'easier68k-fake-clerk',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    return resolved?.id === realClerk ? fakeClerk : null;
  },
};

/** Builds into workDir/dist and serves it. Resolves to { port, url, cloud, close }. */
export async function serveApp(workDir, { cloudLatencyMs = Number(process.env.FAKE_CLOUD_LATENCY_MS ?? 60) } = {}) {
  workDir = resolve(workDir);
  // Vite keeps variables already in process.env over .env files, so this wins over .env.local.
  // Any non-empty key turns sign-in on; the fake Clerk never reads it.
  const key = process.env.VITE_CLERK_PUBLISHABLE_KEY;
  const interval = process.env.VITE_CLOUD_AUTOSAVE_INTERVAL_MS;
  process.env.VITE_CLERK_PUBLISHABLE_KEY = 'pk_test_fake';
  // A short cloud autosave interval keeps tests quick while still exercising the limit.
  process.env.VITE_CLOUD_AUTOSAVE_INTERVAL_MS = String(TEST_AUTOSAVE_INTERVAL_MS);
  const { build } = await import('vite');
  try { await build({ root, logLevel: 'error', plugins: [swapClerk], build: { outDir: join(workDir, 'dist'), emptyOutDir: true } }); }
  finally {
    if (key === undefined) delete process.env.VITE_CLERK_PUBLISHABLE_KEY; else process.env.VITE_CLERK_PUBLISHABLE_KEY = key;
    if (interval === undefined) delete process.env.VITE_CLOUD_AUTOSAVE_INTERVAL_MS; else process.env.VITE_CLOUD_AUTOSAVE_INTERVAL_MS = interval;
  }
  // server.js serves ./dist relative to the working directory at import time.
  const previous = process.cwd();
  process.chdir(workDir);
  let createAppServer;
  try { ({ createAppServer } = await import(pathToFileURL(join(root, 'server.js')).href)); }
  finally { process.chdir(previous); }
  const app = createAppServer();
  const cloud = createFakeCloud({ latencyMs: cloudLatencyMs });
  const server = createServer(async (req, res) => {
    try { if (await cloud.handle(req, res)) return; }
    catch { if (!res.headersSent) res.writeHead(500); res.end(); return; }
    app.emit('request', req, res);
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const { port } = server.address();
  return {
    port, url: `http://127.0.0.1:${port}/app/`, cloud,
    close: () => new Promise(done => { server.close(() => { cloud.close(); done(); }); server.closeAllConnections(); }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const workDir = process.argv[2];
  if (!workDir) { console.error('usage: node test/ide/serve.js <workDir>'); process.exit(2); }
  const { port } = await serveApp(workDir);
  writeFileSync(join(resolve(workDir), 'port'), String(port));
}
