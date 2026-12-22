// npm run test:features: drives the features in FEATURES.md through a `drive` session,
// checks each "Works" line, and saves a screenshot to test/driver/evidence/.
// Sign-in and cloud files use a fake Clerk and an in-memory cloud API (test/ide/serve.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { send, start, stop } from './client.js';

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, 'evidence');
const programs = join(here, 'programs');
const scratch = mkdtempSync(join(tmpdir(), 'easier68k-features-'));
// A private session, so a developer's own `drive` session is left alone.
process.env.DRIVE_SESSION = join(scratch, 'session');

const d = (cmd, ...args) => send(cmd, ...args);
const state = () => d('read', 'state');
const evalPage = js => d('eval', js);
const program = name => join(programs, name);
const toast = async () => (await d('read', 'status')).toast;
const editorLine = n => d('read', 'editor').then(text => text.split('\n')[n - 1]);

/** Runs `action` and returns the download it starts. */
async function download(action) {
  const before = (await d('read', 'downloads')).length;
  await action();
  return d('wait', 'download', before);
}

/** One FEATURES.md block: fresh profile, steps, checks, screenshot (also on failure). */
function feature(name, steps, options = {}) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  test(name, options, async () => {
    await d('reset');
    try { await steps(); await d('screenshot', join(evidence, `${slug}.png`)); }
    catch (error) { await d('screenshot', join(evidence, `${slug}.FAILED.png`)).catch(() => {}); throw error; }
  });
}

/** Load a sample or program file, assemble with F9, and open the Simulator tab. */
async function assembled(source) {
  await d('load', source);
  await d('press', 'F9');
  assert.match((await state()).status, /^Assembled/);
  await d('click', 'Simulator');
}
const waitStatus = (text, ms = 15000) => d('wait', '#sim-status', text, ms);
const dataFile = (name, bytes) => { const path = join(scratch, name); writeFileSync(path, bytes); return path; };

before(async () => {
  rmSync(evidence, { recursive: true, force: true });
  mkdirSync(evidence, { recursive: true });
  await start();
});
after(async () => { await stop(); rmSync(scratch, { recursive: true, force: true }); });

// --- The CLI itself -----------------------------------------------------------

test('drive CLI', () => {
  const cli = (...args) => spawnSync(process.execPath, [join(here, 'drive.js'), ...args], { encoding: 'utf8', env: process.env });
  const status = cli('status');
  assert.equal(status.status, 0);
  assert.match(status.stdout, /^running: http:\/\/127\.0\.0\.1:\d+\/app\//);
  const read = cli('read', 'status');
  assert.equal(read.status, 0);
  assert.equal(JSON.parse(read.stdout).autosave.length > 0, true);
  const bad = cli('frobnicate');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^drive: Unknown command frobnicate/);
  const help = cli('help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /usage: npm run drive/);
});

test('drive session: auth, UTF-8, timeouts and teardown', async () => {
  // A second, throwaway session with a 1 s command deadline and a 1.5 s teardown.
  const env = { ...process.env, DRIVE_SESSION: join(scratch, 'session-2'), DRIVE_DEADLINE_MS: '1000', DRIVE_TEARDOWN_DELAY_MS: '1500' };
  const cli = (...args) => new Promise(done => execFile(process.execPath, [join(here, 'drive.js'), ...args], { env },
    (error, stdout, stderr) => done({ status: error ? error.code : 0, stdout, stderr })));
  try {
    const started = await cli('start');
    assert.equal(started.status, 0, started.stderr);
    let record = JSON.parse(readFileSync(join(env.DRIVE_SESSION, 'session.json'), 'utf8'));
    assert.ok(existsSync(record.work));
    const call = (path, chunks, headers = {}) => new Promise((done, fail) => {
      const req = request({ host: '127.0.0.1', port: record.port, path, method: chunks ? 'POST' : 'GET', headers }, res => {
        const parts = []; res.on('data', c => parts.push(c)); res.on('end', () => done({ status: res.statusCode, body: JSON.parse(Buffer.concat(parts)) }));
      });
      req.on('error', fail);
      for (const chunk of chunks ?? []) req.write(chunk);
      req.end();
    });
    const auth = { authorization: `Bearer ${record.token}`, 'content-type': 'application/json' };

    // Requests without the token are refused.
    assert.equal((await call('/health')).status, 401);
    assert.equal((await call('/', [JSON.stringify({ cmd: 'info', args: [] })], { 'content-type': 'application/json' })).status, 401);

    // A UTF-8 character split across two body chunks arrives intact.
    const body = Buffer.from(JSON.stringify({ cmd: 'eval', args: ["'café'"] }));
    const split = body.indexOf(Buffer.from('é')) + 1;
    assert.deepEqual((await call('/', [body.subarray(0, split), body.subarray(split)], auth)).body, { ok: true, result: 'café' });

    // A command that outlives its deadline keeps the session: the next command waits for it.
    const slow = cli('eval', "new Promise(done => setTimeout(() => { localStorage.setItem('late', 'yes'); done(1); }, 2500))");
    await new Promise(done => setTimeout(done, 400));
    const after = cli('eval', "localStorage.getItem('late')");
    const [timedOut, next] = await Promise.all([slow, after]);
    assert.equal(timedOut.status, 1);
    assert.match(timedOut.stderr, /timed out after 1000 ms and is still running/);
    assert.equal(next.status, 1, 'queued past its own deadline, so it never ran');
    assert.match(next.stderr, /waiting for eval; it did not run/);
    await new Promise(done => setTimeout(done, 2500));
    assert.equal((await cli('eval', "localStorage.getItem('late')")).stdout.trim(), 'yes');

    // `stop` returns only after the browser, server and work directory are gone, and so
    // does a second `stop` that arrives while the first one's teardown is under way.
    const gone = () => !existsSync(record.work) && !existsSync(join(env.DRIVE_SESSION, 'session.json'));
    const first = cli('stop').then(result => ({ ...result, gone: gone() }));
    while ((await call('/health', null, auth)).status !== 503) await new Promise(done => setTimeout(done, 20));
    const second = await cli('stop').then(result => ({ ...result, gone: gone() }));
    for (const result of [await first, second]) {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), 'stopped');
      assert.ok(result.gone, 'cleanup finished before "stopped"');
    }
    assert.equal((await cli('status')).stdout.trim(), 'no session');

    // After a crash (SIGKILL), `stop` and `start` clean up what the daemon left behind.
    assert.equal((await cli('start')).status, 0);
    record = JSON.parse(readFileSync(join(env.DRIVE_SESSION, 'session.json'), 'utf8'));
    process.kill(record.pid, 'SIGKILL');
    const port = record.port, token = record.token;
    while (await new Promise(done => request({ host: '127.0.0.1', port, path: '/health', headers: { authorization: `Bearer ${token}` } }, res => { res.resume(); done(true); }).on('error', () => done(false)).end())) await new Promise(done => setTimeout(done, 20));
    // Cleanup follows the id, not the record's `work` field.
    const keep = join(env.DRIVE_SESSION, 'keep');
    mkdirSync(keep);
    writeFileSync(join(env.DRIVE_SESSION, 'session.json'), JSON.stringify({ ...record, work: keep }));
    assert.equal((await cli('stop')).stdout.trim(), 'no session');
    assert.ok(gone(), 'leftovers of the killed session removed');
    assert.ok(existsSync(keep), 'a directory the record merely names is kept');
  } finally {
    // Never leave this session running, even after a failed assertion.
    if (existsSync(join(env.DRIVE_SESSION, 'session.json'))) await cli('stop');
  }
});

// --- Start and layout -------------------------------------------------------

feature('App startup', async () => {
  const s = await state();
  assert.ok(s.ready && !s.startupError);
  assert.equal(s.editor, readFileSync(join(here, '../../src/main.js'), 'utf8').match(/const DEMO = `([^`]*)`/)[1].replaceAll('\\n', '\n'));
  assert.deepEqual(s.treeFiles, ['HELLO.X68']);
  await d('open', '?help=quick');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['easier68k Workbench']);
});

feature('Project sidebar toggle', async () => {
  const expanded = () => evalPage("document.querySelector('.sidebar-toggle').getAttribute('aria-expanded')");
  const hidden = () => evalPage("document.querySelector('.app-body').classList.contains('sidebar-hidden')");
  assert.equal(await expanded(), 'true');
  await d('click', 'Hide project sidebar');
  assert.equal(await hidden(), true);
  assert.equal(await expanded(), 'false');
  await d('reload');
  assert.equal(await hidden(), true, 'choice persists');
  await d('click', 'Show project sidebar');
  assert.equal(await hidden(), false);
  assert.equal(await expanded(), 'true');
});

// --- Editor -----------------------------------------------------------------

feature('Source editor', async () => {
  await d('click', 'css=#source-editor');
  await d('press', 'ControlOrMeta+End');
  await d('type', '\n* added');
  await d('press', 'Tab');
  const s = await state();
  assert.ok(s.editor.endsWith('\n* added    '), 'typed text and Tab spaces');
  assert.equal(await evalPage("document.querySelectorAll('#source-gutter .line-gutter').length"), s.editor.split('\n').length);
  assert.match((await d('read', 'text', '#cursor-position'))[0], /^Ln 9, Col 12$/);
  assert.match(s.activeFileLabel, /●$/);
});

feature('Find / Replace', async () => {
  await d('load', 'subroutine');
  await d('click', 'css=#source-editor');
  await d('press', 'ControlOrMeta+f');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['Find in source']);
  await d('fill', 'css=#find-query', 'BSR');
  await d('click', 'Find next');
  assert.equal(await evalPage("(e => e.value.slice(e.selectionStart, e.selectionEnd))(document.querySelector('#source-editor'))"), 'BSR');
  const before = await d('read', 'editor');
  assert.equal(before.split('D1').length - 1, 2);
  await d('press', 'ControlOrMeta+h');
  await d('fill', 'css=#find-query', 'D1');
  await d('fill', 'css=#replace-query', 'D5');
  await d('click', 'css=#replace-all');
  await d('click', 'css=#dialog button[type=submit]');
  assert.equal(await d('read', 'editor'), before.replaceAll('D1', 'D5'), 'every match replaced');
});

feature('Comment / Uncomment selection', async () => {
  const before = (await d('read', 'editor')).split('\n');
  // Select from the middle of line 3 to the middle of line 4.
  await evalPage("(e => { const at = e.value.split('\\n').slice(0, 2).join('\\n').length + 5; e.focus(); e.setSelectionRange(at, at + 30); })(document.querySelector('#source-editor'))");
  await d('click', 'Comment');
  const commented = (await d('read', 'editor')).split('\n');
  assert.deepEqual(commented.slice(2, 4), [`* ${before[2]}`, `* ${before[3]}`]);
  assert.deepEqual(commented.slice(4), before.slice(4));
  await d('click', 'Uncomment');
  assert.deepEqual((await d('read', 'editor')).split('\n'), before);
});

feature('Undo / Redo / Select all', async () => {
  await d('click', 'css=#source-editor');
  await d('press', 'ControlOrMeta+End');
  await d('type', 'X');
  await d('click', 'Edit > Undo');
  assert.ok(!(await d('read', 'editor')).endsWith('X'));
  await d('click', 'Edit > Redo');
  assert.ok((await d('read', 'editor')).endsWith('X'));
  await d('click', 'Edit > Select all');
  assert.equal(await evalPage("(e => e.selectionEnd - e.selectionStart === e.value.length)(document.querySelector('#source-editor'))"), true);
});

feature('Copy program / Paste at cursor', async () => {
  const demo = await d('read', 'editor');
  await d('click', 'Copy program');
  assert.equal(await toast(), 'Program copied.');
  assert.equal(await d('wait', 'clipboard', demo), demo);
  await d('act', 'cursor', 1);
  await d('click', 'Paste at cursor');
  await d('wait', '#source-editor', demo + demo);
  assert.equal(await d('read', 'editor'), demo + demo);
});

// --- Build ------------------------------------------------------------------

feature('Assemble and Problems', async () => {
  await d('press', 'F9');
  assert.match((await state()).status, /^Assembled \d+ bytes/);
  assert.equal((await state()).runDisabled, false);
  await d('load', 'broken');
  await d('press', 'F9');
  const s = await state();
  assert.ok(s.problemErrors > 0);
  assert.equal(s.problemBadge, s.problemErrors);
  assert.equal(s.runDisabled, true);
  const line = Number(await evalPage("document.querySelector('.problems .diagnostic.error').dataset.line"));
  await d('click', 'css=.problems .diagnostic.error');
  assert.equal(await evalPage("(e => e.value.slice(0, e.selectionStart).split('\\n').length - 1)(document.querySelector('#source-editor'))"), line);
});

feature('Build dock: Listing / S-record / Symbols / Export', async () => {
  await d('press', 'F9');
  await d('click', 'Listing');
  assert.match((await d('read', 'text', '#build-artifact'))[0], /00001000 .*START/);
  assert.equal((await download(() => d('click', 'Export'))).name, 'HELLO.L68');
  await d('click', 'S-record');
  assert.match((await d('read', 'text', '#build-artifact'))[0], /^S0[\s\S]*\nS8/);
  const srec = await download(() => d('click', 'Export'));
  assert.equal(srec.name, 'HELLO.S68');
  assert.equal(readFileSync(srec.path, 'utf8'), (await d('read', 'text', '#build-artifact'))[0]);
  await d('click', 'Symbols');
  assert.match((await d('read', 'text', '#build-artifact'))[0], /0000100E .*MESSAGE/);
  assert.equal((await download(() => d('click', 'Export'))).name, 'HELLO.SYM');
});

feature('Assembler options', async () => {
  await d('load', program('warning.X68'));
  await d('press', 'F9');
  assert.match((await d('read', 'text', '.problems .diagnostic.warning'))[0], /Origin value is odd/);
  await d('click', 'Options > Assembler options...');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['Assembler options']);
  await d('click', 'css=#show-warnings');
  assert.equal((await d('read', 'storage')).prefs.showWarnings, false);
  assert.deepEqual(await d('read', 'text', '.problems .diagnostic.warning'), [], 'warnings hidden');
  await d('click', 'Close');
  await d('press', 'F9');
  await d('click', 'Options > 68020 assembly');
  assert.equal(await toast(), '68020 assembly enabled');
  assert.equal(await evalPage(`document.querySelector('[data-command="68020 assembly"]').getAttribute('aria-pressed')`), 'true');
  assert.equal((await state()).runDisabled, true, 'assembly invalidated');
  await d('click', 'Options > Enable exceptions');
  assert.equal(await toast(), 'Exceptions enabled. Reassemble to apply.');
  assert.equal(await evalPage(`document.querySelector('[data-command="Enable exceptions"]').getAttribute('aria-pressed')`), 'true');
});

// --- Simulator --------------------------------------------------------------

feature('Run / Pause', async () => {
  assert.equal((await state()).runDisabled, true);
  await assembled('spin');
  await d('click', 'Run');
  let s = await state();
  assert.equal(s.simStatus, 'Running');
  assert.equal(s.runButton, 'Pause');
  await d('click', 'Pause');
  s = await state();
  assert.equal(s.simStatus, 'Paused');
  assert.equal(s.runButton, 'Run');
  assert.ok(s.executed > 0);
  await d('click', 'Editor');
  await assembled('hello');
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  assert.match(await d('read', 'console'), /Hello, world!/);
});

feature('Step over / Trace into / Run to cursor', async () => {
  await assembled('subroutine');
  await d('click', 'Trace into');
  let s = await state();
  assert.equal(s.executed, 1);
  assert.notEqual(s.simPc, '$001000');
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /BSR\s+INC/);
  await d('click', 'Step over');
  assert.equal((await state()).executed, 6, 'BSR, three subroutine instructions and RTS');
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /SUBQ/);
  await d('click', 'Editor');
  await d('act', 'cursor', 6);
  await d('click', 'Simulator');
  await d('click', 'Run to cursor');
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /LEA\s+MSG/);
  await d('click', 'Editor');
  await d('act', 'cursor', 14);
  await d('click', 'Simulator');
  await d('click', 'Run to cursor');
  assert.equal(await toast(), 'Choose a line containing an instruction.');
});

feature('Rewind', async () => {
  await assembled('hello');
  const before = await d('read', 'registers');
  for (let i = 0; i < 3; i++) await d('click', 'Trace into');
  assert.match(await d('read', 'console'), /Hello, world!/);
  await d('act', 'view', 'trace');
  assert.equal((await state()).traceRows, 3);
  await d('click', 'Rewind');
  let s = await state();
  assert.doesNotMatch(s.console, /Hello, world!/, 'TRAP output undone');
  assert.equal(s.traceRows, 2);
  await d('click', 'Rewind');
  await d('click', 'Rewind');
  const after = await d('read', 'registers');
  for (const reg of ['D0', 'D1', 'A1', 'A7', 'PC', 'SR']) assert.equal(after[reg], before[reg], reg);
  s = await state();
  assert.equal(s.executed, 0);
  assert.equal(s.traceRows, 0);
});

feature('Reload program', async () => {
  await assembled('hello');
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  await d('click', 'Reload');
  const s = await state();
  assert.match(s.console, /^Program reloaded\./);
  assert.equal(s.executed, 0);
  assert.equal(s.simPc, '$001000');
  assert.notEqual(s.simStatus, 'Running');
  await d('act', 'view', 'trace');
  assert.equal((await state()).traceRows, 0);
});

feature('Auto trace and Trace log', async () => {
  await d('click', 'Options > Simulator options...');
  await d('fill', 'css=#pref-trace-delay', '200');
  await d('click', 'Apply');
  await assembled('subroutine');
  for (let i = 0; i < 3; i++) await d('click', 'Trace into');
  await d('act', 'view', 'trace');
  assert.equal((await state()).traceRows, 3);
  await d('click', 'Clear trace');
  assert.equal((await state()).traceRows, 0);
  await d('act', 'view', 'source');
  await d('click', 'css=#auto-trace');
  const started = Date.now();
  await d('click', 'Run');
  await waitStatus('SIMHALT', 30000);
  const elapsed = Date.now() - started;
  const s = await state();
  assert.ok(elapsed >= (s.executed - 4) * 200 * 0.8, `${s.executed} steps took ${elapsed} ms at 200 ms each`);
  await d('act', 'view', 'trace');
  const steps = (await d('read', 'text', '.trace-row td:first-child')).map(Number);
  assert.equal(steps[0], s.executed, 'newest first');
  assert.deepEqual(steps, [...steps].sort((a, b) => b - a));
});

feature('Breakpoints', async () => {
  await d('click', 'Toggle breakpoint at line 6');
  await assembled('hello');
  await d('click', 'Run');
  assert.match(await d('read', 'console'), /Breakpoint at HELLO\.X68:6/);
  assert.equal((await state()).simStatus, 'Paused');
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /SIMHALT/, 'stopped before the line');
  await d('act', 'view', 'breakpoints');
  let bp = await d('read', 'breakpoints');
  assert.equal(bp.badge, 1);
  assert.deepEqual(bp.rows, ['HELLO.X68 · 6 · SIMHALT']);
  // Inserting a line above moves the breakpoint with its source line, and it persists.
  await d('click', 'Editor');
  await d('act', 'cursor', 1);
  await d('type', '* moved\n');
  assert.deepEqual((await d('read', 'breakpoints')).gutter, [7]);
  await d('reload');
  bp = await d('read', 'breakpoints');
  assert.deepEqual([bp.stored, bp.gutter], [['HELLO.X68:6'], [7]]);
  await d('press', 'F9'); // the Breakpoints tab lists them once a program is assembled
  await d('act', 'view', 'breakpoints');
  assert.deepEqual((await d('read', 'breakpoints')).rows, ['HELLO.X68 · 7 · SIMHALT']);
  await d('click', 'Clear all');
  bp = await d('read', 'breakpoints');
  assert.deepEqual([bp.badge, bp.stored], [0, []]);
});

feature('Debugger demo', async () => {
  await d('click', 'Help > Debugger demo');
  await d('wait', '.demo-coach[data-phase="break"]');
  assert.match(await d('read', 'console'), /Breakpoint at DEBUGDEMO\.X68:5/);
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /BSR\s+ADDTWO/);
  assert.equal((await d('read', 'registers')).A7, '01000000');
  await d('press', 'F11');
  await d('wait', '.demo-coach[data-phase="inside"]');
  assert.equal((await d('read', 'registers')).A7, '00FFFFFC');
  assert.equal(await evalPage("[...document.querySelectorAll('.register-cell.changed span')].map(e => e.textContent).join()"), 'A7');
  await d('press', 'F11');
  await d('press', 'F11');
  await d('wait', '.demo-coach[data-phase="returned"]');
  assert.equal((await d('read', 'registers')).A7, '01000000');
  await d('press', 'F5');
  await d('wait', '.demo-coach[data-phase="done"]');
  assert.equal((await d('read', 'registers')).D0, '0000000C');
  const files = await evalPage("[...document.querySelectorAll('.tree-file[data-file]')].map(e => e.dataset.file).join()");
  assert.equal(files, 'HELLO.X68,DEBUGDEMO.X68', 'the demo is added beside the existing file');
});

feature('CPU registers and flags', async () => {
  await assembled('hello');
  await d('click', 'Trace into');
  const regs = await d('read', 'registers');
  assert.equal(regs.A1, '0000100E');
  assert.equal(regs.PC, (await state()).simPc);
  assert.deepEqual(await evalPage("[...document.querySelectorAll('.register-cell.changed span')].map(s => s.textContent)"), ['A1']);
  await d('dialog', 'accept', '1234');
  await d('click', 'css=[data-edit-register="Data:0"]');
  assert.equal((await d('read', 'registers')).D0, '00001234');
  await d('click', 'Trace into'); // MOVEQ #13,D0
  const after = await d('read', 'registers');
  assert.equal(after.D0, '0000000D');
  assert.deepEqual([after.flags.Z, after.flags.N], ['0', '0']);
});

feature('Memory view', async () => {
  await assembled('hello');
  assert.match((await d('read', 'memory', '1000', '1'))[0], /^001000: 43 F9 /);
  assert.deepEqual((await state()).memoryMismatch, []);
  await d('fill', 'css=.memory-byte[data-address="4096"]', '41');
  await d('press', 'Tab');
  assert.match((await d('read', 'memory', '1000', '1'))[0], /^001000: 41 F9 .*\|A/);
  await d('fill', 'css=.memory-byte[data-address="4097"]', 'ZZ');
  await d('press', 'Tab');
  assert.equal(await toast(), 'Enter a hex byte from 00 to FF.');
  assert.match((await d('read', 'memory', '1000', '1'))[0], /^001000: 41 F9 /, 'bad input restored');
  for (const answer of ['2000', '4', 'AA']) await d('dialog', 'accept', answer);
  await d('click', 'css=[data-action="mem-fill"]');
  assert.match((await d('read', 'memory', '2000', '1'))[0], /^002000: AA AA AA AA FF /);
  for (const answer of ['1000', '16']) await d('dialog', 'accept', answer);
  const saved = await download(() => d('click', 'css=[data-action="mem-save"]'));
  assert.deepEqual([saved.name, saved.bytes], ['memory-001000.bin', 16]);
  assert.equal(readFileSync(saved.path)[0], 0x41);
  await d('read', 'memory', '1000', '1');
  await d('click', 'css=[data-action="mem-copy"]');
  assert.match(await d('wait', 'clipboard', '001000  41 F9'), /^001000  41 F9/);
});

feature('Stack view', async () => {
  await assembled('subroutine');
  await d('click', 'Trace into');
  await d('act', 'view', 'stack');
  assert.equal((await d('read', 'text', '.stack-summary b'))[1], '0');
  await d('click', 'Trace into'); // BSR
  const [sp, frames] = await d('read', 'text', '.stack-summary b');
  assert.equal(frames, '1');
  assert.equal(sp, `$${(await d('read', 'registers')).A7.slice(2)}`);
  assert.ok(await evalPage("!!document.querySelector('.sp-highlight')"));
});

feature('Symbol table', async () => {
  await assembled('hello');
  await d('act', 'view', 'symbols');
  const rows = await evalPage("[...document.querySelectorAll('.symbol-row')].map(r => [...r.cells].map(c => c.textContent.trim()).join(' '))");
  assert.ok(rows.includes('MESSAGE label 0000100E HELLO.X68:7'), rows.join(' | '));
  assert.ok(rows.includes('START label 00001000 HELLO.X68:3'), rows.join(' | '));
  await d('click', 'Copy table');
  assert.match(await d('wait', 'clipboard', 'MESSAGE'), /0000100E .*MESSAGE/);
});

feature('Console and program input', async () => {
  await assembled('input');
  await d('click', 'Run');
  await waitStatus('Waiting for input');
  assert.equal((await state()).terminalInput, true);
  await d('click', 'css=#terminal-input');
  await d('type', '42');
  await d('press', 'Enter');
  await waitStatus('SIMHALT');
  assert.match(await d('read', 'console'), /42\n42/, 'echoed input, then the number printed');
  assert.equal((await download(() => d('click', 'Save log'))).name, 'sim68k.log');
  await d('click', 'css=.sim-logbar [data-action="clear-console"]');
  assert.equal(await d('read', 'console'), 'Program output and simulator messages appear here.');
  const size = () => evalPage("parseInt(document.querySelector('#sim-console').style.fontSize)");
  const disabled = which => evalPage(`document.querySelector('[data-action="console-font-${which}"]').disabled`);
  for (let i = 0; i < 20 && !await disabled('smaller'); i++) await d('click', 'Decrease console font size');
  assert.deepEqual([await size(), await disabled('smaller')], [9, true]);
  for (let i = 0; i < 20 && !await disabled('larger'); i++) await d('click', 'Increase console font size');
  assert.deepEqual([await size(), await disabled('larger')], [24, true]);
  const height = () => evalPage("Number(document.querySelector('.console-resizer').getAttribute('aria-valuenow'))");
  await evalPage("document.querySelector('.console-resizer').focus()");
  const h = await height();
  await d('press', 'ArrowUp');
  assert.equal(await height(), h + 3);
  await d('press', 'Home');
  assert.equal(await height(), 12);
  await d('press', 'End');
  assert.equal(await height(), 60);
});

feature('Output window and graphics', async () => {
  await assembled(program('graphics.X68'));
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  await d('act', 'view', 'output');
  const pixels = () => evalPage("(c => [c.getImageData(50, 30, 1, 1).data.join(), c.getImageData(400, 300, 1, 1).data.join()])(document.querySelector('#graphics-canvas').getContext('2d'))");
  const [inside, outside] = await pixels();
  assert.notEqual(inside, outside, 'rectangle drawn');
  await d('click', 'Clear graphics');
  const [cleared, background] = await pixels();
  assert.equal(cleared, background);
  // ReadMouse: point at the canvas, then start the program from the keyboard so the pointer stays put.
  await d('click', 'Editor');
  await assembled(program('mouse.X68'));
  await d('act', 'view', 'output');
  await d('mouse', 'move', 'css=#graphics-canvas', '40', '30');
  const [x, y] = await evalPage("(c => { const r = c.getBoundingClientRect(); return [Math.floor(40 * c.width / r.width), Math.floor(30 * c.height / r.height)]; })(document.querySelector('#graphics-canvas'))");
  await d('press', 'F5');
  await waitStatus('SIMHALT');
  assert.equal((await d('read', 'registers')).D1, ((y << 16) | x).toString(16).toUpperCase().padStart(8, '0'));
  // Full screen: TRAP #15 task 33 with D1 = 2; Esc leaves it.
  await d('click', 'Editor');
  await assembled(program('fullscreen.X68'));
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  assert.equal(await evalPage("document.body.classList.contains('output-expanded')"), true);
  await d('press', 'Escape');
  assert.equal(await evalPage("document.body.classList.contains('output-expanded')"), false);
});

feature('Hardware board', async () => {
  await assembled(program('hardware.X68'));
  await d('act', 'view', 'hardware');
  await d('click', 'Toggle switch 0');
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  assert.equal((await d('read', 'registers')).D1, '00000001');
  assert.deepEqual(await evalPage("[...document.querySelectorAll('.led.on')].map(led => led.title)"), ['LED 0']);
  await d('click', 'Editor');
  await assembled(program('seven.X68'));
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  await d('act', 'view', 'hardware');
  assert.deepEqual((await d('read', 'text', '.seven-seg b')).slice(0, 3), ['06', '5B', '00']);
  // IRQs need exceptions on; the handler sets D7 and the program halts.
  await d('click', 'Editor');
  await d('click', 'Options > Enable exceptions');
  await assembled(program('irq.X68'));
  await d('press', 'F5');
  await d('act', 'view', 'hardware');
  assert.equal((await state()).simStatus, 'Running');
  await d('click', 'IRQ 1');
  await waitStatus('SIMHALT');
  assert.equal((await d('read', 'registers')).D7, '00000001');
});

feature('Simulator keyboard', async () => {
  await assembled(program('keyboard.X68'));
  await d('click', 'Run');
  assert.equal((await state()).simStatus, 'Running');
  await d('press', 'q');
  await waitStatus('SIMHALT');
  assert.match((await d('read', 'registers')).D1, /71$/);
  // Task 24 turns the IDE's simulator shortcuts off: F5 no longer pauses.
  await d('click', 'Editor');
  await assembled(program('shortcuts.X68'));
  await d('click', 'Run');
  await d('press', 'F5');
  assert.equal((await state()).simStatus, 'Running');
  await d('click', 'Pause');
  assert.equal((await state()).simStatus, 'Paused');
});

feature('Simulator options', async () => {
  await d('click', 'Options > Simulator options...');
  await d('select', 'css=#pref-history', '500');
  await d('click', 'Apply');
  assert.equal((await state()).status, 'Simulator settings changed. Reassemble to apply.');
  assert.equal((await d('read', 'storage')).prefs.historySize, 500);
  // With the limit on (the default) a runaway program stops at 10,000,000 instructions.
  await assembled('spin');
  await d('click', 'Run');
  await d('wait', '#sim-console', 'safety limit', 60000);
  assert.equal((await state()).executed, 10_000_000);
  await d('click', 'Options > 10 million instruction limit');
  assert.equal(await evalPage(`document.querySelector('[data-command="10 million instruction limit"]').getAttribute('aria-pressed')`), 'false');
  assert.equal((await d('read', 'storage')).prefs.instructionLimit, false);
});

// --- Project and files ------------------------------------------------------

feature('Source file list', async () => {
  await d('dialog', 'accept', 'INC');
  await d('click', 'File > New source');
  let s = await state();
  assert.deepEqual(s.treeFiles, ['HELLO.X68', 'INC.X68']);
  assert.deepEqual(s.activeTreeFiles, ['INC.X68']);
  assert.equal(s.statusSourceCount, 2);
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  assert.deepEqual((await state()).activeTreeFiles, ['HELLO.X68']);
  await d('dialog', 'accept');
  await d('click', 'File > Close file');
  s = await state();
  assert.deepEqual(s.treeFiles, ['INC.X68']);
  assert.equal(s.statusSourceCount, 1);
});

feature('Save / Save as', async () => {
  await d('click', 'css=#source-editor');
  await d('type', '*');
  assert.match((await state()).activeFileLabel, /●$/);
  await d('press', 'ControlOrMeta+s');
  let s = await state();
  assert.equal(s.status, 'Saved HELLO.X68 in this browser');
  assert.doesNotMatch(s.activeFileLabel, /●/);
  assert.equal(s.storedText, s.editor);
  await d('dialog', 'accept', 'COPY');
  await d('click', 'File > Save as...');
  s = await state();
  assert.deepEqual(s.treeFiles, ['HELLO.X68', 'COPY.X68']);
  assert.deepEqual(s.activeTreeFiles, ['COPY.X68']);
  assert.equal(s.storedText, s.editor);
});

feature('Open files / include files', async () => {
  await d('press', 'ControlOrMeta+o');
  assert.deepEqual(await d('wait', 'chooser', 0), { multiple: true }, 'Ctrl+O opens the file chooser');
  await d('upload', 'source', program('hardware.X68'));
  let s = await state();
  assert.deepEqual(s.activeTreeFiles, ['hardware.X68']);
  assert.match(s.editor, /\$E00012/);
  // Opening a file with the same name asks before replacing it.
  const replacement = join(mkdtempSync(join(scratch, 'replace-')), 'hardware.X68');
  writeFileSync(replacement, '* replaced\n');
  await d('dialog', 'accept');
  await d('upload', 'source', replacement);
  assert.match((await d('read', 'dialogs')).at(-1).message, /^Replace the existing file hardware\.X68\?/);
  s = await state();
  assert.equal(s.editor, '* replaced\n');
  assert.equal(s.treeFiles.filter(f => f === 'hardware.X68').length, 1);
});

feature('Project data (binary files)', async () => {
  await d('upload', 'data', dataFile('data.bin', Uint8Array.of(0x41, 0x42, 0x43)));
  assert.deepEqual((await state()).dataFiles, ['data.bin']);
  // INCBIN reads it at assembly time.
  await assembled(program('incbin.X68'));
  assert.match((await d('read', 'memory', '1000', '1'))[0], /^001000: FF FF FF FF 41 42 43 /);
  // TRAP #15 file tasks write new project data.
  await d('click', 'Editor');
  await assembled(program('fileio.X68'));
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  assert.equal((await d('read', 'storage')).project.binaries['OUT.BIN'], Buffer.from('XYZ').toString('base64'));
  // Listed straight away, without another render (e.g. switching tabs).
  assert.deepEqual((await state()).dataFiles, ['data.bin', 'OUT.BIN']);
  await d('click', 'css=.tree-file[data-bin="data.bin"]');
  assert.equal(await evalPage("!!document.querySelector('.easybin-view.visible')"), true);
  const [name, , , bytes] = await d('read', 'text', '.bin-stat-cards b');
  assert.deepEqual([name, bytes], ['data.bin', '3']);
});

feature('Downloads', async () => {
  const demo = await d('read', 'editor');
  const one = await download(() => d('click', 'Download HELLO.X68'));
  assert.deepEqual([one.name, readFileSync(one.path, 'utf8')], ['HELLO.X68', demo]);
  const zip = await download(() => d('click', 'Download all source files'));
  assert.equal(zip.name, 'Untitled_Project-source.zip');
  assert.equal(readFileSync(zip.path).subarray(0, 2).toString(), 'PK');
  assert.equal((await download(() => d('click', 'File > Download source'))).name, 'HELLO.X68');
  await d('click', 'File > Print source');
  assert.equal(await evalPage("document.querySelector('#print-source').textContent"), demo);
});

feature('Export / Open project', async () => {
  const demo = await d('read', 'editor');
  await d('upload', 'data', dataFile('data.bin', Uint8Array.of(1, 2, 3)));
  await d('click', 'Toggle breakpoint at line 6');
  const exported = await download(() => d('click', 'File > Export project...'));
  assert.equal(exported.name, 'Untitled_Project.easy68k.json');
  const json = JSON.parse(readFileSync(exported.path, 'utf8'));
  assert.deepEqual(Object.keys(json.binaries), ['data.bin']);
  await d('load', 'spin');
  await d('dialog', 'accept');
  await d('upload', 'project', exported.path);
  const s = await state();
  assert.equal(s.editor, demo);
  assert.deepEqual(s.dataFiles, ['data.bin']);
  assert.deepEqual(s.storedBreakpoints, [], 'opening a project clears breakpoints');
  assert.equal(s.status, 'Opened Untitled Project');
  await d('upload', 'project', dataFile('bad.json', '{"not": "a project"}'));
  assert.equal(await toast(), 'Could not open project: Unrecognized or empty project file');
  assert.equal((await state()).editor, demo, 'unchanged');
});

feature('Local autosave', async () => {
  await d('click', 'css=#source-editor');
  await d('type', '*');
  let s = await state();
  assert.equal(s.autosaveLabel, 'Saved locally');
  assert.equal(s.storedText, s.editor);
  const text = s.editor;
  await d('reload');
  assert.equal((await state()).editor, text);
  await d('tab', 'new');
  await d('click', 'css=#source-editor');
  await d('type', '*');
  await d('tab', '0');
  s = await state();
  assert.equal(s.autosaveLabel, 'Not saved', 'the first tab sees the conflict');
  assert.equal(s.status, 'Not saved: this project changed in another tab. Export it to keep your edits, then reload.');
});

feature('Editor options', async () => {
  await d('click', 'Options > Editor options...');
  await d('fill', 'css=#pref-font', '18');
  await d('select', 'css=#pref-tabs', '2');
  await d('select', 'css=#pref-theme', 'light');
  await d('click', 'Apply');
  const check = async () => {
    assert.equal(await evalPage('document.body.dataset.theme'), 'light');
    assert.equal(await evalPage("document.querySelector('#source-editor').style.fontSize"), '18px');
    assert.equal(await evalPage("document.querySelector('#source-editor').style.tabSize"), '2');
  };
  await check();
  await d('click', 'css=#source-editor');
  await d('press', 'ControlOrMeta+End');
  await d('press', 'Tab');
  assert.ok((await d('read', 'editor')).endsWith('START  '), 'Tab inserts two spaces');
  await d('reload');
  await check();
  assert.deepEqual((({ fontSize, tabSize, editorTheme }) => ({ fontSize, tabSize, editorTheme }))((await d('read', 'storage')).prefs), { fontSize: 18, tabSize: 2, editorTheme: 'light' });
});

// --- Account and cloud --------------------------------------------------------
// The driver build swaps Clerk for test/ide/fake-clerk.js (test users Ada and Grace)
// and serves /api/files from the real Worker handler over in-memory SQLite.

/** The fake server's store: { owners: { user_x: { NAME: content } }, conflicts, writes }. */
const cloud = () => evalPage("fetch('/__fake-cloud').then(r => r.json())");
const signIn = async (who = 'Ada') => { await d('click', 'Sign in'); await d('click', `Continue as ${who}`); };
const panelStatus = text => d('wait', '[data-cloud-panel] [role="status"]', text);
/** A write from another device: same user, different session, the current revision. */
const otherDevice = (name, content) => evalPage(`(async () => {
  const headers = { Authorization: 'Bearer fake.user_ada.sess_otherdevice' };
  const { files } = await (await fetch('/api/files', { headers })).json();
  const { version } = files.find(f => f.name === ${JSON.stringify(name)});
  return (await fetch('/api/files/' + encodeURIComponent(${JSON.stringify(name)}), { method: 'PUT', body: ${JSON.stringify(content)},
    headers: { ...headers, 'Content-Type': 'text/plain', 'If-Match': '"' + version + '"' } })).status;
})()`);

feature('Sign in / Sign up', async () => {
  assert.deepEqual((await state()).accountControls, ['Sign in', 'Sign up']);
  await d('click', 'Sign up');
  assert.deepEqual(await d('read', 'text', 'dialog.fake-clerk-modal h2'), ['Sign up (test)']);
  await d('click', 'Cancel');
  await signIn();
  let s = await state();
  assert.deepEqual(s.accountControls, ['Cloud files'], 'Cloud files replaces Sign in / Sign up');
  assert.equal(s.signedOutButton, true, 'the user menu is mounted');
  assert.equal(s.cloudUser, 'user_ada');
  await d('reload');
  assert.deepEqual((await state()).accountControls, ['Cloud files'], 'still signed in after a reload');
  // Signed in, Save goes to the account.
  await d('click', 'css=#source-editor');
  await d('type', '*');
  await d('press', 'ControlOrMeta+s');
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], await d('read', 'editor'));
  await d('click', 'Sign out Ada');
  assert.deepEqual((await state()).accountControls, ['Sign in', 'Sign up']);
  await d('press', 'ControlOrMeta+s');
  assert.equal((await state()).status, 'Saved HELLO.X68 in this browser');
  // /app/?sign-in opens sign-in and drops the parameter.
  await d('open', '?sign-in');
  await d('wait', 'dialog.fake-clerk-modal');
  assert.equal(await evalPage('location.search'), '');
  await d('click', 'Cancel');
  // Clerk failing to load leaves the rest of the app working.
  await evalPage("localStorage.setItem('fake-clerk:fail', '1')");
  await d('reload');
  await d('wait', '.account-controls', 'Sign-in unavailable');
  assert.equal((await state()).ready, true);
});

feature('Cloud files', async () => {
  await signIn();
  await d('click', 'Cloud files');
  await panelStatus('No source files saved to your account yet.');
  await d('click', 'Save HELLO.X68 to account');
  await panelStatus('Saved HELLO.X68 to your account.');
  assert.deepEqual(await d('read', 'text', '[data-cloud-panel] li > span'), ['HELLO.X68']);
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], await d('read', 'editor'));
  await d('click', 'Close dialog');

  // Later edits autosave to the account.
  await d('click', 'css=#source-editor');
  await d('press', 'ControlOrMeta+End');
  await d('type', '\n* cloud edit');
  await d('wait', '#status-text', 'Saved to your account');
  const saved = await d('read', 'editor');
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], saved);

  // After a reload and a local change, Open brings the saved source back (asking first).
  await d('reload');
  await d('load', 'spin');
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('dialog', 'accept');
  await d('click', 'Open');
  await d('wait', '#status-text', 'Opened HELLO.X68 from your account');
  assert.match((await d('read', 'dialogs')).at(-1).message, /^Replace the existing file HELLO\.X68\?/);
  assert.equal(await d('read', 'editor'), saved);
  assert.equal((await cloud()).conflicts, 0);

  // A write from another device: autosave pauses and says so; Save says the account copy changed, then replaces it.
  assert.equal(await otherDevice('HELLO.X68', '* other device'), 200);
  await d('click', 'css=#source-editor');
  await d('type', '*');
  await d('wait', '#status-text', 'Cloud autosave paused: your account copy of HELLO.X68 changed elsewhere.');
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], '* other device');
  await d('press', 'ControlOrMeta+s');
  await d('wait', 'dialog[data-cloud-review]', 'changed after this tab last saved it');
  await d('click', 'Replace account copy');
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], await d('read', 'editor'));

  // Attachments: the project's .BIN files go with the source when asked.
  await d('upload', 'data', dataFile('table.bin', Uint8Array.of(1, 2, 3)));
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li');
  await d('click', "Replace cloud attachments with this project's 1 .BIN file(s)");
  await d('click', 'Save HELLO.X68 to account');
  await panelStatus('Saved HELLO.X68 to your account.');
  assert.deepEqual(await evalPage(`fetch('/api/files/HELLO.X68', { headers: { Authorization: 'Bearer fake.user_ada.sess_check' } }).then(r => r.json()).then(f => f.binaries)`),
    { 'table.bin': Buffer.from([1, 2, 3]).toString('base64') });
  await d('click', 'Close dialog');

  // Each user sees only their own files.
  await d('click', 'Sign out Ada');
  await signIn('Grace');
  await d('click', 'Cloud files');
  await panelStatus('No source files saved to your account yet.');
  await d('click', 'Close dialog');
  await d('click', 'Sign out Grace');

  // Search filters the list; Delete asks, then removes the row.
  await signIn();
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('fill', 'Search recent source files', 'nope');
  await panelStatus('No matching source files.');
  await d('fill', 'Search recent source files', 'hello');
  await d('dialog', 'accept');
  await d('click', 'Delete');
  await panelStatus('Cloud copy deleted.');
  assert.deepEqual(await d('read', 'text', '[data-cloud-panel] li'), []);
  assert.match((await d('read', 'dialogs')).at(-1).message, /^Delete the cloud copy of HELLO\.X68\?/);
  assert.deepEqual((await cloud()).owners, {});
  assert.equal((await cloud()).conflicts, 1, 'only the other-device write conflicted');
});

// Hold the next PUT before it reaches the server, so these tests control the
// ordering without relying on latency or how long the driver takes to edit.
async function holdNextCloudPut() {
  await evalPage(`(() => {
    const fetchNow = window.fetch;
    let started;
    window.cloudPutStarted = new Promise(resolve => { started = resolve; });
    const hold = new Promise(resolve => { window.releaseCloudPut = resolve; });
    window.fetch = async (path, options) => {
      if (String(path).startsWith('/api/files/') && options?.method === 'PUT') {
        window.fetch = fetchNow;
        started();
        await hold;
      }
      return fetchNow(path, options);
    };
  })()`);
}

const waitForHeldPut = () => evalPage(`(async () => {
  let timer;
  try {
    await Promise.race([window.cloudPutStarted, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Cloud PUT did not start')), 5000);
    })]);
  } finally { clearTimeout(timer); }
})()`);
const releaseCloudPut = () => evalPage('window.releaseCloudPut()');
const saveSource = () => d('click', 'css=.tab-actions [data-command="Save"]');
const waitForCloud = predicate => evalPage(`(async () => {
  for (let attempt = 0; attempt < 100; attempt++) {
    const snapshot = await fetch('/__fake-cloud').then(response => response.json());
    if ((${predicate})(snapshot)) return true;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  return false;
})()`);

test('Cloud autosave keeps edits made during the first save', async () => {
  await d('reset');
  await signIn();
  await holdNextCloudPut();
  await saveSource();
  await waitForHeldPut();
  const edited = (await d('read', 'editor')) + '\n* edited during first save';
  await d('fill', 'css=#source-editor', edited);
  await releaseCloudPut();
  await d('wait', '#status-text', 'Saved to your account', 5000);
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], edited);
});

test('Cloud Delete accepts a revision advanced by this tab’s autosave', async () => {
  await d('reset');
  await signIn();
  await saveSource();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  await holdNextCloudPut();
  const edited = (await d('read', 'editor')) + '\n* edited before opening Cloud files';
  await d('fill', 'css=#source-editor', edited);
  await waitForHeldPut();
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await releaseCloudPut();
  assert.equal(await waitForCloud('({ writes }) => writes === 2'), true, 'autosave reached the server after the list loaded');
  await d('dialog', 'accept');
  await d('click', 'Delete');
  await d('wait', '[data-cloud-panel] [role="status"]', 'Cloud copy deleted.', 5000);
  assert.deepEqual((await cloud()).owners, {});
  assert.equal(await evalPage('document.activeElement.type'), 'search', 'focus returns to the search box after deleting its row');
});

test('A second Cloud Save during an in-flight save writes the newer text with autosave off', async () => {
  await d('reset');
  await signIn();
  await d('click', 'Options > Editor options...');
  await d('click', 'css=#pref-autosave');
  await d('click', 'Apply');
  await holdNextCloudPut();
  await saveSource();
  await waitForHeldPut();
  await evalPage(`document.dispatchEvent(new KeyboardEvent('keydown', {
    key: 's', ctrlKey: true, repeat: true, cancelable: true,
  }))`);
  const edited = (await d('read', 'editor')) + '\n* explicitly saved again';
  await d('fill', 'css=#source-editor', edited);
  await saveSource();
  await d('dialog', 'accept');
  await d('upload', 'project', dataFile('queued-save.easy68k.json', JSON.stringify({
    format: 'easy68k-project', version: 1,
    files: { 'NEXT.X68': '* another source', 'HELLO.X68': '* same name in another project' },
  })));
  assert.deepEqual((await state()).activeTreeFiles, ['NEXT.X68']);
  await releaseCloudPut();
  assert.equal(await waitForCloud(`({ owners }) => owners.user_ada?.['HELLO.X68'] === ${JSON.stringify(edited)}`),
    true, 'second Save wrote the newer source to the file and project active when clicked');
  const saved = await cloud();
  assert.equal(saved.owners.user_ada['NEXT.X68'], undefined);
  assert.equal(saved.writes, 2, 'key repeat did not queue an extra write');
});

test('Cloud Open observes an earlier autosave', async () => {
  await d('reset');
  await signIn();
  await saveSource();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  await holdNextCloudPut();
  const edited = (await d('read', 'editor')) + '\n* edited before opening';
  await d('fill', 'css=#source-editor', edited);
  await waitForHeldPut();
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('dialog', 'accept');
  await d('click', 'Open');
  await releaseCloudPut();
  await d('wait', '#status-text', 'Opened HELLO.X68 from your account', 5000);
  assert.equal(await d('read', 'editor'), edited);
});

test('Cloud autosave does not upload same-name sources from an imported project', async () => {
  await d('reset');
  await signIn();
  await holdNextCloudPut();
  await saveSource();
  await waitForHeldPut();
  const oldSource = await d('read', 'editor');
  const imported = '* separate project, not saved to cloud';
  await d('fill', 'css=#source-editor', oldSource + '\n* edit before import');
  await d('dialog', 'accept');
  await d('upload', 'project', dataFile('cloud-import.easy68k.json', JSON.stringify({
    format: 'easy68k-project', version: 1, files: { 'HELLO.X68': imported },
  })));
  assert.equal(await d('read', 'editor'), imported);
  await releaseCloudPut();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  assert.equal(await waitForCloud('({ writes }) => writes > 1'), false, 'import never queues an upload');
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], oldSource);
});

test('Cloud Open restores autosave after an in-flight write conflicts', async () => {
  await d('reset');
  await signIn();
  await saveSource();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  await holdNextCloudPut();
  await d('fill', 'css=#source-editor', '* local edit');
  await waitForHeldPut();
  assert.equal(await otherDevice('HELLO.X68', '* other device'), 200);
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('dialog', 'accept');
  await d('click', 'Open');
  await releaseCloudPut();
  await d('wait', '#status-text', 'Opened HELLO.X68 from your account', 5000);
  assert.equal(await d('read', 'editor'), '* other device');
  await d('fill', 'css=#source-editor', '* other device\n* edited after Open');
  await d('wait', '#status-text', 'Saved to your account', 5000);
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], '* other device\n* edited after Open');
});

test('Cloud Delete preserves a newer revision from another tab', async () => {
  await d('reset');
  await signIn();
  await saveSource();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('tab', 'new');
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('click', 'Open');
  await d('wait', '#status-text', 'Opened HELLO.X68 from your account');
  const edited = (await d('read', 'editor')) + '\n* saved in second tab';
  await d('fill', 'css=#source-editor', edited);
  await d('wait', '#status-text', 'Saved to your account');
  await d('tab', '0');
  await d('dialog', 'accept');
  await d('click', 'Delete');
  await panelStatus('The cloud file changed or no longer exists. Reopen the file list.');
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], edited);
});

// Everyday saving: a cloud link belongs to one document in this session, never to a filename.
const typeAtEnd = async text => {
  await d('click', 'css=#source-editor');
  await d('press', 'ControlOrMeta+End');
  await d('type', text);
};
const cloudText = async () => (await cloud()).owners.user_ada?.['HELLO.X68'];
const noCloudWriteAfter = async writes => assert.equal(await waitForCloud(`({ writes }) => writes > ${writes}`), false, 'no cloud write');
/** Hiding the tab writes pending cloud autosaves at once, so none can still be waiting. */
const hideTab = () => evalPage(`Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));`);
async function savedToCloud(text) {
  await signIn();
  await typeAtEnd(text);
  await saveSource();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  return { text: await d('read', 'editor'), writes: (await cloud()).writes };
}

test('Edits in an imported project never autosave over a same-name cloud file', async () => {
  await d('reset');
  const { text, writes } = await savedToCloud('\n* coursework');
  await d('dialog', 'accept');
  await d('upload', 'project', dataFile('same-name.easy68k.json', JSON.stringify({
    format: 'easy68k-project', version: 1, files: { 'HELLO.X68': '* a different project' },
  })));
  await typeAtEnd('\n* edit in the imported project');
  await noCloudWriteAfter(writes);
  assert.equal(await cloudText(), text);
  // Save shows how the account copy differs; Keep (focused, and what Escape picks) keeps it.
  await d('press', 'ControlOrMeta+s');
  await d('wait', 'dialog[data-cloud-review]', 'Your account already has a different HELLO.X68, last saved');
  const review = (await d('read', 'text', 'dialog[data-cloud-review]'))[0];
  assert.match(review, /First difference, line 1:/);
  assert.match(review, /\* a different project/);
  assert.equal(await evalPage("document.activeElement?.dataset.review"), 'keep');
  await d('press', 'Escape');
  await d('wait', '#status-text', 'Kept your account copy of HELLO.X68');
  assert.equal(await cloudText(), text);
});

test('Closing a cloud file or opening a disk file with its name never autosaves over it', async () => {
  await d('reset');
  const { text, writes } = await savedToCloud('\n* coursework');
  await d('dialog', 'accept');
  await d('click', 'File > Close file');
  await typeAtEnd('x');
  await noCloudWriteAfter(writes);
  await d('dialog', 'accept');
  await d('upload', 'source', dataFile('HELLO.X68', '* a file from disk with the same name'));
  await typeAtEnd('\n* edit');
  await noCloudWriteAfter(writes);
  assert.equal(await cloudText(), text);
});

test('After a reload, cloud autosave says it is paused until Save', async () => {
  await d('reset');
  const { text, writes } = await savedToCloud('\n* before reload');
  await d('reload');
  await typeAtEnd('\n* after reload');
  await d('wait', '#status-text', 'Cloud autosave is paused for HELLO.X68. Save to compare');
  await noCloudWriteAfter(writes);
  assert.equal(await cloudText(), text);
  await d('press', 'ControlOrMeta+s');
  await d('wait', 'dialog[data-cloud-review]', 'Your account already has a different HELLO.X68');
  await d('click', 'Replace account copy');
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  assert.equal(await cloudText(), await d('read', 'editor'));
  await typeAtEnd('\n* autosaved again');
  await d('wait', '#status-text', 'Saved to your account');
  assert.equal(await cloudText(), await d('read', 'editor'));
});

test('After a reload, Save of unchanged text resumes cloud autosave without asking', async () => {
  await d('reset');
  await savedToCloud('\n* before reload');
  await d('reload');
  const dialogs = (await d('read', 'dialogs')).length;
  await d('press', 'ControlOrMeta+s');
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  assert.equal((await d('read', 'dialogs')).length, dialogs, 'matching account copy needs no prompt');
  await typeAtEnd('\n* autosaved');
  await d('wait', '#status-text', 'Saved to your account');
  assert.equal(await cloudText(), await d('read', 'editor'));
});

test('Save keeps a newer account copy unless the person chooses to replace it', async () => {
  await d('reset');
  await savedToCloud('\n* this tab');
  assert.equal(await otherDevice('HELLO.X68', '* newer, from another computer'), 200);
  await typeAtEnd('*');
  await d('wait', '#status-text', 'Cloud autosave paused: your account copy of HELLO.X68 changed elsewhere.');
  await d('press', 'ControlOrMeta+s');
  await d('wait', 'dialog[data-cloud-review]', 'Your account copy changed after this tab last saved it');
  // Download the account copy first, then keep it.
  const accountCopy = await download(() => d('click', 'Download account copy'));
  assert.equal(accountCopy.name, 'HELLO (account copy).X68');
  assert.equal(readFileSync(accountCopy.path, 'utf8'), '* newer, from another computer');
  await d('wait', 'dialog[data-cloud-review] [role="status"]', 'Downloaded HELLO (account copy).X68.');
  await d('click', 'Keep account copy');
  await d('wait', '#status-text', 'Kept your account copy of HELLO.X68. Your edits are saved in this browser.');
  assert.equal(await cloudText(), '* newer, from another computer');
  assert.equal((await state()).storedText, await d('read', 'editor'), 'the edits are still saved locally');
});

test('Signing out pauses cloud autosave, and signing back in does not resume it silently', async () => {
  await d('reset');
  const { text, writes } = await savedToCloud('\n* coursework');
  await d('click', 'Sign out Ada');
  await typeAtEnd('\n* signed out');
  await d('wait', '#status-text', 'Signed out: edits to HELLO.X68 are not saved to your account.');
  await signIn();
  await typeAtEnd('\n* signed in again');
  await d('wait', '#status-text', 'Cloud autosave is paused for HELLO.X68.');
  await noCloudWriteAfter(writes);
  assert.equal(await cloudText(), text);
});

test('A replaced account copy can be reopened from History and saved back', async () => {
  await d('reset');
  await savedToCloud('\n* this tab');
  assert.equal(await otherDevice('HELLO.X68', '* work from the lab computer'), 200);
  await typeAtEnd('*');
  await d('wait', '#status-text', 'Cloud autosave paused');
  await saveSource();
  await d('wait', 'dialog[data-cloud-review]', 'changed after this tab last saved it');
  await d('click', 'Replace account copy');
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  const replacedBy = await d('read', 'editor');
  assert.equal(await cloudText(), replacedBy);

  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('click', 'History');
  await d('wait', '[data-cloud-history]', 'Saved ');
  // Newest first: the lab copy this Save replaced, then this tab's first save, which the
  // lab write replaced (the first change after a quiet period is kept as a checkpoint).
  assert.equal((await d('read', 'text', '[data-cloud-history] li')).length, 2);
  await d('dialog', 'accept'); // replace the local file
  await d('click', 'css=[data-cloud-history] li:first-child button');
  await d('wait', '#status-text', 'Opened the version of HELLO.X68 saved');
  assert.equal(await d('read', 'editor'), '* work from the lab computer');
  assert.equal(await cloudText(), replacedBy, 'opening an earlier version changes nothing in the account');
  const writes = (await cloud()).writes;
  await typeAtEnd('\n* restored');
  await noCloudWriteAfter(writes);
  await saveSource();
  await d('wait', 'dialog[data-cloud-review]', 'Your account already has a different HELLO.X68');
  await d('click', 'Replace account copy');
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  assert.equal(await cloudText(), '* work from the lab computer\n* restored');
});

const pause = ms => evalPage(`new Promise(resolve => setTimeout(resolve, ${ms}))`);
/** Resolves true if the account copy of HELLO.X68 becomes `text` within `ms`. */
const cloudTextWithin = (text, ms) => evalPage(`(async () => {
  for (const end = Date.now() + ${ms}; Date.now() < end; await new Promise(r => setTimeout(r, 20)))
    if ((await fetch('/__fake-cloud').then(r => r.json())).owners.user_ada?.['HELLO.X68'] === ${JSON.stringify(text)}) return true;
  return false;
})()`);

test('Cloud autosave writes each file at most once per interval', async () => {
  await d('reset');
  const { writes } = await savedToCloud('\n* saved');
  // The test build uses a 2 s interval (30 s in production); Save just wrote.
  await typeAtEnd('\n* typed right after Save');
  await pause(1300);
  assert.equal((await cloud()).writes, writes, 'no write before the interval ends, despite the pause in typing');
  await d('wait', '#status-text', 'Saved to your account');
  assert.equal((await cloud()).writes, writes + 1);
  assert.equal(await cloudText(), await d('read', 'editor'));
});

test('Switching files or hiding the tab writes pending cloud autosaves at once', async () => {
  await d('reset');
  await savedToCloud('\n* saved');
  await d('dialog', 'accept', 'OTHER.X68');
  await d('click', 'File > New source');
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  await typeAtEnd('\n* switch away');
  const edited = await d('read', 'editor');
  await d('click', 'css=.tree-file[data-file="OTHER.X68"]');
  assert.equal(await cloudTextWithin(edited, 800), true, 'switching files wrote without waiting for the interval');

  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  await typeAtEnd('\n* hide the tab');
  const hidden = await d('read', 'editor');
  await hideTab();
  assert.equal(await cloudTextWithin(hidden, 800), true, 'hiding the tab wrote at once');
});

test('Cloud files shows account storage and only offers attachments the project has', async () => {
  await d('reset');
  await signIn();
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-usage]', 'Account storage: 0.0 MiB of 10.0 MiB source text (including history), 0.0 MiB of 20.0 MiB attachments.');
  assert.equal(await evalPage("document.querySelector('[data-cloud-binaries]').disabled"), true, 'no .BIN files, nothing to replace attachments with');
  await d('click', 'Close dialog');
  await d('upload', 'data', dataFile('table.bin', Uint8Array.of(1, 2, 3)));
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] [role="status"]', 'No source files saved');
  assert.equal(await evalPage("document.querySelector('[data-cloud-binaries]').disabled"), false);
});

test('Cloud autosave waits out its interval after a Save that finished late', async () => {
  await d('reset');
  const { writes } = await savedToCloud('\n* saved');
  await pause(2100); // past the interval since that save
  await holdNextCloudPut();
  await saveSource();
  await waitForHeldPut();
  await typeAtEnd('\n* typed while Save was in flight');
  await pause(1000); // autosave is due now, but queued behind the held Save
  await releaseCloudPut();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  const afterSave = (await cloud()).writes;
  assert.equal(afterSave, writes + 1);
  await pause(1200);
  assert.equal((await cloud()).writes, afterSave, 'no second write within the interval of the Save');
  await d('wait', '#status-text', 'Saved to your account');
  assert.equal(await cloudText(), await d('read', 'editor'));
});

test('A cloud autosave that failed after switching files is shown on switching back', async () => {
  await d('reset');
  await savedToCloud('\n* saved');
  await d('dialog', 'accept', 'OTHER.X68');
  await d('click', 'File > New source');
  assert.equal(await otherDevice('HELLO.X68', '* changed on another computer'), 200);
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  await typeAtEnd('\n* edit');
  await d('click', 'css=.tree-file[data-file="OTHER.X68"]');
  assert.equal(await waitForCloud('({ conflicts }) => conflicts > 0'), true, 'the flush reached the server and conflicted');
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  await d('wait', '#status-text', 'Cloud autosave paused: your account copy of HELLO.X68 changed elsewhere.');
});

test('Cloud messages never claim edits are kept locally when this browser could not save them', async () => {
  await d('reset');
  await savedToCloud('\n* saved');
  await d('tab', 'new');
  await d('click', 'css=#source-editor');
  await d('type', '*'); // the other tab now owns the stored project
  await d('tab', '0');
  assert.equal(await otherDevice('HELLO.X68', '* changed on another computer'), 200);
  await typeAtEnd('\n* edit only in this tab');
  await d('wait', '#status-text', 'Cloud autosave paused');
  const status = (await state()).status;
  assert.doesNotMatch(status, /kept in this browser/);
  assert.match(status, /Not saved: this project changed in another tab\. Export it to keep your edits, then reload\./);
});

test('Replacing near the source limit says the old copy will not fit in History', async () => {
  await d('reset');
  await savedToCloud('\n* saved');
  assert.equal(await otherDevice('HELLO.X68', '* lab'), 200);
  // Fill the rest of the account so this Save fits but the replaced copy cannot be kept.
  assert.equal(await evalPage(`(async () => {
    const headers = { Authorization: 'Bearer fake.user_ada.sess_fill', 'Content-Type': 'text/plain', 'If-None-Match': '*' };
    const next = new TextEncoder().encode(document.querySelector('#source-editor').value + '*').length;
    const put = (name, bytes) => fetch('/api/files/' + name, { method: 'PUT', headers, body: 'x'.repeat(bytes) }).then(r => r.status);
    for (let i = 0; i < 39; i++) if (await put('FILL' + i + '.X68', 262144) !== 201) return 'fill failed';
    return put('FILLLAST.X68', 10485760 - 39 * 262144 - 5 - next + 1);
  })()`), 201);
  await typeAtEnd('*');
  await d('wait', '#status-text', 'Cloud autosave paused');
  await saveSource();
  await d('wait', 'dialog[data-cloud-review]', 'too close to its 10.0 MiB source limit to keep the old account copy in History');
  assert.match((await d('read', 'text', 'dialog[data-cloud-review]'))[0], /Download it first/);
  await d('click', 'Replace account copy');
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  await d('click', 'Cloud files');
  await d('fill', 'Search recent source files', 'hello');
  await d('click', 'History');
  await d('wait', '[data-cloud-history]', 'No earlier versions are kept for this file.');
});

test('EASyBIN warns about typed bytes and S-record text, but not after an export', async () => {
  await d('reset');
  const leavePrompts = async () => (await d('read', 'dialogs')).filter(dialog => dialog.type === 'beforeunload').length;
  await d('press', 'F9');
  await d('click', 'S-record');
  const [srec] = await d('read', 'text', '#build-artifact');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec);
  await d('click', 'Load S-record');
  await d('fill', 'css=.bin-byte[data-offset="0"]', '41'); // typed, not yet confirmed with Tab
  await d('reload');
  assert.equal(await leavePrompts(), 1, 'a typed byte warns before leaving');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec); // pasted S-record text, not loaded yet
  await d('reload');
  assert.equal(await leavePrompts(), 2, 'unloaded S-record text warns before leaving');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec);
  await d('click', 'Load S-record');
  await d('fill', 'css=.bin-byte[data-offset="0"]', '41');
  await d('press', 'Tab');
  await download(() => d('click', 'Export split files'));
  await d('reload');
  assert.equal(await leavePrompts(), 2, 'no warning after a successful export');
});

async function conflictWhileAway() {
  await savedToCloud('\n* saved');
  await d('dialog', 'accept', 'OTHER.X68');
  await d('click', 'File > New source');
  assert.equal(await otherDevice('HELLO.X68', '* changed on another computer'), 200);
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  await typeAtEnd('\n* edit');
  await d('click', 'css=.tree-file[data-file="OTHER.X68"]');
  assert.equal(await waitForCloud('({ conflicts }) => conflicts > 0'), true);
  await pause(200);
}

test('A failed autosave shown later describes what this browser keeps now', async () => {
  await d('reset');
  await conflictWhileAway(); // this browser kept the edit when the autosave failed
  await d('tab', 'new');
  await d('click', 'css=#source-editor');
  await d('type', '*'); // since then, another tab took over the stored project
  await d('tab', '0');
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  const status = (await state()).status;
  assert.match(status, /^Cloud autosave paused: your account copy of HELLO\.X68 changed elsewhere\./);
  assert.doesNotMatch(status, /saved in this browser/);
  assert.match(status, /Not saved: this project changed in another tab/);
});

test('Saving from Cloud files clears an earlier autosave failure for that file', async () => {
  await d('reset');
  await conflictWhileAway();
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  await d('wait', '#status-text', 'Cloud autosave paused');
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('click', 'Save HELLO.X68 to account');
  await d('wait', 'dialog[data-cloud-review]', 'changed after this tab last saved it');
  await d('click', 'Replace account copy');
  await panelStatus('Saved HELLO.X68 to your account.');
  await d('click', 'Close dialog');
  assert.equal((await state()).status, 'Saved HELLO.X68 to your account', 'the editor status updates at once');
  await d('click', 'css=.tree-file[data-file="OTHER.X68"]');
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  assert.doesNotMatch((await state()).status, /Cloud autosave paused/);
});

test('Saving from Cloud files after a failed autosave updates the editor status at once', async () => {
  await d('reset');
  await savedToCloud('\n* saved');
  // A transient outage: the next upload fails once (local mock only).
  await evalPage(`(() => {
    const fetchNow = window.fetch;
    window.fetch = async (path, options) => {
      if (String(path).startsWith('/api/files/') && options?.method === 'PUT') {
        window.fetch = fetchNow;
        return Response.json({ error: 'Cloud storage is temporarily unavailable.' }, { status: 503 });
      }
      return fetchNow(path, options);
    };
  })()`);
  await typeAtEnd('\n* edit during the outage');
  await d('wait', '#status-text', 'Cloud autosave failed: Cloud storage is temporarily unavailable.');
  await d('click', 'Cloud files');
  await d('wait', '[data-cloud-panel] li', 'HELLO.X68');
  await d('click', 'Save HELLO.X68 to account');
  await panelStatus('Saved HELLO.X68 to your account.');
  await d('click', 'Close dialog');
  assert.equal((await state()).status, 'Saved HELLO.X68 to your account');
  assert.equal(await cloudText(), await d('read', 'editor'));
});

test('Switching files writes an autosave already waiting behind a Save at once', async () => {
  await d('reset');
  await savedToCloud('\n* saved');
  await d('dialog', 'accept', 'OTHER.X68');
  await d('click', 'File > New source');
  await d('click', 'css=.tree-file[data-file="HELLO.X68"]');
  await pause(2100);
  await holdNextCloudPut();
  await saveSource();
  await waitForHeldPut();
  await typeAtEnd('\n* waiting behind the Save');
  const edited = await d('read', 'editor');
  await pause(1000); // its autosave is now queued behind the held Save
  await d('click', 'css=.tree-file[data-file="OTHER.X68"]');
  await releaseCloudPut();
  assert.equal(await cloudTextWithin(edited, 1000), true, 'written right after the Save, not after the interval');
});

test('A partial EASyBIN export keeps the leave warning for the rest of the bytes', async () => {
  await d('reset');
  const leavePrompts = async () => (await d('read', 'dialogs')).filter(dialog => dialog.type === 'beforeunload').length;
  await d('press', 'F9');
  await d('click', 'S-record');
  const [srec] = await d('read', 'text', '#build-artifact');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec);
  await d('click', 'Load S-record');
  await d('fill', 'css=.bin-byte[data-offset="0"]', '41');
  await d('press', 'Tab');
  await d('fill', 'css=#bin-end', '1003'); // only the first 4 bytes
  await download(() => d('click', 'Export binary'));
  await d('reload');
  assert.equal(await leavePrompts(), 1, 'a partial export still warns');
});

test('Leaving the page warns only when this browser has not kept the edits', async () => {
  await d('reset');
  const leavePrompts = async () => (await d('read', 'dialogs')).filter(dialog => dialog.type === 'beforeunload').length;
  await typeAtEnd('\n* kept by autosave');
  await d('reload');
  assert.equal(await leavePrompts(), 0, 'autosaved edits need no warning');
  await d('click', 'Options > Editor options...');
  await d('click', 'css=#pref-autosave');
  await d('click', 'Apply');
  const kept = await d('read', 'editor');
  await d('click', 'css=#source-editor');
  await d('reload');
  assert.equal(await leavePrompts(), 0, 'nothing unsaved');
  await typeAtEnd('\n* not saved, autosave off');
  await d('reload');
  assert.equal(await leavePrompts(), 1, 'unsaved edits warn before leaving');
  assert.equal(await d('read', 'editor'), kept);
  // EASyBIN edits are never stored, so unexported ones warn too.
  await d('press', 'F9');
  await d('click', 'S-record');
  const [srec] = await d('read', 'text', '#build-artifact');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec);
  await d('click', 'Load S-record');
  await d('fill', 'css=.bin-byte[data-offset="0"]', '41');
  await d('press', 'Tab');
  await d('reload');
  assert.equal(await leavePrompts(), 2, 'unexported EASyBIN edits warn before leaving');
});

// --- EASyBIN ----------------------------------------------------------------

feature('Binary / S-record utility', async () => {
  await d('press', 'F9');
  await d('click', 'S-record');
  const [srec] = await d('read', 'text', '#build-artifact');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec);
  await d('click', 'Load S-record');
  const [name, start, end, bytes] = await d('read', 'text', '.bin-stat-cards b');
  // 28, not the 26 assembled: like EASy68K, SIMHALT writes both words at its own address,
  // so the S-record spans $1000-$101B with $100C-$100D left as a gap.
  assert.deepEqual([name, start, end, bytes], ['Pasted S-record', '$001000', '$00101B', '28']);
  await d('fill', 'css=.bin-byte[data-offset="0"]', '41');
  await d('press', 'Tab');
  assert.match((await d('read', 'text', '.bin-memory-row code'))[0], /^A/);
  const saved = await download(() => d('click', 'Save S-record'));
  assert.match(saved.name, /\.S68$/i);
  assert.match(readFileSync(saved.path, 'utf8'), /^S0[\s\S]*S1[0-9A-F]{2}100041F9/m, 'edited byte exported');
  assert.equal((await download(() => d('click', 'Export binary'))).bytes, 28);
  await d('select', 'css=#bin-split', '2');
  const before = (await d('read', 'downloads')).length;
  await d('click', 'Export split files');
  const [even, odd] = [await d('wait', 'download', before), await d('wait', 'download', before + 1)];
  assert.deepEqual([even.bytes, odd.bytes], [14, 14]);
});

test('EASyBIN writes S-records in uppercase hex, byte counts included', async () => {
  await d('reset');
  await d('press', 'F9');
  await d('click', 'S-record');
  const [srec] = await d('read', 'text', '#build-artifact');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec);
  await d('click', 'Load S-record');
  const saved = await download(() => d('click', 'Save S-record'));
  for (const line of readFileSync(saved.path, 'utf8').trim().split(/\r?\n/)) assert.equal(line, line.toUpperCase());
});

// --- Help -------------------------------------------------------------------

feature('Quick reference / Instruction set / About', async () => {
  await d('click', 'css=.help-btn');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['easier68k Workbench']);
  await d('click', 'Close dialog');
  await d('click', 'Help > Instruction set');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['68000 instruction set']);
  await d('click', 'Close dialog');
  await d('click', 'Help > About easier68k');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['About easier68k']);
  await d('click', 'Close dialog');
  await d('click', 'Keyboard shortcuts');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['easier68k Workbench']);
});

feature('Keyboard shortcuts', async () => {
  await d('press', 'F9');
  assert.match((await state()).status, /^Assembled/);
  await d('click', 'Simulator');
  await d('press', 'F11');
  assert.equal((await state()).executed, 1);
  await d('press', 'F10');
  assert.equal((await state()).executed, 2);
  await d('press', 'F5');
  await waitStatus('SIMHALT');
  await d('act', 'view', 'memory');
  await d('fill', 'css=#memory-address-input', '2000');
  await d('press', 'Enter');
  assert.match((await d('read', 'text', '.memory-address'))[0], /^002000:/);
});

test('A new source file never autosaves over a same-name cloud file', async () => {
  await d('reset');
  const { text, writes } = await savedToCloud('\n* coursework');
  await d('dialog', 'accept', 'HELLO.X68');
  await d('dialog', 'accept');
  await d('click', 'File > New source');
  await typeAtEnd('* a new program');
  await hideTab();
  await noCloudWriteAfter(writes);
  assert.equal(await cloudText(), text);
  // Save asks before replacing the account copy.
  await d('press', 'ControlOrMeta+s');
  await d('wait', 'dialog[data-cloud-review]', 'Your account already has a different HELLO.X68');
  await d('press', 'Escape');
  assert.equal(await cloudText(), text);
});

test('A cloud save finishing after its file was replaced does not link the replacement', async () => {
  await d('reset');
  await signIn();
  await holdNextCloudPut();
  await saveSource();
  await waitForHeldPut();
  const original = await d('read', 'editor');
  await d('dialog', 'accept');
  await d('upload', 'project', dataFile('in-flight.easy68k.json', JSON.stringify({
    format: 'easy68k-project', version: 1, files: { 'HELLO.X68': '* other project' },
  })));
  await releaseCloudPut();
  await d('wait', '#status-text', 'Saved HELLO.X68 to your account');
  await typeAtEnd('*');
  await hideTab();
  await noCloudWriteAfter(1);
  assert.equal((await cloud()).owners.user_ada['HELLO.X68'], original);
});

const register = name => evalPage(`document.querySelector('[data-edit-register="${name}"] b').textContent`);

test('Mistyped values are rejected instead of becoming zero', async () => {
  await d('reset');
  await assembled(dataFile('REG.X68', ' ORG $1000\nSTART MOVE.L #$12345678,D0\n SIMHALT\n END START\n'));
  await d('press', 'F11');
  for (const bad of ['12G4', '', '123456789', '#4294967296']) {
    await d('dialog', 'accept', bad);
    await d('click', 'css=[data-edit-register="Data:0"]');
    assert.equal(await register('Data:0'), '12345678', `"${bad}" is rejected`);
    assert.match(await toast(), /^Enter a hex value/);
  }
  await d('dialog', 'accept', '#255');
  await d('click', 'css=[data-edit-register="Data:0"]');
  assert.equal(await register('Data:0'), '000000FF');
  await d('click', 'Memory');
  await d('fill', 'css=#memory-address-input', 'zz');
  await d('click', 'Go');
  assert.equal(await evalPage("document.querySelector('.memory-address').textContent"), '001000:');
});

test('Step over runs a long subroutine to its return, and only calls', async () => {
  await d('reset');
  await assembled(dataFile('LONG.X68', ' ORG $1000\nSTART BSR SUB\n SIMHALT\nSUB MOVE.L #100000,D0\nLP SUBQ.L #1,D0\n BNE LP\n RTS\n END START\n'));
  await d('press', 'F10');
  await waitStatus('Paused');
  let s = await state();
  assert.equal(s.simPc, '$001004');
  assert.equal(s.executed, 200003);
  // The word JSR in a comment does not make a branch a call.
  await assembled(dataFile('COMMENT.X68', ' ORG $1000\nSTART MOVE.L #100,D0\nLP SUBQ.L #1,D0\n BNE LP ; not a JSR\n SIMHALT\n END START\n'));
  for (let i = 0; i < 3; i++) await d('press', 'F10');
  assert.equal((await state()).executed, 3);
  // A recursive call returns to the same address at every level; stop at this one.
  await assembled(dataFile('RECUR.X68', ' ORG $1000\nSTART MOVEQ #3,D0\n BSR SUB\n SIMHALT\nSUB SUBQ.L #1,D0\n BEQ DONE\n BSR SUB\n ADDQ.L #1,D1\nDONE RTS\n END START\n'));
  for (let i = 0; i < 4; i++) await d('press', 'F11');
  await d('press', 'F10');
  await waitStatus('Paused');
  assert.equal(await register('Data:1'), '00000001', 'the inner call has finished');
  // An endless subroutine can be paused.
  await assembled(dataFile('ENDLESS.X68', ' ORG $1000\nSTART BSR SUB\n SIMHALT\nSUB BRA SUB\n END START\n'));
  await d('press', 'F10');
  assert.equal((await state()).simStatus, 'Running');
  await d('click', 'Pause');
  assert.equal((await state()).simStatus, 'Paused');
});

test('Step over continues to the return after the subroutine reads input', async () => {
  await d('reset');
  await assembled(dataFile('ASK.X68', ' ORG $1000\nSTART BSR SUB\n NOP\n SIMHALT\nSUB MOVE.B #4,D0\n TRAP #15\n RTS\n END START\n'));
  await d('press', 'F10');
  await waitStatus('Waiting for input');
  await d('fill', 'css=#terminal-input', '7');
  await d('press', 'Enter');
  await waitStatus('Paused');
  assert.equal((await state()).simPc, '$001004');
  assert.equal(await register('Data:1'), '00000007');
});

test('File exists reports source files as read-only, like opening them', async () => {
  await d('reset');
  await assembled(dataFile('EXISTS.X68', " ORG $1000\nSTART LEA NAME,A1\n MOVE.B #59,D0\n TRAP #15\n SIMHALT\nNAME DC.B 'HELLO.X68',0\n END START\n"));
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  assert.equal(await register('Data:0'), '00000003');
});

test('Keeping EASyBIN edits stays on the current tab', async () => {
  await d('reset');
  await d('upload', 'data', dataFile('A.BIN', Uint8Array.of(1, 2)));
  await d('upload', 'data', dataFile('B.BIN', Uint8Array.of(3, 4)));
  await d('click', 'css=[data-bin="A.BIN"]');
  await d('fill', 'css=.bin-byte', 'FF');
  await d('press', 'Tab');
  await d('click', 'Editor');
  await d('dialog', 'dismiss');
  await d('click', 'css=[data-bin="B.BIN"]');
  assert.equal(await evalPage("document.querySelector('.editor-view').classList.contains('visible')"), true);
});

test('Rapid edits share a save, and leaving the page keeps the last one', async () => {
  await d('reset');
  const seen = await evalPage(`(() => {
    const editor = document.querySelector('#source-editor'), saved = () => JSON.parse(localStorage.getItem('web68k-studio-v1')).project.files['HELLO.X68'];
    for (const text of ['* one', '* two', '* three']) { editor.value = text; editor.dispatchEvent(new Event('input', { bubbles: true })); }
    return { stored: saved(), label: document.querySelector('.autosave').textContent.trim() };
  })()`);
  assert.notEqual(seen.stored, '* three');
  assert.equal(seen.label, 'Saving…');
  const dialogs = (await d('read', 'dialogs')).length;
  await d('reload');
  assert.equal((await d('read', 'dialogs')).length, dialogs, 'a save still pending is written, not warned about');
  assert.equal(await d('read', 'editor'), '* three');
});
