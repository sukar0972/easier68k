# Web68K

A browser workspace for editing Motorola 68000 assembly, running a teaching simulator, and converting binary and Motorola S-record files. The original EASy68K Windows source distributions and help are preserved in the ZIP files in this repository.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The server listens on this machine only; use `npm run dev -- --host` to expose it to your network. The development server includes `/api/assemble`; no second server is needed.

For a production build:

```sh
npm run build
npm start
```

The production server listens on `http://127.0.0.1:41873`. Set `PORT` to choose another port. Restart the Node process after changing backend code. Node may print an experimental WebAssembly module warning.

## Editor and assembly

Open `.X68` or `.asm` source files, add include files and binary assets, and assemble with F9. Assembly runs in the browser with `src/asm/assembler.js`, a JavaScript port of the EASy68K 5.16 assembler (Edit68K, GPL). It takes the same syntax and directives, including macros, conditional assembly, structured `IF`/`WHILE`/`REPEAT`/`FOR`/`DBLOOP` statements, `REG`, `INCLUDE`, `INCBIN`, `OFFSET`, `SECTION` and `OPT`, and writes EASy68K's listing (`.L68`) and S-record (`.S68`) formats. Diagnostics use EASy68K's messages and point to the source file and line. One extension: `DC` also accepts double-quoted strings.

Source and binary assets can be exported together as a project JSON file. Autosave keeps the project in this browser's local storage. Export a project to back it up or move it to another browser.

## Simulator

F5 runs or pauses, F10 steps over, and F11 traces into an instruction. Set breakpoints from either source gutter. The simulator also provides run to cursor, reload, instruction rewind, editable registers and memory, stack inspection, symbols, and a recent execution trace. History size applies after reassembly. Exception reporting controls how much detail is printed when a program stops.

The simulator (`src/cpu/`) runs the assembled machine code from a 16 MB memory, so addresses in the simulator, the listing and the S-record agree, and programs can modify their own code. `SIMHALT` is EASy68K's `$FFFF $FFFF` word pair. Exceptions (illegal instruction, division by zero, address error, CHK, TRAPV, privilege, line A/F, `TRAP #0`-`#14`) go through the vector table when the program has set the vector, and otherwise stop the program with a message. The 68020 assembly option assembles bit-field instructions for export; the simulator is a 68000 and stops on them.

Browser TRAP #15 handlers cover text output, queued keyboard input and key-state polling, mouse coordinates relative to the graphics canvas, time and delay, drawing, pixel reads, flood fill, drawing modes and double buffering, screen resizing, text cursor positioning, project-backed file operations (programs can read editor source files but cannot change or delete them), and WAV playback. The output area expands for simulated full-screen mode; Escape restores the workbench. Tasks the simulator or browser does not implement report an error rather than silently succeeding. Text rendering and browser audio do not reproduce every Windows behavior.

The hardware board uses these fixed memory addresses:

| Device | Address | Behavior |
| --- | --- | --- |
| Eight seven-segment masks | `$E00000` through `$E0000E`, every second byte | Program output, displayed as hexadecimal segment masks |
| Eight LEDs | `$E00010` | Program output |
| Eight toggle switches | `$E00012` | High bit corresponds to the left switch |
| Eight push buttons | `$E00014` | Active low while held |

Hardware outputs participate in instruction rewind. Hardware inputs reflect the current physical controls. The web board does not emulate automatic IRQs or configurable device addresses.

## EASyBIN

Open or paste S-records, or load binary files, to inspect and edit bytes. Go and row buttons browse the data without changing its base address. Source address deliberately relocates the data. End address and output length select the export range and survive navigation. Binary, S-record, and 1/2/4-lane split exports use the same range. Entry addresses must fit the selected S1/S2/S3 format. Export ranges are limited to 16 MiB.

## Checks

```sh
npm test
npx playwright install chromium
npm run test:browser
```

`npm test` covers assembly output, diagnostics, server errors, the development API, hardware memory, history, keyboard state, and binary conversions. It also runs every example program and 300 random instruction mixes on both the new simulator and the previous `@specy/s68k` source interpreter (a development dependency only) and checks that registers, flags, memory and output agree after every instruction. Browser tests cover execution, breakpoints, input, asynchronous cancellation, stale builds, hardware controls, graphics, and binary navigation/export. To use an existing Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable path.

See [QA.md](QA.md) for the complete workbench audit, repairs, and verification limits.

The [deep execution audit](DEEP_AUDIT.md) documents independent CPU reference tests, confirmed interpreter/debugger defects and repairs. That audit was of the previous s68k-based simulator, which is now kept only as a test reference; [rebuild instructions](vendor/s68k/PATCHES.md) include source provenance and the patch.

## Original project

The original editor was written by Tim Larson, with assembler work by Paul McKee and Charles Kelly. The original simulator includes work by Paul McKee, Charles Kelly, and Eric Nelson. EASyBIN was written by Charles Kelly. See `License.txt`, `GNU General Public License.htm`, and the bundled help for original licensing and credits. Desktop compilation instructions remain in `Instructions.txt`.

The workbench uses Bootstrap 5.3.8 from npm. Vite bundles its CSS and dropdown JavaScript locally, so the UI does not depend on a CDN.
