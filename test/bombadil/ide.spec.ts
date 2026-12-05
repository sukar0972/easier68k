// Bombadil properties for the easier68k web IDE (/app/).
//
// Run with `npm run test:fuzz` (or `test/bombadil/run.sh 10m`). The script builds
// with a fake Clerk and an in-memory cloud API (test/ide/serve.js), so random clicks
// never reach a real auth instance or real user data.
import { always, eventually, next, now, type Formula } from "@antithesishq/bombadil";
import {
  type ActionTemplate,
  actions,
  extract,
  registerCustomAction,
  weighted,
} from "@antithesishq/bombadil/browser";
import { clicks, inputs, scroll } from "@antithesishq/bombadil/browser/defaults/actions";
import { ACTIONS, PROGRAMS, READERS, TOKENS } from "../ide/ide.js";

// Built-in properties: uncaught exceptions, unhandled rejections, console errors, HTTP errors.
export * from "@antithesishq/bombadil/browser/defaults/properties";

// ---------------------------------------------------------------------------
// State extracted from the DOM after every action.
// ---------------------------------------------------------------------------

const ide = extract(s => READERS.ide(s.document, s.window));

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
  const status = ide.current.status;
  return next(() => {
    if (!lastCustom("sim", "reload")) return true;
    const c = ide.current;
    // An async change that landed in the same step (e.g. a cloud Open) may unload the program.
    const unloaded = c.simStatus === "No program loaded" && c.status !== status;
    return c.executed === 0 && c.simStatus !== "Running" && (c.simStatus !== "No program loaded" || unloaded) &&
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
// Account and cloud files (fake Clerk users, real Worker handler over SQLite)
// ---------------------------------------------------------------------------

const cloudFile = (file: string | null) => {
  const c = ide.current;
  return file === null || !c.cloudUser ? undefined : c.cloudOwners?.[c.cloudUser]?.[file];
};
const lastCloud = (kind: string) => lastCustom("cloud", kind) && ide.current.cloudAction?.kind === kind;

/** Signed in shows Cloud files and the user button; signed out shows Sign in / Sign up. */
export const accountControlsMatchSession = always(() => {
  const c = ide.current;
  // The fake Clerk never fails unless a test asks it to, so "Sign-in unavailable" is a failure here.
  if (!c.ready || !c.accountControls.length) return true;
  return c.cloudUser
    ? c.accountControls.join() === "Cloud files" && c.signedOutButton
    : c.accountControls.join() === "Sign in,Sign up" && !c.signedOutButton;
});

/** The sign-in controls appear within 5 s of the app being ready. */
export const accountControlsAppear = always(now(() =>
  !ide.current.ready || ide.current.accountControls.length > 0 ||
  eventually(() => ide.current.accountControls.length > 0 || !ide.current.ready).within(5, "seconds")));

/** A cloud Save or Open that was clicked succeeds: one tab, one user, a healthy server. */
export const cloudActionsSucceed = always(() => {
  const a = ide.current.cloudAction;
  return !(lastCloud("save") || lastCloud("open") || lastCloud("burst")) || !a?.attempted || a.ok;
});

/** A cloud save that reports success stored exactly the editor's text. */
export const cloudSaveStoresEditor = always(() => {
  if (!lastCloud("save") || !ide.current.cloudAction.ok) return true;
  const { file, text } = ide.current.cloudAction;
  return cloudFile(file) === text;
});

/** Opening a cloud file shows exactly the cloud copy, as the active file. */
export const cloudOpenShowsCloudCopy = always(() => {
  if (!lastCloud("open") || !ide.current.cloudAction.ok) return true;
  const { file, text } = ide.current.cloudAction;
  return text === ide.current.editor && activeName(ide.current.activeFileLabel) === file && cloudFile(file) === text;
});

/** No lost writes: after edits racing Save clicks and autosave on a linked file, the cloud holds the last edit. */
export const cloudBurstKeepsLastEdit = always(() => {
  if (!lastCloud("burst") || !ide.current.cloudAction.ok) return true;
  const { file, text } = ide.current.cloudAction;
  return cloudFile(file) === text && ide.current.editor === text;
});

/** One tab, one device: the app never races itself into a revision conflict (HTTP 409). */
export const noCloudConflicts = always(() => ide.current.cloudConflicts === 0);

/**
 * A page reload never changes what is stored in the cloud, except that an autosave
 * already due when the reload started may land: then the file holds the local text.
 */
const sameCloud = (owners: any) => {
  const now = ide.current.cloudOwners ?? {}, before = owners ?? {};
  for (const user of new Set([...Object.keys(now), ...Object.keys(before)])) {
    const a = before[user] ?? {}, b = now[user] ?? {};
    for (const file of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (a[file] !== b[file] && !(file in a && file in b && b[file] === ide.current.storedSources[file])) return false;
  }
  return true;
};
const firstReadyCloud = (owners: unknown): Formula => now(() =>
  ide.current.ready && ide.current.cloudLoaded ? sameCloud(owners) : next(() => firstReadyCloud(owners)));
export const cloudSurvivesReload = always(now(() => {
  const c = ide.current;
  if (!c.ready || !c.cloudLoaded) return true;
  const owners = c.cloudOwners;
  return next(() => last.current !== "Reload" ||
    eventually(() => ide.current.ready).within(10, "seconds").and(firstReadyCloud(owners)));
}));

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

// The in-page actions live in test/ide/ide.js, shared with the `drive` CLI.
const loadProgram = registerCustomAction("load", ACTIONS.load);
const key = registerCustomAction("key", ACTIONS.key);
const sim = registerCustomAction("sim", ACTIONS.sim);
const simView = registerCustomAction("view", ACTIONS.view);
const mutate = registerCustomAction("mutate", ACTIONS.mutate);
const answer = registerCustomAction("answer", ACTIONS.answer);
const fileCommand = registerCustomAction("file", ACTIONS.file);
const switchFile = registerCustomAction("switch", ACTIONS.switch);
const cloud = registerCustomAction("cloud", ACTIONS.cloud);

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
  [8, actions(() => [
    cloud("save", ""), cloud("save", ""), cloud("open", ""), cloud("open", "HELLO.X68"), cloud("open", "COPY.X68"), cloud("sign-out", ""),
    // Edits (e) racing Save clicks (s) and autosave across pauses of 300 ms (w) and 950 ms (W).
    cloud("burst", "es"), cloud("burst", "eses"), cloud("burst", "seWes"), cloud("burst", "ewsewe"),
    cloud("burst", "eWeWs"), cloud("burst", "sss"), cloud("burst", "eeeeW"),
  ]).when(() => ready() && ide.current.editorTab)],
  [5, actions(() => ["source", "memory", "stack", "breakpoints", "trace", "output", "symbols", "hardware"].map(v => simView(v))).when(ready)],
]);
