// Shared IDE automation for the Bombadil spec (test/bombadil/ide.spec.ts) and the
// `drive` CLI (test/driver). One copy of the in-page actions and state readers.
//
// Every function in ACTIONS and READERS runs inside the page. Bombadil registers them
// as custom actions; the driver sends their source to Playwright's page.evaluate.
// So each must be self-contained: no references to anything outside its own body
// except browser globals and its parameters (document, window, ...args).

// Programs are line arrays: Bombadil 0.8.0's spec transpiler re-indents the
// continuation lines of multi-line template literals, which breaks 68k labels.
export const PROGRAMS = {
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

// 68k-flavoured tokens the `mutate` action inserts to fuzz the assembler.
export const TOKENS = [
  "MOVE.L", "MOVE.B", "MOVEM.L D0-D7/A0-A6,-(SP)", "LEA", "DIVS #0,D0", "DIVU D1,D0", "TRAP #15", "BRA *",
  "#$FFFFFFFF", "(A7)+", "-(A0)", "$FFFFFF", "DC.L", "DC.B 'x',0", "DS.B -1", "DS.W 0", "ORG $FFFFFE",
  "EQU", "SET", "REG D0-D7", "MACRO", "ENDM", "REPT 3", "ENDR", "IFEQ 0", "ENDC", "INCLUDE 'NOPE.X68'",
  "INCBIN 'NOPE.BIN'", "OPT", "SECTION", "*", ";", ",", "(", ")", "\\1", "END", "SIMHALT", "RTE", "STOP #$2700",
  "ILLEGAL", "CHK #1,D0", "BFEXTU D0{0:8},D1", "MULS.L D0,D1", "X:", "LABEL_THAT_IS_VERY_LONG_INDEED", ".W", ".Q",
];

/** In-page actions, keyed by the name Bombadil records them under. */
export const ACTIONS = {
  /** Replace the active source file's text, as if typed. */
  load: async (document, _window, source) => {
    const editor = document.querySelector("#source-editor");
    if (!editor) return;
    editor.value = source;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  },

  /** Delete, duplicate, swap, insert or append at line n of the active source. */
  mutate: async (document, _window, kind, n, token) => {
    const editor = document.querySelector("#source-editor");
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
  },

  /** Send a keydown (e.g. F9) to the focused element, as a real key press would. */
  key: async (document, _window, name) => {
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  },

  /** Click an enabled simulator button by its data-action (run, step-into, undo, reload…). */
  sim: async (document, _window, action) => {
    const button = document.querySelector(`[data-action="${action}"]`);
    if (button && !button.disabled) button.click();
  },

  /** Open the Simulator tab and one of its views (source, memory, stack, breakpoints…). */
  view: async (document, _window, view) => {
    document.querySelector(`[data-tab="simulator"]`)?.click();
    document.querySelector(`[data-simview="${view}"]`)?.click();
  },

  /** Run a File command, answering its prompt() with reply and confirm() with reply !== "no". */
  file: async (document, window, cmd, reply) => {
    const realPrompt = window.prompt, realConfirm = window.confirm;
    window.prompt = () => reply;
    window.confirm = () => reply !== "no";
    try { document.querySelector(`[data-command="${cmd}"]`)?.click(); }
    finally { window.prompt = realPrompt; window.confirm = realConfirm; }
  },

  /** Make the n-th source file in the sidebar active. */
  switch: async (document, _window, n) => {
    const files = [...document.querySelectorAll(".tree-file[data-file]")];
    files[n % Math.max(1, files.length)]?.click();
  },

  /** Type an answer into the program-input box and submit it. */
  answer: async (document, _window, text) => {
    const input = document.querySelector("#terminal-input");
    if (!input) return;
    input.value = text;
    input.form?.requestSubmit();
  },

  /** Put the editor cursor at the start of 1-based line n. */
  cursor: async (document, _window, n) => {
    const editor = document.querySelector("#source-editor");
    if (!editor) return;
    const lines = editor.value.split("\n");
    const line = Math.max(1, Math.min(Number(n), lines.length));
    const offset = lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0);
    editor.focus();
    editor.setSelectionRange(offset, offset);
  },
};

/** In-page state readers. */
export const READERS = {
  /** A plain snapshot of the IDE. Bombadil properties and `drive read state` both use it. */
  ide: (document, window) => {
    const d = document;
    const text = sel => d.querySelector(sel)?.textContent?.trim() ?? null;
    const editor = d.querySelector("#source-editor");
    let stored = {};
    let storedOk = true;
    try { stored = JSON.parse(window.localStorage.getItem("web68k-studio-v1") || "{}"); }
    catch { storedOk = false; }
    const executed = Number((text("#executed") ?? "0").replace(/[^\d]/g, ""));
    return {
      ready: !!d.querySelector(".appbar"),
      editorTab: !!d.querySelector(".editor-view.visible"),
      simTab: !!d.querySelector(".simulator-view.visible"),
      startupError: !!d.querySelector(".startup-error"),
      editor: editor ? editor.value : null,
      autosaveLabel: text(".autosave"),
      status: text("#status-text"),
      storedOk,
      storedActive: stored.activeFile ?? null,
      storedText: stored.activeFile != null ? stored.project?.files?.[stored.activeFile] ?? null : null,
      activeFileLabel: text(".active-file"),
      activeTreeFiles: [...d.querySelectorAll(".tree-file.active")].map(f => f.dataset.file ?? ""),
      treeFiles: [...d.querySelectorAll(".tree-file[data-file]")].map(f => f.dataset.file ?? ""),
      dataFiles: [...d.querySelectorAll(".tree-file[data-bin]")].map(f => f.dataset.bin ?? ""),
      storedFiles: Object.keys(stored.project?.files ?? {}),
      storedBreakpoints: Array.isArray(stored.breakpoints) ? stored.breakpoints : [],
      storedLineCounts: Object.fromEntries(Object.entries(stored.project?.files ?? {}).map(([k, v]) => [k, v.split("\n").length])),
      simPc: text("#sim-pc"),
      cpuPc: text("#cpu-pc"),
      simStatus: text("#sim-status"),
      runButton: text(".run-button"),
      runDisabled: d.querySelector(".run-button")?.disabled ?? null,
      reloadEnabled: d.querySelector('[data-action="reload"]')?.disabled === false,
      stepEnabled: d.querySelector('[data-action="step-into"]')?.disabled === false,
      undoEnabled: d.querySelector('[data-action="undo"]')?.disabled === false,
      executed,
      traceRows: d.querySelectorAll(".trace-row").length,
      console: d.querySelector("#sim-console")?.textContent ?? "",
      terminalInput: !!d.querySelector("#terminal-input"),
      diagnostics: [...d.querySelectorAll(".problems .diag-message")].map(m => m.textContent ?? ""),
      traceView: !!d.querySelector(".trace-table, .trace-empty"),
      registers: [...d.querySelectorAll(".register-cell b")].map(b => b.textContent ?? ""),
      sr: text("#sr-value"),
      problemBadge: Number(text(".dock-tabs button span") ?? "0"),
      problemErrors: d.querySelectorAll(".problems .diagnostic.error").length,
      statusSourceCount: Number([...d.querySelectorAll(".status-right span")].map(x => x.textContent ?? "")
        .find(t => t.endsWith("source files"))?.match(/^(\d+)/)?.[1] ?? "-1"),
      treeSourceCount: d.querySelectorAll(".tree-file[data-file]").length,
      breakpointBadge: Number(text('.sim-tabs [data-simview="breakpoints"] span') ?? "0"),
      breakpointRows: d.querySelector("#sim-content .breakpoint-table") ||
        [...d.querySelectorAll("#sim-content .empty-state h2")].some(h => h.textContent === "No breakpoints")
        ? d.querySelectorAll("#sim-content .breakpoint-row").length : null,
      // Hex byte inputs vs. the ASCII column in the memory view. Skip the byte being edited.
      memoryMismatch: [...d.querySelectorAll(".memory-byte")].filter(input => {
        if (input === d.activeElement) return false;
        const span = d.querySelector(`.memory-ascii span[data-address="${input.dataset.address}"]`);
        const b = parseInt(input.value, 16);
        const expected = b >= 32 && b < 127 ? String.fromCharCode(b) : ".";
        return !span || span.textContent !== expected;
      }).map(i => i.dataset.address ?? ""),
    };
  },

  /** CPU panel: D0–D7, A0–A7, PC, SR, SSP, USP and the flag bits. */
  registers: (document) => {
    const out = {};
    for (const cell of document.querySelectorAll(".register-cell")) out[cell.querySelector("span")?.textContent ?? "?"] = cell.querySelector("b")?.textContent ?? "";
    out.PC = document.querySelector("#cpu-pc")?.textContent ?? "";
    out.SR = document.querySelector("#sr-value")?.textContent ?? "";
    out.US = document.querySelector("#cpu-us")?.textContent ?? "";
    out.SS = document.querySelector("#cpu-ss")?.textContent ?? "";
    out.flags = Object.fromEntries([...document.querySelectorAll(".cpu-flag")].map(f => [f.querySelector("b")?.textContent, f.querySelector("i")?.textContent]));
    return out;
  },

  /** Rows of the memory view as "ADDR: XX XX … |ascii|". */
  memory: (document) => [...document.querySelectorAll("#sim-content .memory-row")].map(row => {
    const addr = row.querySelector(".memory-address")?.textContent ?? "";
    const bytes = [...row.querySelectorAll(".memory-byte")].map(b => b.value).join(" ");
    const ascii = [...row.querySelectorAll(".memory-ascii span")].map(s => s.textContent).join("");
    return `${addr} ${bytes} |${ascii}|`;
  }),

  /** Saved breakpoints, the tab badge, and the table rows when the view is open. */
  breakpoints: (document, window) => {
    let stored = [];
    try { stored = JSON.parse(window.localStorage.getItem("web68k-studio-v1") || "{}").breakpoints ?? []; } catch {}
    return {
      stored,
      badge: Number(document.querySelector('.sim-tabs [data-simview="breakpoints"] span')?.textContent ?? "0"),
      gutter: [...document.querySelectorAll("#source-gutter .breakpoint-dot.set")].map(b => Number(b.dataset.breakline) + 1),
      rows: [...document.querySelectorAll("#sim-content .breakpoint-row")].map(r => [...r.querySelectorAll("td")].slice(1, 4).map(td => td.textContent.trim()).join(" · ")),
    };
  },
};
