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
    // A signed-in Save may open the cloud replacement review a moment later; answer it
    // like the confirm() it replaced: Replace, unless the reply is "no".
    if (cmd !== "Save" && cmd !== "Save as…") return;
    for (const end = Date.now() + 1000; Date.now() < end; await new Promise(r => setTimeout(r, 20))) {
      const review = document.querySelector("dialog[data-cloud-review][open]");
      if (review) { review.querySelector(`[data-review="${reply === "no" ? "keep" : "replace"}"]`)?.click(); return; }
    }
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

  /**
   * Cloud files through the fake Clerk of the test build (test/ide/fake-clerk.js).
   * Signs in as Ada first if nobody is signed in, answers confirm() with OK and the
   * replacement review with Replace, and waits
   * for the app to finish. The outcome goes to window.__cloudAction for the readers.
   *   save            Cloud files → Save <active file> to account
   *   open [name]     Cloud files → Open <name> (default: the active file)
   *   burst <steps>   save, then edits (e), Save clicks (s) and pauses (w 300 ms, W 950 ms),
   *                   then wait for autosave to go quiet
   *   sign-out        click the user button's Sign out
   */
  cloud: async (document, window, kind, arg) => {
    const sleep = ms => new Promise(done => setTimeout(done, ms));
    const until = async (check, ms) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) { const value = check(); if (value) return value; }
      return check();
    };
    const result = { kind, arg: arg ?? null, file: null, ok: false, attempted: false, text: null, status: null };
    window.__cloudAction = result;
    // A person must answer an open replacement review (it is modal) before using Cloud
    // files; scripted clicks would otherwise queue behind it.
    const pendingReview = document.querySelector('dialog[data-cloud-review][open] [data-review="keep"]');
    if (pendingReview) { pendingReview.click(); await sleep(200); }
    const realConfirm = window.confirm;
    window.confirm = () => true;
    const dialog = document.querySelector("#dialog");
    const panel = () => dialog?.open ? dialog.querySelector("[data-cloud-panel]") : null;
    const idle = () => panel()?.getAttribute("aria-busy") !== "true" && panel();
    const panelStatus = () => panel()?.querySelector('[role="status"]')?.textContent ?? null;
    const active = () => (document.querySelector(".active-file")?.textContent ?? "").replace(/^\s*X\s*/, "").replace(/\s*●\s*$/, "").trim();
    const openPanel = async () => {
      // Always a fresh dialog: an open one holds the source as it was when it opened.
      if (dialog?.open) dialog.close();
      [...document.querySelectorAll(".account-controls button")].find(b => b.textContent === "Cloud files")?.click();
      return until(idle, 3000);
    };
    try {
      if (kind === "sign-out") { document.querySelector("[data-fake-sign-out]")?.click(); result.ok = true; return; }
      if (dialog?.open && !panel()) return; // another dialog is in the way
      if (dialog?.open) dialog.close();
      if (!document.querySelector("[data-fake-sign-out]")) {
        [...document.querySelectorAll(".account-controls button")].find(b => b.textContent === "Sign in")?.click();
        (await until(() => document.querySelector('[data-fake-user="user_ada"]'), 1000))?.click();
        if (!await until(() => document.querySelector("[data-fake-sign-out]"), 1000)) return;
      }
      if (kind === "save" || kind === "burst") {
        if (!await openPanel()) return;
        const save = panel().querySelector("[data-cloud-save]");
        result.file = active();
        result.text = document.querySelector("#source-editor")?.value ?? null;
        if (save.disabled || result.text === null) { dialog.close(); return; }
        result.attempted = true;
        save.click();
        // A replacement is reviewed in its own dialog; answer it like confirm() with Replace.
        await until(() => {
          document.querySelector('dialog[data-cloud-review][open] [data-review="replace"]')?.click();
          return idle() && /^Saved |failed|changed|unavailable|Sign in|Reopen|Replace/i.test(panelStatus() ?? "");
        }, 5000);
        result.status = panelStatus();
        result.ok = result.status === `Saved ${result.file} to your account.`;
        dialog.close();
        if (!result.ok || kind === "save") return;
        // Burst: edits racing manual saves and autosave on the now-linked file.
        result.ok = false;
        const editor = document.querySelector("#source-editor");
        const save2 = document.querySelector('.tab-actions [data-command="Save"]');
        if (!editor) return;
        let n = 0;
        for (const step of String(arg ?? "es")) {
          if (step === "e") { editor.value += `\n* burst ${++n}`; editor.dispatchEvent(new Event("input", { bubbles: true })); }
          else if (step === "s") save2?.click();
          else if (step === "w") await sleep(300);
          else if (step === "W") await sleep(950);
        }
        // Autosave waits 900 ms after the last edit and writes each file at most every
        // 2 s in the test build (test/ide/serve.js). Wait until the account has the last
        // edit (or 3.5 s), so the action ends as soon as autosave has caught up.
        for (const end = Date.now() + 3500; Date.now() < end; await sleep(50)) {
          const owners = await fetch("/__fake-cloud").then(r => r.json()).then(s => s.owners).catch(() => ({}));
          let user = null;
          try { user = JSON.parse(window.localStorage.getItem("fake-clerk:session") || "null")?.user ?? null; } catch {}
          if (owners[user]?.[result.file] === editor.value) break;
        }
        await sleep(100);
        result.text = editor.value;
        result.status = document.querySelector("#status-text")?.textContent ?? null;
        result.ok = active() === result.file;
        return;
      }
      if (kind === "open") {
        const name = arg || active();
        if (!await openPanel()) return;
        const row = [...panel().querySelectorAll("li")].find(li => li.querySelector("span")?.textContent === name);
        const open = row && [...row.querySelectorAll("button")].find(b => b.textContent === "Open");
        result.file = name;
        if (!open) { dialog.close(); return; }
        result.attempted = true;
        open.click();
        await until(() => !panel() || (idle() && panelStatus()), 5000);
        if (panel()) { result.status = panelStatus(); dialog.close(); return; }
        result.status = document.querySelector("#status-text")?.textContent ?? null;
        result.ok = result.status === `Opened ${name} from your account`;
        result.text = document.querySelector("#source-editor")?.value ?? null;
      }
    } finally {
      window.confirm = realConfirm;
    }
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
      // Account and cloud (test build: test/ide/fake-clerk.js and fake-cloud.js).
      accountControls: (() => {
        const el = d.querySelector(".account-controls");
        if (!el) return [];
        const buttons = [...el.querySelectorAll(":scope > button")].map(b => b.textContent ?? "");
        return buttons.length ? buttons : el.textContent ? [el.textContent] : [];
      })(),
      signedOutButton: !!d.querySelector("[data-fake-sign-out]"),
      cloudUser: (() => { try { return JSON.parse(window.localStorage.getItem("fake-clerk:session") || "null")?.user ?? null; } catch { return null; } })(),
      cloudLoaded: !!window.__fakeCloud,
      cloudOwners: window.__fakeCloud?.owners ?? null,
      cloudConflicts: window.__fakeCloud?.conflicts ?? 0,
      cloudAction: window.__cloudAction ?? null,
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
