import 'bootstrap/dist/css/bootstrap.min.css';
import Dropdown from 'bootstrap/js/dist/dropdown';
import sidebarIcon from 'heroicons/24/outline/bars-3.svg?raw';
import copyIcon from 'heroicons/24/outline/document-duplicate.svg?raw';
import pasteIcon from 'heroicons/24/outline/clipboard-document.svg?raw';
import playIcon from 'heroicons/24/outline/play.svg?raw';
import pauseIcon from 'heroicons/24/outline/pause.svg?raw';
import rewindIcon from 'heroicons/24/outline/arrow-uturn-left.svg?raw';
import downloadIcon from 'heroicons/24/outline/arrow-down-tray.svg?raw';
import chevronIcon from 'heroicons/24/outline/chevron-down.svg?raw';
import closeIcon from 'heroicons/24/outline/x-mark.svg?raw';
import folderIcon from 'heroicons/24/outline/folder.svg?raw';
import upIcon from 'heroicons/24/outline/arrow-up.svg?raw';
import downIcon from 'heroicons/24/outline/arrow-down.svg?raw';
import './style.css';
import { attachAccountControls, getSessionId, initializeAccountControls } from './account.js';
import {
  flushCloudAutosaves,
  openCloudFiles,
  saveCloudSource,
  scheduleCloudAutosave,
  setCloudLinkListener,
} from './cloud-files.js';
import { Machine, Status, diagnosticsHtml, escapeHtml, hex } from './machine.js';
import { parseSRecord, toSRecord, splitBinary, outputBytes, denseSRecordBytes as denseBytes } from './binutils.js';
import { Keyboard } from './keyboard.js';
import { GraphicsScreen, colorCss } from './graphics.js';

const DEMO = `* easier68k — Hello, world!\n        ORG     $1000\nSTART   LEA     MESSAGE,A1\n        MOVEQ   #13,D0          ; Print the message and a newline\n        TRAP    #15\n        SIMHALT\nMESSAGE DC.B    'Hello, world!',0\n        END     START`;
// The debugger demo is an ordinary project file run by the real assembler and simulator.
const DEBUG_DEMO_FILE = 'DEBUGDEMO.X68';
const DEBUG_DEMO = `* easier68k debugger demo: a subroutine call and the stack
        ORG     $1000
START   MOVE.W  #7,D0           ; first number
        MOVE.W  #5,D1           ; second number
        BSR     ADDTWO          ; breakpoint: call the subroutine
        MOVE.W  D0,RESULT       ; D0 now holds 7 + 5
        SIMHALT
ADDTWO  ADD.W   D1,D0           ; D0 = D0 + D1
        RTS                     ; return to the line after BSR
RESULT  DS.W    1
        END     START`;
const DEBUG_DEMO_BREAK_LINE = 4; // 0-based line of the BSR
const storeKey = 'web68k-studio-v1';
const legacyStoreKey = 'easy68k-studio-v3';
const saved = readStore();
let storeRevision = saved.rev,
  storeConflict = false;
const conflictMessage = 'Not saved: this project changed in another tab. Export it to keep your edits, then reload.';
const storedProject = saved.project;
const project = {
  name: typeof storedProject?.name === 'string' ? storedProject.name : 'Untitled Project',
  files:
    storedProject?.files && typeof storedProject.files === 'object' && !Array.isArray(storedProject.files)
      ? Object.fromEntries(Object.entries(storedProject.files).filter(([, value]) => typeof value === 'string'))
      : { 'HELLO.X68': DEMO },
  binaries:
    storedProject?.binaries && typeof storedProject.binaries === 'object' && !Array.isArray(storedProject.binaries)
      ? Object.fromEntries(Object.entries(storedProject.binaries).filter(([, value]) => typeof value === 'string'))
      : {},
};
if (!Object.keys(project.files).length) project.files['HELLO.X68'] = DEMO;
let activeFile = project.files[saved.activeFile] !== undefined ? saved.activeFile : Object.keys(project.files)[0];
let tab = 'editor',
  simView = 'source',
  buildOpen = true;
// Sources edited since their last Save (shown with ●).
const unsavedFiles = new Set();
// A cloud autosave problem per source, shown again when that document is next opened. The
// message is built when shown, so what it says about this browser's copy is current.
const cloudIssues = new Map(); // name -> { doc, result, error }
// EASyBIN input not yet in bin.bytes: a hex byte being typed, or S-record text not loaded.
let binPendingByte = false,
  binDraft = false;
// What reloading would restore when nothing is stored yet, for the leave-page check.
const initialSnapshot = storedProject ? null : projectSnapshot();
// Each source has a document token. Replacing its contents from outside the editor issues
// a new token, so a cloud link made for the old document cannot autosave the new one.
let documentCounter = 0,
  documentIds = new Map();
// Sources that were linked to an account file. Only a hint for saying cloud autosave is
// paused (after a reload, sign-out or conflict); it never authorizes a cloud write.
const cloudFiles = new Set(
  (Array.isArray(saved.cloudFiles) ? saved.cloudFiles : []).filter(
    name => typeof name === 'string' && Object.hasOwn(project.files, name),
  ),
);
let machine = new Machine(),
  assembled = false,
  diagnostics = [],
  simulationDiagnostics = [],
  binaryAssembly = null,
  breakpoints = new Set(
    (Array.isArray(saved.breakpoints) ? saved.breakpoints : []).filter(key => {
      const bp = parseBreakpoint(key);
      return !!bp && Object.hasOwn(project.files, bp.file) && bp.line < project.files[bp.file].split('\n').length;
    }),
  );
let traceLength = 0; // rows the trace shows: at most 3000, and rewinding shrinks it like the old shift()-based list
let runTimer = 0,
  running = false,
  runMode = 'run',
  runBudget = 0,
  traceEntries = [],
  executed = 0,
  consoleText = '',
  pendingRead = false;
const hostHistory = new Map();
let memAddress = 0,
  memoryLive = true,
  memoryRows = 24,
  memoryModified = new Set(),
  stackOffset = 0;
const graphics = new GraphicsScreen();
const defaultGraphicsState = { x: 0, y: 0, pen: '#e8e8e8', fill: '#ffffff', fillColor: 0xffffff, width: 1 };
let graphicsState = { ...defaultGraphicsState };
const keyboard = new Keyboard();
let textCursor = [0, 0],
  simulatorShortcuts = true;
let prefs = {
  fontSize: 13,
  consoleFontSize: 11,
  tabSize: 4,
  autosave: true,
  editorTheme: 'dark',
  historySize: 2000,
  exceptionVectors: false,
  bitFields: false,
  instructionLimit: true,
  sidebarVisible: window.innerWidth > 760,
  ...saved.prefs,
};
let bin = {
  bytes: new Uint8Array(),
  base: 0,
  entry: 0,
  format: 'S1',
  sourceName: '',
  text: '',
  split: 1,
  dirty: false,
};
let audioContext = null;
let buildVersion = 0,
  building = false,
  executionVersion = 0,
  taskGeneration = 0,
  resumeAfterInput = false;
let binOffset = 0;
let consoleSize = 18;
const consoleMin = 12,
  consoleMax = 60;
const consoleFontMin = 9,
  consoleFontMax = 24;
const app = document.querySelector('#app');
const $ = selector => document.querySelector(selector);
let editorCursorFile = activeFile,
  editorCursorOffset = 0;
const fmtAddr = n => '$' + hex(n, 6);
/** Hex ($ or 0x optional) or #decimal text as an unsigned 32-bit number, or null if it is not one. */
const parseAddr = s => {
  if (typeof s === 'number') return Number.isFinite(s) ? s >>> 0 : null;
  const value = String(s ?? '').trim();
  if (!value) return null;
  const decimal = value.startsWith('#');
  const hexValue = value.startsWith('$') || /^0x/i.test(value);
  const digits = decimal ? value.slice(1) : hexValue ? value.replace(/^\$|^0x/i, '') : value;
  if (!(decimal ? /^\d+$/.test(digits) : /^[\da-f]+$/i.test(digits))) return null;
  const number = parseInt(digits, decimal ? 10 : 16);
  return number <= 0xffffffff ? number : null;
};
/** parseAddr for typed input: reports a bad value instead of letting it act as zero. */
function readNumber(text, max = 0xffffffff) {
  const value = parseAddr(text);
  if (value !== null && value <= max) return value;
  showToast(`Enter a hex value from 0 to ${max.toString(16).toUpperCase()}, or #decimal.`);
  return null;
}
function documentId(name) {
  if (!documentIds.has(name)) documentIds.set(name, ++documentCounter);
  return documentIds.get(name);
}
function replaceDocument(name) {
  documentIds.set(name, ++documentCounter);
  cloudFiles.delete(name);
  unsavedFiles.delete(name);
  cloudIssues.delete(name);
}
function resetDocuments() {
  documentIds = new Map();
  cloudFiles.clear();
  unsavedFiles.clear();
}
function projectSnapshot(source = project) {
  return JSON.stringify([source?.name, source?.files, source?.binaries ?? {}]);
}
// Pending changes are written first: they are only waiting for the next shared save.
function projectUnsaved() {
  flushSave();
  const stored = readStore().project;
  return projectSnapshot(project) !== (stored ? projectSnapshot(stored) : initialSnapshot);
}
// EASyBIN edits are never stored, so unexported ones also count as unsaved.
function hasUnsavedLocalWork() {
  return bin.dirty || binPendingByte || binDraft || projectUnsaved();
}
// What this browser kept, for cloud messages, so they never claim edits are kept locally
// when they are not. Empty when the project is stored.
function localSaveNote() {
  if (storeConflict) return conflictMessage;
  if (!projectUnsaved()) return '';
  return prefs.autosave
    ? 'Not saved in this browser either: export the project to keep your edits.'
    : 'Local autosave is off: Save or export the project to keep your edits.';
}
function cloudAutosaveMessage(name, result, error) {
  const paused = !['saved', 'conflict', 'failed'].includes(result);
  if (paused && !cloudFiles.has(name)) return null;
  // "Paused" is reported on every keystroke, so it does not force the pending local save; if
  // that save fails, writeStore says so.
  const saving = saveTimer && !saveFailed && !storeConflict;
  const local = paused && saving ? '' : localSaveNote(),
    note = local ? ` ${local}` : '';
  if (result === 'saved') return local ? `Saved to your account. ${local}` : 'Saved to your account';
  if (result === 'conflict')
    return `Cloud autosave paused: your account copy of ${name} changed elsewhere.${local ? note : ' Your edits are saved in this browser.'} Save to compare before replacing it.`;
  if (result === 'failed') return `Cloud autosave failed: ${error.message}${note}`;
  return result === 'signed-out'
    ? `Signed out: edits to ${name} are not saved to your account. Sign in and Save to resume cloud autosave.${note}`
    : `Cloud autosave is paused for ${name}. Save to compare with your account copy and resume.${note}`;
}
function showCloudIssue(name) {
  const issue = cloudIssues.get(name);
  if (issue?.doc !== documentId(name)) return;
  const message = cloudAutosaveMessage(name, issue.result, issue.error);
  if (message) setStatus(message);
}
function readStore() {
  try {
    const value = JSON.parse(localStorage.getItem(storeKey) || localStorage.getItem(legacyStoreKey) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
// Saving rewrites the whole project, so rapid changes (typing, simulated file writes) share one save.
const saveInterval = 500;
let saveTimer = 0,
  lastSaveTime = -saveInterval,
  saveFailed = false;
function persistSoon() {
  if (saveTimer) return;
  if (performance.now() - lastSaveTime >= saveInterval) {
    persist();
    return;
  }
  saveTimer = setTimeout(persist, saveInterval, false);
  showSaveState();
}
function flushSave() {
  if (saveTimer) persist();
}
window.addEventListener('pagehide', flushSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
});
function saveStateText() {
  return storeConflict || saveFailed
    ? 'Not saved'
    : !prefs.autosave
      ? 'Autosave off'
      : saveTimer
        ? 'Saving…'
        : 'Saved locally';
}
function showSaveState() {
  const label = document.querySelector('.autosave');
  if (label) label.lastChild.textContent = ` ${saveStateText()}`;
}
function persist(forceSave = false) {
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    return writeStore(forceSave);
  } finally {
    lastSaveTime = performance.now();
    showSaveState();
  }
}
function writeStore(forceSave) {
  try {
    const stored = readStore();
    if ((prefs.autosave || forceSave) && stored.rev !== storeRevision) storeConflict = true;
    if ((!prefs.autosave && !forceSave) || storeConflict) {
      localStorage.setItem(storeKey, JSON.stringify({ ...stored, prefs, cloudFiles: [...cloudFiles] }));
      if (storeConflict) showConflict();
      return false;
    }
    const rev = `${Date.now()}-${Math.random()}`;
    localStorage.setItem(
      storeKey,
      JSON.stringify({ project, activeFile, breakpoints: [...breakpoints], prefs, cloudFiles: [...cloudFiles], rev }),
    );
    storeRevision = rev;
    saveFailed = false;
    return true;
  } catch {
    saveFailed = true;
    setStatus('Browser storage is full or unavailable. Export the project to save your changes.');
    return false;
  }
}
function showConflict() {
  setStatus(conflictMessage);
  showSaveState();
}
// Write pending cloud autosaves when the tab is hidden (switching tabs, minimizing or closing).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushCloudAutosaves();
});
// Warn before leaving only when reloading would not bring back this project as it is now.
window.addEventListener('beforeunload', event => {
  if (hasUnsavedLocalWork()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
window.addEventListener('storage', event => {
  if (event.key === storeKey && prefs.autosave && readStore().rev !== storeRevision) {
    storeConflict = true;
    showConflict();
  }
});
function setStatus(message) {
  const el = document.querySelector('#status-text');
  if (el) el.textContent = message;
}
function download(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function fileCategory(category) {
  const isSource = category === 'source';
  const names = Object.keys(isSource ? project.files : project.binaries);
  const title = isSource ? 'Source files' : 'Project data';
  return `<section aria-label="${title}">
    <div class="tree-group ${isSource ? '' : 'data-group'}">
      <b>${title.toUpperCase()}</b><span>${names.length}</span>
      <button type="button" data-download-category="${category}" aria-label="Download all ${title.toLowerCase()}" ${names.length ? '' : 'disabled'}>Download all</button>
    </div>
    ${
      names
        .map(name => {
          const safeName = escapeHtml(name);
          const selected = isSource && activeFile === name;
          return `<div class="tree-row">
        <button type="button" class="tree-file ${isSource ? (selected ? 'active' : '') : 'data-file'}" ${isSource ? 'data-file' : 'data-bin'}="${safeName}">
          <span class="fileglyph ${isSource ? '' : 'data'}">${isSource ? 'X' : 'B'}</span><span>${safeName}</span>${isSource && unsavedFiles.has(name) ? '<i>●</i>' : ''}
        </button>
        <button type="button" class="tree-download" data-download-file="${safeName}" data-category="${category}" aria-label="Download ${safeName}" title="Download ${safeName}">${icon(downloadIcon)}</button>
      </div>`;
        })
        .join('') || '<div class="tree-empty">No include or binary files</div>'
    }
  </section>`;
}

async function downloadCategory(category) {
  const isSource = category === 'source';
  const files = Object.entries(isSource ? project.files : project.binaries);
  if (!files.length) return;
  const filename = `${project.name.replace(/[^\w.-]+/g, '_')}-${category}.zip`;
  try {
    const { zipSync, strToU8 } = await import('fflate');
    const entries = Object.fromEntries(
      files.map(([name, content]) => [
        name
          .replace(/[\x00-\x1f\x7f%/\\:]/g, char => '%' + char.charCodeAt(0).toString(16).padStart(2, '0'))
          .replace(/^\.{1,2}$/, dots => '%2e'.repeat(dots.length)),
        isSource ? strToU8(content) : fromB64(content),
      ]),
    );
    download(filename, zipSync(entries, { level: 0 }), 'application/zip');
  } catch (error) {
    showToast(`Could not download files: ${error.message}`);
  }
}
function renderApp() {
  const focused = document.activeElement?.dataset,
    refocus = document.activeElement?.closest('.demo-coach')
      ? focused.action
        ? `.demo-coach [data-action="${focused.action}"]`
        : '.demo-coach [data-simview]'
      : focused?.tab
        ? `[data-tab="${focused.tab}"]`
        : focused?.simview
          ? `[data-simview="${focused.simview}"]`
          : focused?.action === 'toggle-sidebar'
            ? '.sidebar-toggle'
            : null;
  document.querySelectorAll('.menu-toggle').forEach(toggle => Dropdown.getInstance(toggle)?.dispose());
  app.innerHTML = `<header class="appbar navbar"><div class="container-fluid">
    <button class="sidebar-toggle" data-action="toggle-sidebar" aria-label="${prefs.sidebarVisible ? 'Hide' : 'Show'} project sidebar" aria-controls="project-sidebar" aria-expanded="${prefs.sidebarVisible}" title="${prefs.sidebarVisible ? 'Hide' : 'Show'} project sidebar">${icon(sidebarIcon)}</button>
    <div class="navbar-brand"><b>easier68k</b></div>
    <ul class="menu-row nav">${menu('File', ['New source', 'Open files…', 'Open project…', 'Save', 'Save as…', 'Download source', 'Export project…', 'Print source', 'Close file'])}${menu('Edit', ['Undo', 'Redo', 'Find…', 'Find next', 'Replace…', 'Comment selection', 'Uncomment selection', 'Select all'])}${menu('Project', ['Assemble', 'Run program', 'New source', 'Add include file…', 'Add binary data…'])}${menu('View', ['Memory', 'Stack', 'Breakpoints', 'Hardware', 'Output window', 'Trace log', 'Symbol table', 'Listing'])}${menu('Options', ['Assembler options…', 'Editor options…', 'Simulator options…', 'Enable exceptions', '68020 assembly', '10 million instruction limit'])}${menu('Help', ['Debugger demo', 'Quick reference', 'Instruction set', 'About easier68k'])}</ul>
    <div class="bar-tools"><span class="autosave"><i></i> ${saveStateText()}</span><button class="help-btn" data-command="Quick reference">Help</button><span id="account-slot"></span></div>
  </div></header>
  <div class="app-body row g-0 ${prefs.sidebarVisible ? '' : 'sidebar-hidden'}"><aside id="project-sidebar" class="explorer col-3">
    <div class="explorer-head"><span>PROJECT</span><div><button title="New source" data-command="New source">＋</button><button title="Add files" data-command="Open files…">↥</button></div></div>
    <div class="project-name"><span class="twisty">${icon(chevronIcon)}</span><span class="folderglyph">${icon(folderIcon)}</span><b>${escapeHtml(project.name)}</b></div>
    <div class="file-tree">${fileCategory('source')}${fileCategory('data')}</div>
    <div class="explorer-foot"><button data-command="Quick reference">⌘ &nbsp; Keyboard shortcuts</button></div>
  </aside>
  <main class="main-area col-9"><div class="worktabs"><ul class="mode-tabs nav nav-tabs"><li class="nav-item ${tab === 'editor' ? 'active' : ''}"><a href="#" data-tab="editor" class="nav-link ${tab === 'editor' ? 'active' : ''}">Editor</a></li><li class="nav-item ${tab === 'simulator' ? 'active' : ''}"><a href="#" data-tab="simulator" class="nav-link ${tab === 'simulator' ? 'active' : ''}">Simulator</a></li><li class="nav-item ${tab === 'easybin' ? 'active' : ''}"><a href="#" data-tab="easybin" class="nav-link ${tab === 'easybin' ? 'active' : ''}">EASyBIN</a></li></ul><div class="active-file">${tab === 'easybin' ? '<span class="fileglyph data">B</span> Binary / S-record utility' : `<span class="fileglyph">X</span> ${escapeHtml(activeFile)}`}${unsavedFiles.has(activeFile) ? ' <i>●</i>' : ''}</div><div class="tab-actions"><button class="btn" data-command="Save" title="Save (Ctrl+S)">Save</button><button data-command="Assemble" title="Assemble (F9)" class="btn btn-success assemble-btn">Assemble <kbd>F9</kbd></button></div></div>
  <section class="view editor-view ${tab === 'editor' ? 'visible' : ''}">${editorMarkup()}</section>
  <section class="view simulator-view ${tab === 'simulator' ? 'visible' : ''}">${simulatorMarkup()}</section>
  <section class="view easybin-view ${tab === 'easybin' ? 'visible' : ''}">${easybinMarkup()}</section>
  <div class="build-dock ${buildOpen && tab === 'editor' ? 'open' : ''}"><div class="dock-head"><div class="dock-tabs"><button data-command="Toggle problems">Problems <span>${diagnostics.filter(d => d.severity === 'error').length}</span></button><button data-command="Toggle listing">Listing</button><button data-command="Toggle S-record">S-record</button><button data-command="Toggle symbols">Symbols</button></div><button data-action="download-artifact" title="Download current artifact">${icon(downloadIcon)} Export</button><button class="dock-close" data-action="toggle-build" aria-label="Collapse build panel">${icon(chevronIcon)}</button></div><div class="dock-content"><div class="problems">${diagnosticsHtml(visibleDiagnostics())}</div><pre id="build-artifact" class="artifact hidden"></pre></div></div>
  </main></div>
  <footer class="statusbar"><span><i class="status-light"></i><span id="status-text">${assembled ? 'Assembly ready' : 'Ready'}</span></span><span class="status-right"><b>68000</b><span>${Object.keys(project.files).length} source files</span><span>${machine.info() ? machine.info().instructionCount : 0} instructions</span><span>UTF-8</span></span></footer>
  <dialog id="dialog"><div class="dialog-head"><b id="dialog-title"></b><button data-action="close-dialog" aria-label="Close dialog">${icon(closeIcon)}</button></div><div id="dialog-body"></div></dialog>
  <input hidden id="file-input" type="file" multiple accept=".x68,.asm,.s68,.s19,.s3,.bin,.txt,*/*">
  <input hidden id="project-input" type="file" accept=".json,application/json">
  <input hidden id="data-input" type="file" multiple>
  `;
  attachAccountControls($('#account-slot'));
  enhanceBootstrap(app);
  applyPrefs();
  bind();
  drawBuild();
  drawSimulator();
  drawDockArtifact();
  if (refocus) $(refocus)?.focus();
}
function enhanceBootstrap(root) {
  root
    .querySelectorAll(
      'button:not(.toggle-switch):not(.push-button):not(.dropdown-item):not(.tree-file):not(.breakpoint-dot):not(.register-cell):not(.memory-address)',
    )
    .forEach(button => {
      button.classList.add('btn', 'btn-sm');
      if (button.classList.contains('assemble-btn')) button.classList.add('btn-success');
      else if (
        ![...button.classList].some(name =>
          /^btn-(primary|secondary|success|danger|warning|info|light|dark|link|outline-)/.test(name),
        )
      )
        button.classList.add('btn-outline-secondary');
    });
  root
    .querySelectorAll(
      'input:not([type="file"]):not([type="hidden"]):not([type="checkbox"]):not([type="range"]),textarea:not(#source-editor)',
    )
    .forEach(control => control.classList.add('form-control', 'form-control-sm'));
  root.querySelectorAll('select').forEach(control => control.classList.add('form-select', 'form-select-sm'));
  root.querySelectorAll('input[type="checkbox"]').forEach(control => control.classList.add('form-check-input'));
  root.querySelectorAll('input[type="range"]').forEach(control => control.classList.add('form-range'));
  root
    .querySelectorAll('.source-actions,.sim-actions,.tab-actions,.dock-tabs,.easybin-header>div:last-child')
    .forEach(group => {
      group.classList.add('btn-group');
      group.setAttribute('role', 'group');
    });
  root
    .querySelectorAll(
      '.sim-toolbar,.editor-toolbar,.memory-tools,.subview-head,.cpu-panel,.hardware-board,.board-module,.output-screen,.bin-settings,.bin-stat-cards>div,.stack-summary>div,.problems',
    )
    .forEach(panel => panel.classList.add('workbench-panel', 'border', 'rounded', 'bg-body-tertiary'));
}
function menu(title, items) {
  return `<li class="nav-item dropdown menu" data-menu="${title}"><a href="#" class="nav-link dropdown-toggle menu-toggle" data-bs-toggle="dropdown" aria-expanded="false">${title}</a><ul class="dropdown-menu">${items.map(i => (i === 'Enable exceptions' ? optionToggleMarkup(i, prefs.exceptionVectors) : i === '68020 assembly' ? optionToggleMarkup(i, prefs.bitFields) : i === '10 million instruction limit' ? optionToggleMarkup(i, prefs.instructionLimit) : `<li><a href="#" class="dropdown-item" data-command="${escapeHtml(i)}">${escapeHtml(i)}</a></li>`)).join('')}</ul></li>`;
}
function optionToggleMarkup(label, enabled) {
  enabled = Boolean(enabled);
  return `<li><button type="button" class="dropdown-item option-toggle" data-command="${label}" aria-pressed="${enabled}">${label} <span class="toggle-state" aria-hidden="true">${enabled ? 'On' : 'Off'}</span></button></li>`;
}
function titleCase(value) {
  return String(value).replace(/\b\w/g, character => character.toUpperCase());
}
function icon(svg) {
  return svg.trim().replace('<svg ', '<svg class="button-icon" ');
}
function runButtonMarkup() {
  return running ? `${icon(pauseIcon)} Pause` : `${icon(playIcon)} Run`;
}
function editorMarkup() {
  const lines = (project.files[activeFile] ?? '').split('\n');
  return `<div class="editor-toolbar"><div class="source-actions"><button data-command="Find…">Find</button><button data-command="Replace…">Replace</button><button data-command="Comment selection">Comment</button><button data-command="Uncomment selection">Uncomment</button></div><div class="clipboard-actions"><button data-action="copy-program">${icon(copyIcon)}Copy program</button><button data-action="paste-cursor">${icon(pasteIcon)}Paste at cursor</button></div><div class="editor-meta"><span id="cursor-position">Ln 1, Col 1</span><span>68000 assembly</span></div></div><div class="editor-surface"><div class="source-gutter" id="source-gutter">${lines.map((_, i) => `<div class="line-gutter"><button class="breakpoint-dot ${breakpoints.has(`${activeFile}:${i}`) ? 'set' : ''}" data-breakline="${i}" aria-label="Toggle breakpoint at line ${i + 1}"></button><span>${i + 1}</span></div>`).join('')}</div><textarea id="source-editor" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="68000 source editor">\n${escapeHtml(project.files[activeFile] ?? '')}</textarea></div><div class="editor-foot"><span>Use <kbd>F9</kbd> to assemble · <kbd>Ctrl</kbd>+<kbd>S</kbd> to save</span><span>Editor options in Options menu</span></div>`;
}
function simulatorMarkup() {
  const has = assembled && !!machine.cpu && !building;
  return `<div class="sim-toolbar"><div class="sim-actions"><button class="run-button btn btn-success" data-action="run" ${has ? '' : 'disabled'}>${runButtonMarkup()}</button><button data-action="run-to" ${has ? '' : 'disabled'}>Run to cursor</button><button data-action="step-over" ${has ? '' : 'disabled'}>Step over</button><button data-action="step-into" ${has ? '' : 'disabled'}>Trace into</button><button data-action="undo" ${has ? '' : 'disabled'}>${icon(rewindIcon)} Rewind</button><button data-action="reload" ${has ? '' : 'disabled'}>Reload</button><label class="trace-toggle"><input type="checkbox" id="auto-trace" ${runMode === 'trace' ? 'checked' : ''}> Auto trace</label></div><div class="sim-hud"><span class="sim-pill ${running ? 'running' : ''}" id="sim-status">${simStatusText()}</span><span>PC <b id="sim-pc">${has ? fmtAddr(machine.cpu.getPc()) : '—'}</b></span><span>Executed <b id="executed">${executed.toLocaleString()}</b></span><span>Cycles <b id="cycles">${(machine.cycles?.() ?? 0).toLocaleString()}</b></span></div></div><ul class="sim-tabs nav nav-tabs">${['source', 'memory', 'stack', 'breakpoints', 'hardware', 'output', 'trace', 'symbols'].map(v => `<li class="nav-item ${simView === v ? 'active' : ''}"><a href="#" data-simview="${v}" class="nav-link ${simView === v ? 'active' : ''}">${titleCase(v)}${v === 'breakpoints' ? ` <span>${breakpoints.size}</span>` : ''}</a></li>`).join('')}</ul><div class="sim-workarea"><div class="sim-content" id="sim-content">${simViewMarkup()}</div><aside class="cpu-panel"><div class="panel-title">CPU REGISTERS <span>68000</span></div><div id="cpu-registers" class="cpu-registers"></div><div class="panel-title flags-title">STATUS REGISTER <span id="sr-value">${has ? hex(machine.cpu.getSr(), 4) : '2000'}</span></div><div id="cpu-flags" class="cpu-flags"></div><div class="cpu-foot"><span>SUPERVISOR <b id="supervisor-state">YES</b></span><span>PC <b id="cpu-pc">${has ? fmtAddr(machine.cpu.getPc()) : '—'}</b></span><span>US <b id="cpu-us">${has ? fmtAddr(machine.cpu.getUsp()) : '—'}</b></span><span>SS <b id="cpu-ss">${has ? fmtAddr(machine.cpu.getSsp()) : '—'}</b></span></div></aside></div><div class="console-resizer" role="separator" tabindex="0" aria-label="Resize simulator console" aria-orientation="horizontal" aria-controls="sim-console-pane" aria-valuemin="${consoleMin}" aria-valuemax="${consoleMax}" aria-valuenow="${consoleSize}" title="Drag or use Up and Down to resize the console"></div><div class="sim-logbar"><span>SIMULATOR CONSOLE</span><div class="console-font-controls" role="group" aria-label="Console font size"><button data-action="console-font-smaller" aria-label="Decrease console font size" title="Decrease console font size">−</button><button data-action="console-font-larger" aria-label="Increase console font size" title="Increase console font size">+</button></div><button data-action="clear-console">Clear</button><button data-action="download-log">Save log</button></div><div class="sim-console" id="sim-console-pane" style="--console-size:${consoleSize}%"><pre id="sim-console">${escapeHtml(consoleText || 'Program output and simulator messages appear here.')}</pre>${pendingRead ? '<form id="terminal-form"><input id="terminal-input" placeholder="Type a response and press Enter…" autocomplete="off"><button class="btn btn-primary">Send input</button></form>' : ''}</div>`;
}
function simStatusText() {
  if (running) return 'Running';
  if (!machine.cpu) return 'No program loaded';
  const s = machine.cpu.getStatus();
  return (
    {
      [Status.Running]: 'Paused',
      [Status.Paused]: 'SIMHALT',
      [Status.Interrupt]: pendingRead ? 'Waiting for input' : 'Handling simulator task',
      [Status.Terminated]: 'Terminated',
      [Status.TerminatedWithException]: 'Exception',
    }[s] ?? 'Ready'
  );
}
function simViewMarkup() {
  if (!machine.cpu || !machine.program)
    return `<div class="empty-state"><div class="empty-icon">${icon(playIcon)}</div><h2>Load a program to start debugging</h2><p>Assemble your source, then run or step through the program.</p><button class="assemble-btn" data-command="Assemble current source">Assemble current source <kbd>F9</kbd></button><p class="demo-offer">New to debugging? <button data-command="Debugger demo">Try the debugger demo</button></p></div>`;
  if (simView === 'source')
    return `<div class="subview-head"><div><b>PROGRAM SOURCE</b><span>Breakpoints are set from the line gutter.</span></div><button data-command="Assemble">Reassemble</button></div><div class="sim-source" id="sim-source">${renderSimSource()}</div>`;
  if (simView === 'memory') return memoryMarkup();
  if (simView === 'stack') return stackMarkup();
  if (simView === 'breakpoints') return breakpointsMarkup();
  if (simView === 'hardware') return hardwareMarkup();
  if (simView === 'output') return outputMarkup();
  if (simView === 'trace') return traceMarkup();
  return symbolsMarkup();
}
function renderSimSource() {
  const rows = machine.listing(),
    here = machine.cpu.getPc(),
    loc = machine.cpu.getNextInstruction()?.location;
  const rowByLine = new Map();
  for (const r of rows) {
    const k = `${r.location.file}:${r.location.line}`;
    if (!rowByLine.has(k)) rowByLine.set(k, []);
    rowByLine.get(k).push(r);
  }
  let out = [];
  for (const [file, source] of Object.entries(project.files)) {
    out.push(`<div class="source-file-label">${escapeHtml(file)}</div>`);
    source.split('\n').forEach((line, n) => {
      const key = `${file}:${n}`,
        instr = (rowByLine.get(key) || [])[0],
        isPC = instr?.address === here || (loc?.file === file && loc.line === n);
      out.push(
        `<div class="sim-code-row ${isPC ? 'pc-line' : ''}" data-file="${escapeHtml(file)}" data-line="${n}"><button class="breakpoint-dot ${breakpoints.has(key) ? 'set' : ''}" data-breakline="${n}" data-file="${escapeHtml(file)}"></button><span class="line-no">${String(n + 1).padStart(4, ' ')}</span><span class="addr">${instr ? hex(instr.address, 6) : '      '}</span><code>${escapeHtml(line)}</code></div>`,
      );
    });
  }
  return out.join('');
}
function memoryMarkup() {
  const maxRows = Math.min(memoryRows, Math.ceil((0x1000000 - memAddress) / 16)),
    bytes = machine.memory(memAddress, Math.min(maxRows * 16, 0x1000000 - memAddress)),
    rows = [];
  for (let y = 0; y < maxRows; y++) {
    const chunk = bytes.slice(y * 16, y * 16 + 16),
      addr = memAddress + y * 16;
    rows.push(
      `<tr class="memory-row"><td><button class="memory-address" data-goto="${addr}">${hex(addr, 6)}:</button></td><td><div class="memory-bytes">${[...chunk].map((b, i) => `<input aria-label="Byte at ${hex(addr + i, 6)}" class="memory-byte" data-address="${addr + i}" value="${hex(b, 2)}" maxlength="2" spellcheck="false">`).join('')}</div></td><td><div class="memory-ascii">${[...chunk].map((b, i) => `<span data-address="${addr + i}">${b >= 32 && b < 127 ? escapeHtml(String.fromCharCode(b)) : '.'}</span>`).join('')}</div></td></tr>`,
    );
  }
  return `<div class="memory-tools"><label>Address <input id="memory-address-input" value="${hex(memAddress, 6)}"></label><button data-action="mem-go">Go</button><button data-action="mem-back">${icon(upIcon)} Row</button><button data-action="mem-forward">${icon(downIcon)} Row</button><button data-action="mem-pageback">Page up</button><button data-action="mem-pageforward">Page down</button><label><input type="checkbox" id="memory-live" ${memoryLive ? 'checked' : ''}> Live</label><label>Rows <select id="memory-rows">${[12, 24, 36, 48].map(n => `<option ${n === memoryRows ? 'selected' : ''}>${n}</option>`).join('')}</select></label><button data-action="mem-fill">Fill…</button><button data-action="mem-copy">Copy</button><button data-action="mem-save">Save range</button></div><div class="memory-hint">Hex bytes are editable. Click a byte to change it; edits are recorded in simulator history. Instructions are shown as source slots by this educational core; data and reserved memory are byte-addressable.</div><div class="memory-table"><table class="table table-sm table-striped"><thead><tr><th>ADDRESS</th><th>HEX BYTES</th><th>ASCII</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function stackMarkup() {
  const sp = machine.cpu.getSp(),
    first = Math.max(0, Math.min(0x1000000, (sp + stackOffset * 16) & ~15)),
    count = Math.min(24, (0x1000000 - first) / 16),
    bytes = machine.memory(first, count * 16),
    rows = [];
  for (let r = 0; r < count; r++) {
    const adr = first + r * 16,
      b = bytes.slice(r * 16, r * 16 + 16);
    rows.push(
      `<tr class="memory-row"><td><button class="memory-address" data-goto="${adr}">${hex(adr, 6)}:</button></td><td><div class="memory-bytes">${Array.from({ length: 8 }, (_, i) => `<span class="stack-word ${adr + i * 2 === sp ? 'sp-highlight' : ''}">${hex((b[i * 2] << 8) | b[i * 2 + 1], 4)}</span>`).join('')}</div></td><td><div class="memory-ascii">${[...b].map(x => `<span>${x >= 32 && x < 127 ? escapeHtml(String.fromCharCode(x)) : '.'}</span>`).join('')}</div></td></tr>`,
    );
  }
  return `<div class="subview-head"><div><b>68000 STACK</b><span>Address register A7 · current SP ${fmtAddr(sp)}</span></div><div><button data-action="stack-up">${icon(upIcon)} Lower addresses</button><button data-action="stack-down">${icon(downIcon)} Higher addresses</button><button data-action="stack-home">Follow SP</button></div></div><div class="stack-summary"><div><small>STACK POINTER</small><b>${fmtAddr(sp)}</b></div><div><small>CALL FRAMES</small><b>${machine.stack().length}</b></div><div><small>STACK TOP</small><b>${fmtAddr(machine.cpu.getStackTop())}</b></div></div><div class="memory-table"><table class="table table-sm table-striped"><thead><tr><th>ADDRESS</th><th>WORDS</th><th>ASCII</th></tr></thead><tbody>${rows.join('')}</tbody></table>${count ? '' : '<div class="tree-empty stack-empty">The stack is empty. Pushed values appear below $1000000.</div>'}</div><div class="call-stack"><div class="panel-title">SUBROUTINE CALL STACK</div>${
    machine
      .stack()
      .slice()
      .reverse()
      .map(
        f =>
          `<div class="call-frame"><b>${escapeHtml(f.label_name)}</b><span>${fmtAddr(f.address)}</span><small>${f.label_location ? `${escapeHtml(f.label_location.file)}:${f.label_location.line + 1}` : ''}</small></div>`,
      )
      .join('') || '<div class="tree-empty">No active subroutine calls</div>'
  }</div>`;
}
function breakpointsMarkup() {
  const rows = [...breakpoints]
    .sort()
    .map(key => {
      const bp = parseBreakpoint(key),
        file = bp?.file ?? key,
        line = bp?.line ?? 0,
        src = (project.files[file] || '').split('\n')[line] || '';
      return `<tr class="breakpoint-row"><td><input type="checkbox" checked data-remove-breakpoint="${escapeHtml(key)}"></td><td>${escapeHtml(file)}</td><td>${line + 1}</td><td><code>${escapeHtml(src.trim() || '(blank line)')}</code></td><td><button class="btn btn-sm" data-remove-breakpoint="${escapeHtml(key)}">Remove</button></td></tr>`;
    })
    .join('');
  return `<div class="subview-head"><div><b>BREAKPOINTS</b><span>Stop before the selected source line executes.</span></div><button data-action="clear-breakpoints">Clear all</button></div>${rows ? `<table class="table table-striped table-sm breakpoint-table"><thead><tr><th>ENABLED</th><th>FILE</th><th>LINE</th><th>SOURCE</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="empty-state compact"><h2>No breakpoints</h2><p>Click a dot beside a source line to add one.</p></div>'}`;
}
function hardwareIrqHint(enabled) {
  return enabled
    ? 'Request an autovectored interrupt. The CPU priority mask applies.'
    : 'Enable exceptions and assemble a program to use IRQs.';
}
function hardwareMarkup() {
  const irqEnabled = assembled && machine.cpu?.irqEnabled();
  return `<div class="hardware-layout"><div class="subview-head"><div><b>SIM68K HARDWARE</b><span>Switches, push buttons, LEDs and seven-segment display.</span></div><button data-action="reset-hardware" ${machine.status() === Status.Interrupt ? 'disabled' : ''}>Reset board</button></div><div class="hardware-board"><div class="board-heading">easier68k · I/O BOARD <span>VIRTUAL PERIPHERALS</span></div><div class="board-grid"><div class="board-module switches"><h3>Toggle switches</h3><div class="bit-labels">${Array.from({ length: 8 }, (_, i) => `<span>${7 - i}</span>`).join('')}</div><div>${Array.from({ length: 8 }, (_, i) => `<button class="toggle-switch ${hardware.switches?.[i] ? 'on' : ''}" data-switch="${i}" aria-label="Toggle switch ${7 - i}">${hardware.switches?.[i] ? '1' : '0'}</button>`).join('')}</div><h3>Push buttons</h3><div>${Array.from({ length: 8 }, (_, i) => `<button class="push-button ${hardware.buttons?.[i] ? 'on' : ''}" data-button="${i}">PB${7 - i}</button>`).join('')}</div></div><div class="board-module led-module"><h3>LED outputs</h3><div>${Array.from({ length: 8 }, (_, i) => `<i class="led ${hardware.leds?.[i] ? 'on' : ''}" title="LED ${7 - i}"></i>`).join('')}</div><label>Output mask <input id="led-mask" value="${hex(hardware.ledMask || 0, 2)}"></label><button data-action="set-leds">Apply</button></div><div class="board-module seven-module"><h3>Seven-segment display</h3><div class="seven-seg">${(hardware.seven || Array(8).fill(0)).map(v => `<b title="Segment mask ${hex(v, 2)}">${hex(v, 2)}</b>`).join('')}</div><label>Display mask (first 2 digits) <input id="seven-value" value="${hex(hardware.sevenValue || 0, 4)}"></label><button data-action="set-seven">Apply</button></div><div class="board-module irq-module"><h3>Hardware interrupts</h3><div>${Array.from({ length: 7 }, (_, i) => `<button data-irq="${i + 1}" ${irqEnabled ? '' : 'disabled'}>IRQ ${i + 1}</button>`).join('')}</div><p class="hardware-note">${hardwareIrqHint(irqEnabled)}</p></div></div><p class="hardware-note">Switches, buttons and LEDs are numbered by bit: 7 on the left, 0 on the right. Memory map: seven-segment masks $E00000–$E0000E (every second byte), LEDs $E00010, switches $E00012, active-low buttons $E00014.</p></div></div>`;
}
let hardware = {
  switches: Array(8).fill(0),
  buttons: Array(8).fill(0),
  leds: Array(8).fill(0),
  ledMask: 0,
  seven: Array(8).fill(0),
  sevenValue: 0,
};
function outputMarkup() {
  return `<div class="subview-head"><div><b>OUTPUT WINDOW</b><span>Character output and graphics from TRAP #15 tasks.</span></div><div><button data-action="clear-console">Clear text</button><button data-action="clear-graphics">Clear graphics</button></div></div><div class="output-window-layout"><div class="output-screen"><pre>${escapeHtml(consoleText)}</pre></div><canvas id="graphics-canvas" width="${graphics.canvas.width}" height="${graphics.canvas.height}" aria-label="68000 graphics output"></canvas></div>`;
}
function traceMarkup() {
  const rows = (traceLength ? traceEntries.slice(-traceLength) : [])
    .reverse()
    .map(
      (t, i) =>
        `<tr class="trace-row"><td>${executed - i}</td><td>${hex(t.pc, 6)}</td><td>${hex(t.address, 6)}</td><td><code>${escapeHtml(t.source)}</code></td></tr>`,
    )
    .join('');
  return `<div class="subview-head"><div><b>EXECUTION TRACE</b><span>Recent instructions, newest first.</span></div><button data-action="clear-trace">Clear trace</button></div>${rows ? `<table class="table table-striped table-sm trace-table"><thead><tr><th>STEP</th><th>PC</th><th>ADDRESS</th><th>SOURCE</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="tree-empty trace-empty">Step or run a program to create an execution trace.</div>'}`;
}
function symbolsMarkup() {
  const symbols = machine.symbols(),
    rows = Object.values(symbols)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(
        s =>
          `<tr class="symbol-row"><td><b>${escapeHtml(s.name)}</b></td><td>${escapeHtml(s.kind)}</td><td><code>${hex(s.value, 8)}</code></td><td>${escapeHtml(s.location.file)}:${s.location.line + 1}</td></tr>`,
      )
      .join('');
  return `<div class="subview-head"><div><b>SYMBOL TABLE</b><span>Labels, constants, and register lists from the current program.</span></div><button data-action="copy-symbols">Copy table</button></div>${rows ? `<table class="table table-striped table-sm symbol-table"><thead><tr><th>NAME</th><th>KIND</th><th>VALUE</th><th>DEFINED AT</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="tree-empty">No symbols are currently assembled.</div>'}`;
}
function easybinMarkup() {
  return `<div class="easybin-header"><div><h1>EASyBIN</h1><p>Load S-record or binary files, inspect and edit bytes, then export with address ranges and chip splitting.</p></div><div><button data-action="bin-new">New</button><button data-action="bin-open">Open file</button><button data-action="bin-load-srec">Load S-record</button><button data-action="bin-save-srec" class="assemble-btn">Save S-record</button></div></div><div class="bin-settings"><label>Source address <input id="bin-base" value="${hex(bin.base, 6)}"></label><label>Entry address <input id="bin-entry" value="${hex(bin.entry, 6)}"></label><label>End address <input id="bin-end" value="${hex(bin.base + Math.max(0, (bin.outputLength ?? bin.bytes.length) - 1), 6)}"></label><label>Output format <select id="bin-format"><option>S1</option><option ${bin.format === 'S2' ? 'selected' : ''}>S2</option><option ${bin.format === 'S3' ? 'selected' : ''}>S3</option></select></label><label>Output split <select id="bin-split"><option value="1">1 file · all bytes</option><option value="2" ${bin.split === 2 ? 'selected' : ''}>2 files · even / odd</option><option value="4" ${bin.split === 4 ? 'selected' : ''}>4 files · every fourth byte</option></select></label><label>Output length <input id="bin-length" value="${(bin.outputLength ?? bin.bytes.length).toString(16).toUpperCase().padStart(6, '0')}"></label></div><div class="bin-stat-cards"><div><small>FILE</small><b>${escapeHtml(bin.sourceName || 'No file loaded')}</b></div><div><small>START</small><b>${fmtAddr(bin.base)}</b></div><div><small>END</small><b>${fmtAddr(bin.base + Math.max(0, bin.bytes.length - 1))}</b></div><div><small>BYTES</small><b>${bin.bytes.length.toLocaleString()}</b></div></div><div class="bin-view-tools"><label>Go to address <input id="bin-goto" value="${hex(bin.base + binOffset, 6)}"></label><button data-action="bin-goto">Go</button><button data-action="bin-back">${icon(upIcon)} Row</button><button data-action="bin-next">${icon(downIcon)} Row</button><button data-action="bin-fill">Fill range…</button><button data-action="bin-copy">Copy bytes</button><button data-action="bin-export-bin">Export binary</button><button data-action="bin-export-split">Export split files</button></div><div class="bin-memory">${renderBinMemory()}</div><textarea class="srec-text" id="bin-srecord" placeholder="S-record text is shown here or paste a record file to load it…">${escapeHtml(bin.text)}</textarea><input hidden id="bin-file-input" type="file" multiple accept=".s68,.s19,.s28,.s37,.srec,.bin,*/*">`;
}
function renderBinMemory() {
  if (!bin.bytes.length)
    return '<div class="empty-state compact"><h2>No data loaded</h2><p>Open an S-record or binary file to inspect its address range.</p></div>';
  const rows = [];
  binOffset = Math.max(0, Math.min(binOffset, Math.max(0, bin.bytes.length - 1))) & ~15;
  for (let off = binOffset; off < Math.min(bin.bytes.length, binOffset + 2048); off += 16) {
    const chunk = bin.bytes.slice(off, off + 16),
      ascii = [...chunk].map(b => (b >= 32 && b < 127 ? escapeHtml(String.fromCharCode(b)) : '.')).join('');
    rows.push(
      `<tr class="bin-memory-row"><td>${hex(bin.base + off, 6)}:</td><td>${Array.from(chunk, (b, i) => `<input class="bin-byte" data-offset="${off + i}" value="${hex(b, 2)}" maxlength="2">`).join('')}</td><td><code>${ascii}</code></td></tr>`,
    );
  }
  return (
    `<table class="table table-sm table-striped"><tbody>${rows.join('')}</tbody></table>` +
    (bin.bytes.length > 2048
      ? '<div class="tree-empty">Showing up to 2,048 bytes. Use Go or row buttons to browse the full data.</div>'
      : '')
  );
}
function applyPrefs() {
  applyConsoleFont();
  const editor = document.querySelector('#source-editor');
  if (editor) {
    editor.style.fontSize = `${prefs.fontSize}px`;
    editor.style.tabSize = prefs.tabSize;
  }
  document.body.dataset.theme = prefs.editorTheme;
}
function visibleDiagnostics() {
  return prefs.showWarnings === false ? diagnostics.filter(d => d.severity === 'error') : diagnostics;
}
function drawBuild() {
  const counter = document.querySelector('.dock-tabs button span');
  if (counter) counter.textContent = diagnostics.filter(d => d.severity === 'error').length;
  const dock = document.querySelector('.build-dock');
  if (dock) dock.classList.toggle('open', buildOpen && tab === 'editor');
  const problems = document.querySelector('.problems');
  if (problems) {
    problems.innerHTML = diagnosticsHtml(visibleDiagnostics());
    enhanceBootstrap(problems);
  }
}
let artifactType = 'listing';
function drawDockArtifact() {
  const el = document.querySelector('#build-artifact');
  if (!el) return;
  el.classList.toggle('hidden', artifactType === 'problems');
  el.textContent = artifactText(artifactType);
  el.parentElement.classList.toggle('problems-only', artifactType === 'problems');
  document
    .querySelectorAll('.dock-tabs button')
    .forEach(button =>
      button.classList.toggle(
        'selected',
        button.dataset.command?.slice(7).toLowerCase().replaceAll('-', '') === artifactType,
      ),
    );
}
function artifactText(kind) {
  if (kind === 'symbols')
    return (
      Object.values(machine.symbols())
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(s => `${hex(s.value, 8)}  ${s.kind.padEnd(14)} ${s.name}`)
        .join('\n') || 'No symbols'
    );
  if (kind === 'srecord')
    return binaryAssembly?.srec || 'Assemble the project to generate a standard Motorola S-record.';
  return binaryAssembly?.listing || 'Assemble source to create a listing.';
}
function applyConsoleFont() {
  const size = Math.max(consoleFontMin, Math.min(consoleFontMax, Number(prefs.consoleFontSize) || 11));
  prefs.consoleFontSize = size;
  $('#sim-console').style.fontSize = `${size}px`;
  $('[data-action="console-font-smaller"]').disabled = size === consoleFontMin;
  $('[data-action="console-font-larger"]').disabled = size === consoleFontMax;
}
function bindConsoleResize() {
  const handle = $('.console-resizer'),
    pane = $('#sim-console-pane');
  const view = handle.closest('.simulator-view');
  let drag;
  const resize = size => {
    consoleSize = Math.round(Math.max(consoleMin, Math.min(consoleMax, size)));
    pane.style.setProperty('--console-size', `${consoleSize}%`);
    handle.setAttribute('aria-valuenow', consoleSize);
  };
  handle.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, y: event.clientY, height: pane.offsetHeight };
  };
  handle.onpointermove = event => {
    if (drag?.id === event.pointerId) {
      resize(((drag.height + drag.y - event.clientY) / view.clientHeight) * 100);
    }
  };
  handle.onlostpointercapture = () => {
    drag = null;
  };
  handle.onkeydown = event => {
    const sizes = { ArrowUp: consoleSize + 3, ArrowDown: consoleSize - 3, Home: consoleMin, End: consoleMax };
    if (!Object.hasOwn(sizes, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    resize(sizes[event.key]);
  };
}
function bind() {
  bindConsoleResize();
  app.onclick = onClick;
  app.onchange = onChange;
  app.oninput = onInput;
  app.onkeydown = null;
  document.onkeydown = onKeyDown;
  app.onsubmit = e => {
    if (e.target.id === 'terminal-form') {
      e.preventDefault();
      sendTerminalInput();
    } else if (e.target.id === 'find-form') {
      e.preventDefault();
      applyFindForm();
    } else if (e.target.id === 'editor-settings') {
      e.preventDefault();
      applyEditorSettings();
    } else if (e.target.id === 'sim-settings') {
      e.preventDefault();
      applySimSettings();
    }
  };
  document.onclick = e => {
    if (!e.target.closest('.menu')) closeMenus();
  };
  const fileHandler = handler => async event => {
    try {
      await handler(event);
    } catch (error) {
      showToast(error.message || String(error));
      event.target.value = '';
    }
  };
  $('#file-input').onchange = fileHandler(loadSourceFiles);
  $('#project-input').onchange = fileHandler(loadProject);
  $('#data-input').onchange = fileHandler(loadDataFiles);
  $('#bin-file-input').onchange = fileHandler(loadBinFiles);
  const editor = $('#source-editor');
  if (editor) {
    editor.onscroll = syncGutter;
    if (editorCursorFile === activeFile)
      editor.setSelectionRange(
        Math.min(editorCursorOffset, editor.value.length),
        Math.min(editorCursorOffset, editor.value.length),
      );
    else {
      editorCursorFile = activeFile;
      editorCursorOffset = 0;
    }
  }
}
function onClick(e) {
  const fileDownload = e.target.closest('[data-download-file]');
  if (fileDownload) {
    const { downloadFile: name, category } = fileDownload.dataset;
    if (category === 'source') download(name, project.files[name], 'text/plain');
    else download(name, fromB64(project.binaries[name]));
    return;
  }
  const categoryDownload = e.target.closest('[data-download-category]');
  if (categoryDownload) {
    downloadCategory(categoryDownload.dataset.downloadCategory);
    return;
  }
  const cmd = e.target.closest('[data-command]');
  if (cmd) {
    if (cmd.tagName === 'A') e.preventDefault();
    closeMenus();
    command(cmd.dataset.command);
    return;
  }
  const mode = e.target.closest('[data-tab]');
  if (mode) {
    e.preventDefault();
    tab = mode.dataset.tab;
    persist();
    render();
    return;
  }
  const view = e.target.closest('[data-simview]');
  if (view) {
    e.preventDefault();
    simView = view.dataset.simview;
    render();
    return;
  }
  const bp = e.target.closest('[data-breakline]');
  if (bp) {
    const fileName = bp.dataset.file || activeFile;
    toggleBreakpoint(fileName, Number(bp.dataset.breakline));
    bp.classList.toggle('set');
    return;
  }
  const file = e.target.closest('[data-file]');
  if (file && !file.hasAttribute('data-breakline')) {
    if (project.files[file.dataset.file] === undefined) return;
    const switching = file.dataset.file !== activeFile;
    if (switching) flushCloudAutosaves();
    activeFile = file.dataset.file;
    const line = Number(file.dataset.line);
    if (Number.isInteger(line)) {
      editorCursorFile = activeFile;
      editorCursorOffset = project.files[activeFile].split('\n').slice(0, line).join('\n').length + (line ? 1 : 0);
      if (file.classList.contains('diagnostic')) tab = 'editor';
    }
    persist();
    renderApp();
    if (switching) showCloudIssue(activeFile);
    return;
  }
  const action = e.target.closest('[data-action]');
  if (action) doAction(action.dataset.action, e);
  const register = e.target.closest('[data-edit-register]');
  if (register) {
    const [kind, index] = register.dataset.editRegister.split(':');
    const values = machine.registers(),
      slot = kind === 'Data' ? Number(index) : 8 + Number(index),
      current = values[slot] ?? 0;
    const next = prompt(`Set ${kind === 'Data' ? 'D' : 'A'}${index} (hex, #decimal, or 0xhex)`, hex(current, 8));
    const value = next === null ? null : readNumber(next);
    if (value !== null) {
      machine.writeRegister(kind, Number(index), value);
      drawSimulator();
    }
  }
  const binfile = e.target.closest('[data-bin]');
  if (binfile) {
    const name = binfile.dataset.bin,
      data = project.binaries[name];
    if (data === undefined || !confirmDiscardBin()) return;
    tab = 'easybin';
    bin.dirty = false;
    bin.bytes = fromB64(data);
    bin.base = 0;
    bin.entry = 0;
    bin.sourceName = name;
    bin.outputLength = undefined;
    binOffset = 0;
    render();
  }
  const addr = e.target.closest('[data-goto]');
  if (addr) {
    memAddress = Number(addr.dataset.goto) & 0xffffff;
    render();
  }
  const irq = e.target.closest('[data-irq]');
  if (irq) {
    machine.cpu?.requestIrq(Number(irq.dataset.irq));
    return;
  }
  const sw = e.target.closest('[data-switch]');
  if (sw) {
    const n = Number(sw.dataset.switch);
    hardware.switches[n] ^= 1;
    syncHardwareInputs();
    render();
  }

  const remove = e.target.closest('[data-remove-breakpoint]');
  if (remove) {
    breakpoints.delete(remove.dataset.removeBreakpoint);
    persist();
    render();
  }
  if (e.target.matches('[data-action="close-dialog"]')) $('#dialog').close();
}
function onChange(e) {
  const t = e.target;
  if (t.id === 'auto-trace') {
    runMode = t.checked ? 'trace' : 'run';
    return;
  }
  if (t.id === 'memory-live') {
    memoryLive = t.checked;
    return;
  }
  if (t.id === 'memory-rows') {
    memoryRows = Number(t.value);
    render();
    return;
  }
  if (t.classList.contains('memory-byte')) {
    if (!/^[\da-f]{1,2}$/i.test(t.value)) {
      t.value = hex(machine.memory(Number(t.dataset.address), 1)[0], 2);
      showToast('Enter a hex byte from 00 to FF.');
      return;
    }
    const value = parseInt(t.value, 16);
    try {
      machine.writeMemory(Number(t.dataset.address), new Uint8Array([value & 255]));
      memoryModified.add(Number(t.dataset.address));
      t.value = hex(value, 2);
      drawSimulator();
      setStatus('Memory byte updated');
    } catch (err) {
      showToast(`Cannot edit this address: ${err.message || err}`);
      t.value = hex(machine.memory(Number(t.dataset.address), 1)[0], 2);
    }
    return;
  }
  if (t.classList.contains('bin-byte')) {
    binPendingByte = false;
    const value = parseInt(t.value, 16);
    if (/^[\da-f]{1,2}$/i.test(t.value)) {
      bin.bytes[Number(t.dataset.offset)] = value & 255;
      bin.dirty = true;
      t.value = hex(value, 2);
      const row = t.closest('.bin-memory-row');
      row.querySelector('code').textContent = [
        ...bin.bytes.slice(Number(t.dataset.offset) & ~15, (Number(t.dataset.offset) & ~15) + 16),
      ]
        .map(b => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.'))
        .join('');
    } else {
      t.value = hex(bin.bytes[Number(t.dataset.offset)], 2);
      showToast('Enter a hex byte from 00 to FF.');
    }
    return;
  }
  if (t.id === 'bin-end') {
    const end = readNumber(t.value);
    if (end === null) {
      t.value = hex(bin.base + Math.max(0, (bin.outputLength ?? bin.bytes.length) - 1), 6);
      return;
    }
    bin.outputLength = Math.max(0, end - bin.base + 1);
    $('#bin-length').value = hex(bin.outputLength, 6);
    return;
  }
  if (t.id === 'bin-base') {
    bin.base = readNumber(t.value) ?? bin.base;
    render();
    return;
  }
  if (t.id === 'bin-entry') {
    const entry = readNumber(t.value);
    if (entry === null) t.value = hex(bin.entry, 6);
    else bin.entry = entry;
    return;
  }
  if (t.id === 'bin-format') {
    bin.format = t.value;
    return;
  }
  if (t.id === 'bin-split') {
    bin.split = Number(t.value);
    return;
  }
  if (t.id === 'bin-length') {
    const length = readNumber(t.value, 0x1000000);
    if (length === null) {
      t.value = hex(bin.outputLength ?? bin.bytes.length, 6);
      return;
    }
    bin.outputLength = length;
    $('#bin-end').value = hex(bin.base + length - 1, 6);
    return;
  }
  if (t.id === 'show-warnings') {
    prefs.showWarnings = t.checked;
    persist();
    drawBuild();
    return;
  }
}
// Breakpoint keys are "FILE:line" with a 0-based line; file names may contain colons.
function parseBreakpoint(key) {
  if (typeof key !== 'string') return null;
  const split = key.lastIndexOf(':'),
    digits = key.slice(split + 1);
  if (split < 0 || !/^(0|[1-9]\d*)$/.test(digits)) return null;
  const line = Number(digits);
  return Number.isSafeInteger(line) ? { file: key.slice(0, split), line } : null;
}
function clearFileBreakpoints(file) {
  for (const key of [...breakpoints]) if (parseBreakpoint(key)?.file === file) breakpoints.delete(key);
}
// Replacing a file's text wholesale makes its old line breakpoints meaningless.
function replaceSource(name, content) {
  if (project.files[name] !== content) clearFileBreakpoints(name);
  project.files[name] = content;
  replaceDocument(name);
}
function moveBreakpoints(file, before, after) {
  const old = before.split('\n'),
    now = after.split('\n');
  let head = 0,
    tail = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head++;
  while (
    tail < old.length - head &&
    tail < now.length - head &&
    old[old.length - 1 - tail] === now[now.length - 1 - tail]
  )
    tail++;
  const moved = [];
  for (const key of [...breakpoints]) {
    const bp = parseBreakpoint(key);
    if (bp?.file !== file) continue;
    breakpoints.delete(key);
    const { line } = bp;
    if (line >= old.length) continue; // already stale: drop it rather than shift it further
    if (line >= old.length - tail) moved.push(line + now.length - old.length);
    else if (line < now.length - tail) moved.push(line);
  }
  for (const line of moved) if (line >= 0 && line < now.length) breakpoints.add(`${file}:${line}`);
}
function syncGutter() {
  const editor = $('#source-editor'),
    gutter = $('#source-gutter');
  if (editor && gutter) gutter.scrollTop = editor.scrollTop;
}
function onInput(e) {
  const t = e.target;
  if (t.id === 'source-editor') {
    editorCursorFile = activeFile;
    editorCursorOffset = t.selectionStart;
    moveBreakpoints(activeFile, project.files[activeFile] ?? '', t.value);
    project.files[activeFile] = t.value;
    invalidateAssembly();
    unsavedFiles.add(activeFile);
    const lines = t.value.split('\n');
    $('#source-gutter').innerHTML = lines
      .map(
        (_, i) =>
          `<div class="line-gutter"><button class="breakpoint-dot ${breakpoints.has(`${activeFile}:${i}`) ? 'set' : ''}" data-breakline="${i}" aria-label="Toggle breakpoint at line ${i + 1}"></button><span>${i + 1}</span></div>`,
      )
      .join('');
    syncGutter();
    $('#cursor-position').textContent =
      `Ln ${t.value.slice(0, t.selectionStart).split('\n').length}, Col ${t.selectionStart - t.value.lastIndexOf('\n', t.selectionStart - 1)}`;
    if (prefs.autosave) {
      persistSoon();
      const name = activeFile,
        files = project.files,
        content = t.value,
        doc = documentId(name);
      // A debounced edit belongs to this document, even if another project uses the same filename.
      const stillCurrent = () => project.files === files && files[name] === content && documentId(name) === doc;
      scheduleCloudAutosave(
        name,
        doc,
        () => (prefs.autosave && stillCurrent() ? content : undefined),
        (result, error) => {
          if (documentId(name) !== doc) return;
          const message = cloudAutosaveMessage(name, result, error);
          // Remembered so a failure reported after switching away shows on switching back.
          if (result === 'saved') cloudIssues.delete(name);
          else if (message) cloudIssues.set(name, { doc, result, error });
          if (activeFile !== name || (result === 'saved' && !stillCurrent())) return;
          if (message) setStatus(message);
        },
      );
    }
    const active = document.querySelector('.active-file');
    if (active) active.innerHTML = `<span class="fileglyph">X</span> ${escapeHtml(activeFile)} <i>●</i>`;
    return;
  }
  if (t.id === 'bin-srecord') {
    bin.text = t.value;
    binDraft = t.value.trim() !== '';
  }
  if (t.classList.contains('bin-byte')) binPendingByte = true;
}
function onKeyDown(e) {
  if (e.key === 'Enter' && e.target.id === 'memory-address-input') {
    e.preventDefault();
    doAction('mem-go');
    return;
  }
  if (e.key === 'Enter' && e.target.id === 'bin-goto') {
    e.preventDefault();
    doAction('bin-goto');
    return;
  }
  if (e.key === 'Escape') document.body.classList.remove('output-expanded');
  if (!simulatorShortcuts && tab === 'simulator') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (!e.repeat) command('Save');
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    command('Open files…');
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    command('Find…');
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
    e.preventDefault();
    command('Replace…');
  } else if (e.key === 'F9') {
    e.preventDefault();
    assemble();
  } else if (e.key === 'F5') {
    e.preventDefault();
    runProgram();
  } else if (e.key === 'F10') {
    e.preventDefault();
    stepOver();
  } else if (e.key === 'F11') {
    e.preventDefault();
    stepInto();
  } else if (e.target.id === 'source-editor' && e.key === 'Tab') {
    e.preventDefault();
    document.execCommand('insertText', false, ' '.repeat(prefs.tabSize));
  }
}
function closeMenus() {
  document.querySelectorAll('.menu-toggle.show').forEach(toggle => Dropdown.getInstance(toggle)?.hide());
}
function command(name) {
  switch (name) {
    case 'New source':
      newSource();
      break;
    case 'Open files…':
      $('#file-input').click();
      break;
    case 'Open project…':
      $('#project-input').click();
      break;
    case 'Save':
      saveCurrent();
      break;
    case 'Save as…':
      saveAs();
      break;
    case 'Download source':
      download(activeFile, project.files[activeFile] ?? '', 'text/plain');
      break;
    case 'Export project…':
      downloadProject();
      break;
    case 'Print source':
      window.print();
      break;
    case 'Close file':
      closeFile();
      break;
    case 'Undo':
      $('#source-editor')?.focus();
      document.execCommand('undo');
      break;
    case 'Redo':
      $('#source-editor')?.focus();
      document.execCommand('redo');
      break;
    case 'Find…':
      showFind(false);
      break;
    case 'Find next':
      findNext();
      break;
    case 'Replace…':
      showFind(true);
      break;
    case 'Comment selection':
      commentSelection(true);
      break;
    case 'Uncomment selection':
      commentSelection(false);
      break;
    case 'Select all':
      $('#source-editor')?.select();
      break;
    case 'Assemble':
      assemble();
      tab = 'editor';
      render();
      break;
    case 'Assemble current source':
      assemble({ preserveSimView: true });
      break;
    case 'Run program':
      runProgram();
      tab = 'simulator';
      render();
      break;
    case 'New source':
      newSource();
      break;
    case 'Add include file…':
      $('#file-input').click();
      break;
    case 'Add binary data…':
      $('#data-input').click();
      break;
    case 'Memory':
      showSimView('memory');
      break;
    case 'Stack':
      showSimView('stack');
      break;
    case 'Breakpoints':
      showSimView('breakpoints');
      break;
    case 'Hardware':
      showSimView('hardware');
      break;
    case 'Output window':
      showSimView('output');
      break;
    case 'Trace log':
      showSimView('trace');
      break;
    case 'Symbol table':
      showSimView('symbols');
      break;
    case 'Listing':
      showSimView('source');
      break;
    case 'Assembler options…':
      showAssemblerOptions();
      break;
    case 'Editor options…':
      showEditorOptions();
      break;
    case 'Simulator options…':
      showSimulatorOptions();
      break;
    case 'Enable exceptions':
      prefs.exceptionVectors = !prefs.exceptionVectors;
      invalidateAssembly();
      persist();
      render();
      showToast(`Exceptions ${prefs.exceptionVectors ? 'enabled' : 'disabled'}. Reassemble to apply.`);
      break;
    case '68020 assembly':
      prefs.bitFields = !prefs.bitFields;
      invalidateAssembly();
      persist();
      render();
      showToast(`68020 assembly ${prefs.bitFields ? 'enabled' : 'disabled'}`);
      break;
    case '10 million instruction limit':
      prefs.instructionLimit = !prefs.instructionLimit;
      persist();
      render();
      break;
    case 'Debugger demo':
      startDebuggerDemo();
      break;
    case 'Quick reference':
      showHelp('quick');
      break;
    case 'Instruction set':
      showHelp('instructions');
      break;
    case 'About easier68k':
      showHelp('about');
      break;
    default:
      if (name.startsWith('Toggle ')) {
        artifactType = name.slice(7).toLowerCase().replaceAll('-', '');
        buildOpen = true;
        drawDockArtifact();
        drawBuild();
      }
  }
}
function doAction(action, e) {
  switch (action) {
    case 'console-font-smaller':
    case 'console-font-larger':
      prefs.consoleFontSize += action === 'console-font-larger' ? 1 : -1;
      applyConsoleFont();
      persist();
      break;
    case 'copy-program':
      copyText(project.files[activeFile] ?? '', 'Program copied.');
      break;
    case 'paste-cursor':
      pasteAtCursor();
      break;
    case 'toggle-sidebar':
      prefs.sidebarVisible = !prefs.sidebarVisible;
      persist();
      render();
      break;
    case 'download-artifact':
      if (artifactType === 'srecord' && binaryAssembly)
        download(`${activeFile.replace(/\.X68$/i, '')}.S68`, binaryAssembly.srec, 'text/plain');
      else if (artifactType === 'listing')
        download(`${activeFile.replace(/\.X68$/i, '')}.L68`, artifactText('listing'), 'text/plain');
      else download(`${activeFile.replace(/\.X68$/i, '')}.SYM`, artifactText('symbols'), 'text/plain');
      break;
    case 'toggle-build':
      buildOpen = !buildOpen;
      drawBuild();
      break;
    case 'run':
      running ? pauseProgram() : runProgram();
      break;
    case 'run-to':
      runToCursor();
      break;
    case 'step-over':
      stepOver();
      break;
    case 'step-into':
      stepInto();
      break;
    case 'undo':
      undoStep();
      break;
    case 'reload':
      restartProgram();
      break;
    case 'clear-console':
      consoleText = '';
      textCursor = [0, 0];
      drawSimulator();
      break;
    case 'download-log':
      download('sim68k.log', consoleText, 'text/plain');
      break;
    case 'clear-trace':
      traceEntries = [];
      traceLength = 0;
      render();
      break;
    case 'clear-graphics':
      graphics.clear();
      render();
      break;
    case 'mem-go': {
      const address = readNumber($('#memory-address-input').value);
      if (address !== null) {
        memAddress = address & 0xffffff;
        render();
      }
      break;
    }
    case 'mem-back':
      memAddress = Math.max(0, memAddress - 16);
      render();
      break;
    case 'mem-forward':
      memAddress = Math.min(0xfffff0, memAddress + 16);
      render();
      break;
    case 'mem-pageback':
      memAddress = Math.max(0, memAddress - memoryRows * 16);
      render();
      break;
    case 'mem-pageforward':
      memAddress = Math.min(0xfffff0, memAddress + memoryRows * 16);
      render();
      break;
    case 'mem-fill':
      fillMemory();
      break;
    case 'mem-copy':
      copyMemory();
      break;
    case 'mem-save':
      saveMemory();
      break;
    case 'stack-up':
      stackOffset -= 24;
      render();
      break;
    case 'stack-down':
      stackOffset += 24;
      render();
      break;
    case 'stack-home':
      stackOffset = 0;
      render();
      break;
    case 'clear-breakpoints':
      breakpoints.clear();
      persist();
      render();
      break;
    case 'reset-hardware':
      if (machine.status() === Status.Interrupt) return;
      hardware = {
        switches: Array(8).fill(0),
        buttons: Array(8).fill(0),
        leds: Array(8).fill(0),
        ledMask: 0,
        seven: Array(8).fill(0),
        sevenValue: 0,
      };
      syncHardwareInputs();
      if (machine.cpu) machine.writeMemory(0xe00000, new Uint8Array(17));
      machine.syncHardwareOutputs();
      syncHardwareView();
      render();
      break;
    case 'set-leds': {
      const mask = readNumber($('#led-mask').value, 0xff);
      if (mask !== null) setLedMask(mask);
      break;
    }
    case 'set-seven': {
      const mask = readNumber($('#seven-value').value, 0xffff);
      if (mask !== null) setSeven(mask);
      break;
    }
    case 'copy-symbols':
      copyText(artifactText('symbols'), 'Symbol table copied');
      break;
    case 'bin-new':
      newBinary();
      break;
    case 'bin-open':
      $('#bin-file-input').click();
      break;
    case 'bin-load-srec':
      loadSrecText();
      break;
    case 'bin-save-srec':
      saveSrec();
      break;
    case 'bin-goto': {
      const address = readNumber($('#bin-goto').value);
      if (address !== null) {
        binOffset = Math.max(0, address - bin.base) & ~15;
        render();
      }
      break;
    }
    case 'bin-back':
      binOffset = Math.max(0, binOffset - 16);
      render();
      break;
    case 'bin-next':
      binOffset = Math.min(Math.max(0, bin.bytes.length - 1) & ~15, binOffset + 16);
      render();
      break;
    case 'bin-fill':
      fillBinRange();
      break;
    case 'bin-copy':
      copyBin();
      break;
    case 'bin-export-bin':
      exportBin();
      break;
    case 'bin-export-split':
      exportSplit();
      break;
    case 'close-dialog':
      $('#dialog').close();
      break;
    case 'close-demo':
      demoActive = false;
      drawDemoCoach();
      break;
  }
}
function toggleBreakpoint(file, line) {
  const key = `${file}:${line}`;
  breakpoints.has(key) ? breakpoints.delete(key) : breakpoints.add(key);
  persist();
  const count = document.querySelector('.sim-tabs [data-simview="breakpoints"] span');
  if (count) count.textContent = breakpoints.size;
}
function showSimView(view) {
  tab = 'simulator';
  simView = view;
  render();
}
function confirmReplace(name, content) {
  const current = Object.hasOwn(project.files, name)
    ? project.files[name]
    : Object.hasOwn(project.binaries, name)
      ? project.binaries[name]
      : undefined;
  return (
    current === undefined || current === content || current === '' || confirm(`Replace the existing file ${name}?`)
  );
}
function confirmDiscardBin() {
  return !bin.dirty || confirm('Discard unexported EASyBIN edits?');
}
function newSource() {
  const name = prompt('Source filename', 'UNTITLED.X68');
  if (!name) return;
  let filename = name.toUpperCase().endsWith('.X68') ? name : `${name}.X68`;
  if (!confirmReplace(filename)) return;
  invalidateAssembly();
  clearFileBreakpoints(filename);
  project.files[filename] = '';
  replaceDocument(filename);
  activeFile = filename;
  persist();
  render();
  $('#source-editor').focus();
}
function closeFile() {
  const names = Object.keys(project.files);
  if (
    project.files[activeFile] &&
    !confirm(names.length < 2 ? `Erase the contents of ${activeFile}?` : `Delete ${activeFile} from the project?`)
  )
    return;
  invalidateAssembly();
  clearFileBreakpoints(activeFile);
  replaceDocument(activeFile);
  if (names.length < 2) {
    project.files[activeFile] = '';
  } else {
    delete project.files[activeFile];
    activeFile = Object.keys(project.files)[0];
  }
  persist();
  render();
}
async function saveCurrent() {
  // Capture each Save before the cloud write queue yields to further edits or navigation.
  const local = persist(true);
  const name = activeFile,
    content = project.files[name] ?? '',
    doc = documentId(name);
  const localNote = local ? '' : ` ${storeConflict ? conflictMessage : 'Not saved in this browser.'}`;
  if (getSessionId() && /\.(?:x68|asm)$/i.test(name)) {
    try {
      if (!(await saveCloudSource({ name, content, doc }))) {
        if (activeFile === name)
          setStatus(
            `Kept your account copy of ${name}. ${local ? 'Your edits are saved in this browser.' : localNote.trim()}`,
          );
        return;
      }
      if (activeFile === name) setStatus(`Saved ${name} to your account${localNote ? '.' + localNote : ''}`);
    } catch (error) {
      setStatus(`${local ? 'Saved locally. ' : ''}Cloud save failed: ${error.message}${localNote}`);
      return;
    }
  } else {
    if (!local) return;
    setStatus(
      getSessionId()
        ? `Saved ${name} in this browser (only .X68 and .ASM files are saved to your account)`
        : `Saved ${name} in this browser`,
    );
  }
  if (activeFile === name && project.files[name] === content && documentId(name) === doc) {
    unsavedFiles.delete(name);
    $('.active-file i')?.remove();
    document.querySelectorAll('.tree-file[data-file]').forEach(file => {
      if (file.dataset.file === name) file.querySelector('i')?.remove();
    });
  }
}
function saveAs() {
  const name = prompt('Save source as', activeFile);
  if (!name) return;
  const filename = name.toUpperCase().endsWith('.X68') ? name : `${name}.X68`;
  const source = project.files[activeFile];
  if (filename === activeFile) {
    saveCurrent();
    return;
  }
  if (!confirmReplace(filename, source)) return;
  invalidateAssembly();
  replaceSource(filename, source);
  activeFile = filename;
  unsavedFiles.add(filename);
  render();
  saveCurrent();
}
function downloadProject() {
  const payload = {
    format: 'easy68k-project',
    version: 1,
    name: project.name,
    files: project.files,
    binaries: project.binaries,
  };
  download(
    `${project.name.replace(/[^\w.-]+/g, '_')}.easy68k.json`,
    JSON.stringify(payload, null, 2),
    'application/json',
  );
}
async function loadProject(e) {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const validMap = (value, predicate) =>
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.entries(value).every(([name, item]) => name.trim() && predicate(item));
    if (
      data?.format !== 'easy68k-project' ||
      !validMap(data.files, value => typeof value === 'string') ||
      !Object.keys(data.files).length ||
      (data.binaries !== undefined && !validMap(data.binaries, value => typeof value === 'string'))
    )
      throw new Error('Unrecognized or empty project file');
    for (const value of Object.values(data.binaries || {})) fromB64(value);
    if (!confirm('Replace the current project? Export it first if you want to keep it.')) {
      e.target.value = '';
      return;
    }
    invalidateAssembly();
    project.name = typeof data.name === 'string' && data.name ? data.name : f.name;
    project.files = data.files;
    project.binaries = data.binaries || {};
    activeFile = Object.keys(project.files)[0];
    resetDocuments();
    breakpoints.clear();
    persist();
    render();
    setStatus(`Opened ${project.name}`);
  } catch (err) {
    showToast(`Could not open project: ${err.message}`);
  }
  e.target.value = '';
}
async function loadSourceFiles(e) {
  invalidateAssembly();
  binOffset = 0;
  const files = [...e.target.files];
  for (const f of files) {
    const ext = f.name.split('.').pop().toLowerCase();
    if (['s68', 's19', 's28', 's37', 'srec'].includes(ext)) {
      const parsed = parseSRecord(await f.text());
      if (parsed.errors.length) {
        showToast(parsed.errors[0].message);
        continue;
      }
      if (!confirmDiscardBin()) continue;
      binDraft = false;
      bin = {
        ...bin,
        dirty: false,
        bytes: denseBytes(parsed.bytes),
        base: parsed.startAddress,
        entry: parsed.entryPoint,
        sourceName: f.name,
        outputLength: undefined,
        format:
          Math.max(parsed.endAddress, parsed.entryPoint) > 0xffffff
            ? 'S3'
            : Math.max(parsed.endAddress, parsed.entryPoint) > 0xffff
              ? 'S2'
              : 'S1',
        text: await f.text(),
      };
      tab = 'easybin';
      continue;
    }
    if (ext === 'bin') {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (!confirmReplace(f.name, toB64(bytes))) continue;
      project.binaries[f.name] = toB64(bytes);
      if (!confirmDiscardBin()) continue;
      bin = { ...bin, dirty: false, bytes, base: 0, entry: 0, sourceName: f.name, outputLength: undefined };
      tab = 'easybin';
      continue;
    }
    const content = await f.text();
    if (!confirmReplace(f.name, content)) continue;
    replaceSource(f.name, content);
    activeFile = f.name;
    tab = 'editor';
  }
  persist();
  render();
  setStatus(`Opened ${files.length} file${files.length === 1 ? '' : 's'}`);
  e.target.value = '';
}
async function loadDataFiles(e) {
  invalidateAssembly();
  for (const f of e.target.files) {
    const data = toB64(new Uint8Array(await f.arrayBuffer()));
    if (confirmReplace(f.name, data)) project.binaries[f.name] = data;
  }
  persist();
  render();
  setStatus(`Added ${e.target.files.length} project data file${e.target.files.length === 1 ? '' : 's'}`);
  e.target.value = '';
}
function b64ToBytes(s) {
  if (typeof s === 'string') {
    const binary = atob(s);
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  }
  if (Array.isArray(s)) return Uint8Array.from(s);
  return new Uint8Array();
}
function fromB64(s) {
  return b64ToBytes(s);
}
function toB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function invalidateAssembly() {
  buildVersion++;
  building = false;
  assembled = false;
  binaryAssembly = null;
  running = false;
  resumeAfterInput = false;
  pendingRead = false;
  executionVersion++;
  clearTimeout(runTimer);
  taskGeneration++;
  stopSounds();
  openHandles.clear();
  hostHistory.clear();
  machine.dispose();
  cleanupTemporaryBreakpoint();
  drawDemoCoach();
}
/** Assemble in a worker so a huge or looping program cannot freeze the page. */
function assembleInBrowser(request, timeout = 15000) {
  return new Promise(resolve => {
    let worker;
    try {
      worker = new Worker(new URL('./asm/worker.js', import.meta.url), { type: 'module' });
    } catch (error) {
      resolve({ ok: false, error: `Could not start the assembler: ${error.message || error}`, diagnostics: [] });
      return;
    }
    const done = result => {
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(
      () => done({ ok: false, error: 'Assembly took too long and was stopped.', diagnostics: [] }),
      timeout,
    );
    worker.onmessage = event => done(event.data);
    worker.onerror = event => {
      event.preventDefault?.();
      done({ ok: false, error: `Assembler failed: ${event.message || 'unknown error'}`, diagnostics: [] });
    };
    worker.postMessage(request);
  });
}
async function assemble({ preserveSimView = false } = {}) {
  if (!project.files[activeFile]) {
    showToast('Create or open a source file first.');
    return false;
  }
  invalidateAssembly();
  const version = buildVersion,
    entryFile = activeFile;
  const files = { ...project.files },
    binaries = { ...project.binaries };
  const settings = {
    historySize: prefs.historySize,
    bitFields: !!prefs.bitFields,
    exceptions: !!prefs.exceptionVectors,
  };
  building = true;
  diagnostics = [];
  traceEntries = [];
  traceLength = 0;
  executed = 0;
  runBudget = 0;
  buildOpen = true;
  setStatus('Assembling source…');
  drawBuild();
  drawDockArtifact();
  drawSimulator();
  try {
    const sourceBinaries = {};
    for (const [name, b64] of Object.entries(binaries)) sourceBinaries[name] = fromB64(b64);
    const result = await assembleInBrowser({
      entry: entryFile,
      files,
      binaries: sourceBinaries,
      bitFields: settings.bitFields,
    });
    if (version !== buildVersion) return false;
    diagnostics = result.diagnostics || [];
    if (!result.ok) {
      if (result.error || !diagnostics.some(d => d.severity === 'error'))
        diagnostics.push({
          severity: 'error',
          code: 'assembler',
          message: result.error || 'Assembly failed.',
          location: { file: entryFile, line: 0, column: 0 },
          related: [],
        });
      setStatus('Assembly failed');
      return false;
    }
    binaryAssembly = result;
    const loaded = machine.load(result, settings);
    simulationDiagnostics = [];
    assembled = !!loaded.program;
    if (!preserveSimView) simView = 'source';
    consoleText = `Assembled ${result.bytes} bytes of machine code. Entry ${fmtAddr(result.entry)}.\n`;
    if (assembled) {
      memAddress = machine.entry & ~15;
      resetRuntime();
    }
    setStatus(`Assembled ${result.bytes} bytes${assembled ? '' : ' · simulation unavailable'}`);
    return assembled;
  } catch (err) {
    if (version !== buildVersion) return false;
    diagnostics = [
      {
        severity: 'error',
        code: 'assembler_service',
        message: `Assembler failed: ${err.message || err}`,
        location: { file: entryFile, line: 0, column: 0 },
        related: [],
      },
    ];
    setStatus('Assembler failed');
    return false;
  } finally {
    if (version === buildVersion) {
      building = false;
      persist();
      drawBuild();
      drawDockArtifact();
      drawSimulator();
    }
  }
}

function render() {
  const editor = $('#source-editor');
  if (editor && editorCursorFile === activeFile) editorCursorOffset = editor.selectionStart;
  renderApp();
}
let baseline = null;
const flagNames = ['T', 'S', 'I', 'X', 'N', 'Z', 'V', 'C'];
function markBaseline() {
  baseline = machine.cpu ? { registers: [...machine.registers()], flags: machine.flags() } : null;
}
function drawSimulator() {
  drawDemoCoach();
  document.querySelectorAll('.sim-actions button').forEach(button => {
    button.disabled = !assembled || building || !machine.cpu;
  });
  const runButton = document.querySelector('.run-button');
  if (runButton && runButton.textContent.trim() !== (running ? 'Pause' : 'Run'))
    runButton.innerHTML = runButtonMarkup();
  const status = document.querySelector('#sim-status');
  if (status) {
    status.textContent = simStatusText();
    status.classList.toggle('running', running);
  }
  const pc = machine.cpu?.getPc() ?? 0;
  const p = document.querySelector('#sim-pc');
  if (p) p.textContent = machine.cpu ? fmtAddr(pc) : '—';
  const cp = document.querySelector('#cpu-pc');
  if (cp) cp.textContent = machine.cpu ? fmtAddr(pc) : '—';
  for (const [id, fn] of [
    ['#cpu-us', 'getUsp'],
    ['#cpu-ss', 'getSsp'],
  ]) {
    const e = document.querySelector(id);
    if (e) e.textContent = machine.cpu ? fmtAddr(machine.cpu[fn]()) : '—';
  }
  const count = document.querySelector('#executed');
  if (count) count.textContent = executed.toLocaleString();
  const cyc = document.querySelector('#cycles');
  if (cyc) cyc.textContent = machine.cycles().toLocaleString();
  const regs = document.querySelector('#cpu-registers');
  if (regs) {
    const values = machine.registers();
    regs.innerHTML = Array.from({ length: 16 }, (_, i) => {
      const name = i < 8 ? `D${i}` : `A${i - 8}`;
      const kind = i < 8 ? 'Data' : 'Address';
      const index = i < 8 ? i : i - 8;
      const value = values[i] ?? 0;
      return `<button class="register-cell${baseline && baseline.registers[i] !== values[i] ? ' changed' : ''}" ${!assembled || machine.status() === Status.Interrupt ? 'disabled' : ''} data-edit-register="${kind}:${index}" title="Click to edit ${name}"><span>${name}</span><b>${hex(value, 8)}</b><small>${value | 0}</small></button>`;
    }).join('');
  }
  const flags = document.querySelector('#cpu-flags');
  if (flags) {
    const f = machine.flags();
    flags.innerHTML = flagNames
      .map(
        k =>
          `<span class="cpu-flag ${f[k] ? 'set' : ''}${baseline && baseline.flags[k] !== f[k] ? ' changed' : ''}"><b>${k}</b><i>${typeof f[k] === 'boolean' ? (f[k] ? 1 : 0) : f[k]}</i></span>`,
      )
      .join('');
    const sr = document.querySelector('#sr-value');
    if (sr) sr.textContent = hex(machine.cpu?.getSr() ?? 0x2700, 4);
    const sup = document.querySelector('#supervisor-state');
    if (sup) sup.textContent = f.S ? 'YES' : 'NO';
  }
  const registers = document.querySelector('#cpu-registers');
  if (registers) enhanceBootstrap(registers);
  const content = document.querySelector('#sim-content');
  if (simView === 'hardware' && machine.cpu && content?.querySelector('.hardware-layout')) drawHardware();
  else if (content && !(simView === 'memory' && !memoryLive && running)) {
    content.innerHTML = simViewMarkup();
    enhanceBootstrap(content);
    if (simView === 'source' && tab === 'simulator')
      content.querySelector('.pc-line')?.scrollIntoView({ block: demoActive ? 'center' : 'nearest' });
  }
  const con = document.querySelector('#sim-console');
  if (con) {
    con.textContent = consoleText || 'Program output and simulator messages appear here.';
    con.scrollTop = con.scrollHeight;
  }
  const consolePane = document.querySelector('.sim-console'),
    form = document.querySelector('#terminal-form');
  if (pendingRead && !form)
    consolePane?.insertAdjacentHTML(
      'beforeend',
      '<form id="terminal-form"><input id="terminal-input" placeholder="Type a response and press Enter…" autocomplete="off"><button>Send input</button></form>',
    );
  else if (!pendingRead && form) form.remove();
  if (pendingRead) enhanceBootstrap(consolePane);
  const input = document.querySelector('#terminal-input');
  if (input && pendingRead) {
    input.placeholder = machine.cpu?.getInputSettings().prompt ? 'Type a response and press Enter…' : '';
    input.focus();
  }
  const canvas = document.querySelector('#graphics-canvas');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    ctx.drawImage(graphics.front, 0, 0, canvas.width, canvas.height);
  }
}
let demoActive = false,
  demoSpBefore = null,
  demoReturn = null;
/** Add DEBUGDEMO.X68 to the project, assemble it and run to its breakpoint with the real debugger. */
async function startDebuggerDemo() {
  // The demo only adds a file, but the open file's unsaved edits must not lose their only copy.
  if (unsavedFiles.has(activeFile) && activeFile !== DEBUG_DEMO_FILE && Object.hasOwn(project.files, activeFile)) {
    if (!confirm(`${activeFile} has unsaved edits. Save them in this browser and open the debugger demo?`))
      return false;
    if (!persist(true)) return false;
    // Kept in this browser; an account copy is still behind until the file is saved there.
    if (!cloudFiles.has(activeFile)) unsavedFiles.delete(activeFile);
  }
  if (!confirmReplace(DEBUG_DEMO_FILE, DEBUG_DEMO)) return false;
  invalidateAssembly();
  // An unchanged DEBUGDEMO.X68 stays the same document, keeping its breakpoints and account link.
  if (project.files[DEBUG_DEMO_FILE] !== DEBUG_DEMO) replaceSource(DEBUG_DEMO_FILE, DEBUG_DEMO);
  breakpoints.add(`${DEBUG_DEMO_FILE}:${DEBUG_DEMO_BREAK_LINE}`);
  activeFile = DEBUG_DEMO_FILE;
  tab = 'simulator';
  simView = 'source';
  demoActive = true;
  demoSpBefore = null;
  demoReturn = null;
  persist();
  render();
  if (!(await assemble({ preserveSimView: true }))) {
    tab = 'editor';
    render();
    return false;
  }
  await runProgram();
  return true;
}
function demoPhase() {
  if (!demoActive || !assembled || !machine.cpu || building) return null;
  if (machine.lastSource !== DEBUG_DEMO_FILE || project.files[DEBUG_DEMO_FILE] !== DEBUG_DEMO) {
    demoActive = false;
    return null;
  }
  if (running) return 'running';
  if (machine.status() !== Status.Running) return 'done';
  if (machine.stack().length) return 'inside';
  const call = machine
    .listing()
    .find(row => row.location.file === DEBUG_DEMO_FILE && row.location.line === DEBUG_DEMO_BREAK_LINE);
  if (!call) return null;
  const pc = machine.cpu.getPc();
  return pc === call.address ? 'break' : pc < call.address ? 'start' : 'returned';
}
// Every value shown here is read from the simulator as it stands.
function drawDemoCoach() {
  const view = document.querySelector('.simulator-view');
  if (!view) return;
  const phase = demoPhase();
  let coach = view.querySelector('.demo-coach');
  if (!phase) {
    coach?.remove();
    return;
  }
  if (!coach) {
    coach = document.createElement('section');
    coach.className = 'demo-coach';
    coach.setAttribute('aria-label', 'Debugger demo');
    coach.setAttribute('aria-live', 'polite');
    view.querySelector('.sim-workarea')?.before(coach);
  }
  const regs = machine.registers(),
    sp = regs[15] >>> 0,
    d0 = regs[0] | 0,
    d1 = regs[1] | 0,
    line = DEBUG_DEMO_BREAK_LINE + 1;
  if (phase === 'start' || phase === 'break') demoSpBefore = sp;
  const before = demoSpBefore ?? 0x1000000,
    frame = machine.stack().at(-1);
  const pushed = machine.memory(sp, 4),
    returnAddress = ((pushed[0] << 24) | (pushed[1] << 16) | (pushed[2] << 8) | pushed[3]) >>> 0;
  if (phase === 'inside') demoReturn = returnAddress;
  const button = (attr, label) => `<button ${attr}>${label}</button>`;
  const run = button('data-action="run"', 'Run <kbd>F5</kbd>'),
    trace = button('data-action="step-into" class="btn-primary"', 'Trace into <kbd>F11</kbd>');
  const viewToggle =
    simView === 'stack' ? button('data-simview="source"', 'Show source') : button('data-simview="stack"', 'Show stack');
  const steps = {
    start: [
      'Debugger demo',
      `Press Run and the program stops at the breakpoint on line ${line}, before <code>BSR</code> calls the subroutine.`,
      run,
    ],
    running: ['Debugger demo', 'Running to the breakpoint…', ''],
    break: [
      'Step 1 of 3 · Paused at a breakpoint',
      `The red dot on line ${line} stopped the program before <code>BSR ADDTWO</code> runs. D0 = <b>${d0}</b>, D1 = <b>${d1}</b>, and the stack pointer A7 = <b data-demo="sp">${fmtAddr(sp)}</b>. Click Trace into to follow the call.`,
      trace,
    ],
    inside: [
      `Step 2 of 3 · Inside ${escapeHtml(frame?.label_name ?? 'the subroutine')}`,
      `<code>BSR</code> pushed the return address <b data-demo="return">${fmtAddr(returnAddress)}</b> onto the stack. A7 moved from <b>${fmtAddr(before)}</b> to <b data-demo="sp">${fmtAddr(sp)}</b>: ${before - sp} bytes lower, because the stack grows down. ${/\bRTS\b/i.test(machine.next()?.source ?? '') ? `D0 is now <b>${d0}</b>. Trace into once more to run <code>RTS</code>.` : 'The registers panel highlights the changed A7. Trace into again to run <code>ADD.W</code>.'}`,
      trace + viewToggle,
    ],
    returned: [
      'Step 3 of 3 · Back from the subroutine',
      `<code>RTS</code> popped the return address <b>${fmtAddr(demoReturn ?? machine.cpu.getPc())}</b> into the PC, so A7 is back to <b data-demo="sp">${fmtAddr(sp)}</b>. D0 = <b>${d0}</b>. Run to finish, or Rewind to step back through the call.`,
      run + button('data-action="undo"', 'Rewind') + viewToggle,
    ],
    done: [
      'Debugger demo finished',
      `The program reached <code>SIMHALT</code> with D0 = <b>${d0}</b>. Reload to try the demo again.`,
      button('data-action="reload"', 'Reload'),
    ],
  };
  const [title, text, actions] = steps[phase];
  coach.dataset.phase = phase;
  // Rebuilding the buttons would drop keyboard focus; put it back on the same control.
  const focused = coach.contains(document.activeElement) ? document.activeElement.dataset.action : null;
  coach.innerHTML = `<div class="demo-coach-text"><b>${title}</b><p>${text}</p></div><div class="demo-coach-actions">${actions}${button('data-action="close-demo" aria-label="Close the debugger demo" title="Close the debugger demo"', icon(closeIcon))}</div>`;
  coach.querySelectorAll('[data-action]:not([data-action="close-demo"])').forEach(b => {
    b.disabled = building || !machine.cpu;
  });
  enhanceBootstrap(coach);
  if (focused)
    (
      coach.querySelector(`[data-action="${focused}"]:not(:disabled)`) ?? coach.querySelector('button:not(:disabled)')
    )?.focus();
}
// Runs one instruction. Returns the status directly, or a promise when a TRAP
// task has to wait for the host (input, delays, files), so the run loop only
// pays for an await when one is needed.
function cpuStep() {
  const cpu = machine.cpu;
  if (!cpu) return Status.Terminated;
  const inst = machine.next(),
    before = cpu.getPc();
  try {
    const status = machine.step();
    traceEntries.push({ pc: before, address: inst?.address ?? before, source: inst?.source ?? '(no source)' });
    executed++;
    if (traceLength < 3000) traceLength++;
    if (traceEntries.length > 4000) traceEntries.splice(0, traceEntries.length - 3000);
    if (status === Status.Interrupt && machine.pendingInterrupt()) return finishInterruptStep(cpu, before, status);
    return afterStep(status);
  } catch (err) {
    return stepFailed(cpu, before, taskGeneration, err);
  }
}
function afterStep(status) {
  if (status === Status.TerminatedWithException) {
    const reason = machine.termination();
    appendConsole(`\n${typeof reason?.value === 'string' ? reason.value : 'Execution halted'}\n`);
    running = false;
  } else if (status === Status.Terminated) {
    appendConsole('\nProgram terminated.\n');
    running = false;
  } else if (status === Status.Paused) {
    appendConsole('\nSIMHALT: program paused.\n');
    running = false;
  }
  syncHardwareView();
  return status;
}
function stepFailed(cpu, before, generation, err) {
  if (machine.cpu !== cpu || generation !== taskGeneration) return Status.Terminated;
  appendConsole(`\nRuntime error at ${fmtAddr(before)}: ${err.type || err.message || err}\n`);
  running = false;
  return Status.TerminatedWithException;
}
async function finishInterruptStep(cpu, before, status) {
  const generation = taskGeneration,
    interrupt = machine.pendingInterrupt();
  try {
    const id = cpu.getUndoHistory(1)[0]?.id;
    if (id !== undefined) {
      hostHistory.set(id, captureHostState());
      while (hostHistory.size > prefs.historySize) hostHistory.delete(hostHistory.keys().next().value);
    }
    if (!running || interrupt.type === 'Delay') drawSimulator();
    const answer = await handleInterrupt(interrupt);
    if (machine.cpu !== cpu || generation !== taskGeneration) return Status.Terminated;
    if (answer) {
      machine.answer(answer);
      status = machine.status();
      if (!running) drawSimulator();
    } else {
      resumeAfterInput = running;
      running = false;
    }
    return afterStep(status);
  } catch (err) {
    return stepFailed(cpu, before, generation, err);
  }
}
function breakAtCurrent() {
  if (!breakpoints.size && !tempBreakpoint) return false;
  const loc = machine.next()?.location;
  return !!loc && (breakpoints.has(`${loc.file}:${loc.line}`) || tempBreakpoint === `${loc.file}:${loc.line}`);
}
let pausedBreakpoint = null;
async function ensureProgram() {
  if (building) return false;
  return (assembled && !!machine.cpu) || (await assemble());
}
async function runProgram() {
  if (running) {
    pauseProgram();
    return;
  }
  if (!(await ensureProgram())) {
    tab = 'editor';
    render();
    return;
  }
  if (machine.status() === Status.Interrupt) {
    setStatus('Waiting for simulator input');
    return;
  }
  if (pausedBreakpoint === currentBreakpointKey() && breakAtCurrent()) skipBreakpointOnce = true;
  pausedBreakpoint = null;
  running = true;
  resumeAfterInput = false;
  runBudget = 0;
  markBaseline();
  runMode = $('#auto-trace')?.checked ? 'trace' : 'run';
  const version = ++executionVersion;
  drawSimulator();
  await runChunk(version);
}
async function runChunk(version) {
  if (!running || version !== executionVersion) return;
  if (runMode === 'trace' && !stepReturn) markBaseline();
  const tracing = runMode === 'trace' && !stepReturn;
  const limit = tracing ? 1 : Infinity,
    deadline = performance.now() + 12;
  for (
    let i = 0;
    i < limit && running && version === executionVersion && (i & 255 || i === 0 || performance.now() < deadline);
    i++
  ) {
    if (breakAtCurrent() && !skipBreakpointOnce) {
      const loc = machine.next().location;
      running = false;
      pausedBreakpoint = `${loc.file}:${loc.line}`;
      appendConsole(`\nBreakpoint at ${loc.file}:${loc.line + 1}\n`);
      break;
    }
    skipBreakpointOnce = false;
    let status = cpuStep();
    if (status instanceof Promise) status = await status;
    if (version !== executionVersion) return;
    runBudget++;
    if (status !== Status.Running || stepOverDone()) {
      running = false;
      break;
    }
    if ((prefs.instructionLimit || tempBreakpoint !== null) && runBudget >= 10_000_000) {
      running = false;
      appendConsole('\nExecution stopped at the 10,000,000-instruction safety limit.\n');
    }
  }
  if (!running) flushSave();
  if (!running && !resumeAfterInput) cleanupTemporaryBreakpoint();
  if (!running || tracing || performance.now() - lastDraw >= 50) {
    lastDraw = performance.now();
    drawSimulator();
  }
  if (running && version === executionVersion)
    runTimer = setTimeout(() => runChunk(version), tracing ? Number(prefs.traceDelay) || 140 : 0);
}
function currentBreakpointKey() {
  const loc = machine.next()?.location;
  return loc ? `${loc.file}:${loc.line}` : null;
}
let lastDraw = 0,
  skipBreakpointOnce = false,
  tempBreakpoint = null;
// Where a step over in progress ends: the return address, with the stack back to its level before the call.
let stepReturn = null;
function stepOverDone() {
  return (
    !!stepReturn &&
    (machine.stack().length < stepReturn.depth ||
      (machine.cpu.getPc() === stepReturn.pc && machine.cpu.getSp() >= stepReturn.sp))
  );
}
function cleanupTemporaryBreakpoint() {
  tempBreakpoint = null;
  stepReturn = null;
}

function pauseProgram() {
  running = false;
  resumeAfterInput = false;
  executionVersion++;
  clearTimeout(runTimer);
  cleanupTemporaryBreakpoint();
  flushSave();
  drawSimulator();
  setStatus('Execution paused');
}
async function stepInto() {
  if (!(await ensureProgram())) return;
  if (machine.status() === Status.Interrupt) {
    setStatus('Waiting for simulator input or task completion');
    return;
  }
  pauseProgram();
  pausedBreakpoint = null;
  skipBreakpointOnce = false;
  markBaseline();
  await cpuStep();
  drawSimulator();
}
async function stepOver() {
  if (!(await ensureProgram())) return;
  if (machine.status() === Status.Interrupt) {
    setStatus('Waiting for simulator input or task completion');
    return;
  }
  pauseProgram();
  pausedBreakpoint = null;
  markBaseline();
  const version = executionVersion,
    depth = machine.stack().length,
    sp = machine.cpu.getSp();
  const status = await cpuStep();
  if (version !== executionVersion) return;
  // Only a BSR or JSR adds a call frame. Run the subroutine like Run does, so it can be paused.
  const call = machine.stack().length > depth ? machine.stack().at(-1) : null;
  if (status !== Status.Running || !call) {
    drawSimulator();
    return;
  }
  stepReturn = { pc: call.source_address, sp, depth };
  running = true;
  resumeAfterInput = false;
  skipBreakpointOnce = false;
  runBudget = 1;
  await runChunk(++executionVersion);
}
async function runToCursor() {
  if (!(await ensureProgram())) return;
  if (machine.status() === Status.Interrupt) {
    setStatus('Waiting for simulator input or task completion');
    return;
  }
  pauseProgram();
  const ed = $('#source-editor'),
    source = ed?.value ?? project.files[activeFile] ?? '';
  const offset = ed && editorCursorFile === activeFile ? ed.selectionStart : editorCursorOffset;
  const line = source.slice(0, offset).split('\n').length - 1;
  if (!machine.listing().some(x => x.location.file === activeFile && x.location.line === line)) {
    showToast('Choose a line containing an instruction.');
    return;
  }
  markBaseline();
  tempBreakpoint = `${activeFile}:${line}`;
  pausedBreakpoint = null;
  skipBreakpointOnce = false;
  running = true;
  runMode = 'run';
  runBudget = 0;
  await runChunk(++executionVersion);
}
function undoStep() {
  if (!machine.cpu?.canUndo()) return;
  taskGeneration++;
  pendingRead = false;
  resumeAfterInput = false;
  pausedBreakpoint = null;
  pauseProgram();
  try {
    const step = machine.cpu.getUndoHistory(1)[0];
    markBaseline();
    machine.undo();
    if (step?.kind === 'instruction') {
      traceEntries.pop();
      if (traceLength > 0) traceLength--;
      executed--;
    }
    const host = hostHistory.get(step?.id);
    if (host) {
      restoreHostState(host);
      hostHistory.delete(step.id);
    }
    machine.syncHardwareOutputs();
    syncHardwareView();
    render();
    setStatus('Last step undone');
  } catch (err) {
    showToast(err.message || String(err));
  }
}
function resetRuntime() {
  baseline = null;
  hostHistory.clear();
  graphics.reset();
  graphicsState = { ...defaultGraphicsState };
  pendingRead = false;
  resumeAfterInput = false;
  runBudget = 0;
  pausedBreakpoint = null;
  keyboard.reset();
  textCursor = [0, consoleText.split('\n').length - 1];
  simulatorShortcuts = true;
  openHandles.clear();
  stopSounds();
  machine.syncHardwareInputs();
  machine.syncHardwareOutputs();
  syncHardwareView();
}
function restartProgram() {
  pauseProgram();
  if (!machine.program) {
    assemble();
    return;
  }
  taskGeneration++;
  machine.restart();
  traceEntries = [];
  traceLength = 0;
  executed = 0;
  consoleText = 'Program reloaded.\n';
  resetRuntime();
  drawSimulator();
  setStatus('Program reloaded');
}
function sendTerminalInput() {
  const input = $('#terminal-input')?.value ?? '',
    interrupt = machine.pendingInterrupt();
  if (!interrupt) return;
  try {
    machine.answer({ type: interrupt.type, value: interrupt.type === 'ReadChar' ? input[0] || '\r' : input });
    const settings = machine.cpu.getInputSettings();
    pendingRead = false;
    if (settings.echo) displayText(input);
    if (interrupt.type !== 'ReadChar' || settings.line_feed) displayText('\n');
    const resume = resumeAfterInput;
    resumeAfterInput = false;
    drawSimulator();
    setStatus('Input received');
    if (resume) runProgram();
  } catch (err) {
    appendConsole(`Input rejected: ${err.message || err}\n`);
    drawSimulator();
  }
}

function appendConsole(text) {
  consoleText += String(text);
  if (consoleText.length > 30000) consoleText = consoleText.slice(-30000);
}
function displayText(text) {
  const rows = consoleText.split('\n');
  for (const char of String(text)) {
    if (char === '\r') {
      textCursor[0] = 0;
      continue;
    }
    if (char === '\n') {
      textCursor[1]++;
      textCursor[0] = 0;
      continue;
    }
    if (char === '\b') {
      textCursor[0] = Math.max(0, textCursor[0] - 1);
      continue;
    }
    if (char === '\t') {
      textCursor[0] += 5 - (textCursor[0] % 5);
      continue;
    }
    if (char.charCodeAt(0) < 32) continue;
    const [col, row] = textCursor;
    while (rows.length <= row) rows.push('');
    const line = rows[row].padEnd(col, ' ');
    rows[row] = line.slice(0, col) + char + line.slice(col + 1);
    textCursor[0]++;
  }
  while (rows.length <= textCursor[1]) rows.push('');
  consoleText = rows.join('\n');
}

const openHandles = new Map();
function captureHostState() {
  return {
    consoleText,
    textCursor: [...textCursor],
    queue: [...keyboard.queue],
    handles: new Map([...openHandles].map(([id, file]) => [id, { ...file }])),
    files: { ...project.files },
    binaries: { ...project.binaries },
  };
}
function restoreHostState(state) {
  consoleText = state.consoleText;
  textCursor = [...state.textCursor];
  keyboard.queue = [...state.queue];
  openHandles.clear();
  for (const [id, file] of state.handles) openHandles.set(id, { ...file });
  for (const name of new Set([...Object.keys(project.files), ...Object.keys(state.files)]))
    if (project.files[name] !== state.files[name]) replaceDocument(name);
  project.files = { ...state.files };
  project.binaries = { ...state.binaries };
  persist();
}
function projectFileBytes(name) {
  if (Object.hasOwn(project.binaries, name)) return fromB64(project.binaries[name]);
  if (Object.hasOwn(project.files, name)) return new TextEncoder().encode(project.files[name]);
  return null;
}
// Simulated programs may read editor sources but never change them.
const isSourceFile = name => Object.hasOwn(project.files, name);
// TRAP file tasks change project data mid-run without a full render, so redraw just the file list.
function refreshFileTree() {
  const tree = document.querySelector('.file-tree');
  if (tree) tree.innerHTML = fileCategory('source') + fileCategory('data');
}
function putProjectFile(name, bytes) {
  const added = !Object.hasOwn(project.binaries, name);
  project.binaries[name] = toB64(bytes);
  if (running) persistSoon();
  else persist();
  if (added) refreshFileTree();
}
async function handleInterrupt(interrupt) {
  const type = interrupt.type;
  let result = { type };
  switch (type) {
    case 'DisplayStringWithCRLF':
      displayText(`${interrupt.value}\n`);
      return result;
    case 'DisplayStringWithoutCRLF':
      displayText(interrupt.value);
      return result;
    case 'DisplayNumber':
    case 'DisplayNumberInBase':
    case 'DisplayChar':
    case 'DisplaySignedNumberInField':
    case 'DisplayStringAndNumber':
      displayText(interrupt.value);
      return result;
    case 'ReadKeyboardString':
    case 'ReadNumber':
    case 'ReadChar':
    case 'DisplayStringAndReadNumber': {
      if (type === 'DisplayStringAndReadNumber') displayText(interrupt.value);
      const buffered = type === 'ReadChar' ? keyboard.readChar() : keyboard.readLine();
      if (buffered != null) {
        if (machine.cpu.getInputSettings().echo) displayText(buffered);
        if (type !== 'ReadChar') displayText('\n');
        return { type, value: buffered };
      }
      pendingRead = true;
      return null;
    }
    case 'Delay':
      await new Promise(resolve => setTimeout(resolve, Math.min(interrupt.value * 10, 0x7fffffff)));
      return result;
    case 'Terminate':
      return result;
    case 'GetTime':
      return { type, value: Math.floor((Date.now() % (24 * 60 * 60 * 1000)) / 10) };
    case 'CheckKeyboardInput':
      return { type, value: keyboard.queue.length > 0 };
    case 'GetKeyState':
      return { type, value: keyboard.state(interrupt.value) };
    case 'ReadMouse':
      return { type, value: { flags: lastMouse.buttons, x: lastMouse.x, y: lastMouse.y } };
    case 'SetPenColor':
      graphicsState.pen = colorCss(interrupt.value);
      return result;
    case 'SetFillColor':
      graphicsState.fillColor = interrupt.value;
      graphicsState.fill = colorCss(interrupt.value);
      return result;
    case 'SetPenWidth':
      graphicsState.width = Math.max(1, interrupt.value & 255);
      return result;
    case 'DrawPixel': {
      const [x, y] = interrupt.value;
      withCanvas(c => {
        c.fillStyle = graphicsState.pen;
        c.fillRect(x, y, 1, 1);
      }, true);
      return result;
    }
    case 'DrawLine': {
      const [x1, y1, x2, y2] = interrupt.value;
      withCanvas(c => {
        c.strokeStyle = graphicsState.pen;
        c.lineWidth = graphicsState.width;
        c.beginPath();
        c.moveTo(x1, y1);
        c.lineTo(x2, y2);
        c.stroke();
      });
      graphicsState.x = x2;
      graphicsState.y = y2;
      return result;
    }
    case 'MoveTo':
      [graphicsState.x, graphicsState.y] = interrupt.value;
      return result;
    case 'DrawLineTo': {
      const [x, y] = interrupt.value;
      withCanvas(c => {
        c.strokeStyle = graphicsState.pen;
        c.lineWidth = graphicsState.width;
        c.beginPath();
        c.moveTo(graphicsState.x, graphicsState.y);
        c.lineTo(x, y);
        c.stroke();
      });
      graphicsState.x = x;
      graphicsState.y = y;
      return result;
    }
    case 'DrawRectangle':
    case 'DrawEllipse':
    case 'DrawUnfilledRectangle':
    case 'DrawUnfilledEllipse': {
      const [x1, y1, x2, y2] = interrupt.value;
      const x = Math.min(x1, x2),
        y = Math.min(y1, y2),
        w = Math.abs(x2 - x1),
        h = Math.abs(y2 - y1),
        ellipse = type.includes('Ellipse'),
        fill = !type.includes('Unfilled');
      withCanvas(c => {
        c.beginPath();
        if (ellipse) c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        else c.rect(x, y, w, h);
        if (fill) {
          c.fillStyle = graphicsState.fill;
          c.fill();
        }
        c.strokeStyle = graphicsState.pen;
        c.lineWidth = graphicsState.width;
        c.stroke();
      });
      return result;
    }
    case 'DrawText': {
      const [x, y, text] = interrupt.value;
      withCanvas(c => {
        c.fillStyle = graphicsState.pen;
        c.font = '14px monospace';
        c.textBaseline = 'top';
        c.fillText(text.replace(/[\x00-\x1f]/g, ''), x, y);
      });
      return result;
    }
    case 'ClearScreen':
      consoleText = '';
      textCursor = [0, 0];
      graphics.clear();
      drawGraphics();
      return result;
    case 'GetPenPosition':
      return { type, value: [graphicsState.x, graphicsState.y] };
    case 'SetScreenSize':
      graphics.resize(...interrupt.value);
      return result;
    case 'GetScreenSize':
      return { type, value: [graphics.canvas.width, graphics.canvas.height] };
    case 'SetScreenMode':
      document.body.classList.toggle('output-expanded', interrupt.value === 2);
      return result;
    case 'GetPixelColor':
      return { type, value: graphics.pixel(...interrupt.value) };
    case 'SetTextCursorPosition':
      if (interrupt.value[0] < 256 && interrupt.value[1] < 129) textCursor = [...interrupt.value];
      return result;
    case 'GetTextCursorPosition':
      return { type, value: [...textCursor] };
    case 'FloodFill':
      graphics.floodFill(...interrupt.value, graphicsState.fillColor);
      drawGraphics();
      return result;
    case 'SetDrawingMode':
      graphics.setMode(interrupt.value);
      drawGraphics();
      return result;
    case 'SetSimulatorShortcuts':
      simulatorShortcuts = interrupt.value === 0;
      return result;
    case 'Repaint':
      graphics.present();
      drawGraphics();
      return result;
    case 'OpenFile': {
      const name = interrupt.value,
        bytes = projectFileBytes(name);
      if (!bytes) return { type, value: null };
      const handle = allocateHandle({ name, bytes, position: 0, readOnly: isSourceFile(name) });
      return { type, value: handle === null ? null : { handle, read_only: isSourceFile(name) } };
    }
    case 'NewFile': {
      const name = interrupt.value;
      if (isSourceFile(name)) return { type, value: null };
      const handle = allocateHandle({ name, bytes: new Uint8Array(), position: 0, readOnly: false });
      if (handle !== null) putProjectFile(name, new Uint8Array());
      return { type, value: handle };
    }
    case 'ReadFile': {
      const f = openHandles.get(interrupt.value.handle);
      if (!f) return { type, value: null };
      const data = f.bytes.slice(f.position, f.position + interrupt.value.count);
      f.position += data.length;
      return { type, value: data };
    }
    case 'WriteFile': {
      const f = openHandles.get(interrupt.value.handle);
      if (!f || f.readOnly) return { type, value: false };
      const { bytes } = interrupt.value,
        n = Math.max(0, f.position);
      const joined = new Uint8Array(Math.max(f.bytes.length, n + bytes.length));
      joined.set(f.bytes);
      joined.set(bytes, n);
      f.bytes = joined;
      f.position += bytes.length;
      putProjectFile(f.name, joined);
      return { type, value: true };
    }
    case 'PositionFile': {
      const f = openHandles.get(interrupt.value.handle);
      if (!f || interrupt.value.offset < 0) return { type, value: false };
      f.position = interrupt.value.offset;
      return { type, value: true };
    }
    case 'CloseFile': {
      const ok = openHandles.delete(interrupt.value);
      return { type, value: ok };
    }
    case 'CloseAllFiles':
      openHandles.clear();
      return { type, value: true };
    case 'DeleteFile': {
      const name = interrupt.value;
      const ok = !isSourceFile(name) && Object.hasOwn(project.binaries, name);
      if (ok) {
        delete project.binaries[name];
        refreshFileTree();
      }
      persist();
      return { type, value: ok };
    }
    case 'FileExists':
      return {
        type,
        value: isSourceFile(interrupt.value) ? 'ReadOnly' : projectFileBytes(interrupt.value) ? 'Writable' : 'Missing',
      };
    case 'FileDialog': {
      const path = prompt(`${interrupt.value.mode} file`, interrupt.value.path || '');
      return { type, value: path || null };
    }
    case 'PlaySound':
    case 'PlaySoundDirectX': {
      const data = projectFileBytes(interrupt.value);
      return { type, value: await playWave(data) };
    }
    case 'LoadSound':
    case 'LoadSoundDirectX': {
      const data = projectFileBytes(interrupt.value.path);
      if (data?.length) soundBank.set(interrupt.value.index, data);
      return type === 'LoadSound' ? { type } : { type, value: !!data?.length };
    }
    case 'PlayLoadedSound':
    case 'PlayLoadedSoundDirectX':
      return { type, value: await playWave(soundBank.get(interrupt.value), interrupt.value) };
    case 'ControlSound':
    case 'ControlSoundDirectX': {
      const { index, control } = interrupt.value;
      if (control === 3) {
        stopSounds();
        return { type, value: true };
      }
      if (control === 2) {
        stopSounds(index);
        return { type, value: true };
      }
      if (control === 0 || control === 1)
        return { type, value: await playWave(soundBank.get(index), index, control === 1) };
      return { type, value: false };
    }
    default:
      throw new Error(`Unsupported simulator task: ${type}`);
  }
}
function allocateHandle(file) {
  for (let handle = 0; handle < 8; handle++) {
    if (!openHandles.has(handle)) {
      openHandles.set(handle, file);
      return handle;
    }
  }
  return null;
}
const soundBank = new Map(),
  activeSounds = new Map();
let soundGeneration = 0;
function stopSounds(index) {
  if (index === undefined) soundGeneration++;
  for (const [key, sources] of activeSounds) {
    if (index !== undefined && index !== key) continue;
    for (const source of sources) {
      try {
        source.stop();
      } catch {}
    }
    activeSounds.delete(key);
  }
}
async function playWave(bytes, index = -1, loop = false) {
  const generation = soundGeneration;
  if (!bytes?.length || !window.AudioContext) return false;
  try {
    audioContext ??= new AudioContext();
    await audioContext.resume();
    const audio = await audioContext.decodeAudioData(bytes.slice().buffer),
      src = audioContext.createBufferSource();
    if (generation !== soundGeneration) return false;
    src.buffer = audio;
    src.loop = loop;
    src.connect(audioContext.destination);
    const sources = activeSounds.get(index) || new Set();
    sources.add(src);
    activeSounds.set(index, sources);
    src.onended = () => {
      sources.delete(src);
      if (!sources.size) activeSounds.delete(index);
    };
    src.start();
    return true;
  } catch {
    return false;
  }
}

function withCanvas(cb, pixel = false) {
  graphics.draw(cb, pixel);
  drawGraphics();
}
function drawGraphics() {
  const c = document.querySelector('#graphics-canvas');
  if (c) {
    c.width = graphics.canvas.width;
    c.height = graphics.canvas.height;
    c.getContext('2d').drawImage(graphics.front, 0, 0);
  }
}
let lastMouse = { x: 0, y: 0, buttons: 0 };
function updateMouse(e) {
  const canvas = document.querySelector('#graphics-canvas');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  lastMouse = {
    x: Math.floor(((e.clientX - rect.left) * canvas.width) / rect.width),
    y: Math.floor(((e.clientY - rect.top) * canvas.height) / rect.height),
    buttons:
      (e.buttons & 1) |
      ((e.buttons & 2) << 1) |
      ((e.buttons & 4) >> 1) |
      (e.shiftKey ? 8 : 0) |
      (e.ctrlKey ? 16 : 0) |
      (e.altKey ? 32 : 0),
  };
}
for (const event of ['pointermove', 'pointerdown', 'pointerup']) document.addEventListener(event, updateMouse);
document.addEventListener('keydown', e => {
  if (tab !== 'simulator' || e.target.closest('input,textarea,dialog')) return;
  keyboard.down(e);
});
document.addEventListener('keyup', e => {
  keyboard.up(e);
  if (e.key === ' ' || e.key === 'Enter') releaseButtons();
});
function pressButton(button) {
  hardware.buttons[Number(button.dataset.button)] = 1;
  button.classList.add('on');
  syncHardwareInputs();
}
function releaseButtons() {
  hardware.buttons.fill(0);
  syncHardwareInputs();
  document.querySelectorAll('[data-button]').forEach(button => button.classList.remove('on'));
}
document.addEventListener('pointerdown', e => {
  const button = e.target.closest('[data-button]');
  if (button) pressButton(button);
});
document.addEventListener('pointerup', releaseButtons);
document.addEventListener('pointercancel', releaseButtons);
document.addEventListener('keydown', e => {
  const button = e.target.closest('[data-button]');
  if (button && (e.key === ' ' || e.key === 'Enter')) {
    e.preventDefault();
    pressButton(button);
  }
});
window.addEventListener('blur', () => {
  keyboard.pressed.clear();
  lastMouse.buttons = 0;
  releaseButtons();
});
function showToast(message) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.append(el);
  }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(el.timer);
  el.timer = setTimeout(() => el.classList.remove('show'), 2800);
}
function askRange(addressLabel, countLabel, defaultAddress, defaultCount, fill = false) {
  const addressText = prompt(addressLabel, hex(defaultAddress, 6));
  if (addressText === null) return null;
  const countText = prompt(countLabel, String(defaultCount));
  if (countText === null) return null;
  if (!/^(?:\$|0x)?[\da-f]+$|^#\d+$/i.test(addressText.trim()) || !/^\d+$/.test(countText.trim())) {
    showToast('Enter a valid address and byte count.');
    return null;
  }
  const start = parseAddr(addressText),
    count = Number(countText);
  if (start === null || count < 1 || count > 0x1000000) {
    showToast('Choose a range between 1 byte and 16 MiB.');
    return null;
  }
  let value = 0;
  if (fill) {
    const text = prompt('Byte value (hex or #decimal)', '00');
    if (text === null) return null;
    if (!/^(?:\$|0x)?[\da-f]{1,2}$|^#\d+$/i.test(text.trim()) || (parseAddr(text) ?? 256) > 255) {
      showToast('Enter a hex byte from 00 to FF.');
      return null;
    }
    value = parseAddr(text);
  }
  return { start, count, value };
}
function fillMemory() {
  const range = askRange('First address to fill', 'Number of bytes', memAddress, 16, true);
  if (!range) return;
  const { start, count, value } = range;
  if (start + count > 0x1000000) {
    showToast('Memory ranges must fit in the 24-bit address space.');
    return;
  }
  try {
    machine.writeMemory(start, new Uint8Array(count).fill(value));
    for (let i = 0; i < count; i++) memoryModified.add(start + i);
    memAddress = start & ~15;
    drawSimulator();
    setStatus(`Filled ${count} bytes at ${fmtAddr(start)}`);
  } catch (err) {
    showToast(`Could not fill memory: ${err.message || err}`);
  }
}
async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(message);
  } catch {
    showToast('Clipboard access is unavailable in this browser.');
  }
}
async function pasteAtCursor() {
  const editor = $('#source-editor'),
    file = activeFile;
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    editor.focus();
    showToast('This browser blocked pasting. Press Ctrl+V (Cmd+V on a Mac).');
    return;
  }
  if (!text || !editor.isConnected || file !== activeFile) return;
  editor.focus();
  // insertText keeps the paste in the editor's undo history.
  document.execCommand('insertText', false, text.replace(/\r\n?/g, '\n'));
}
function copyMemory() {
  const length = Math.min(memoryRows * 16, 0x1000000 - memAddress),
    bytes = machine.memory(memAddress, length),
    text = Array.from(
      { length: Math.ceil(bytes.length / 16) },
      (_, r) =>
        `${hex(memAddress + r * 16, 6)}  ${[...bytes.slice(r * 16, r * 16 + 16)].map(x => hex(x, 2)).join(' ')}`,
    ).join('\n');
  return copyText(text, 'Memory range copied as hex.');
}
function saveMemory() {
  const range = askRange('First address to save', 'Number of bytes', memAddress, 256);
  if (!range) return;
  const { start, count } = range;
  if (start + count > 0x1000000) {
    showToast('Memory ranges must fit in the 24-bit address space.');
    return;
  }
  download(`memory-${hex(start, 6)}.bin`, machine.memory(start, count));
}

function showFind(replace) {
  showDialog(
    replace ? 'Find and replace' : 'Find in source',
    `<form id="find-form" class="dialog-form"><label>Find<input id="find-query" autofocus></label>${replace ? '<label>Replace with<input id="replace-query"></label><label class="check-label"><input type="checkbox" id="replace-all"> Replace all matches</label>' : ''}<div class="dialog-actions"><button type="button" data-action="close-dialog">Cancel</button><button type="submit" class="assemble-btn">${replace ? 'Replace' : 'Find next'}</button></div></form>`,
  );
  $('#find-query').focus();
}
let lastFind = '';
function findNext() {
  const editor = $('#source-editor');
  if (!editor) return;
  const query = lastFind || prompt('Find text');
  if (!query) return;
  lastFind = query;
  const text = editor.value,
    start = editor.selectionEnd,
    idx = text.indexOf(query, start);
  const i = idx >= 0 ? idx : text.indexOf(query, 0);
  if (i < 0) {
    showToast('Text not found');
    return;
  }
  editor.focus();
  editor.setSelectionRange(i, i + query.length);
}
function replaceInEditor(editor, start, end, text) {
  editor.focus();
  editor.setSelectionRange(start, end);
  if (text) document.execCommand('insertText', false, text);
  else if (start !== end) document.execCommand('delete');
}
function commentSelection(add) {
  const ed = $('#source-editor');
  if (!ed) return;
  ed.focus();
  const start = ed.selectionStart,
    end = ed.selectionEnd,
    src = ed.value,
    left = src.lastIndexOf('\n', start - 1) + 1,
    right = src.indexOf('\n', end);
  const stop = right < 0 ? src.length : right,
    selected = src.slice(left, stop).split('\n');
  const updated = selected
    .map(line =>
      add ? (line.startsWith('*') ? line : `* ${line}`) : line.startsWith('*') ? line.replace(/^\* ?/, '') : line,
    )
    .join('\n');
  replaceInEditor(ed, left, stop, updated);
  ed.setSelectionRange(left, left + updated.length);
}
function showDialog(title, body) {
  $('#dialog-title').textContent = title;
  $('#dialog-body').innerHTML = body;
  enhanceBootstrap($('#dialog-body'));
  $('#dialog').showModal();
}
function showAssemblerOptions() {
  showDialog(
    'Assembler options',
    `<div class="settings-form"><p>The assembler is a JavaScript port of the EASy68K 5.16 assembler, so it takes the same syntax, macros and structured statements and writes the same listing and S-record files.</p><label class="check-label"><input type="checkbox" checked disabled> Generate source listing</label><label class="check-label"><input type="checkbox" checked disabled> Generate S-record output</label><label class="check-label"><input type="checkbox" ${prefs.showWarnings === false ? '' : 'checked'} id="show-warnings"> Show warnings and suggestions</label><p class="setting-note">Include files and binary assets added to Project Data are available to INCLUDE and INCBIN directives. Use OPT directives (for example OPT MEX or OPT SEX) to expand macros or structured code in the listing.</p><div class="dialog-actions"><button data-action="close-dialog">Close</button></div></div>`,
  );
}
function showEditorOptions() {
  showDialog(
    'Editor options',
    `<form id="editor-settings" class="settings-form"><label>Font size <input type="number" min="10" max="24" id="pref-font" value="${prefs.fontSize}"></label><label>Tab width <select id="pref-tabs"><option ${prefs.tabSize === 2 ? 'selected' : ''}>2</option><option ${prefs.tabSize === 4 ? 'selected' : ''}>4</option><option ${prefs.tabSize === 8 ? 'selected' : ''}>8</option></select></label><label>Color theme <select id="pref-theme"><option value="dark" ${prefs.editorTheme === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${prefs.editorTheme === 'light' ? 'selected' : ''}>Light</option></select></label><label class="check-label"><input type="checkbox" id="pref-autosave" ${prefs.autosave ? 'checked' : ''}> Save project changes in this browser automatically</label><div class="dialog-actions"><button type="button" data-action="close-dialog">Cancel</button><button class="assemble-btn">Apply</button></div></form>`,
  );
}
function showSimulatorOptions() {
  showDialog(
    'Simulator options',
    `<form id="sim-settings" class="settings-form"><label>Auto trace delay <span><input type="range" min="20" max="800" step="20" id="pref-trace-delay" value="${prefs.traceDelay || 140}"> <output>${prefs.traceDelay || 140} ms</output></span></label><label>Instruction history <select id="pref-history">${[500, 2000, 10000].map(n => `<option value="${n}" ${prefs.historySize === n ? 'selected' : ''}>${n.toLocaleString()} steps</option>`).join('')}</select></label><label class="check-label"><input type="checkbox" id="pref-exceptions" ${prefs.exceptionVectors ? 'checked' : ''}> Enable exceptions (take exception vectors instead of halting, as Sim68K's option)</label><label class="check-label"><input type="checkbox" id="pref-bitfields" ${prefs.bitFields ? 'checked' : ''}> Assemble 68020 instructions for export (simulator supports 68000)</label><div class="dialog-actions"><button type="button" data-action="close-dialog">Cancel</button><button class="assemble-btn">Apply</button></div></form>`,
  );
  $('#pref-trace-delay')?.addEventListener(
    'input',
    e => (e.target.nextElementSibling.textContent = `${e.target.value} ms`),
  );
}
function applyFindForm() {
  const q = $('#find-query')?.value ?? '';
  if (!q) {
    showToast('Enter text to find.');
    return;
  }
  lastFind = q;
  const replace = $('#replace-query')?.value ?? '',
    replacing = !!$('#replace-query'),
    all = $('#replace-all')?.checked,
    ed = $('#source-editor');
  $('#dialog').close();
  if (!ed) return;
  ed.focus();
  if (replacing && all) {
    replaceInEditor(ed, 0, ed.value.length, ed.value.split(q).join(replace));
    setStatus('All matching text replaced');
    return;
  }
  let at = ed.value.indexOf(q, ed.selectionEnd);
  if (at < 0) at = ed.value.indexOf(q);
  if (at < 0) {
    showToast('Text not found');
    return;
  }
  if (replacing) {
    replaceInEditor(ed, at, at + q.length, replace);
    ed.setSelectionRange(at, at + replace.length);
  } else ed.setSelectionRange(at, at + q.length);
}
function applyEditorSettings() {
  flushSave();
  prefs.fontSize = Math.max(10, Math.min(24, Number($('#pref-font').value) || 13));
  prefs.tabSize = Number($('#pref-tabs').value) || 4;
  prefs.editorTheme = $('#pref-theme').value;
  prefs.autosave = $('#pref-autosave').checked;
  persist();
  $('#dialog').close();
  render();
}
function applySimSettings() {
  const oldBitFields = prefs.bitFields;
  const oldHistory = prefs.historySize;
  prefs.historySize = Number($('#pref-history').value) || 2000;
  prefs.traceDelay = Number($('#pref-trace-delay').value) || 140;
  const oldVectors = !!prefs.exceptionVectors;
  prefs.exceptionVectors = $('#pref-exceptions').checked;
  prefs.bitFields = $('#pref-bitfields').checked;
  persist();
  $('#dialog').close();
  if (oldBitFields !== prefs.bitFields || oldHistory !== prefs.historySize || oldVectors !== prefs.exceptionVectors) {
    invalidateAssembly();
    setStatus('Simulator settings changed. Reassemble to apply.');
  }
  drawSimulator();
}
function showHelp(topic = 'quick') {
  let body;
  if (topic === 'instructions')
    body = `<p>The assembler supports a broad Motorola 68000 instruction set: MOVE/MOVEA/MOVEM/MOVEP, arithmetic and compare operations, shifts and rotates, bit operations, BCD operations, all condition branches, DBcc/Scc, exceptions, and stack/control instructions. Enable 68020 assembly to export bit-field operations; the teaching simulator supports 68000 instructions.</p><p>Directives include ORG, EQU, SET, DC, DCB, DS, END, REG, FAIL, SIMHALT, SECTION, OFFSET, INCLUDE, INCBIN, OPT, LIST, NOLIST, and PAGE. Macro and conditional assembly directives are supported by the assembler.</p><p>Assembled programs can be saved as Motorola S-records, opened by Sim68K, and exported through EASyBIN.</p>`;
  else if (topic === 'about')
    body = `<p>easier68k brings the editor, assembler, simulator, and EASyBIN file utility into one browser workspace.</p><p>Original EASy68K authors: Tim Larson, Paul McKee, Charles Kelly, and Eric Nelson. This browser edition includes a JavaScript port of the EASy68K assembler and a 68000 simulator that runs the assembled machine code. <a href="https://github.com/ProfKelly/EASy68K" target="_blank" rel="noopener noreferrer">View the original EASy68K source on GitHub</a>.</p><p>Project files and settings are saved in this browser. Export a project JSON file to move it to another browser.</p>`;
  else
    body = `<h3>Editor</h3><p>Open and save .X68 files, keep multiple source and binary project files, use find/replace, comment selection, breakpoints, and print source. Ctrl+S saves, Ctrl+O opens, Ctrl+F finds, Ctrl+H replaces, and F9 assembles.</p><h3>Assembler</h3><p>Assemble the full source file and its includes. Review line-specific diagnostics and the listing. Save a standard Motorola S-record from the build output.</p><h3>Simulator</h3><p>Run, run to cursor, step over, trace into, pause, reload, and rewind. Click dots in the source gutter to set breakpoints. Open the Memory, Stack, Hardware, Output, Trace, and Symbol views from the simulator tabs.</p><h3>Memory</h3><p>Enter a 24-bit address, page by row or page, edit visible bytes, fill a range, copy a dump, or save a memory range as binary. Memory edits participate in the simulator's rewind history.</p><h3>EASyBIN</h3><p>Load S-records or binary files, edit bytes, adjust start/entry/end/length, select S1/S2/S3 output, split a binary into 1, 2, or 4 byte lanes, then export records or binary files.</p><h3>TRAP #15</h3><p>Text, keyboard input, graphics, basic file I/O, time, mouse state, and WAV playback are handled by the browser simulator.</p>`;
  showDialog(
    topic === 'about' ? 'About easier68k' : topic === 'instructions' ? '68000 instruction set' : 'easier68k Workbench',
    `${body}<div class="dialog-actions"><button data-action="close-dialog">Close</button></div>`,
  );
}
function newBinary() {
  if (!confirmDiscardBin()) return;
  binOffset = 0;
  binDraft = false;
  bin = { bytes: new Uint8Array(), base: 0, entry: 0, format: 'S1', sourceName: '', text: '', split: 1, dirty: false };
  tab = 'easybin';
  render();
}
async function loadBinFiles(e) {
  if (!confirmDiscardBin()) {
    e.target.value = '';
    return;
  }
  binDraft = false;
  for (const f of e.target.files) {
    const ext = f.name.split('.').pop().toLowerCase();
    if (ext === 'bin') {
      binOffset = 0;
      bin.outputLength = undefined;
      bin.bytes = new Uint8Array(await f.arrayBuffer());
      bin.base = parseAddr($('#bin-base')?.value) ?? 0;
      bin.entry = bin.base;
      bin.sourceName = f.name;
      bin.text = '';
      bin.dirty = false;
    } else {
      const text = await f.text(),
        parsed = parseSRecord(text);
      if (parsed.errors.length) {
        showToast(parsed.errors[0].message);
        continue;
      }
      const bytes = denseBytes(parsed.bytes);
      binOffset = 0;
      bin.outputLength = undefined;
      bin.bytes = bytes;
      bin.base = parsed.startAddress;
      bin.entry = parsed.entryPoint;
      bin.sourceName = f.name;
      bin.text = text;
      bin.format =
        Math.max(parsed.endAddress, parsed.entryPoint) > 0xffffff
          ? 'S3'
          : Math.max(parsed.endAddress, parsed.entryPoint) > 0xffff
            ? 'S2'
            : 'S1';
      bin.dirty = false;
    }
  }
  tab = 'easybin';
  render();
  e.target.value = '';
}
function loadSrecText() {
  const input = $('#bin-srecord');
  if (!input.value.trim()) {
    showToast('Paste S-record lines into the text area first.');
    input.focus();
    return;
  }
  if (!confirmDiscardBin()) return;
  const parsed = parseSRecord(input.value);
  if (parsed.errors.length) {
    showToast(`Line ${parsed.errors[0].line}: ${parsed.errors[0].message}`);
    return;
  }
  let bytes;
  try {
    bytes = denseBytes(parsed.bytes);
  } catch (error) {
    showToast(error.message);
    return;
  }
  binOffset = 0;
  bin.dirty = false;
  binDraft = false;
  bin.outputLength = undefined;
  bin.bytes = bytes;
  bin.base = parsed.startAddress;
  bin.entry = parsed.entryPoint;
  bin.text = input.value;
  bin.sourceName = 'Pasted S-record';
  bin.format =
    Math.max(parsed.endAddress, parsed.entryPoint) > 0xffffff
      ? 'S3'
      : Math.max(parsed.endAddress, parsed.entryPoint) > 0xffff
        ? 'S2'
        : 'S1';
  render();
}
// True when the export range covers every byte, so the export keeps all edits.
function exportCoversAll() {
  const base = parseAddr($('#bin-base')?.value ?? bin.base),
    end = parseAddr($('#bin-end')?.value ?? bin.base + bin.bytes.length - 1);
  return base <= bin.base && end >= bin.base + bin.bytes.length - 1;
}
function binaryOutput() {
  const base = parseAddr($('#bin-base')?.value ?? bin.base);
  const end = parseAddr($('#bin-end')?.value ?? bin.base + bin.bytes.length - 1);
  if (base === null || end === null) throw new Error('Enter valid source and end addresses.');
  return outputBytes(bin.bytes, bin.base, base, end);
}
function saveSrec() {
  if (!bin.bytes.length) {
    showToast('Load or create binary data first.');
    return;
  }
  try {
    const base = parseAddr($('#bin-base')?.value ?? bin.base),
      entry = parseAddr($('#bin-entry')?.value ?? bin.entry);
    if (entry === null) throw new Error('Enter a valid entry address.');
    const text = toSRecord(binaryOutput(), base, entry, bin.format);
    bin.text = text;
    $('#bin-srecord').value = text;
    binDraft = false;
    const ext = { S1: 's68', S2: 's28', S3: 's37' }[bin.format];
    download(`${basename(bin.sourceName || 'output')}.${ext}`, text, 'text/plain');
    if (exportCoversAll()) bin.dirty = false;
    showToast('S-record saved.');
  } catch (err) {
    showToast(err.message || String(err));
  }
}
function basename(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
}
function exportBin() {
  if (!bin.bytes.length) {
    showToast('No bytes to export.');
    return;
  }
  try {
    download(`${basename(bin.sourceName || 'output')}.bin`, binaryOutput());
    if (exportCoversAll()) bin.dirty = false;
  } catch (err) {
    showToast(err.message);
  }
}
function exportSplit() {
  if (!bin.bytes.length) {
    showToast('No bytes to export.');
    return;
  }
  try {
    splitBinary(binaryOutput(), bin.split).forEach((part, i) =>
      download(`${basename(bin.sourceName || 'output')}${bin.split > 1 ? `_${i}` : ''}.bin`, part),
    );
    if (exportCoversAll()) bin.dirty = false;
  } catch (err) {
    showToast(err.message);
  }
}

function copyBin() {
  const text = Array.from(
    { length: Math.ceil(bin.bytes.length / 16) },
    (_, r) =>
      `${hex(bin.base + r * 16, 6)}  ${[...bin.bytes.slice(r * 16, r * 16 + 16)].map(x => hex(x, 2)).join(' ')}`,
  ).join('\n');
  return copyText(text, 'Binary dump copied.');
}
function fillBinRange() {
  const range = askRange('First address', 'Length in bytes', bin.base, 16, true);
  if (!range) return;
  const { start: first, count: size, value } = range;
  const nextBase = Math.min(bin.base, first),
    end = Math.max(bin.base + bin.bytes.length, first + size);
  if (end > 0x100000000 || end - nextBase > 0x1000000) {
    showToast('Choose a binary range of at most 16 MiB within the 32-bit address space.');
    return;
  }
  const next = new Uint8Array(end - nextBase);
  next.set(bin.bytes, bin.base - nextBase);
  next.fill(value, first - nextBase, first - nextBase + size);
  bin.base = nextBase;
  bin.bytes = next;
  bin.dirty = true;
  render();
}
function drawBinMemory() {
  const el = document.querySelector('.bin-memory');
  if (el) {
    el.innerHTML = renderBinMemory();
    enhanceBootstrap(el);
  }
}
function syncHardwareInputs() {
  machine.hardware.switches = hardware.switches.reduce((mask, on, i) => mask | (on ? 1 << (7 - i) : 0), 0);
  machine.hardware.buttons = hardware.buttons.reduce((mask, on, i) => mask | (on ? 1 << (7 - i) : 0), 0);
  if (machine.cpu && machine.status() !== Status.Interrupt) machine.syncHardwareInputs();
}
function drawHardware() {
  const irqEnabled = assembled && machine.cpu.irqEnabled();
  document.querySelectorAll('[data-irq]').forEach(button => {
    button.disabled = !irqEnabled;
  });
  $('.irq-module .hardware-note').textContent = hardwareIrqHint(irqEnabled);
  $('[data-action="reset-hardware"]').disabled = machine.status() === Status.Interrupt;
  document
    .querySelectorAll('.led-module .led')
    .forEach((led, i) => led.classList.toggle('on', Boolean(hardware.leds[i])));
  document.querySelectorAll('.seven-seg b').forEach((digit, i) => {
    const value = hex(hardware.seven[i], 2);
    digit.textContent = value;
    digit.title = `Segment mask ${value}`;
  });
  for (const [id, value] of [
    ['#led-mask', hex(hardware.ledMask, 2)],
    ['#seven-value', hex(hardware.sevenValue, 4)],
  ]) {
    const field = $(id);
    if (field !== document.activeElement) field.value = value;
  }
}
function syncHardwareView() {
  const segs = machine.hardware.segments;
  if (
    hardware.ledMask === machine.hardware.leds &&
    hardware.seven?.length === 8 &&
    segs.every((v, i) => v === hardware.seven[i])
  )
    return;
  hardware.ledMask = machine.hardware.leds;
  hardware.leds = Array.from({ length: 8 }, (_, i) => !!(hardware.ledMask & (1 << (7 - i))));
  hardware.seven = [...machine.hardware.segments];
  hardware.sevenValue = (hardware.seven[0] << 8) | hardware.seven[1];
}
function setLedMask(value) {
  if (!machine.cpu || machine.status() === Status.Interrupt) return;
  machine.writeMemory(0xe00010, Uint8Array.of(value & 255));
  machine.syncHardwareOutputs();
  syncHardwareView();
  render();
}
function setSeven(value) {
  if (!machine.cpu || machine.status() === Status.Interrupt) return;
  machine.writeMemory(0xe00000, Uint8Array.of((value >>> 8) & 255, 0, value & 255));
  machine.syncHardwareOutputs();
  syncHardwareView();
  render();
}

const printSource = document.createElement('pre');
printSource.id = 'print-source';
document.body.append(printSource);
window.addEventListener('beforeprint', () => {
  printSource.textContent = project.files[activeFile] ?? '';
});
window.matchMedia('(max-width:760px)').addEventListener('change', event => {
  if (event.matches && prefs.sidebarVisible) {
    prefs.sidebarVisible = false;
    persist();
    render();
  }
});
setCloudLinkListener((name, doc, linked) => {
  // Linked means this document now matches the account copy: any earlier failure is over.
  if (linked && documentId(name) === doc) cloudIssues.delete(name);
  if (linked ? documentId(name) !== doc : !cloudFiles.has(name)) return;
  linked ? cloudFiles.add(name) : cloudFiles.delete(name);
  persist();
});
render();
if (new URLSearchParams(location.search).get('help') === 'quick') showHelp();
if (new URLSearchParams(location.search).get('demo') === 'debugger') {
  // Drop the parameter so reloading keeps the user's place instead of restarting the demo.
  const url = new URL(location.href);
  url.searchParams.delete('demo');
  history.replaceState(history.state, '', url);
  startDebuggerDemo();
}
initializeAccountControls(() => {
  const binaries = Object.fromEntries(Object.entries(project.binaries).filter(([name]) => /\.bin$/i.test(name)));
  const source = { name: activeFile, content: project.files[activeFile] ?? '', doc: documentId(activeFile), binaries };
  const binaryCount = Object.keys(binaries).length;
  showDialog(
    'Cloud source files',
    `
    <div data-cloud-panel>
    <p>Open or save a source file here to autosave its edits to your account while you stay signed in on this page. After a reload, Save it again to resume.</p>
    <label class="d-block mb-2">Search recent source files <input class="form-control" type="search"></label>
    <button type="button" data-cloud-save>Save ${escapeHtml(source.name)} to account</button>
    <label class="d-block mt-2"><input type="checkbox" data-cloud-binaries ${binaryCount ? '' : 'disabled'}>
      ${binaryCount ? `Replace cloud attachments with this project's ${binaryCount} .BIN file(s)` : 'Attach .BIN files (this project has none; existing cloud attachments are kept)'}
    </label>
    <small class="text-body-secondary">Up to 1 MiB per file, 5 MiB per source and 20 MiB per account. Reopening this source restores its attachments. Cloud autosave writes each file at most every 30 seconds from this tab, except that switching files or leaving the tab writes pending edits at once; Save always writes at once.</small>
    <p class="small text-body-secondary mt-2 mb-0" data-cloud-usage></p>
    <p class="mt-2" role="status">Loading cloud files…</p>
    <ul class="list-unstyled mb-0"></ul>
    </div>
  `,
  );
  const dialog = $('#dialog');
  openCloudFiles(
    dialog,
    source,
    ({ name, content, binaries = {} }, { earlier } = {}) => {
      if (!confirmReplace(name, content)) return false;
      for (const [filename, data] of Object.entries(binaries)) {
        if (!confirmReplace(filename, data)) return false;
      }
      invalidateAssembly();
      replaceSource(name, content);
      project.binaries = { ...project.binaries, ...binaries };
      activeFile = name;
      tab = 'editor';
      dialog.close();
      persist();
      render();
      setStatus(
        earlier === undefined
          ? `Opened ${name} from your account`
          : `Opened the version of ${name} saved ${new Date(earlier).toLocaleString()}. Save to make it your account copy.`,
      );
      return documentId(name);
    },
    saved => {
      // Like the toolbar Save: replace an older autosave status, only for this document,
      // and keep saying when this browser has not kept the edits.
      if (activeFile !== saved.name || documentId(saved.name) !== saved.doc) return;
      const local = localSaveNote();
      setStatus(`Saved ${saved.name} to your account${local ? '. ' + local : ''}`);
    },
  );
});
