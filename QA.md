# Workbench verification — 22 October 2026

Branch: `bootstrap-5-upgrade`.

Current result after the deep investigation: production build passed, all 73 Node tests and all 70 browser tests passed, including 106,852 independent CPU vectors. See [DEEP_AUDIT.md](DEEP_AUDIT.md) for the newly discovered defects, fixes, provenance and remaining limits.

The audit combines the shared T3 browser at the Tailscale URL with the repository's Chromium/Playwright workflow. The live browser was used to inspect Editor, EASyBIN, and all eight simulator views. Automated checks exercise actual assembly, execution, memory, uploads, downloads, clipboard access, Canvas and Web Audio.

## Coverage

| Area | Checks |
| --- | --- |
| Memory | Both hex digits fit at 1280, 800, 600 and 390 CSS pixels; Go and Enter; row/page navigation; row count; byte editing and ASCII; invalid/protected bytes; end of 24-bit space; live refresh; fill; copy; binary save; rewind; cancelled/oversized ranges. |
| Source debugger | Run/pause, F5, F9, F10, trace into, step over subroutines, run to cursor, breakpoints and resume, removal/clear, reload, stale assembly responses, failed builds, asynchronous cancellation. |
| Stack and CPU | Active subroutine frames, stack paging and following SP, editable registers, instruction/poke rewind, register panel across views. |
| Hardware | Program-driven LEDs and segment masks, manual masks, switches, active-low momentary buttons, reset and memory agreement. |
| Output | Text, numeric input and formatting, queued keys, clear/save log, graphics clear, screen resize, fullscreen/Escape, time/delay. |
| Graphics | Pixel drawing/reads, filled and unfilled rectangles/ellipses, lines, pen position/width, flood fill, raster operations, double buffering and repaint, text cursor position. |
| Trace and symbols | Instruction rows, clearing trace, preserving trace during poke rewind, symbol display/copy and clipboard-denial feedback. |
| Editor | New/open/close, Save and Save as downloads, undo/redo, Find/Find next, replace all, comment/uncomment, select all, font/tab/theme settings. |
| Projects | Multiple source files, INCLUDE and INCBIN, binary assets, import/export round trips, autosave/reload, disabled autosave, malformed/empty import rejection without losing the current source. |
| Build output | Diagnostics and source navigation, warning visibility, listing/S-record/symbol downloads, artifact selection, Problems on narrow screens, dock close. |
| EASyBIN | Binary and S-record uploads, pasted records, checksum rejection, byte editing, ASCII, relocation, entry address, navigation, output end/length, zero padding, S1/S2/S3 exports, 1/2/4-lane downloads, fill/copy/New. |
| File tasks | Create/write/seek/read/close/delete, close all, existence including empty files, reading imported project data, file-dialog results. |
| Audio tasks | Both standard and DirectX-compatible browser paths: WAV decoding/playback, load/play by index, loop, stop, stop all, missing-file failure. Assertions observe actual Web Audio source starts. |
| Settings and navigation | All View and Help menu entries, keyboard menu navigation, warning/history persistence, auto trace delay, cancellation, exception-reporting preference, 68020 native export with simulator limitations. |
| Printing and layout | Print command dispatch and complete 200-line source in print layout; sidebar resizing; editor usability at 1280/800/600 pixels. |
| Core/API | Native entry addresses and REG aliases, source/include diagnostics, sparse ORG, hardware/history, S-record conversions and range validation, keyboard/raster logic, production/development assembly APIs and HTTP error recovery. |

## Repairs made during the audit

- Corrected Bootstrap padding and font overrides that clipped memory/binary hex cells.
- Kept invalid byte edits consistent with actual memory and added Enter navigation.
- Bounded memory display at the end of the address space and made range dialogs cancel safely.
- Preserved the instruction trace when rewinding manual register/memory edits.
- Displayed source addresses for every assembled instruction.
- Refreshed hardware output state after reset and contained the eight segment masks within their panel.
- Preserved Find/comment selections when focus returns to the editor.
- Rejected malformed/empty projects before replacing the current project.
- Preserved the most recent saved project when disabling autosave.
- Downloaded the source from Save as and reported clipboard failures accurately.
- Persisted newly created empty files and recognized them in existence/delete operations; file handles reuse the lowest free slot.
- Answered the standard sound-loading task with the response shape required by the interpreter.
- Closed the sidebar on transition to a narrow viewport, restored Problems access there, and corrected artifact selection styling.
- Added a full-source print view and a bundled data-URL favicon.

## Reproduce

```sh
npm test
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/home/sull/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome npm run test:browser
```

The browser command builds production assets before testing. `test/browser/audit.spec.js` adds 32 audit scenarios to the 12 existing browser scenarios; `test/core.test.js` contains 14 core/API scenarios.

## Additional program-stepping audit — 23 October 2026

Added 14 complete programs in [`examples/stepping`](examples/stepping/README.md), with independently worked-out instruction paths and expected values. The new browser scenarios check 158 forward instruction steps, all 16 registers after each step, program counter and source highlight, selected flags/memory writes, call frames, and input/output tasks. They rewind all 158 steps and compare each program's Run result with its single-stepped result. All 14 scenarios passed. The nested-subroutine program was also stepped through in the shared browser, with correct nested returns, restored A7 and D0 = 21.

The exact programs and expected values are in `test/fixtures/stepping-programs.js`; the UI checks and attached execution transcripts are produced by `test/browser/stepping.spec.js`.

## Limits of this verification

This is a Chromium audit of the implemented browser workbench, not an exhaustive test of every 68000 instruction or every input combination. Firefox, Safari, audible speaker output and physical printer output were not verified. Audio execution and print layout were verified in the browser.

The documented interpreter limits still apply: source instruction addresses differ from native output; imported S-records and self-modifying machine code cannot execute; 68020 exports may have no runnable simulation; unsupported Windows/device tasks report errors. The segment display shows hexadecimal masks, as described in the README.
