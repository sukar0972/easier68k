// Build the app without Clerk and serve it on an ephemeral 127.0.0.1 port.
// Used by test/bombadil/run.sh (CLI form) and the `drive` daemon (import form),
// so random or scripted clicks never reach a real auth instance.
//
//   node test/ide/serve.js <workDir>   builds into <workDir>/dist, writes <workDir>/port, serves until killed
import { writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Builds into workDir/dist and serves it. Resolves to { port, url, close }. */
export async function serveApp(workDir) {
  workDir = resolve(workDir);
  // Vite keeps variables already in process.env over .env files, so this wins over .env.local.
  process.env.VITE_CLERK_PUBLISHABLE_KEY = '';
  const { build } = await import('vite');
  await build({ root, logLevel: 'error', build: { outDir: join(workDir, 'dist'), emptyOutDir: true } });
  // server.js serves ./dist relative to the working directory at import time.
  const previous = process.cwd();
  process.chdir(workDir);
  let createAppServer;
  try { ({ createAppServer } = await import(pathToFileURL(join(root, 'server.js')).href)); }
  finally { process.chdir(previous); }
  const server = createAppServer();
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const { port } = server.address();
  return { port, url: `http://127.0.0.1:${port}/app/`, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const workDir = process.argv[2];
  if (!workDir) { console.error('usage: node test/ide/serve.js <workDir>'); process.exit(2); }
  const { port } = await serveApp(workDir);
  writeFileSync(join(resolve(workDir), 'port'), String(port));
}
