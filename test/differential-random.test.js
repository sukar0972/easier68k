// Random programs mixing instructions, sizes and addressing modes, run on the
// old s68k interpreter and the new simulator; registers, flags and the data
// area must agree after every instruction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { S68k, Interpreter as OldInterpreter, InterpreterStatus as OldStatus } from '@specy/s68k';
import { Machine, Status } from '../src/machine.js';

let seed = 0x68000;
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = a => a[rnd(a.length)];
const D = () => `D${rnd(6)}`;
const sz = () => pick(['B', 'W', 'L']);
const imm = s => `#${pick(s === 'B' ? ['0', '1', '7', '$7F', '$80', '$FF', '-1'] : s === 'W' ? ['0', '1', '$7FFF', '$8000', '$FFFF', '-1', '-300'] : ['0', '1', '-1', '$7FFFFFFF', '$80000000', '$12345678', '-300'])}`;
const mem = () => pick(['(A0)', '(A1)+', '-(A2)', `${pick([0, 2, 4, 8, 12])}(A0)`, `${pick([0, 2, 4])}(A0,D6.W)`, `DATA+${pick([0, 2, 6, 10])}`, `${pick([2, 4])}(A1,D6.L)`]);
const src = s => pick([D(), mem(), imm(s)]);
const templates = [
  () => { const s = sz(); return `MOVE.${s} ${src(s)},${pick([D(), mem()])}`; },
  () => { const s = sz(); return `${pick(['ADD', 'SUB', 'CMP', 'AND', 'OR'])}.${s} ${src(s)},${D()}`; },
  () => { const s = sz(); return `${pick(['ADD', 'SUB', 'AND', 'OR', 'EOR'])}.${s} ${D()},${mem()}`; },
  () => { const s = sz(); return `${pick(['ADDI', 'SUBI', 'CMPI', 'ANDI', 'ORI', 'EORI'])}.${s} ${imm(s)},${pick([D(), mem()])}`; },
  () => `${pick(['ADDQ', 'SUBQ'])}.${sz()} #${1 + rnd(8)},${pick([D(), mem()])}`,
  () => `${pick(['NEG', 'NEGX', 'NOT', 'CLR', 'TST'])}.${sz()} ${pick([D(), mem()])}`,
  () => `${pick(['EXT.W', 'EXT.L', 'SWAP'])} ${D()}`,
  () => `EXG ${D()},${D()}`,
  () => `${pick(['MULU', 'MULS'])} ${pick([D(), '#3', '#$FFFE', '#$FFFF'])},${D()}`,
  () => `${pick(['DIVU', 'DIVS'])} #${pick([1, 3, 7, 255, 1000, '$FFFE'])},${D()}`,
  () => `${pick(['ASL', 'ASR', 'LSL', 'LSR', 'ROL', 'ROR', 'ROXL', 'ROXR'])}.${sz()} ${pick([`#${1 + rnd(8)}`, D()])},${D()}`,
  () => `${pick(['ASL', 'LSR', 'ROXL', 'ROR'])}.W ${mem()}`,
  () => `${pick(['BTST', 'BCHG', 'BCLR', 'BSET'])} ${pick([`#${rnd(32)}`, D()])},${D()}`,
  () => `${pick(['BTST', 'BCHG', 'BCLR', 'BSET'])} ${pick([`#${rnd(8)}`, D()])},${mem()}`,
  () => `S${pick(['EQ', 'NE', 'CS', 'CC', 'MI', 'PL', 'VS', 'GT', 'LE', 'HI', 'LS', 'T', 'F'])} ${pick([D(), mem()])}`,
  () => `${pick(['ADDX', 'SUBX'])}.${sz()} ${D()},${D()}`,
  () => `${pick(['ABCD', 'SBCD'])} ${D()},${D()}`,
  () => `MOVEQ #${pick([0, 1, -1, 127, -128, 55])},${D()}`,
  // MOVEM.W to registers sign-extends on a real 68000 and in EASy68K; s68k did not.
  () => { const s = 'L'; return `MOVEM.${s} D0-D2/D5,-(A7)\n MOVEM.${s} (A7)+,D0-D2/D5`; },
  () => `MOVE.W DATA+4,${D()}`,
  () => `${pick(['ADDA', 'SUBA'])}.${pick(['W', 'L'])} #${pick([2, 4, -2])},A1`,
  () => 'CMPA.L A0,A1',
  () => `MOVE ${D()},CCR`,
  () => `NBCD ${D()}`,
  () => `TAS ${pick([D(), mem()])}`,
];

function program() {
  const lines = [' ORG $1000', 'START LEA DATA,A0', ' LEA DATA+16,A1', ' LEA DATA+64,A2', ' MOVEQ #4,D6'];
  for (let r = 0; r < 5; r++) lines.push(` MOVE.L #$${(((rnd(0x10000) << 16) | rnd(0x10000)) >>> 0).toString(16)},D${r}`);
  for (let i = 0; i < 30; i++) {
    lines.push(' LEA DATA,A0', ' LEA DATA+16,A1', ' LEA DATA+64,A2', ' MOVEQ #4,D6');
    lines.push(` ${pick(templates)()}`);
  }
  lines.push(' SIMHALT', ' ORG $3000', 'DATA DC.L $01234567,$89ABCDEF,$7FFF8000,$FFFFFFFF,$00000001,$80000000', ' DCB.B 64,$5A', ' END START');
  return lines.join('\n');
}

test('random instruction mixes agree between the old and new simulators', t => {
  let compared = 0, programs = 0;
  for (let n = 0; n < 300; n++) {
    const source = program(), lines = source.split('\n');
    const old = S68k.assemble({ files: { 'main.X68': source }, entry: 'main.X68' });
    if (!old.program) { if (process.env.DIFF_DEBUG) console.log(old.diagnostics[0]?.message, source.split("\n")[old.diagnostics[0]?.location?.line]); continue; }
    const machine = new Machine();
    const now = machine.assemble({ 'main.X68': source }, 'main.X68');
    assert.ok(now.program, `${JSON.stringify(now.diagnostics)}\n${source}`);
    const cpu = new OldInterpreter(old.program, { keep_history: false, history_size: 1 });
    programs++;
    for (let step = 0; step < 400; step++) {
      const line = machine.next()?.location?.line;
      const a = cpu.step(), b = machine.step();
      const ctx = `program ${n} step ${step} line ${line + 1}: ${lines[line]}`;
      const oldRegs = cpu.getCpuSnapshot().getRegistersValues().map(v => v >>> 0), newRegs = machine.registers().map(v => v >>> 0);
      assert.deepEqual(newRegs.slice(0, 7), oldRegs.slice(0, 7), `${ctx}\nD registers`);
      assert.deepEqual(newRegs.slice(8, 11), oldRegs.slice(8, 11), `${ctx}\nA0-A2`);
      assert.equal(machine.cpu.getSr() & 31, cpu.getSr() & 31, `${ctx}\nCCR`);
      assert.deepEqual([...machine.memory(0x3000, 88)], [...cpu.readMemoryBytes(0x3000, 88)], `${ctx}\nmemory`);
      if (a !== OldStatus.Running || b !== Status.Running) { assert.equal(b, a, `${ctx}\nstatus`); break; }
      compared++;
    }
    machine.dispose(); cpu.dispose(); old.program.dispose();
  }
  t.diagnostic(`${programs} programs, ${compared} instructions compared`);
  assert.ok(programs > 200);
});
