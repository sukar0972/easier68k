# Execution correctness investigation — 23 October 2026

The earlier example-program passes were insufficient to establish general CPU correctness. This investigation found two interpreter defects and additional debugger, host I/O and binary-import defects. The repairs below are backed by regressions.

## Results

- **106,852 independently calculated CPU vectors passed**, grouped into 56 Node test scenarios.
- **73 Node tests passed** in total, including assembly/API and binary conversion checks.
- **70 browser tests passed**, including the 14 example programs and 12 new lifecycle/import regressions.
- Production build, JavaScript syntax checks and whitespace checks passed.
- Both CPU reproductions were run successfully in the live shared browser. Example sources are in `examples/regressions/`.
- The interpreter was rebuilt successfully using `scripts/rebuild-s68k.mjs`.
- A separate temporary clean installation using `npm ci --ignore-scripts` loaded the patched interpreter and passed the ASR carry/extend reproduction.

## Method

`test/instruction.test.js` runs real assembled instructions against an independent JavaScript/BigInt oracle. Expected results do not come from the interpreter or from comparing Run against Step. Inputs include boundary values, deterministic seeded values, all 32 XNZVC combinations for condition tests, signed overflow boundaries, and shift counts 0–67 plus 127 and 255. Shift reference counts are reduced modulo 64.

The vectors cover ADD, SUB, CMP, AND, OR, EOR, ADDX, SUBX at byte/word/long sizes; all eight shift/rotate families at all sizes; all Scc conditions; all conditional branches and DBcc conditions; signed/unsigned word multiplication and division; packed-decimal addition/subtraction. They check preserved upper register bytes, condition flags, cumulative zero, carry/extend, signed remainder and overflow. Selected arithmetic vectors are undone and replayed. Undefined division-overflow N/Z flags and BCD N/V flags are deliberately not asserted.

The original 14 example programs still receive 158 forward and 158 reverse UI state checks. Browser regressions separately check pending tasks, file operations and import failure recovery.

## Confirmed defects and repairs

### ASR carry and extend were wrong for large counts

Reproduction: D0 = `$FF`, D1 = 8, then `ASR.B D1,D0`.

The value correctly stayed `$FF`, but XNZVC was `$08` instead of `$19`: carry and extend were cleared. Word and long operations had the same defect at counts 16 and 32. Subsequent SCS/ADDX and carry-dependent branches could therefore be wrong.

The interpreter discarded the last bit shifted out when an arithmetic right-shift count reached the operand width. The patch preserves it. This agrees with the original bundled Sim68K implementation: `Sim68Kv5.16.1.zip`, `CODE7.CPP` and the `CASE_7` carry calculation in `UTILS.CPP`.

### Signed division could panic and poison the interpreter

Reproduction: D0 = `$80000000`, D1 = -1, then `DIVS.W D1,D0`.

The Rust implementation divided two signed 32-bit integers before checking whether the quotient fitted a signed word. This particular host division overflows before that check and panics inside WebAssembly; subsequent disposal could also fail with a borrow error. The correct simulated outcome is quotient overflow, an unchanged destination and V set.

The patch widens the internal calculation to 64 bits before division. Tests cover the boundary, undo/replay and reload/run recovery.

### Rewind left an obsolete input form

Rewinding a pending ReadNumber restored the CPU but left the terminal form visible. The UI now clears pending/resume state when undoing, and replaying the TRAP creates a fresh input request.

### Delayed completions could act on a replayed task

The CPU-identity check was insufficient when an instruction was undone and re-executed on the same interpreter. An old Delay completion could answer a new Delay interrupt. Task-generation checks now reject obsolete completions. Pending delay state is also rendered immediately, rather than leaving the HUD incorrectly showing Paused until completion.

### Mutation controls remained enabled during input

Register editing and board reset could attempt a poke while an interrupt was unfinished, which the interpreter rejects. These controls are disabled for pending interrupts, and board reset also has a handler-level guard.

### Run-to-cursor targets leaked into saved breakpoints

Temporary targets shared the user breakpoint Set. Persisting preferences while input was pending could save the temporary target permanently. Temporary targets are now separate execution state; ordinary breakpoints remain independently stored. Breakpoint-resume skipping is restricted to the actual location that caused the previous breakpoint stop.

### Host file position and text output were not rewound

Replaying a file read after Undo returned the next byte because the host handle remained advanced. Replaying a display task duplicated its text. Host snapshots, keyed to instruction-history IDs and bounded by the configured history length, now restore handle positions, immutable file-byte references, project file maps, queued input, console text and text cursor position alongside CPU undo.

### Text extensions could corrupt file bytes

New files outside a short binary-extension list were decoded as UTF-8. A `.txt` file containing `$FF,$80,$00,$FE` could lose its original bytes. New files are now stored as byte-preserving project data regardless of extension. Writes to existing source files retain source text only when the content is valid UTF-8; otherwise the file becomes project data.

### Sparse record imports could attempt enormous allocations

Two valid S3 data records near addresses 0 and `$FFFFFFFF` caused dense conversion to request roughly 4 GiB. Conversion now rejects spans over 16 MiB before allocation, and upload/paste errors are handled without replacing existing binary data or export ranges.

### Invalid imports reset the selected output length

Paste/upload handlers cleared the current range before validating records. Range changes now occur only after successful validation and conversion.

### Imported output format ignored a high entry address

Low-address data with an entry point above `$FFFFFF` was initially classified as S1. Format selection now accounts for both the highest data address and entry point. The parser also rejects records whose payload crosses their own address width.

### Missing names could resolve to inherited object properties

File lookup treated names such as `constructor` as existing project source properties. Source lookup now requires an own property, as binary lookup already did. FileExists correctly reports a missing file.

## Interpreter provenance and rebuild

The installed 3.1.2 package reproduced the shift issue. The upstream 3.2.0 source retained both CPU defects. The application now uses the local `@specy/s68k` **3.2.0-web68k.1** distribution in `vendor/s68k`, retaining the upstream MIT license.

Its Rust source is pinned to [upstream commit 10fb0ef](https://github.com/Specy/s68k/tree/10fb0ef1a17a57342686834dac330b9b57f789ea). The relevant upstream code is [the arithmetic shift handler](https://github.com/Specy/s68k/blob/10fb0ef1a17a57342686834dac330b9b57f789ea/src/interpreter.rs#L2106) and [division handler](https://github.com/Specy/s68k/blob/10fb0ef1a17a57342686834dac330b9b57f789ea/src/interpreter.rs#L2282). `patches/s68k-correctness.patch` contains the two fixes. The Cargo lockfile and rebuild script are checked into this workspace. Normal installation uses the built local package and requires no Rust build.

## Reproduce the verification

```sh
npm test
PLAYWRIGHT_PORT=41877 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chrome npm run test:browser
```

Focused checks:

```sh
node --test test/instruction.test.js
npx playwright test lifecycle.spec.js
node scripts/rebuild-s68k.mjs
```

See `vendor/s68k/PATCHES.md` for rebuild prerequisites.

## Remaining limits

This is not full 68000 hardware certification. The independent oracle does not cover every instruction/addressing combination, timing, bus behavior, privilege rule or exception-vector behavior. The interpreter uses source instruction slots, not the exported native bytes, and cannot execute imported machine code or self-modifying programs. Its cycle display is an estimate. Native 68020 export does not imply 68020 execution support.

Undo now restores CPU/memory plus the host state listed above. Graphics pixels, pen/drawing state, audio playback and wall-clock time are not a reversible machine snapshot. Physical keyboard/switch states remain live inputs. Audio already heard cannot be reversed.

Firefox/Safari, physical printer output, audible speaker quality and all possible large/resource-exhaustion inputs remain unverified. Passing these regressions does not establish that every possible program is correct.
