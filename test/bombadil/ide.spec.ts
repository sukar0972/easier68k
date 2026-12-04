// Bombadil properties for the easier68k web IDE (/app/).
//
// Run with `npm run test:fuzz` (or `test/bombadil/run.sh 10m`). The script
// builds without a Clerk key so random clicks never reach a real auth instance.
import { always, eventually, next, now, type Formula } from "@antithesishq/bombadil";
import {
  type ActionTemplate,
  actions,
  extract,
  registerCustomAction,
  weighted,
} from "@antithesishq/bombadil/browser";
import { clicks, inputs, scroll } from "@antithesishq/bombadil/browser/defaults/actions";

// Built-in properties: uncaught exceptions, unhandled rejections, console errors, HTTP errors.
export * from "@antithesishq/bombadil/browser/defaults/properties";

// ---------------------------------------------------------------------------
// State extracted from the DOM after every action.
// ---------------------------------------------------------------------------

const text = (s: { document: Document }, sel: string) =>
  s.document.querySelector(sel)?.textContent?.trim() ?? null;

const ide = extract(s => {
  const d = s.document;
  const editor = d.querySelector<HTMLTextAreaElement>("#source-editor");
  let stored: { activeFile?: string; project?: { files?: Record<string, string> } } = {};
  let storedOk = true;
  try { stored = JSON.parse(s.window.localStorage.getItem("web68k-studio-v1") || "{}"); }
  catch { storedOk = false; }
  const executed = Number((text(s, "#executed") ?? "0").replace(/[^\d]/g, ""));
  return {
    ready: !!d.querySelector(".appbar"),
    editorTab: !!d.querySelector(".editor-view.visible"),
    simTab: !!d.querySelector(".simulator-view.visible"),
    startupError: !!d.querySelector(".startup-error"),
    editor: editor ? editor.value : null,
    autosaveLabel: text(s, ".autosave"),
    storedOk,
    storedActive: stored.activeFile ?? null,
    storedText: stored.activeFile != null ? stored.project?.files?.[stored.activeFile] ?? null : null,
    activeFileLabel: text(s, ".active-file"),
    activeTreeFiles: [...d.querySelectorAll<HTMLElement>(".tree-file.active")].map(f => f.dataset.file ?? ""),
    treeFiles: [...d.querySelectorAll<HTMLElement>(".tree-file[data-file]")].map(f => f.dataset.file ?? ""),
    storedFiles: Object.keys(stored.project?.files ?? {}),
    storedBreakpoints: Array.isArray((stored as any).breakpoints) ? (stored as any).breakpoints as string[] : [],
    storedLineCounts: Object.fromEntries(Object.entries(stored.project?.files ?? {}).map(([k, v]) => [k, v.split("\n").length])),
    simPc: text(s, "#sim-pc"),
    cpuPc: text(s, "#cpu-pc"),
    simStatus: text(s, "#sim-status"),
    runButton: text(s, ".run-button"),
    runDisabled: d.querySelector<HTMLButtonElement>(".run-button")?.disabled ?? null,
    reloadEnabled: d.querySelector<HTMLButtonElement>('[data-action="reload"]')?.disabled === false,
    stepEnabled: d.querySelector<HTMLButtonElement>('[data-action="step-into"]')?.disabled === false,
    undoEnabled: d.querySelector<HTMLButtonElement>('[data-action="undo"]')?.disabled === false,
    executed,
    traceRows: d.querySelectorAll(".trace-row").length,
    console: d.querySelector("#sim-console")?.textContent ?? "",
    terminalInput: !!d.querySelector("#terminal-input"),
    diagnostics: [...d.querySelectorAll(".problems .diag-message")].map(m => m.textContent ?? ""),
    traceView: !!d.querySelector(".trace-table, .trace-empty"),
    registers: [...d.querySelectorAll(".register-cell b")].map(b => b.textContent ?? ""),
    sr: text(s, "#sr-value"),
    problemBadge: Number(text(s, ".dock-tabs button span") ?? "0"),
    problemErrors: d.querySelectorAll(".problems .diagnostic.error").length,
    statusSourceCount: Number([...d.querySelectorAll(".status-right span")].map(x => x.textContent ?? "")
      .find(t => t.endsWith("source files"))?.match(/^(\d+)/)?.[1] ?? "-1"),
    treeSourceCount: d.querySelectorAll(".tree-file[data-file]").length,
    breakpointBadge: Number(text(s, '.sim-tabs [data-simview="breakpoints"] span') ?? "0"),
    breakpointRows: d.querySelector("#sim-content .breakpoint-table") ||
      [...d.querySelectorAll("#sim-content .empty-state h2")].some(h => h.textContent === "No breakpoints")
      ? d.querySelectorAll("#sim-content .breakpoint-row").length : null,
    // Hex byte inputs vs. the ASCII column in the memory view. Skip the byte being edited.
    memoryMismatch: [...d.querySelectorAll<HTMLInputElement>(".memory-byte")].filter(input => {
      if (input === d.activeElement) return false;
      const span = d.querySelector(`.memory-ascii span[data-address="${input.dataset.address}"]`);
      const b = parseInt(input.value, 16);
      const expected = b >= 32 && b < 127 ? String.fromCharCode(b) : ".";
      return !span || span.textContent !== expected;
    }).map(i => i.dataset.address ?? ""),
  };
});

const last = extract(s => s.lastAction as any);
const lastCustom = (name: string, arg?: string) => {
  const a = last.current;
  return !!a && typeof a === "object" && "Custom" in a && a.Custom.name === name &&
    // Recorded actions carry `arguments`, although the .d.ts calls the field `args`.
    (arg === undefined || (a.Custom.arguments ?? a.Custom.args)?.[0] === arg);
};

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

/** The workbench boots and never lands on the startup-error panel. */
export const appBoots = eventually(() => ide.current.ready).within(15, "seconds");
export const noStartupError = always(() => !ide.current.startupError);

/** The two PC readouts (toolbar and CPU panel) always agree. */
export const pcReadoutsAgree = always(() =>
  !ide.current.ready || (ide.current.simPc !== null && ide.current.runButton !== null && ide.current.simPc === ide.current.cpuPc));

/** The Run/Pause button label tracks the simulator status pill. */
export const runButtonMatchesStatus = always(() => {
  const { simStatus, runButton } = ide.current;
  if (simStatus === null || runButton === null) return true;
  return (simStatus === "Running") === runButton.includes("Pause");
});

/** With nothing loaded, Run is disabled. */
export const noProgramMeansNoRun = always(() =>
  ide.current.simStatus !== "No program loaded" || ide.current.runDisabled !== false);

/** The trace never shows more rows than instructions executed. */
export const traceBoundedByExecuted = always(() =>
  !ide.current.traceView || ide.current.traceRows <= ide.current.executed);

/** The Problems badge counts the error diagnostics listed. */
export const problemsBadgeMatchesList = always(() =>
  ide.current.problemBadge === ide.current.problemErrors);

/** Status bar file count equals the source files in the sidebar. */
export const sourceCountMatchesTree = always(() =>
  !ide.current.ready || ide.current.statusSourceCount === ide.current.treeSourceCount);

/** Breakpoints tab badge equals the rows in the breakpoints table. */
export const breakpointBadgeMatchesTable = always(() =>
  !ide.current.simTab || ide.current.breakpointRows === null ||
  ide.current.breakpointRows === ide.current.breakpointBadge);

/** Memory view: the ASCII column renders the same bytes as the hex column. */
export const memoryAsciiMatchesHex = always(() => ide.current.memoryMismatch.length === 0);

/** With autosave on ("Saved locally"), localStorage holds exactly what the editor shows. */
export const autosaveMatchesEditor = always(() => {
  const c = ide.current;
  if (!c.ready || c.editor === null || !c.autosaveLabel?.includes("Saved locally")) return true;
  // A fresh profile shows the demo before anything has been written.
  if (c.storedOk && c.storedActive === null) return true;
  return c.storedOk && c.storedText === c.editor;
});

/** Editor contents survive a page reload while autosave reports "Saved locally". */
const activeName = (label: string | null) => (label ?? "").replace(/^X\s*/, "").replace(/\s*●$/, "");
// Checks the first state in which the reloaded app is ready; later edits cannot satisfy it.
const firstReadyShows = (file: string, text: string): Formula => now(() =>
  ide.current.ready
    ? ide.current.editor === text && activeName(ide.current.activeFileLabel) === file
    : next(() => firstReadyShows(file, text)));

/** After a page reload the app comes back within 10 s showing the same file and text. */
export const editorSurvivesReload = always(now(() => {
  const c = ide.current;
  if (!c.ready || !c.editorTab || c.editor === null || !c.autosaveLabel?.includes("Saved locally")) return true;
  const file = activeName(c.activeFileLabel), text = c.editor;
  return next(() => last.current !== "Reload" ||
    eventually(() => ide.current.ready).within(10, "seconds").and(firstReadyShows(file, text)));
}));

/** Reload resets the run: zero executed, empty trace, not running. */
export const reloadResetsRun = always(now(() => {
  if (!ide.current.simTab || !ide.current.reloadEnabled) return true;
  return next(() => {
    if (!lastCustom("sim", "reload")) return true;
    const c = ide.current;
    return c.executed === 0 && c.simStatus !== "Running" && c.simStatus !== "No program loaded" &&
      (!c.traceView || c.traceRows === 0);
  });
}));

/** Trace-into from a paused program executes exactly one instruction. */
export const stepIsSingle = always(now(() => {
  const c = ide.current;
  // Only trust the simulator DOM while its tab is shown: hidden views are not redrawn.
  if (!c.simTab || c.simStatus !== "Paused" || !c.stepEnabled) return true;
  const before = c.executed;
  return next(() => !lastCustom("sim", "step-into") || ide.current.executed === before + 1);
}));

/** Stepping one instruction and then rewinding restores registers, SR, counter and console output. */
export const rewindUndoesStep = always(now(() => {
  const c = ide.current;
  if (!c.simTab || c.simStatus !== "Paused" || !c.stepEnabled || c.registers.length !== 16) return true;
  const regs = c.registers.join(","), sr = c.sr, executed = c.executed, out = c.console;
  return next(() => {
    if (!lastCustom("sim", "step-into")) return true;
    // stepIsSingle requires the +1; undo must then be available and restore everything.
    if (ide.current.executed !== executed + 1) return false;
    return next(() => !lastCustom("sim", "undo") ||
      (ide.current.registers.join(",") === regs && ide.current.sr === sr &&
       ide.current.executed === executed && ide.current.console === out));
  });
}));

/** The sidebar highlights exactly the file the editor header names. */
export const activeFileHighlighted = always(() => {
  const c = ide.current;
  if (!c.ready || !c.editorTab) return true;
  return c.activeTreeFiles.length === 1 && activeName(c.activeFileLabel) === c.activeTreeFiles[0];
});

/** With autosave on, localStorage has the same set of source files as the sidebar. */
export const autosaveMatchesFileList = always(() => {
  const c = ide.current;
  if (!c.ready || !c.autosaveLabel?.includes("Saved locally") || c.storedActive === null) return true;
  return JSON.stringify([...c.storedFiles].sort()) === JSON.stringify([...c.treeFiles].sort());
});

/** Every saved breakpoint names an existing file and a line inside it, even after edits move lines. */
export const breakpointsPointIntoFiles = always(() => {
  const c = ide.current;
  if (!c.ready || !c.autosaveLabel?.includes("Saved locally") || c.storedActive === null) return true;
  return c.storedBreakpoints.every(key => {
    const i = key.lastIndexOf(":"), file = key.slice(0, i), line = Number(key.slice(i + 1));
    return file in c.storedLineCounts && Number.isInteger(line) && line >= 0 && line < c.storedLineCounts[file];
  });
});

/** Internal assembler failures surface as "Assembler failed" diagnostics, not exceptions. */
export const assemblerNeverCrashes = always(() =>
  !ide.current.diagnostics.some(m => /Assembler failed|Could not start the assembler|took too long/.test(m)));

/** Simulator internals that throw are caught and printed as "Runtime error"; that is still a crash. */
export const simulatorNeverCrashes = always(() => !ide.current.console.includes("Runtime error at"));

/** A program waiting for input always offers the input box. */
export const waitingForInputHasPrompt = always(() =>
  !ide.current.simTab || ide.current.simStatus !== "Waiting for input" || ide.current.terminalInput);

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

// Programs are line arrays: Bombadil 0.8.0's spec transpiler re-indents the
// continuation lines of multi-line template literals, which breaks 68k labels.
const PROGRAMS: Record<string, string> = {
  hello: [
    "* hello",
    "        ORG     $1000",
    "START   LEA     MESSAGE,A1",
    "        MOVEQ   #13,D0",
    "        TRAP    #15",
    "        SIMHALT",
    "MESSAGE DC.B    'Hello, world!',0",
    "        END     START",
  ].join("\n"),
  subroutine: [
    "        ORG     $1000",
    "START   MOVE.L  #5,D1",
    "LOOP    BSR     INC",
    "        SUBQ.L  #1,D1",
    "        BNE     LOOP",
    "        LEA     MSG,A1",
    "        MOVE.B  #14,D0",
    "        TRAP    #15",
    "        SIMHALT",
    "INC     ADDQ.L  #1,D2",
    "        MOVE.L  D2,-(SP)",
    "        MOVE.L  (SP)+,D3",
    "        RTS",
    "MSG     DC.B    'done',0",
    "        END     START",
  ].join("\n"),
  input: [
    "        ORG     $1000",
    "START   MOVE.B  #4,D0",
    "        TRAP    #15",
    "        MOVE.B  #3,D0",
    "        TRAP    #15",
    "        SIMHALT",
    "        END     START",
  ].join("\n"),
  divzero: [
    "        ORG     $1000",
    "START   MOVEQ   #0,D1",
    "        MOVE.L  #10,D0",
    "        DIVU    D1,D0",
    "        SIMHALT",
    "        END     START",
  ].join("\n"),
  spin: [
    "        ORG     $1000",
    "START   ADDQ.L  #1,D0",
    "        BRA     START",
    "        END     START",
  ].join("\n"),
  memory: [
    "        ORG     $1000",
    "START   LEA     BUF,A0",
    "        MOVE.L  #$41424344,(A0)+",
    "        MOVE.W  #$7F20,(A0)+",
    "        MOVE.B  #$FF,(A0)",
    "        SIMHALT",
    "BUF     DS.B    16",
    "        END     START",
  ].join("\n"),
  broken: [
    "        ORG     $1000",
    "START   MOVE.Q  D0",
    "        BRA     NOWHERE",
    "        END     START",
  ].join("\n"),
};

const loadProgram = registerCustomAction("load", async (document, _window, source: string) => {
  const editor = document.querySelector<HTMLTextAreaElement>("#source-editor");
  if (!editor) return;
  editor.value = source;
  editor.dispatchEvent(new Event("input", { bubbles: true }));
});

const key = registerCustomAction("key", async (document, _window, name: string) => {
  // Real key events target the focused element (or body), never the document itself.
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
});

const sim = registerCustomAction("sim", async (document, _window, action: string) => {
  const button = document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  if (button && !button.disabled) button.click();
});

const simView = registerCustomAction("view", async (document, _window, view: string) => {
  document.querySelector<HTMLElement>(`[data-tab="simulator"]`)?.click();
  document.querySelector<HTMLElement>(`[data-simview="${view}"]`)?.click();
});

// Mutate the current source: random line edits plus 68k-flavoured tokens, to fuzz the assembler.
const TOKENS = [
  "MOVE.L", "MOVE.B", "MOVEM.L D0-D7/A0-A6,-(SP)", "LEA", "DIVS #0,D0", "DIVU D1,D0", "TRAP #15", "BRA *",
  "#$FFFFFFFF", "(A7)+", "-(A0)", "$FFFFFF", "DC.L", "DC.B 'x',0", "DS.B -1", "DS.W 0", "ORG $FFFFFE",
  "EQU", "SET", "REG D0-D7", "MACRO", "ENDM", "REPT 3", "ENDR", "IFEQ 0", "ENDC", "INCLUDE 'NOPE.X68'",
  "INCBIN 'NOPE.BIN'", "OPT", "SECTION", "*", ";", ",", "(", ")", "\\1", "END", "SIMHALT", "RTE", "STOP #$2700",
  "ILLEGAL", "CHK #1,D0", "BFEXTU D0{0:8},D1", "MULS.L D0,D1", "X:", "LABEL_THAT_IS_VERY_LONG_INDEED", ".W", ".Q",
];
const mutate = registerCustomAction("mutate", async (document, _window, kind: string, n: number, token: string) => {
  const editor = document.querySelector<HTMLTextAreaElement>("#source-editor");
  if (!editor) return;
  const lines = editor.value.split("\n");
  const i = n % Math.max(1, lines.length);
  if (kind === "delete") lines.splice(i, 1);
  else if (kind === "duplicate") lines.splice(i, 0, lines[i] ?? "");
  else if (kind === "swap" && lines.length > 1) { const j = (i + 1) % lines.length; [lines[i], lines[j]] = [lines[j], lines[i]]; }
  else if (kind === "insert") lines.splice(i, 0, (n % 2 ? "        " : "") + token);
  else if (kind === "append") lines[i] = (lines[i] ?? "") + " " + token;
  editor.value = lines.join("\n");
  editor.dispatchEvent(new Event("input", { bubbles: true }));
});

const answer = registerCustomAction("answer", async (document, _window, text: string) => {
  const input = document.querySelector<HTMLInputElement>("#terminal-input");
  if (!input) return;
  input.value = text;
  input.form?.requestSubmit();
});

// File commands use prompt()/confirm(), which Bombadil auto-dismisses. Answer them like a user would.
const fileCommand = registerCustomAction("file", async (document, window, cmd: string, reply: string) => {
  const w = window as any;
  const realPrompt = w.prompt, realConfirm = w.confirm;
  w.prompt = () => reply;
  w.confirm = () => reply !== "no";
  try { document.querySelector<HTMLElement>(`[data-command="${cmd}"]`)?.click(); }
  finally { w.prompt = realPrompt; w.confirm = realConfirm; }
});
const switchFile = registerCustomAction("switch", async (document, _window, n: number) => {
  const files = [...document.querySelectorAll<HTMLElement>(".tree-file[data-file]")];
  files[n % Math.max(1, files.length)]?.click();
});

const ready = () => ide.current.ready;
const simReady = () => ide.current.ready && ide.current.runDisabled === false;

export const ideActions = weighted([
  // Wait while main.js loads; Bombadil reports "no actions available" otherwise.
  [5, actions(() => ["Wait"])],
  [30, clicks.when(ready)],
  [10, inputs.when(ready)],
  [5, scroll.when(ready)],
  [2, actions(() => ["Reload"]).when(ready)],
  [8, actions(() => Object.values(PROGRAMS).map(p => loadProgram(p))).when(() => ready() && ide.current.editorTab)],
  [8, actions(() => {
    const out: ActionTemplate[] = [];
    for (const kind of ["delete", "duplicate", "swap", "insert", "append"])
      for (let n = 0; n < 12; n++) out.push(mutate(kind, n, TOKENS[(n * 7 + kind.length) % TOKENS.length]));
    for (const t of TOKENS) out.push(mutate("insert", t.length, t), mutate("append", t.length, t));
    return out;
  }).when(() => ready() && ide.current.editorTab)],
  [5, actions(() => ["42", "-1", "", "x", "99999999999", "0x10", "Hello"].map(t => answer(t)))
    .when(() => ide.current.terminalInput)],
  [6, actions(() => [
    fileCommand("New source", "INC.X68"), fileCommand("New source", "main"), fileCommand("New source", "B.x68"),
    fileCommand("Save as…", "COPY.X68"), fileCommand("Save as…", "HELLO.X68"),
    fileCommand("Close file", "yes"), fileCommand("Close file", "no"),
    switchFile(0), switchFile(1), switchFile(2),
  ]).when(ready)],
  [10, actions(() => ["F9", "F5", "F10", "F11"].map(k => key(k))).when(ready)],
  [25, actions(() => ["step-into", "step-over", "run", "undo", "reload", "run-to"].map(a => sim(a))).when(simReady)],
  [5, actions(() => ["source", "memory", "stack", "breakpoints", "trace", "output", "symbols", "hardware"].map(v => simView(v))).when(ready)],
]);
