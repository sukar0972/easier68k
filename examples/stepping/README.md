# Programs for checking single stepping

Open any `.X68` file here in easier68k, assemble with F9, and select Simulator → Source. Use **Trace into** or F11 to execute one instruction. **Step over** or F10 executes a subroutine call through its return. Comments, labels without instructions, and assembly directives do not consume execution steps.

These 14 programs have independently specified execution paths and expected register values in `test/fixtures/stepping-programs.js`:

- `arithmetic.X68`: addition, subtraction, multiply and divide; D0 finishes at 12.
- `sizes-and-flags.X68`: byte/word operations, carry, signed overflow and sign extension; D0 is `$12345600`, D1 is `$FFFF8000`.
- `branches.X68`: taken and untaken equality/signed branches; D1 finishes at 43.
- `countdown-sum.X68`: repeated branching; D0 finishes at 0, D1 at 15.
- `dbra-loop.X68`: four loop iterations; D0 finishes at `$0000FFFF`, D1 at 8.
- `factorial.X68`: computes 5!; D1 finishes at 120.
- `fibonacci.X68`: six iterations; D0 finishes at 8, D1 at 13.
- `array-sum.X68`: postincrement through four words at `$2000`; D1 finishes at 24, A0 at `$2008`.
- `memory-addressing.X68`: postincrement, displacement, indexed addressing and stores; `$2008` contains `$11223344`.
- `bit-operations.X68`: shifts, rotate and bitwise operations; D0 finishes at `$EC`.
- `stack-save-restore.X68`: MOVEM and individual stack pushes/pops; D0 and D2 finish at `$12345678`, D1 at 42, A7 returns to `$01000000`.
- `nested-subroutines.X68`: BSR, JSR and two RTS returns; D0 finishes at 21, A7 returns to `$01000000`.
- `text-output.X68`: stepping across text/number TRAP tasks prints `Answer: 42`.
- `number-input.X68`: enter `41` when prompted; the next instruction produces 42 in D1.

`test/browser/stepping.spec.js` checks all 16 registers and the highlighted line/program counter throughout 158 forward instruction steps, selected condition flags and memory writes, nested call frames, and waiting for input. It rewinds all 158 instructions while checking registers, status register, program counter and highlighted line, then reloads each program and compares Run with the single-stepped result. Step transcripts are attached to Playwright results.

The teaching interpreter uses four-byte instruction slots. Its source addresses can differ from the native assembler's exported machine-code addresses; these tests check the documented interpreter behavior.

Run only these checks with:

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chrome npx playwright test stepping.spec.js
```

Set `PLAYWRIGHT_PORT` to an unused port if the default test port, 41876, is occupied.
