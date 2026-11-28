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

Open `.X68` or `.asm` source files, add include files and binary assets, and assemble with F9. The native assembler emits Motorola S-records and resolves the `END` address using the addresses of the emitted machine code. `REG` aliases, `INCLUDE`, and `INCBIN` are available. Diagnostics point to the source file and line that caused the error.

Source and binary assets can be exported together as a project JSON file. Autosave keeps the project in this browser's local storage. Export a project to back it up or move it to another browser.

## Simulator

F5 runs or pauses, F10 steps over, and F11 traces into an instruction. Set breakpoints from either source gutter. The simulator also provides run to cursor, reload, instruction rewind, editable registers and memory, stack inspection, symbols, and a recent execution trace. History size applies after reassembly. Exception reporting controls diagnostic detail; it does not enable native exception-vector emulation.

The simulator uses `@specy/s68k`, an educational source interpreter. Its instruction addresses and listing can differ from native machine-code addresses. Exported S-records always use native addresses. The simulator does not execute imported S-records or self-modifying machine code. The 68020 assembly option enables native exports, including bit-field instructions; those instructions are not supported by the teaching simulator. A successful native build can therefore have simulator warnings and no runnable program.

Browser TRAP #15 handlers cover text output, queued keyboard input and key-state polling, mouse coordinates relative to the graphics canvas, time and delay, drawing, pixel reads, flood fill, drawing modes and double buffering, screen resizing, text cursor positioning, project-backed file operations (programs can read editor source files but cannot change or delete them), and WAV playback. The output area expands for simulated full-screen mode; Escape restores the workbench. Tasks not implemented by the bundled core or browser report an error rather than silently succeeding. Text rendering and browser audio do not reproduce every Windows behavior.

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

`npm test` covers assembly output, diagnostics, server errors, the development API, hardware memory, history, keyboard state, and binary conversions. Browser tests cover execution, breakpoints, input, asynchronous cancellation, stale builds, hardware controls, graphics, and binary navigation/export. To use an existing Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable path.

See [QA.md](QA.md) for the complete workbench audit, repairs, and verification limits.

The [deep execution audit](DEEP_AUDIT.md) documents independent CPU reference tests, confirmed interpreter/debugger defects and repairs. The simulator uses a locally patched s68k 3.2.0 build; [rebuild instructions](vendor/s68k/PATCHES.md) include source provenance and the patch.

## Original project

The original editor was written by Tim Larson, with assembler work by Paul McKee and Charles Kelly. The original simulator includes work by Paul McKee, Charles Kelly, and Eric Nelson. EASyBIN was written by Charles Kelly. See `License.txt`, `GNU General Public License.htm`, and the bundled help for original licensing and credits. Desktop compilation instructions remain in `Instructions.txt`.

The workbench uses Bootstrap 5.3.8 from npm. Vite bundles its CSS and dropdown JavaScript locally, so the UI does not depend on a CDN.
