// The `drive` session: a Clerk-less build, one Chromium, and a local control port.
// Started by test/driver/client.js; commands arrive as POST {cmd, args} on 127.0.0.1.
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { chromium } from '@playwright/test';
import { serveApp } from '../ide/serve.js';
import { ACTIONS, PROGRAMS, READERS } from '../ide/ide.js';

const sessionFile = process.argv[2];
const headed = process.argv.includes('--headed');
const work = mkdtempSync(join(tmpdir(), 'easier68k-drive-'));
const downloadsDir = join(work, 'downloads');
mkdirSync(downloadsDir);

const app = await serveApp(work);
const browser = await chromium.launch({ headless: !headed });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(app.url).origin });

const log = { dialogs: [], downloads: [], errors: [], choosers: [] };
const dialogQueue = [];
const pages = [];
let page;

function attach(p) {
  p.on('dialog', async dialog => {
    const next = dialogQueue.shift();
    log.dialogs.push({ type: dialog.type(), message: dialog.message(), answer: next ? (next.accept ? next.text ?? 'accept' : 'dismiss') : 'dismiss (nothing queued)' });
    if (next?.accept) await dialog.accept(next.text ?? undefined); else await dialog.dismiss();
  });
  p.on('download', async download => {
    const path = join(downloadsDir, `${log.downloads.length}-${basename(download.suggestedFilename())}`);
    await download.saveAs(path);
    log.downloads.push({ name: download.suggestedFilename(), path, bytes: statSync(path).size });
  });
  // A file chooser never opens natively; record it and use `upload` to supply files.
  p.on('filechooser', chooser => log.choosers.push({ accept: chooser.element() ? 'input' : '', multiple: chooser.isMultiple() }));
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
page = await openPage();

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

const commands = {
  async open(path = '') { await page.goto(new URL(path, app.url).href); await page.waitForSelector('.appbar'); return page.url(); },
  async reset() {
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    for (const p of pages.splice(1)) await p.close();
    page = pages[0];
    dialogQueue.length = 0; for (const list of Object.values(log)) list.length = 0;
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
    if (!ACTIONS[name]) throw new Error(`Unknown action ${name}. Known: ${Object.keys(ACTIONS).join(', ')}`);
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
      case 'downloads': return log.downloads;
      case 'dialogs': return log.dialogs;
      case 'errors': return log.errors;
      case 'choosers': return log.choosers;
      default: throw new Error('read state|registers|memory <addr> [rows]|console|breakpoints|editor|status|text <css>|storage|clipboard|downloads|dialogs|errors|choosers');
    }
  },
  async wait(selector, text, timeout = '10000') {
    const loc = page.locator(selector).first();
    if (text) await page.waitForFunction(([sel, t]) => [...document.querySelectorAll(sel)].some(e => (e.value ?? e.textContent ?? '').includes(t) || (e.textContent ?? '').includes(t)), [selector, text], { timeout: Number(timeout) });
    else await loc.waitFor({ state: 'visible', timeout: Number(timeout) });
    return `found ${selector}${text ? ` containing ${JSON.stringify(text)}` : ''}`;
  },
  async screenshot(path) { mkdirSync(dirname(path), { recursive: true }); await page.screenshot({ path }); return path; },
  async tab(which = 'list') {
    if (which === 'new') { page = await openPage(); return `tab ${pages.length - 1}`; }
    if (which === 'list') return pages.map((p, i) => `${p === page ? '*' : ' '} ${i} ${p.url()}`);
    page = pages[Number(which)] ?? (() => { throw new Error(`No tab ${which}`); })();
    await page.bringToFront();
    return `tab ${which}`;
  },
  async eval(js) { return page.evaluate(js); },
  async info() { return { app: app.url, tabs: pages.length, work, headed }; },
};

let queue = Promise.resolve();
const control = createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    queue = queue.then(async () => {
      let reply;
      try {
        const { cmd, args = [] } = JSON.parse(body || '{}');
        if (cmd === 'stop') { reply = { ok: true, result: 'stopped' }; setImmediate(shutdown); }
        else if (!commands[cmd]) reply = { ok: false, error: `Unknown command ${cmd}. Commands: ${Object.keys(commands).join(', ')}, stop` };
        else reply = { ok: true, result: await commands[cmd](...args) };
      } catch (error) { reply = { ok: false, error: error.message.split('\n')[0] }; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  });
});

async function shutdown() {
  try { unlinkSync(sessionFile); } catch {}
  control.close();
  await browser.close().catch(() => {});
  await app.close().catch(() => {});
  rmSync(work, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

control.listen(0, '127.0.0.1', () => {
  mkdirSync(dirname(sessionFile), { recursive: true });
  writeFileSync(sessionFile, JSON.stringify({ pid: process.pid, port: control.address().port, app: app.url, work }));
});
