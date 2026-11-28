# Web68K interpreter build

This directory contains `@specy/s68k` 3.2.0's TypeScript distribution and MIT license, with its generated WebAssembly package rebuilt from upstream commit `10fb0ef1a17a57342686834dac330b9b57f789ea` plus `patches/s68k-correctness.patch`.

Two interpreter defects are corrected:

- ASR must set carry and extend to the last bit shifted out even when the shift count equals or exceeds the operand width. Negative operands continue shifting out ones.
- DIVS must report quotient overflow for `$80000000 / -1`, leave the destination unchanged and keep the interpreter usable. Widening the host calculation to 64 bits prevents Rust's signed-division overflow panic.

The independent reference vectors in `test/instruction.test.js` reproduce both defects in the unpatched package, and cover all three operand widths, shift counts up to 63, signed/unsigned division and condition-code combinations. Browser regressions verify carry-dependent instructions and recovery after division overflow.

Rebuild with Rust (built here with rustc 1.96.0), the `wasm32-unknown-unknown` target, Node and Git available:

```sh
rustup target add wasm32-unknown-unknown
node scripts/rebuild-s68k.mjs
```

The script pins the upstream revision, uses the checked-in Cargo.lock and wasm-pack 0.15.0, and rebuilds the generated package without wasm-opt. It does not modify the upstream repository or publish anything. Normal `npm ci` uses this local package and does not require Rust or a network build.
