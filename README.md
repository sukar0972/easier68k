# easier68k

A browser workbench for Motorola 68000 assembly with an editor, EASy68K-compatible assembler and simulator, and an EASyBIN tool for binary and Motorola S-record files.

## Run locally

Requires Node.js 24 or newer.

```sh
npm ci
npm run dev
```

Open the Vite URL and go to `/app/`. Press F9 to assemble, F5 to run or pause, F10 to step over, or F11 to trace into an instruction. Projects autosave in the browser and can be exported as JSON.

The site also has a user guide at `/docs/` (`docs/index.html`) and a feature tour at `/features/` (`features/index.html`), both written for students. Their screenshots are in `public/docs/img/`. To retake one, load the matching program from `examples/docs/` with `npm run drive`, take a screenshot, and crop off the project sidebar and status bar (x 327 to 1280, from y 42).

## Build and deploy

Run `npm run build` and serve `dist/` at the root of a static host, or run `npm start` to include the Node assembly API. The included Cloudflare Worker supports optional cloud saves using Clerk and D1. Configure `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_ISSUER`, and the D1 binding, then apply the database migrations before deploying.

## Tests

Run `npm test` (requires `g++` for the Sim68K comparison). For browser tests, run `npx playwright install chromium` and `npm run test:browser`.

`npm run test:fuzz` is an opt-in randomized UI check. It drives the IDE with [Bombadil](https://github.com/antithesishq/bombadil) (Linux and macOS) for two minutes against the properties in `test/bombadil/ide.spec.ts`, using the test build (a fake Clerk with test users and an in-memory cloud API, so nothing reaches a real auth instance or real user data). Pass a different limit with `test/bombadil/run.sh 10m`. Set `BOMBADIL_NO_SANDBOX=1` where Chrome cannot use its sandbox. On a violation the script prints the trace path; replay it with `npx bombadil browser inspect <trace>`.

## Driving the IDE

`npm run drive -- <command>` controls the IDE step by step in a long-lived session: the same test build and a headless Chromium. Each call is one command, so an agent can act, read the result, and decide the next step. To prove a change works:

```sh
npm run drive -- start                 # build, serve, open /app/ (later commands also start it)
npm run drive -- load hello            # a sample (hello subroutine input divzero spin memory broken) or a .X68 path
npm run drive -- press F9              # or: click "Project > Assemble"
npm run drive -- click Simulator
npm run drive -- click "Trace into"
npm run drive -- read registers        # also: state, memory 1000, console, breakpoints, status, storage
npm run drive -- screenshot proof.png
npm run drive -- stop
```

`click` takes the label a user sees ("File > Save as…" opens menus; `css=` selects directly). `dialog accept <text>` answers the next prompt, `upload source <file>` supplies the file a chooser would, and `wait download <n>` waits for a download. `npm run drive -- help` lists everything. The session is private to the checkout and token-protected; `DRIVE_SESSION=<dir>` runs a separate one.

[FEATURES.md](FEATURES.md) says how to exercise each feature and what to check. `npm run test:features` drives every feature, including sign-in and cloud files against the fake Clerk and cloud API, checks the CLI itself, and saves screenshots to `test/driver/evidence/`.

## Credits and license

The assembler and simulator are ports of EASy68K 5.16. See the [original EASy68K repository](https://github.com/ProfKelly/EASy68K) for the Windows sources and docs, and [License.txt](License.txt) for the copyright and license notice. The full [GNU GPL v2 text](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html) is available from the Free Software Foundation.
