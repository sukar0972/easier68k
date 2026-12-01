# easier68k

A browser workspace for editing Motorola 68000 assembly, running a teaching simulator, and converting binary and Motorola S-record files. The original EASy68K Windows sources and documentation are available in the upstream repository.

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

## Self-host or deploy to Cloudflare

Run `npm ci && npm run build` and serve `dist/` at the root of any static web host. The editor, assembler, simulator, and browser autosave work in this build. Use `npm start` if your installation also needs the Node server's `/api/assemble` endpoint.

For Cloudflare Workers, the included `wrangler.jsonc` deploys the same `dist/` as static assets and routes cloud file requests to the Worker. Run `npx wrangler login` once, then run `npm run build && npx wrangler deploy`. For automatic deployments, connect the GitHub repository in Workers Builds and set the production branch to `main`, the build command to `npm run build`, and the deploy command to `npx wrangler deploy`.

### Optional sign-in

Set `VITE_CLERK_PUBLISHABLE_KEY` for your Clerk application before building to enable the account controls. For local development, Clerk's CLI can write the publishable key to `.env.local`. Use a development key for local testing and a production key for your configured public domain. The frontend uses only the publishable key.

Guest mode supports editing, assembling, running, autosave, and project import/export. The landing page is at `/` and the editor is at `/app/`. Signed-in users can open **Cloud files** in the editor toolbar to save, open, and delete individual `.X68` and `.ASM` source files. **Save** saves the active source file to your account when signed in, or to this browser as a guest. Use **File → Download source** for a file copy. Cloud storage accepts up to 200 files per account and 256 KiB per file. It stores source text, filenames, and revision metadata. Binary files, settings, breakpoints, and simulator state remain local.

For your own Cloudflare deployment with cloud saves, replace the D1 database ID and `CLERK_ISSUER` in `wrangler.jsonc` with your database and Clerk Frontend API origin. Apply the schema with `npx wrangler d1 migrations apply easier68k-source --remote` before deploying. Set `VITE_CLERK_PUBLISHABLE_KEY` to the matching Clerk instance at build time. The Worker verifies session tokens against that instance's public keys.

## Editor and assembly

Open `.X68` or `.asm` source files, add include files and binary assets, and assemble with F9. Assembly runs in the browser with `src/asm/assembler.js`, a JavaScript port of the EASy68K 5.16 assembler (Edit68K, GPL). It takes the same syntax and directives, including macros, conditional assembly, structured `IF`/`WHILE`/`REPEAT`/`FOR`/`DBLOOP` statements, `REG`, `INCLUDE`, `INCBIN`, `OFFSET`, `SECTION` and `OPT`, and writes EASy68K's listing (`.L68`) and S-record (`.S68`) formats. Diagnostics use EASy68K's messages and point to the source file and line. One extension: `DC` also accepts double-quoted strings.

Source and binary assets can be exported together as a project JSON file. Autosave keeps the project in this browser's local storage. Export a project to back it up or move it to another browser.

## Simulator

F5 runs or pauses, F10 steps over, and F11 traces into an instruction. Set breakpoints from either source gutter. The simulator also provides run to cursor, reload, instruction rewind, editable registers and memory, stack inspection, symbols, and a recent execution trace. History size applies after reassembly. The toolbar shows instructions executed and Sim68K's cycle count; the register panel shows both stack pointers (US and SS).

The simulator CPU (`src/cpu/sim68k.js`) is a JavaScript port of EASy68K's own Sim68K 5.16 CPU code (RUN.CPP, UTILS.CPP, CODE1-9.CPP). It keeps Sim68K's behaviour where it differs from a real 68000: memory starts filled with `$FF`, SR starts at `$2000` with the user stack at `$00FF0000` and the supervisor stack at `$01000000`, condition codes follow Sim68K's `cc_update` (for example `ABCD`/`SBCD`/`NBCD` invert N and V, and `ASL`'s V flag for large counts), cycle counts are Sim68K's, and errors halt with Sim68K's messages, such as `Address Error: Instruction at 1004 accessing address 2001`. `SIMHALT` halts; running again continues after it, as pausing and running does in Sim68K. Simulator options → *Enable exceptions* is Sim68K's Exceptions option: off by default, and when on, exceptions go through the vector table. Bit-field instructions run when the program is assembled with the 68020 option or `OPT BIT`.

`test/sim68k-oracle.test.js` builds Sim68K's original C++ CPU sources natively (`test/oracle/`, needs `g++`) and checks that the port leaves the same PC, SR, registers, both stack pointers, cycle count, memory writes and messages after every instruction of 1,500 random programs and every example.

Browser TRAP #15 handlers cover text output, queued keyboard input and key-state polling, mouse coordinates relative to the graphics canvas, time and delay, drawing, pixel reads, flood fill, drawing modes and double buffering, screen resizing, text cursor positioning, project-backed file operations (programs can read editor source files but cannot change or delete them), and WAV playback. The output area expands for simulated full-screen mode; Escape restores the workbench. As in Sim68K, a task number it does not know is a TRAP exception, and a value a task does not take is ignored. The printer, font, text-window scrolling and IRQ tasks (10, 21, 22, 25, 60, 62) do nothing here. Text rendering and browser audio do not reproduce every Windows behavior.

The hardware board uses these fixed memory addresses:

| Device | Address | Behavior |
| --- | --- | --- |
| Eight seven-segment masks | `$E00000` through `$E0000E`, every second byte | Program output, displayed as hexadecimal segment masks |
| Eight LEDs | `$E00010` | Program output |
| Eight toggle switches | `$E00012` | High bit corresponds to the left switch |
| Eight push buttons | `$E00014` | Active low while held |

Hardware outputs participate in instruction rewind. Hardware inputs reflect the current physical controls. With exceptions enabled, the Hardware view can request autovectored interrupts at levels 1–7. The push buttons remain active-low memory-mapped inputs. Timed IRQs and configurable device addresses are unavailable.

## EASyBIN

Open or paste S-records, or load binary files, to inspect and edit bytes. Go and row buttons browse the data without changing its base address. Source address deliberately relocates the data. End address and output length select the export range and survive navigation. Binary, S-record, and 1/2/4-lane split exports use the same range. Entry addresses must fit the selected S1/S2/S3 format. Export ranges are limited to 16 MiB.

## Checks

```sh
npm test
npx playwright install chromium
npm run test:browser
```

`npm test` covers assembly output, diagnostics, server errors, the development API, hardware memory, history, keyboard state, and binary conversions. It also compares the simulator with EASy68K's own Sim68K code, as described above. Browser tests cover execution, breakpoints, input, asynchronous cancellation, stale builds, hardware controls, graphics, and binary navigation/export. To use an existing Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable path.

## Original project

The original editor was written by Tim Larson, with assembler work by Paul McKee and Charles Kelly. The original simulator includes work by Paul McKee, Charles Kelly, and Eric Nelson. EASyBIN was written by Charles Kelly. See `License.txt` and `GNU General Public License.htm` for licensing, and the [original EASy68K repository](https://github.com/ProfKelly/EASy68K) for the Windows sources, documentation, and build instructions.

The workbench uses Bootstrap 5.3.8 from npm. Vite bundles its CSS and dropdown JavaScript locally, so the UI does not depend on a CDN.
