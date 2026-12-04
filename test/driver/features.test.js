// npm run test:features: drives every feature in FEATURES.md through the `drive`
// session, checks its "Works" line, and saves a screenshot to test/driver/evidence/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { send, start, stop } from './client.js';

const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, 'evidence');
const programs = join(here, 'programs');
// A private session, so a developer's own `drive` session is left alone.
process.env.DRIVE_SESSION = join(tmpdir(), `easier68k-drive-features-${process.pid}`, 'session.json');

const d = (cmd, ...args) => send(cmd, ...args);
const state = () => d('read', 'state');
const evalPage = js => d('eval', js);
const lastDownload = async () => (await d('read', 'downloads')).at(-1);
const DEMO_LINE = "MESSAGE DC.B    'Hello, world!',0";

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
async function assembled(program) {
  await d('load', program);
  await d('press', 'F9');
  assert.match((await state()).status, /^Assembled/);
  await d('click', 'Simulator');
}
const waitStatus = (text, ms = 15000) => d('wait', '#sim-status', text, ms);

before(async () => {
  rmSync(evidence, { recursive: true, force: true });
  mkdirSync(evidence, { recursive: true });
  await start();
});
after(() => stop());

// --- Start and layout -------------------------------------------------------

feature('App startup', async () => {
  const s = await state();
  assert.ok(s.ready && !s.startupError);
  assert.ok(s.editor.includes(DEMO_LINE));
  assert.deepEqual(s.treeFiles, ['HELLO.X68']);
  await d('open', '?help=quick');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['easier68k Workbench']);
});

feature('Project sidebar toggle', async () => {
  await d('click', 'Hide project sidebar');
  assert.equal(await evalPage("document.querySelector('.app-body').classList.contains('sidebar-hidden')"), true);
  assert.equal((await d('read', 'storage')).prefs.sidebarVisible, false);
  await d('click', 'Show project sidebar');
  assert.equal(await evalPage("document.querySelector('.app-body').classList.contains('sidebar-hidden')"), false);
});

// --- Editor -----------------------------------------------------------------

feature('Source editor', async () => {
  await d('click', 'css=#source-editor');
  await d('press', 'Control+End');
  await d('type', '\n* added');
  await d('press', 'Tab');
  const s = await state();
  assert.ok(s.editor.endsWith('\n* added    '), 'typed text and Tab spaces');
  assert.equal(await evalPage("document.querySelectorAll('#source-gutter .line-gutter').length"), s.editor.split('\n').length);
  assert.match((await d('read', 'text', '#cursor-position'))[0], /^Ln 9, Col 12$/);
  assert.match(s.activeFileLabel, /●$/);
});

feature('Find / Replace', async () => {
  await d('click', 'css=#source-editor');
  await d('press', 'Control+f');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['Find in source']);
  await d('fill', 'css=#find-query', 'MOVEQ');
  await d('click', 'Find next');
  assert.equal(await evalPage("(e => e.value.slice(e.selectionStart, e.selectionEnd))(document.querySelector('#source-editor'))"), 'MOVEQ');
  await d('press', 'Control+h');
  await d('fill', 'css=#find-query', 'MOVEQ');
  await d('fill', 'css=#replace-query', 'moveq');
  await d('click', 'css=#replace-all');
  await d('click', 'css=#dialog button[type=submit]');
  const text = await d('read', 'editor');
  assert.ok(text.includes('moveq') && !text.includes('MOVEQ'));
});

feature('Comment / Uncomment selection', async () => {
  const before = (await d('read', 'editor')).split('\n')[2];
  await d('act', 'cursor', 3);
  await d('click', 'Comment');
  assert.equal((await d('read', 'editor')).split('\n')[2], `* ${before}`);
  await d('click', 'Uncomment');
  assert.equal((await d('read', 'editor')).split('\n')[2], before);
});

feature('Undo / Redo / Select all', async () => {
  await d('click', 'css=#source-editor');
  await d('press', 'Control+End');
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
  assert.equal((await d('read', 'status')).toast, 'Program copied.');
  assert.equal(await d('read', 'clipboard'), demo);
  await d('act', 'cursor', 1);
  await d('click', 'Paste at cursor');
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
  const line = Number(await evalPage("document.querySelector('.problems .diagnostic.error').dataset.line"));
  await d('click', 'css=.problems .diagnostic.error');
  assert.equal(await evalPage("(e => e.value.slice(0, e.selectionStart).split('\\n').length - 1)(document.querySelector('#source-editor'))"), line);
});

feature('Build dock: Listing / S-record / Symbols / Export', async () => {
  await d('press', 'F9');
  await d('click', 'Listing');
  assert.match((await d('read', 'text', '#build-artifact'))[0], /START/);
  await d('click', 'S-record');
  assert.match((await d('read', 'text', '#build-artifact'))[0], /^S0/);
  await d('click', 'Symbols');
  assert.match((await d('read', 'text', '#build-artifact'))[0], /MESSAGE/);
  await d('click', 'Export');
  assert.equal((await lastDownload()).name, 'HELLO.SYM');
});

feature('Assembler options', async () => {
  await d('click', 'Options > Assembler options...');
  assert.deepEqual(await d('read', 'text', '#dialog-title'), ['Assembler options']);
  await d('click', 'css=#show-warnings');
  assert.equal((await d('read', 'storage')).prefs.showWarnings, false);
  await d('click', 'Close');
  await d('press', 'F9');
  await d('click', 'Options > 68020 assembly');
  assert.equal((await d('read', 'status')).toast, '68020 assembly enabled');
  assert.equal(await evalPage(`document.querySelector('[data-command="68020 assembly"]').getAttribute('aria-pressed')`), 'true');
  assert.equal((await state()).runDisabled, true, 'assembly invalidated');
  await d('click', 'Options > Enable exceptions');
  assert.equal((await d('read', 'status')).toast, 'Exceptions enabled. Reassemble to apply.');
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
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /BSR\s+INC/);
  await d('click', 'Step over');
  s = await state();
  assert.equal(s.executed, 6, 'BSR, three subroutine instructions and RTS');
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /SUBQ/);
  await d('click', 'Editor');
  await d('act', 'cursor', 6);
  await d('click', 'Simulator');
  await d('click', 'Run to cursor');
  assert.match((await d('read', 'text', '.sim-code-row.pc-line code'))[0], /LEA\s+MSG/);
});

feature('Rewind', async () => {
  await assembled('hello');
  const before = await d('read', 'registers');
  await d('click', 'Trace into');
  assert.notEqual((await d('read', 'registers')).A1, before.A1);
  await d('click', 'Rewind');
  const after = await d('read', 'registers');
  for (const reg of ['D0', 'D1', 'A1', 'A7', 'PC', 'SR']) assert.equal(after[reg], before[reg], reg);
  assert.equal((await state()).executed, 0);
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
});

feature('Auto trace and Trace log', async () => {
  await assembled('subroutine');
  for (let i = 0; i < 3; i++) await d('click', 'Trace into');
  await d('act', 'view', 'trace');
  assert.equal((await state()).traceRows, 3);
  await d('click', 'Clear trace');
  assert.equal((await state()).traceRows, 0);
  await d('act', 'view', 'source');
  await d('click', 'css=#auto-trace');
  await d('click', 'Run');
  await waitStatus('SIMHALT', 20000);
  await d('act', 'view', 'trace');
  const s = await state();
  assert.ok(s.traceRows > 0 && s.traceRows <= s.executed);
});

feature('Breakpoints', async () => {
  await d('click', 'Toggle breakpoint at line 6');
  await assembled('hello');
  await d('click', 'Run');
  assert.match(await d('read', 'console'), /Breakpoint at HELLO\.X68:6/);
  assert.equal((await state()).simStatus, 'Paused');
  await d('act', 'view', 'breakpoints');
  const bp = await d('read', 'breakpoints');
  assert.equal(bp.badge, 1);
  assert.deepEqual(bp.stored, ['HELLO.X68:5']);
  assert.equal(bp.rows.length, 1);
  await d('click', 'Clear all');
  assert.equal((await d('read', 'breakpoints')).badge, 0);
});

feature('CPU registers and flags', async () => {
  await assembled('hello');
  await d('click', 'Trace into');
  const regs = await d('read', 'registers');
  assert.equal(regs.A1, '0000100E');
  assert.equal(regs.PC, (await state()).simPc);
  assert.ok(await evalPage("document.querySelectorAll('.register-cell.changed').length") >= 1);
  await d('dialog', 'accept', '1234');
  await d('click', 'css=[data-edit-register="Data:0"]');
  assert.equal((await d('read', 'registers')).D0, '00001234');
});

feature('Memory view', async () => {
  await assembled('hello');
  const [row] = await d('read', 'memory', '1000', '1');
  assert.match(row, /^001000: 43 F9 /);
  assert.deepEqual((await state()).memoryMismatch, []);
  await d('fill', 'css=.memory-byte[data-address="4096"]', '41');
  await d('press', 'Tab');
  assert.match((await d('read', 'memory', '1000', '1'))[0], /^001000: 41 F9 .*\|A/);
  for (const answer of ['2000', '4', 'AA']) await d('dialog', 'accept', answer);
  await d('click', 'css=[data-action="mem-fill"]');
  assert.match((await d('read', 'memory', '2000', '1'))[0], /^002000: AA AA AA AA /);
  for (const answer of ['1000', '16']) await d('dialog', 'accept', answer);
  await d('click', 'css=[data-action="mem-save"]');
  assert.deepEqual(await lastDownload().then(f => [f.name, f.bytes]), ['memory-001000.bin', 16]);
  await d('read', 'memory', '1000', '1');
  await d('click', 'css=[data-action="mem-copy"]');
  assert.match(await d('read', 'clipboard'), /^001000  41 F9/);
});

feature('Stack view', async () => {
  await assembled('subroutine');
  await d('click', 'Trace into');
  await d('click', 'Trace into');
  await d('act', 'view', 'stack');
  const [sp, frames] = await d('read', 'text', '.stack-summary b');
  assert.equal(frames, '1');
  assert.equal(sp, (await d('read', 'registers')).SS);
  assert.ok(await evalPage("!!document.querySelector('.sp-highlight')"));
});

feature('Symbol table', async () => {
  await assembled('hello');
  await d('act', 'view', 'symbols');
  const names = await d('read', 'text', '.symbol-row b');
  assert.ok(names.includes('START') && names.includes('MESSAGE'));
  await d('click', 'Copy table');
  assert.match(await d('read', 'clipboard'), /MESSAGE/);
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
  assert.match(await d('read', 'console'), /42/);
  await d('click', 'Save log');
  assert.equal((await lastDownload()).name, 'sim68k.log');
  await d('click', 'css=.sim-logbar [data-action="clear-console"]');
  assert.equal(await d('read', 'console'), 'Program output and simulator messages appear here.');
  const size = () => evalPage("document.querySelector('#sim-console').style.fontSize");
  const before = await size();
  await d('click', 'Increase console font size');
  assert.equal(await size(), `${parseInt(before) + 1}px`);
  await evalPage("document.querySelector('.console-resizer').focus()");
  const height = () => evalPage("Number(document.querySelector('.console-resizer').getAttribute('aria-valuenow'))");
  const h = await height();
  await d('press', 'ArrowUp');
  assert.equal(await height(), h + 3);
});

feature('Output window and graphics', async () => {
  await assembled(join(programs, 'graphics.X68'));
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  await d('act', 'view', 'output');
  const pixels = () => evalPage("(c => [c.getImageData(50, 30, 1, 1).data.join(), c.getImageData(400, 300, 1, 1).data.join()])(document.querySelector('#graphics-canvas').getContext('2d'))");
  const [inside, outside] = await pixels();
  assert.notEqual(inside, outside, 'rectangle drawn');
  await d('click', 'Clear graphics');
  const [cleared, background] = await pixels();
  assert.equal(cleared, background);
  await d('click', 'Editor');
  await assembled(join(programs, 'fullscreen.X68'));
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  assert.equal(await evalPage("document.body.classList.contains('output-expanded')"), true);
  await d('press', 'Escape');
  assert.equal(await evalPage("document.body.classList.contains('output-expanded')"), false);
});

feature('Hardware board', async () => {
  await assembled(join(programs, 'hardware.X68'));
  await d('act', 'view', 'hardware');
  await d('click', 'Toggle switch 0');
  await d('click', 'Run');
  await waitStatus('SIMHALT');
  assert.equal((await d('read', 'registers')).D1, '00000001');
  assert.deepEqual(await evalPage("[...document.querySelectorAll('.led.on')].map(led => led.title)"), ['LED 0']);
});

feature('Simulator keyboard', async () => {
  await assembled(join(programs, 'keyboard.X68'));
  await d('click', 'Run');
  assert.equal((await state()).simStatus, 'Running');
  await d('press', 'q');
  await waitStatus('SIMHALT');
  assert.match((await d('read', 'registers')).D1, /71$/);
});

feature('Simulator options', async () => {
  await d('click', 'Options > Simulator options...');
  await d('select', 'css=#pref-history', '500');
  await d('click', 'Apply');
  assert.equal((await state()).status, 'Simulator settings changed. Reassemble to apply.');
  assert.equal((await d('read', 'storage')).prefs.historySize, 500);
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
  await d('press', 'Control+s');
  let s = await state();
  assert.equal(s.status, 'Saved HELLO.X68 in this browser');
  assert.doesNotMatch(s.activeFileLabel, /●/);
  await d('dialog', 'accept', 'COPY');
  await d('click', 'File > Save as...');
  s = await state();
  assert.deepEqual(s.treeFiles, ['HELLO.X68', 'COPY.X68']);
  assert.deepEqual(s.activeTreeFiles, ['COPY.X68']);
  assert.ok(s.storedFiles.includes('COPY.X68'));
});

feature('Open files / include files', async () => {
  await d('press', 'Control+o');
  assert.equal((await d('read', 'choosers')).length, 1, 'Ctrl+O opens the file chooser');
  await d('upload', 'source', join(programs, 'hardware.X68'));
  const s = await state();
  assert.deepEqual(s.activeTreeFiles, ['hardware.X68']);
  assert.match(s.editor, /\$E00012/);
});

feature('Project data (binary files)', async () => {
  const file = join(evidence, 'data.bin');
  writeFileSync(file, Uint8Array.of(0x41, 0x42, 0x43));
  await d('upload', 'data', file);
  assert.deepEqual((await state()).dataFiles, ['data.bin']);
  await d('click', 'css=.tree-file[data-bin="data.bin"]');
  assert.equal(await evalPage("!!document.querySelector('.easybin-view.visible')"), true);
  const [name, , , bytes] = await d('read', 'text', '.bin-stat-cards b');
  assert.deepEqual([name, bytes], ['data.bin', '3']);
  rmSync(file);
});

feature('Downloads', async () => {
  await d('click', 'Download HELLO.X68');
  assert.equal((await lastDownload()).name, 'HELLO.X68');
  await d('click', 'Download all source files');
  assert.equal((await lastDownload()).name, 'Untitled_Project-source.zip');
  await d('click', 'File > Download source');
  assert.equal((await lastDownload()).name, 'HELLO.X68');
  await d('click', 'File > Print source');
  assert.equal(await evalPage("document.querySelector('#print-source').textContent"), await d('read', 'editor'));
});

feature('Export / Open project', async () => {
  const demo = await d('read', 'editor');
  await d('click', 'File > Export project...');
  const exported = await lastDownload();
  assert.equal(exported.name, 'Untitled_Project.easy68k.json');
  await d('load', 'spin');
  await d('dialog', 'accept');
  await d('upload', 'project', exported.path);
  const s = await state();
  assert.equal(s.editor, demo);
  assert.equal(s.status, 'Opened Untitled Project');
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
  assert.equal((await state()).autosaveLabel, 'Not saved', 'the first tab sees the conflict');
});

feature('Editor options', async () => {
  await d('click', 'Options > Editor options...');
  await d('fill', 'css=#pref-font', '18');
  await d('select', 'css=#pref-theme', 'light');
  await d('click', 'Apply');
  assert.equal(await evalPage('document.body.dataset.theme'), 'light');
  assert.equal(await evalPage("document.querySelector('#source-editor').style.fontSize"), '18px');
  assert.equal((await d('read', 'storage')).prefs.fontSize, 18);
});

// --- Account and cloud (Clerk is off in the driver build) -----------------------

feature('Sign in / Sign up', async () => {}, { skip: 'needs a Clerk instance; the driver build has none' });
feature('Cloud files', async () => {}, { skip: 'needs a signed-in Clerk session and the Worker API' });

// --- EASyBIN ----------------------------------------------------------------

feature('Binary / S-record utility', async () => {
  await d('press', 'F9');
  await d('click', 'S-record');
  const [srec] = await d('read', 'text', '#build-artifact');
  await d('click', 'EASyBIN');
  await d('fill', 'css=#bin-srecord', srec);
  await d('click', 'Load S-record');
  const [name, start, , bytes] = await d('read', 'text', '.bin-stat-cards b');
  // 28, not the 26 assembled: like EASy68K, SIMHALT writes both words at its own address,
  // so the S-record spans $1000-$101B with $100C-$100D left as a gap.
  assert.deepEqual([name, start, bytes], ['Pasted S-record', '$001000', '28']);
  await d('fill', 'css=.bin-byte[data-offset="0"]', '41');
  await d('press', 'Tab');
  assert.match((await d('read', 'text', '.bin-memory-row code'))[0], /^A/);
  await d('click', 'Save S-record');
  assert.match((await lastDownload()).name, /\.S68$/i);
  await d('click', 'css=[data-action="bin-export-bin"]');
  assert.match((await lastDownload()).name, /\.bin$/i);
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
