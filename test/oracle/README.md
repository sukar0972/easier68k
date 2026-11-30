# EASy68K test oracles

`sim68k/` holds EASy68K's own simulator CPU code from `Sim68Kv5.16.1.zip` (GPL), prepared to build natively so tests can compare the JavaScript port with the original:

- `run_a.cpp` and `run_b.cpp` are RUN.CPP without `runprog()` (lines 30-637 and 746 onward), `code.cpp` is CODE1.CPP to CODE8.CPP, `code9.cpp` is CHK, ILLEGAL, RESET, STOP, TRAPV and the line A/F handlers from CODE9.CPP, with a `TRAP` stub (TRAP #15 does nothing; other vectors return TRAP_TRAP), and `utils.cpp` is UTILS.CPP.
- Every `long` became `int`, because Sim68K was built where `long` is 32 bits. Two Borland extensions were rewritten as standard C++: `(uint)EV1 >>= 1` in ROXR and `&(static_cast<long>(bit_no))` in BIT_OP.
- `put()` and `value_of()` tell registers from memory by checking whether the pointer is inside `memory`, instead of comparing against the addresses of `D[0]` and `inst`, whose layout a compiler may change.
- `mem_put()` reports each write to the driver (`logw`).
- `stubs.h` replaces the Windows user interface (message window, forms, hardware window) and `main.cpp` is the driver: it reads `entry exceptions bitfield steps` and `address hexbytes` lines on standard input and prints the state after each instruction.

`build.mjs` compiles it with `g++` into `bin/`, which is not committed.

`edit68k/` contains the assembler sources from `Edit68Kv5.16.1.zip` (GPL).
The native driver emits S-records, listings and messages. The Windows UI
stubs also reproduce fixed-width tabs, Borland string conversions and the
CRLF byte offsets used for macro definitions. The port uses 32-bit integers
for the original compiler's `long` values. Uninitialized operand values
are zeroed and invalid displacement expressions return their syntax error
instead of dereferencing a null pointer.

`test/edit68k-oracle.test.js` compares exported S-records and listings
with their headers' tool name and timestamp removed. Each native run has
a timeout so legacy failures cannot stall the test suite.
