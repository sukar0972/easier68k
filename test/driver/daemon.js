// The `drive` session: a build with a fake Clerk and cloud API (test/ide/serve.js), one
// Chromium, and a token-protected control port on 127.0.0.1. Started by test/driver/client.js, which passes the session
// directory, id and token in the environment.
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const { DRIVE_DIR: dir, DRIVE_ID: id, DRIVE_TOKEN: token, DRIVE_HEADED } = process.env;
if (!dir || !id || !token) { console.error('daemon.js is started by test/driver/client.js'); process.exit(2); }
delete process.env.DRIVE_TOKEN; // keep it away from the browser and build processes
const record = join(dir, 'session.json');
const work = join(dir, `work-${id}`);
const MAX_BODY = 4 << 20, MAX_ARGS = 32;
const COMMAND_DEADLINE = Number(process.env.DRIVE_DEADLINE_MS) || 120_000; // overridable for tests

let app, browser, control, closing = false;
const sleep = ms => new Promise(done => setTimeout(done, ms));
async function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  if (process.env.DRIVE_TEARDOWN_DELAY_MS) await sleep(Number(process.env.DRIVE_TEARDOWN_DELAY_MS)); // tests: a slow teardown
  // The record and the control port (answering 503 "stopping") stay until cleanup is
  // done, so a client waits for the port to close and knows the work directory is gone.
  await browser?.close().catch(() => {});
  await app?.close().catch(() => {});
  rmSync(work, { recursive: true, force: true });
  // Remove the record only if it is still ours; a newer session may have replaced it.
  try { if (JSON.parse(readFileSync(record, 'utf8')).id === id) unlinkSync(record); } catch {}
  control?.close();
  control?.closeAllConnections?.();
  process.exit(code);
}
process.on('SIGTERM', () => shutdown());
process.on('SIGINT', () => shutdown());
process.on('uncaughtException', error => { console.error(error); shutdown(1); });

mkdirSync(work, { recursive: true, mode: 0o700 });
const downloadsDir = join(work, 'downloads');
mkdirSync(downloadsDir);

const log = { dialogs: [], downloads: [], errors: [], choosers: [] };
const dialogQueue = [];
const pages = [];
let page, context, commands;

try {
  const [{ chromium }, { serveApp }] = await Promise.all([import('@playwright/test'), import('../ide/serve.js')]);
  app = await serveApp(work);
  browser = await chromium.launch({ headless: DRIVE_HEADED !== '1' });
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(app.url).origin });
  commands = await setUpCommands();
  page = await openPage();
} catch (error) {
  console.error(`drive: startup failed: ${error.stack || error}`);
  await shutdown(1);
}

function attach(p) {
  p.on('dialog', async dialog => {
    // Leave-page prompts never take a queued answer; they are logged and accepted so
    // navigation goes ahead. Tests check log.dialogs to see that the prompt appeared.
    if (dialog.type() === 'beforeunload') {
      log.dialogs.push({ type: 'beforeunload', message: dialog.message(), answer: 'accept (leave page)' });
      await dialog.accept();
      return;
    }
    const next = dialogQueue.shift();
    log.dialogs.push({ type: dialog.type(), message: dialog.message(), answer: next ? (next.accept ? next.text ?? 'accept' : 'dismiss') : 'dismiss (nothing queued)' });
    if (next?.accept) await dialog.accept(next.text ?? undefined); else await dialog.dismiss();
  });
  p.on('download', async download => {
    // Name the file before awaiting, so concurrent downloads never share a path.
    const entry = { name: download.suggestedFilename(), path: join(downloadsDir, `${log.downloads.length}-${basename(download.suggestedFilename())}`), bytes: null, done: false };
    log.downloads.push(entry);
    try { await download.saveAs(entry.path); entry.bytes = statSync(entry.path).size; }
    catch (error) { entry.error = error.message; }
    entry.done = true;
  });
  // A native file chooser never opens; it is recorded, and `upload` supplies files instead.
  p.on('filechooser', chooser => log.choosers.push({ multiple: chooser.isMultiple() }));
  p.on('pageerror', error => log.errors.push(`pageerror: ${error.message}`));
  p.on('console', message => { if (message.type() === 'error') log.errors.push(`console: ${message.text()}`); });
  pages.push(p);
}

async function openPage(path = '') {
  const p = await context.newPage();
  attach(p);
  await p.goto(new URL(path, app.url).href);
  await p.waitForSelector('.appbar');
  return p;
}

async function poll(check, timeout, what) {
  for (const end = Date.now() + timeout; ;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out after ${timeout} ms waiting for ${what}`);
    await sleep(50);
  }
}

async function setUpCommands() {
  const { ACTIONS, PROGRAMS, READERS } = await import('../ide/ide.js');
  /** Runs a shared in-page function (test/ide/ide.js) with JSON arguments. */
  const inPage = (fn, ...args) => page.evaluate(`(${fn})(document, window, ...${JSON.stringify(args)})`);

  /** Lets the app finish what an input started: assembly runs in a worker. */
  async function settle() {
    await page.waitForFunction(() => !document.querySelector('#status-text')?.textContent?.startsWith('Assembling'), null, { timeout: 15000 });
    await page.waitForTimeout(100);
  }

  /** Finds the visible element a user would call `label`. "css=…" selects directly. */
  async function find(label) {
    if (label.startsWith('css=')) {
      const loc = page.locator(label.slice(4));
      for (let i = 0; i < await loc.count(); i++) if (await loc.nth(i).isVisible()) return loc.nth(i);
      throw new Error(`No visible element matches ${label}`);
    }
    const names = label.endsWith('...') ? [label, label.slice(0, -3) + '…'] : [label];
    const tries = [];
    for (const name of names) {
      for (const role of ['button', 'link', 'menuitem', 'tab', 'checkbox', 'option'])
        tries.push(() => page.getByRole(role, { name, exact: true }));
      tries.push(() => page.getByLabel(name, { exact: true }), () => page.getByText(name, { exact: true }));
    }
    for (const name of names)
      tries.push(() => page.getByRole('button', { name }), () => page.getByRole('link', { name }), () => page.getByLabel(name), () => page.getByText(name));
    for (const make of tries) {
      const loc = make();
      const count = await loc.count();
      for (let i = 0; i < count; i++) if (await loc.nth(i).isVisible()) return loc.nth(i);
    }
    throw new Error(`No visible element matches "${label}"`);
  }

  const parseArg = value => /^-?\d+$/.test(value) ? Number(value) : value;
  const done = () => log.downloads.filter(entry => entry.done);

  return {
    async open(path = '') { await page.goto(new URL(path, app.url).href); await page.waitForSelector('.appbar'); return page.url(); },
    async reset() {
      for (const p of pages.splice(1)) await p.close();
      page = pages[0];
      await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
      // Stop the preceding page’s timers before the next test receives a fresh store.
      await page.goto('about:blank');
      app.cloud.reset();
      dialogQueue.length = 0;
      for (const list of Object.values(log)) list.length = 0;
      await page.goto(app.url); await page.waitForSelector('.appbar');
      return 'fresh profile';
    },
    async reload() { await page.reload(); await page.waitForSelector('.appbar'); return 'reloaded'; },
    async load(nameOrPath) {
      const source = PROGRAMS[nameOrPath] ?? readFileSync(nameOrPath, 'utf8');
      await page.locator('[data-tab="editor"]').click();
      await inPage(ACTIONS.load, source);
      await settle();
      return `loaded ${PROGRAMS[nameOrPath] ? `sample ${nameOrPath}` : nameOrPath} (${source.split('\n').length} lines)`;
    },
    async act(name, ...args) {
      if (!Object.hasOwn(ACTIONS, name)) throw new Error(`Unknown action ${name}. Known: ${Object.keys(ACTIONS).join(', ')}`);
      await inPage(ACTIONS[name], ...args.map(parseArg));
      await settle();
      return `${name}(${args.join(', ')})`;
    },
    async click(path) {
      const labels = path.split(/\s+>\s+/);
      for (const [i, label] of labels.entries()) {
        // In "Menu > Item", earlier segments name menus: prefer the menu toggle over a same-named button.
        const toggle = i < labels.length - 1 ? page.locator('.menu-toggle').getByText(label, { exact: true }) : null;
        await (toggle && await toggle.count() ? toggle.first() : await find(label)).click();
        await page.waitForTimeout(50);
      }
      await settle();
      return `clicked ${path}`;
    },
    async mouse(kind, target, x, y) {
      const box = await (await find(target)).boundingBox();
      const px = box.x + (x === undefined ? box.width / 2 : Number(x)), py = box.y + (y === undefined ? box.height / 2 : Number(y));
      if (kind === 'move') await page.mouse.move(px, py);
      else if (kind === 'down' || kind === 'up') { await page.mouse.move(px, py); await page.mouse[kind](); }
      else if (kind === 'click') await page.mouse.click(px, py);
      else throw new Error('usage: mouse move|down|up|click <label|css=…> [x y]');
      await settle();
      return `mouse ${kind} at ${Math.round(px)},${Math.round(py)}`;
    },
    async press(key) { await page.keyboard.press(key); await settle(); return `pressed ${key}`; },
    async type(text) { await page.keyboard.type(text); await settle(); return `typed ${JSON.stringify(text)}`; },
    async fill(target, text) { await (await find(target)).fill(text); await settle(); return `filled ${target}`; },
    async select(target, value) { await (await find(target)).selectOption(value); await settle(); return `selected ${value} in ${target}`; },
    async dialog(mode, text) {
      if (mode !== 'accept' && mode !== 'dismiss') throw new Error('usage: dialog accept [text] | dismiss');
      dialogQueue.push({ accept: mode === 'accept', text });
      return `queued ${mode}${text !== undefined ? ` ${JSON.stringify(text)}` : ''} for the next dialog`;
    },
    async upload(target, ...files) {
      const inputs = { source: '#file-input', project: '#project-input', data: '#data-input', bin: '#bin-file-input' };
      await page.locator(inputs[target] ?? target.replace(/^css=/, '')).setInputFiles(files);
      await settle();
      return `uploaded ${files.map(f => basename(f)).join(', ')} to ${target}`;
    },
    async read(what, ...args) {
      switch (what) {
        case 'state': return inPage(READERS.ide);
        case 'registers': return inPage(READERS.registers);
        case 'memory': {
          await inPage(ACTIONS.view, 'memory');
          await page.locator('#memory-address-input').fill(String(args[0] ?? '0'));
          await page.locator('#memory-address-input').press('Enter');
          return (await inPage(READERS.memory)).slice(0, Number(args[1] ?? 4));
        }
        case 'console': return page.locator('#sim-console').textContent();
        case 'breakpoints': return inPage(READERS.breakpoints);
        case 'editor': return page.locator('#source-editor').inputValue();
        case 'status': return page.evaluate(() => ({ status: document.querySelector('#status-text')?.textContent, simulator: document.querySelector('#sim-status')?.textContent, autosave: document.querySelector('.autosave')?.textContent.trim(), toast: document.querySelector('.toast.show')?.textContent ?? null }));
        case 'text': return page.locator(args[0]).allTextContents();
        case 'storage': return page.evaluate(() => JSON.parse(localStorage.getItem('web68k-studio-v1') || 'null'));
        case 'clipboard': return page.evaluate(() => navigator.clipboard.readText());
        case 'downloads': await poll(() => log.downloads.every(entry => entry.done), 15000, 'pending downloads'); return done();
        case 'dialogs': return log.dialogs;
        case 'errors': return log.errors;
        case 'choosers': return log.choosers;
        default: throw new Error('read state|registers|memory <addr> [rows]|console|breakpoints|editor|status|text <css>|storage|clipboard|downloads|dialogs|errors|choosers');
      }
    },
    /** wait <css> [text] [ms] · wait download <n> [ms] · wait chooser <n> [ms] · wait clipboard <text> [ms] */
    async wait(what, arg, timeout = '10000') {
      const ms = Number(timeout);
      if (what === 'download') return poll(() => done()[Number(arg ?? 0)], ms, `download #${Number(arg ?? 0) + 1}`);
      if (what === 'chooser') return poll(() => log.choosers[Number(arg ?? 0)], ms, `file chooser #${Number(arg ?? 0) + 1}`);
      if (what === 'clipboard') return poll(async () => { const t = await page.evaluate(() => navigator.clipboard.readText()); return t.includes(arg ?? '') && t; }, ms, `clipboard containing ${JSON.stringify(arg)}`);
      if (arg) await page.waitForFunction(([sel, t]) => [...document.querySelectorAll(sel)].some(e => (typeof e.value === 'string' && e.value.includes(t)) || (e.textContent ?? '').includes(t)), [what, arg], { timeout: ms });
      else await page.locator(what).first().waitFor({ state: 'visible', timeout: ms });
      return `found ${what}${arg ? ` containing ${JSON.stringify(arg)}` : ''}`;
    },
    async screenshot(path) { mkdirSync(dirname(path), { recursive: true }); await page.screenshot({ path }); return path; },
    async tab(which = 'list') {
      if (which === 'new') { page = await openPage(); return `tab ${pages.length - 1}`; }
      if (which === 'list') return pages.map((p, i) => `${p === page ? '*' : ' '} ${i} ${p.url()}`);
      if (!pages[Number(which)]) throw new Error(`No tab ${which}`);
      page = pages[Number(which)];
      await page.bringToFront();
      return `tab ${which}`;
    },
    async eval(js) { return page.evaluate(js); },
    async info() { return { app: app.url, tabs: pages.length, work, headed: DRIVE_HEADED === '1' }; },
  };
}

// --- Control port -------------------------------------------------------------

const expected = Buffer.from(`Bearer ${token}`);
const authorized = req => {
  const given = Buffer.from(req.headers.authorization ?? '');
  return given.length === expected.length && timingSafeEqual(given, expected);
};
const reply = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

// Commands run one at a time. The queue advances only when a command really settles:
// a command that times out keeps the session until it finishes, so nothing queued
// behind it can see or change state underneath it. A command whose deadline passes
// while it is still queued never starts. `drive stop` bypasses the queue.
let queue = Promise.resolve(), running = null;
function run(cmd, args) {
  const deadline = cmd === 'wait' ? Number(args[2] ?? 10000) + 5000 : COMMAND_DEADLINE;
  let started = false, abandoned = false, timer;
  const result = queue.then(async () => {
    if (abandoned) throw new Error('abandoned');
    started = true; running = cmd;
    try { return await commands[cmd](...args); } finally { running = null; }
  });
  queue = result.catch(() => {});
  const timeout = new Promise((_, fail) => {
    timer = setTimeout(() => {
      abandoned = !started;
      fail(new Error(started
        ? `${cmd} timed out after ${deadline} ms and is still running; later commands wait for it (drive stop ends the session)`
        : `${cmd} timed out after ${deadline} ms waiting for ${running ?? 'an earlier command'}; it did not run`));
    }, deadline);
  });
  return Promise.race([result, timeout]).finally(() => clearTimeout(timer));
}

control = createServer((req, res) => {
  if (!authorized(req)) return reply(res, 401, { ok: false, error: 'unauthorized' });
  if (req.method === 'GET' && req.url === '/health') return reply(res, closing ? 503 : 200, { ok: !closing, id, closing });
  if (closing) return reply(res, 503, { ok: false, error: 'session is stopping' });
  if (req.method !== 'POST') return reply(res, 405, { ok: false, error: 'POST only' });
  // Stop bypasses the queue, so a stuck command cannot block it.
  if (req.url === '/stop') { reply(res, 200, { ok: true, result: 'stopping' }); setImmediate(() => shutdown()); return; }
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return reply(res, 415, { ok: false, error: 'JSON only' });
  // Collect raw bytes and decode once: a UTF-8 character can straddle two chunks.
  const chunks = [];
  let size = 0;
  req.on('data', chunk => {
    size += chunk.length;
    if (size > MAX_BODY) { reply(res, 413, { ok: false, error: 'request too large' }); req.destroy(); }
    else chunks.push(chunk);
  });
  req.on('end', async () => {
    if (size > MAX_BODY) return;
    let cmd, args;
    try { ({ cmd, args = [] } = JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { return reply(res, 400, { ok: false, error: 'invalid JSON' }); }
    if (typeof cmd !== 'string' || !Object.hasOwn(commands, cmd))
      return reply(res, 200, { ok: false, error: `Unknown command ${cmd}. Commands: ${Object.keys(commands).join(', ')}` });
    if (!Array.isArray(args) || args.length > MAX_ARGS || !args.every(a => typeof a === 'string'))
      return reply(res, 200, { ok: false, error: 'arguments must be up to 32 strings' });
    try { reply(res, 200, { ok: true, result: await run(cmd, args) }); }
    catch (error) { reply(res, 200, { ok: false, error: error.message.split('\n')[0] }); }
  });
});

control.listen(0, '127.0.0.1', () => {
  const tmp = `${record}.${id}.tmp`;
  writeFileSync(tmp, JSON.stringify({ id, pid: process.pid, port: control.address().port, token, app: app.url, work }), { mode: 0o600 });
  renameSync(tmp, record); // atomic: readers see the old record or the whole new one
});
