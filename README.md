# easier68k

A browser workbench for Motorola 68000 assembly with an editor, EASy68K-compatible assembler and simulator, and an EASyBIN tool for binary and Motorola S-record files.

## Run locally

Requires Node.js 24 or newer.

```sh
npm ci
npm run dev
```

Open the Vite URL and go to `/app/`. Press F9 to assemble, F5 to run or pause, F10 to step over, or F11 to trace into an instruction. Projects autosave in the browser and can be exported as JSON.

## Build and deploy

Run `npm run build` and serve `dist/` at the root of a static host, or run `npm start` to include the Node assembly API. The included Cloudflare Worker supports optional cloud saves using Clerk and D1. Configure `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_ISSUER`, and the D1 binding, then apply the database migrations before deploying.

## Tests

Run `npm test` (requires `g++` for the Sim68K comparison). For browser tests, run `npx playwright install chromium` and `npm run test:browser`.

`npm run test:fuzz` is an opt-in randomized UI check. It drives the IDE with [Bombadil](https://github.com/antithesishq/bombadil) (Linux and macOS) for two minutes against the properties in `test/bombadil/ide.spec.ts`, using a build without Clerk. Pass a different limit with `test/bombadil/run.sh 10m`. Set `BOMBADIL_NO_SANDBOX=1` where Chrome cannot use its sandbox. On a violation the script prints the trace path; replay it with `npx bombadil browser inspect <trace>`.

## Credits and license

The assembler and simulator are ports of EASy68K 5.16. See the [original EASy68K repository](https://github.com/ProfKelly/EASy68K) for the Windows sources and docs, and [License.txt](License.txt) for the copyright and license notice. The full [GNU GPL v2 text](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html) is available from the Free Software Foundation.
