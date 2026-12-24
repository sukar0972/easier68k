# easier68k feature map

The user-facing features of the IDE at `/app/`, taken from `src/main.js`, `src/account.js` and `src/cloud-files.js`. Each block lists where the feature lives, how to exercise it, and what "works" looks like as observable state (selectors match the Bombadil spec in `test/bombadil/ide.spec.ts`, added in PR #3).

**Bombadil column:** ✅ checked by a named property · ◐ exercised by actions, no property · ✗ not reached.

**Driver:** `npm run test:features` (`test/driver/features.test.js`) runs each block below through a `drive` session (the same client the CLI uses, plus a CLI smoke test), checks its **Works** line, and saves a screenshot to `test/driver/evidence/`. Programs beyond the built-in samples are in `test/driver/programs/`.

Common state: status bar `#status-text`, toasts `.toast.show`, autosave label `.autosave`, dialogs `#dialog` (`#dialog-title`).

**Test build:** the driver and fuzz builds (`test/ide/serve.js`) never reach a real auth instance or real user data. `src/clerk.js` is swapped for `test/ide/fake-clerk.js` (a "Sign in (test)" modal with test users Ada and Grace, a Sign out user button, no network), and `/api/files` runs the real Worker handler (`worker/index.js`) over in-memory SQLite (`test/ide/fake-cloud.js`) with only token verification replaced. `GET /__fake-cloud` shows the store; the `ide` reader exposes it as `cloudOwners`.

---

## Start and layout

### App startup
- **Where:** `/app/` (landing page `/` → "Open editor"; `/app/?help=quick` opens Quick reference, `/app/?sign-in` opens sign-in).
- **Try:** load `/app/`.
- **Works:** `.appbar` renders; no `.startup-error`; editor shows the saved project, or the Hello demo (`HELLO.X68`) on a fresh profile.
- **Bombadil:** ✅ `appBoots`, `noStartupError`

### Project sidebar toggle
- **Where:** ☰ button top-left (`[data-action="toggle-sidebar"]`). Auto-hides below 760 px.
- **Try:** click it twice.
- **Works:** `.app-body` toggles `sidebar-hidden`; button `aria-expanded` flips; choice persists (`prefs.sidebarVisible`).
- **Bombadil:** ◐

## Editor

### Source editor
- **Where:** Editor tab (`[data-tab="editor"]`), `#source-editor` with line gutter `#source-gutter`.
- **Try:** type; press Tab.
- **Works:** gutter has one `.line-gutter` per line; `#cursor-position` shows `Ln n, Col m`; Tab inserts `tabSize` spaces; header `.active-file` gains `●` (unsaved).
- **Bombadil:** ◐ (typed and mutated; `autosaveMatchesEditor` checks the text is stored)

### Find / Replace
- **Where:** toolbar Find / Replace, Edit → Find… / Find next / Replace…, Ctrl+F / Ctrl+H.
- **Try:** Find `MOVEQ`, submit; Replace with "Replace all" checked.
- **Works:** match is selected in `#source-editor`; replace-all changes every occurrence.
- **Bombadil:** ◐

### Comment / Uncomment selection
- **Where:** toolbar Comment / Uncomment, Edit menu.
- **Try:** select lines, Comment, then Uncomment.
- **Works:** each selected line gains then loses a leading `* `.
- **Bombadil:** ◐

### Undo / Redo / Select all
- **Where:** Edit menu.
- **Try:** type, Edit → Undo, Edit → Redo.
- **Works:** editor text reverts and returns.
- **Bombadil:** ◐

### Copy program / Paste at cursor
- **Where:** editor toolbar `[data-action="copy-program"]`, `[data-action="paste-cursor"]`.
- **Try:** Copy, move the cursor, Paste.
- **Works:** toast "Program copied."; clipboard text inserted at the cursor. Needs clipboard permission (toast explains when unavailable).
- **Bombadil:** ✗ (no clipboard permission)

## Build

### Assemble and Problems
- **Where:** Assemble button (`.tab-actions [data-command="Assemble"]`), Project → Assemble, F9; "Assemble current source" on the empty Simulator view.
- **Try:** assemble the demo; then assemble broken source.
- **Works:** `#status-text` "Assembled N bytes"; Run button enabled. On errors: `.problems .diagnostic.error` rows, badge `.dock-tabs button span` equals their count, clicking a row jumps to the line.
- **Bombadil:** ✅ `problemsBadgeMatchesList`, `assemblerNeverCrashes`

### Build dock: Listing / S-record / Symbols / Export
- **Where:** dock below the editor (`.build-dock`), tabs `[data-command="Toggle listing|S-record|symbols"]`, Export `[data-action="download-artifact"]`, collapse `[data-action="toggle-build"]`.
- **Try:** assemble, switch tabs, Export.
- **Works:** `#build-artifact` shows the listing / S-record / symbol text; Export downloads `.L68` / `.S68` / `.SYM`.
- **Bombadil:** ◐

### Assembler options
- **Where:** Options → Assembler options…, Options → 68020 assembly, Options → Enable exceptions.
- **Try:** untick "Show warnings and suggestions" (`#show-warnings`); toggle 68020.
- **Works:** warnings vanish from Problems; toggles show toasts and `aria-pressed`/"On/Off" in the menu; assembly is invalidated (Run disabled until reassembly).
- **Bombadil:** ◐

## Simulator

### Run / Pause
- **Where:** Simulator tab `.run-button`, F5, Project → Run program.
- **Try:** assemble, Run; on a looping program click Pause.
- **Works:** `#sim-status` goes Running → SIMHALT / Terminated / Exception / Paused; button label is "Pause" exactly while running; disabled with "No program loaded".
- **Bombadil:** ✅ `runButtonMatchesStatus`, `noProgramMeansNoRun`, `simulatorNeverCrashes`

### Step over / Trace into / Run to cursor
- **Where:** `[data-action="step-over"]` F10, `[data-action="step-into"]` F11, `[data-action="run-to"]`.
- **Try:** Trace into once; Step over a `BSR`; place the editor cursor on a later line and Run to cursor.
- **Works:** Trace into advances `#executed` by exactly 1 and moves `#sim-pc`; Step over returns after the subroutine; Run to cursor stops on that line (toast if the line has no instruction).
- **Bombadil:** ✅ `stepIsSingle`, `pcReadoutsAgree` · ◐ step over, run to cursor

### Rewind
- **Where:** `[data-action="undo"]` (Rewind).
- **Try:** Trace into, then Rewind.
- **Works:** registers, `#sr-value`, `#executed` and console return to their pre-step values; trace row removed.
- **Bombadil:** ✅ `rewindUndoesStep`

### Reload program
- **Where:** `[data-action="reload"]`.
- **Try:** run, then Reload.
- **Works:** `#executed` 0, PC at entry, console "Program reloaded.", trace empty, status not Running.
- **Bombadil:** ✅ `reloadResetsRun`

### Auto trace and Trace log
- **Where:** `#auto-trace` checkbox; Simulator → Trace tab (View → Trace log); Clear trace.
- **Try:** enable Auto trace, Run; open Trace.
- **Works:** program steps visibly at the Simulator-options delay; `.trace-row` count ≤ `#executed`, newest first.
- **Bombadil:** ✅ `traceBoundedByExecuted` · ◐ auto trace

### Breakpoints
- **Where:** gutter dots (`.breakpoint-dot`, editor and Simulator source), Breakpoints tab (View → Breakpoints), Clear all, per-row Remove.
- **Try:** set a dot on `SIMHALT`, Run.
- **Works:** dot gets `.set`; console "Breakpoint at FILE:line" and run stops before that line; tab badge equals `.breakpoint-row` count (the tab lists them once a program is assembled); breakpoints follow line edits and persist.
- **Bombadil:** ✅ `breakpointBadgeMatchesTable`, `breakpointsPointIntoFiles` · ✗ stops-at-breakpoint

### Debugger demo
- **Where:** Help → Debugger demo, "Try the debugger demo" in the Simulator's empty state, and `/app/?demo=debugger` (linked from the landing page).
- **Try:** open it, then Trace into (the coach button or F11) three times and Run.
- **Works:** adds `DEBUGDEMO.X68` beside the existing files, sets a breakpoint on its `BSR` (line 5), assembles and runs to it. `.demo-coach` has `data-phase` `break` → `inside` (A7 `00FFFFFC` and `.changed`, the coach shows the pushed return address, one `.call-frame` ADDTWO) → `returned` (A7 `01000000`) → `done` (SIMHALT). If the open file has unsaved edits it asks first and saves them in the browser; declining changes nothing. An edited `DEBUGDEMO.X68` is only replaced after "Replace the existing file". The coach's values are read from the simulator, not scripted.
- **Bombadil:** ◐ (reachable from the Help menu)

### CPU registers and flags
- **Where:** right panel `#cpu-registers` (`.register-cell`), `#cpu-flags`, `#sr-value`, `#cpu-pc`/`#cpu-us`/`#cpu-ss`.
- **Try:** step; click a register and enter a value.
- **Works:** changed registers get `.changed`; edited value shows in `.register-cell b`; PC matches `#sim-pc`.
- **Bombadil:** ✅ `pcReadoutsAgree`, `rewindUndoesStep` (reads registers) · ✗ register edit (uses `prompt()`)

### Memory view
- **Where:** Memory tab (View → Memory): address `#memory-address-input` + Go, Row/Page buttons, `#memory-rows`, `#memory-live`, Fill / Copy / Save.
- **Try:** Go to `1000`; edit a `.memory-byte`; Fill a range.
- **Works:** rows start at the address; ASCII column matches hex bytes; edited byte persists in the CPU; bad input restores the old value with a toast; Fill and Save prompt for address and length (Fill also for the byte); Copy puts the rows currently shown on the clipboard as hex.
- **Bombadil:** ✅ `memoryAsciiMatchesHex` · ✗ Fill / Save (prompts), Copy (clipboard)

### Stack view
- **Where:** Stack tab (View → Stack); Lower / Higher addresses, Follow SP.
- **Try:** step a `BSR`.
- **Works:** `.sp-highlight` word at SP; "Call frames" counter increments.
- **Bombadil:** ◐

### Symbol table
- **Where:** Symbols tab (View → Symbol table), Copy table.
- **Works:** one `.symbol-row` per label with value and defining line.
- **Bombadil:** ◐

### Console and program input
- **Where:** `#sim-console` pane; input form `#terminal-form` / `#terminal-input`; Clear, Save log, font − / +, drag or ↑/↓ on `.console-resizer`.
- **Try:** run a program using TRAP #15 task 4; type a number and press Enter.
- **Works:** status "Waiting for input" with the input box shown; after Enter the program resumes and echoes; Save log downloads `sim68k.log`; font and size stay in range.
- **Bombadil:** ✅ `waitingForInputHasPrompt` · ◐ answers via `answer`; clear, log, font, resize ◐/✗

### Output window and graphics
- **Where:** Output tab (View → Output window); `#graphics-canvas`; Clear text / Clear graphics; Esc leaves full-screen mode.
- **Try:** run a program using graphics TRAP tasks.
- **Works:** canvas shows the drawing; Clear graphics restores the background; TRAP #15 task 33 with D1 = 2 sets `body.output-expanded`, and Esc removes it; ReadMouse (task 61) returns the pointer position over the canvas. (Mouse button state is not checked.)
- **Bombadil:** ✗ (view opened, no graphics program)

### Hardware board
- **Where:** Hardware tab (View → Hardware): switches `[data-switch]`, push buttons `[data-button]`, LEDs, seven-segment, IRQ `[data-irq]`, Reset board.
- **Try:** flip switch 0 while a program polls `$E00012`.
- **Works:** program reads the switch; LEDs / seven-segment reflect writes; IRQ needs exceptions enabled.
- **Bombadil:** ◐

### Simulator keyboard
- **Where:** keys pressed on the Simulator tab outside inputs go to the program (TRAP tasks 5, 7, 19).
- **Works:** a polling program sees the key; task 24 can turn IDE shortcuts off.
- **Bombadil:** ✗

### Simulator options
- **Where:** Options → Simulator options…, Options → 10 million instruction limit.
- **Try:** change history size or exceptions.
- **Works:** status "Simulator settings changed. Reassemble to apply."; limit stops runaway loops with a console message.
- **Bombadil:** ◐

## Project and files

### Source file list
- **Where:** sidebar SOURCE FILES (`.tree-file[data-file]`), ＋ New source, Close file (File menu).
- **Try:** New source `INC`, switch files, Close file.
- **Works:** active file has `.tree-file.active` and matches `.active-file`; status bar "N source files" equals the list.
- **Bombadil:** ✅ `sourceCountMatchesTree`, `activeFileHighlighted`, `autosaveMatchesFileList`

### Save / Save as
- **Where:** Save button, File → Save (Ctrl+S), File → Save as….
- **Try:** edit, Ctrl+S; Save as `COPY`.
- **Works:** `●` clears; status "Saved NAME in this browser" (or "to your account" when signed in); Save as adds `COPY.X68` and switches to it.
- **Bombadil:** ✅ Save as via `file` action + `autosaveMatchesEditor`, `breakpointsPointIntoFiles` · ◐ Save (random clicks only)

### Open files / include files
- **Where:** File → Open files… (Ctrl+O), ↥ button, Project → Add include file….
- **Try:** pick a `.X68` (or `.S68` to open in EASyBIN).
- **Works:** file added and active; replacing an existing name asks first.
- **Bombadil:** ✗ (file chooser)

### Project data (binary files)
- **Where:** Project → Add binary data…; sidebar PROJECT DATA (`[data-bin]`).
- **Works:** file listed; usable by `INCBIN` and TRAP file I/O (task 52 creates a data file and it is listed at once; task 57 removes it); clicking opens it in EASyBIN.
- **Bombadil:** ✗

### Downloads
- **Where:** per-file ⬇ (`[data-download-file]`), Download all (`[data-download-category]`, zip), File → Download source, File → Print source.
- **Works:** file or zip download; print shows the source only.
- **Bombadil:** ◐ (clicked; downloads not checked)

### Export / Open project
- **Where:** File → Export project… / Open project….
- **Try:** export, change something, open the exported JSON.
- **Works:** `NAME.easy68k.json` downloads; opening asks to replace, restores files and binaries, clears breakpoints; invalid JSON gives a toast.
- **Bombadil:** ✗ (file chooser)

### Local autosave
- **Where:** automatic; label `.autosave` ("Saved locally" / "Autosave off" / "Not saved"); toggle in Options → Editor options….
- **Try:** edit, reload the page; edit in two tabs.
- **Works:** `localStorage['web68k-studio-v1']` holds the editor text; text survives reload; a second tab's edit switches this tab to "Not saved" with a conflict message.
- **Bombadil:** ✅ `autosaveMatchesEditor`, `autosaveMatchesFileList`, `editorSurvivesReload` · ✗ two-tab conflict

### Editor options
- **Where:** Options → Editor options… (font size, tab width, theme, autosave).
- **Works:** `#source-editor` font and tab size change; `body[data-theme]` flips; settings persist.
- **Bombadil:** ◐

## Account and cloud

### Sign in / Sign up
- **Where:** top-right Sign in / Sign up (only with `VITE_CLERK_PUBLISHABLE_KEY`); landing "Sign in" → `/app/?sign-in`.
- **Works:** Clerk modal; when signed in, a "Cloud files" button and user menu replace them, and Save goes to the account; signed-in state survives a reload; `?sign-in` opens the modal and is removed from the URL; signing in or up returns to `/app/`; "Sign-in unavailable" if Clerk fails to load.
- **Driver:** fake Clerk (see Test build); the real Clerk modal and JWTs are not exercised.
- **Bombadil:** ✅ `accountControlsMatchSession`

### Cloud files
- **Where:** "Cloud files" button → dialog: Save `NAME` to account, include .BIN attachments, search, per-file Open / History / Delete.
- **Try:** Open a cloud file, edit it, Save or wait for autosave, then reopen it from Cloud files. Run `npm run test:features` for the Cloud files workflow, the queued Save and Cloud Open regressions, and the everyday saving workflows (imported project, Close file, reload, newer account copy with download, history restore, sign-out, leaving the page).
- **Works:** status "Saved NAME to your account"; later edits autosave to the cloud; Open asks before replacing a local file and shows the saved source after a reload; attachments are stored when ticked; each user sees only their files; search filters; Delete asks, then removes the row.
- **Cloud autosave link:** autosave writes only the local document that was saved to or opened from the account in this sign-in session. Importing a project, opening a disk file with the same name, Close file or New source starts a new document that is not linked, so its edits never autosave over the account copy. After a reload, sign-out, or a write from another device ("Cloud autosave paused…"), the status says autosave is paused. Save then compares: if the account copy matches, it relinks without asking; if it differs, a review dialog says so (and whether it changed after this tab saved it), shows both line counts and the first differing line, and offers Keep account copy (focused; Escape), Download account copy, or Replace account copy.
- **History:** the server keeps the account copy that a reviewed replacement overwrites, plus a checkpoint of ordinary saves at most every 15 minutes; the newest 5 per file (source text only, not attachments), while the account has room: near the 10 MiB limit the oldest history is removed first, and the review dialog says when the copy being replaced will not fit (Download it first). Cloud files → History lists them; Open version puts one in the editor without changing the account, and Save (with review) restores it. Deleting a cloud file deletes its history. Needs migrations `0003_source_history.sql` through `0006_attachment_measured_key.sql`. Saving and deleting each commit as one database transaction, so a failed request changes nothing and a delete never removes the history of a file created again under the same name.
- **Account limits (sized for the Cloudflare free plan):** 10 MiB of source text per account, history included. When a save would go over, the oldest history is trimmed first; only current files can make a save fail ("Your account can store up to 10.0 MiB of source text…"). Attachments: 1 MiB per file, 5 MiB per source, 20 MiB per account. The limits are checked in the same database statement as each write, so saves from two tabs at once cannot together exceed them. Cloud files shows current usage. Attachments whose size is not known for their current set (saved before size tracking, whichever form of 0004 ran, or by an earlier Worker after a rollback) are measured from storage, up to 10 per request, the next time the account is listed or saves attachments; any not yet measured are left out and Cloud files says so. While any are unmeasured, a save that adds attachments to another file is refused until they can be read; plain saves, removing attachments, and replacing the unmeasured set still work. The attachment checkbox is disabled when the project has no .BIN files, so it can no longer clear the cloud attachments by accident.
- **Autosave rate:** cloud autosave writes each file at most once every 30 seconds (2 s in the test build), counted from this tab's last write of that file (including a Save that finished while the autosave waited); other tabs and devices keep their own interval. It skips writes when the account already has the same text, and writes pending edits at once when switching files or hiding the tab, including an autosave already waiting behind another save; a write started while the page is closing is best effort. A failed autosave is shown again when that file is reopened (with what this browser keeps at that moment), until a Save from the toolbar or Cloud files succeeds. Cloud messages say when this browser could not keep the edits either (another tab, full storage, local autosave off). Local autosave and Save are immediate.
- **Leaving the page:** with local autosave off, or blocked by another tab, or with unexported EASyBIN edits (including a byte still being typed and S-record text not yet loaded), the browser asks before leaving if reloading would lose them. Saving or exporting the S-record, binary or split files clears the EASyBIN warning only when the export range covers every byte.
- **Bombadil:** ✅ `cloudSaveStoresEditor`, `cloudOpenShowsCloudCopy`, `cloudBurstKeepsLastEdit` (edits racing Save and autosave), `noCloudConflicts`, `cloudSurvivesReload` · ◐ search, delete, attachments

## EASyBIN

### Binary / S-record utility
- **Where:** EASyBIN tab: New, Open file, Load S-record (paste into `#bin-srecord`), Save S-record; base/entry/end/length/format/split fields; byte grid `.bin-byte`; Go to, Fill, Copy, Export BIN, Export split.
- **Try:** paste the S-record from the build dock, Load S-record, edit a byte, Save S-record.
- **Works:** stat cards show start/end/bytes (BYTES is the address span: Hello is 28, not the 26 assembled, because SIMHALT writes both words at its own address as in EASy68K); edited byte updates its ASCII; exports download `.S68` / `.bin` / split files.
- **Bombadil:** ◐ (clicks only)

## Help

### Quick reference / Instruction set / About
- **Where:** Help button, Help menu, sidebar "Keyboard shortcuts".
- **Works:** `#dialog` opens; `#dialog-title` is "easier68k Workbench", "68000 instruction set" or "About easier68k"; close with ✕.
- **Bombadil:** ◐

### Keyboard shortcuts
| Key | Action | Bombadil |
| --- | --- | --- |
| F9 | Assemble | ◐ `key` action |
| F5 | Run / pause | ◐ `key` action |
| F10 / F11 | Step over / trace into | ◐ `key` action |
| Ctrl+S | Save | ✗ |
| Ctrl+O | Open files | ✗ |
| Ctrl+F / Ctrl+H | Find / replace | ✗ |
| Tab (editor) | Insert spaces | ✗ |
| Enter (memory / EASyBIN address) | Go | ✗ |
| Esc | Leave full-screen output | ✗ |

### Samples
- There is no samples menu. A fresh profile starts with the Hello demo only. The driver has its own samples (`npm run drive -- load hello|subroutine|input|divzero|spin|memory|broken`).

---

## Coverage gaps

No property yet for: stopping at breakpoints, step over and run to cursor, register and memory edits / fill / save (`prompt()`), clipboard actions, Ctrl shortcuts and Tab, graphics output, simulator keyboard, hardware board, settings dialogs and their persistence, file choosers (open files, project import, binary data), project export round-trip, downloads, two-tab conflict, EASyBIN, cloud search / delete / attachments, and the real Clerk sign-in (only the fake is tested).

## Bombadil actions to lift into a reusable driver

From `test/bombadil/ide.spec.ts`:

- `load(source)`: replace the active file's text and fire `input`.
- `mutate(kind, n, token)`: delete, duplicate, swap, insert or append source lines.
- `key(name)`: send a keydown to the focused element (F5/F9/F10/F11).
- `sim(action)`: click an enabled simulator button by `data-action`.
- `view(name)`: open the Simulator tab and a sub-view.
- `file(command, reply)`: run a File command and answer its `prompt()`/`confirm()`.
- `switch(n)`: activate the n-th source file.
- `answer(text)`: type into `#terminal-input` and submit.
- `cloud(kind, arg)`: sign in as Ada if needed, then `save`, `open [name]`, `burst <steps>` (save, then edits / Save clicks / pauses, then wait for autosave) or `sign-out`; outcome in `window.__cloudAction`.

The `ide` extractor (DOM state → plain object) is the matching read side.
