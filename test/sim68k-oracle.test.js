// Compares the JavaScript Sim68K port with EASy68K's own Sim68K C++ CPU code,
// built natively from the bundled Sim68Kv5.16.1 sources (see test/oracle).
// Every instruction of every program must leave the same PC, status register,
// registers (including both stack pointers), cycle count, memory writes,
// halt state and simulator messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { assembleProgram } from '../src/asm/assembler.js';
import { Sim68K } from '../src/cpu/sim68k.js';
import { buildOracle } from './oracle/build.mjs';

const oracle = buildOracle();
const hex = (v, w = 8) => (v >>> 0).toString(16).toUpperCase().padStart(w, '0');

export function runOracle(assembly, { exceptions = false, steps = 400, bitfield = false } = {}) {
  let input = `${assembly.entry.toString(16)} ${exceptions ? 1 : 0} ${bitfield ? 1 : 0} ${steps}\n`;
  for (const [a, b] of [...assembly.image].sort((x, y) => x[0] - y[0])) input += `${a.toString(16)} ${b.toString(16).padStart(2, '0')}\n`;
  return execFileSync(oracle, { input, maxBuffer: 1 << 26 }).toString().trim().split('\n').filter(Boolean);
}
export function runPort(assembly, { exceptions = false, steps = 400, bitfield = false } = {}) {
  const cpu = new Sim68K();
  for (const [a, b] of assembly.image) cpu.memory[a & 0xffffff] = b;
  cpu.PC = cpu.OLD_PC = assembly.entry; cpu.exceptions = exceptions; cpu.bitfield = bitfield;
  cpu.hooks.trap15 = () => 0;
  const lines = [];
  for (let i = 0; i < steps; i++) {
    const writes = [], m0 = cpu.messages.length;
    cpu.journal = [];
    const realPut = cpu.mem_put.bind(cpu);
    cpu.mem_put = (data, loc, size) => {
      const r = realPut(data, loc, size);
      const bytes = size === 0xff ? 1 : size === 0xffff ? 2 : 4;
      if (!r && !(loc % 2 !== 0 && size !== 0xff)) writes.push(` ${((loc & 0xffffff) >>> 0).toString(16).toUpperCase()}:${((data & (bytes === 1 ? 0xff : bytes === 2 ? 0xffff : -1)) >>> 0).toString(16).toUpperCase()}:${bytes}`);
      return r;
    };
    cpu.halt = false;
    cpu.exec_inst();
    if (cpu.errflg && !cpu.messages.slice(m0).some(m => m.startsWith('Address or Bus'))) { /* exec_inst adds the message */ }
    cpu.OLD_PC = cpu.PC;
    cpu.mem_put = realPut;
    const regs = [...cpu.D, ...cpu.A].map(v => ` ${hex(v)}`).join('');
    lines.push(`${hex(cpu.PC)} ${hex(cpu.SR & 0xffff, 4)}${regs} ${cpu.cycles} ${cpu.halt ? 1 : 0} |${writes.join('')} |${cpu.messages.slice(m0).map(m => ` ${m};`).join('')}`);
    if (cpu.halt) break;
  }
  return lines;
}

let seed = 0x5EA68;
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = a => a[rnd(a.length)];
const D = () => `D${rnd(7)}`, An = () => `A${rnd(3)}`, sz = () => pick(['B', 'W', 'L']);
const imm = s => `#${pick(s === 'B' ? ['0', '1', '7', '$7F', '$80', '$FF', '-1'] : s === 'W' ? ['0', '1', '$7FFF', '$8000', '$FFFF', '-1', '-300'] : ['0', '1', '-1', '$7FFFFFFF', '$80000000', '$12345678', '-300'])}`;
const mem = () => pick(['(A0)', '(A1)+', '-(A2)', `${pick([0, 2, 4, 8, 12, -2])}(A1)`, `${pick([0, 2, 4])}(A0,D6.W)`, `${pick([2, 4])}(A1,D6.L)`, `DATA+${pick([0, 2, 6, 10])}`, `DATA+4(PC)`]);
const ea = s => pick([D(), mem(), imm(s), ...(s === 'B' ? [] : [An()])]);
const dst = () => pick([D(), mem().replace(/^DATA\+4\(PC\)$/, '(A0)')]);
const templates = [
  () => { const s = sz(); return `MOVE.${s} ${ea(s)},${dst()}`; },
  () => `MOVEA.${pick(['W', 'L'])} ${ea('W')},A${rnd(3)}`,
  () => { const s = sz(); return `${pick(['ADD', 'SUB', 'CMP'])}.${s} ${ea(s)},${D()}`; },
  () => { const s = sz(); return `${pick(['AND', 'OR'])}.${s} ${ea(s).replace(/^A\d$/, 'D1')},${D()}`; },
  () => { const s = sz(); return `${pick(['ADD', 'SUB', 'AND', 'OR', 'EOR'])}.${s} ${D()},${dst()}`; },
  () => { const s = sz(); return `${pick(['ADDI', 'SUBI', 'CMPI', 'ANDI', 'ORI', 'EORI'])}.${s} ${imm(s)},${dst()}`; },
  () => `${pick(['ADDQ', 'SUBQ'])}.${sz()} #${1 + rnd(8)},${dst()}`,
  () => `${pick(['ADDQ', 'SUBQ'])}.${pick(['W', 'L'])} #${1 + rnd(8)},A${rnd(3)}`,
  () => `${pick(['ADDA', 'SUBA', 'CMPA'])}.${pick(['W', 'L'])} ${ea('W')},A${rnd(3)}`,
  () => `${pick(['NEG', 'NEGX', 'NOT', 'CLR', 'TST'])}.${sz()} ${dst()}`,
  () => `${pick(['EXT.W', 'EXT.L', 'SWAP'])} ${D()}`,
  () => `EXG ${pick([D(), An()])},${pick([D(), An()])}`,
  () => `${pick(['MULU', 'MULS'])} ${pick([D(), '#3', '#$FFFE', '#$FFFF', '(A0)'])},${D()}`,
  () => `${pick(['DIVU', 'DIVS'])} ${pick(['#1', '#3', '#7', '#255', '#1000', '#$FFFE', '#0', 'D5'])},${D()}`,
  () => `${pick(['ASL', 'ASR', 'LSL', 'LSR', 'ROL', 'ROR', 'ROXL', 'ROXR'])}.${sz()} ${pick([`#${1 + rnd(8)}`, D()])},${D()}`,
  () => `${pick(['ASL', 'ASR', 'LSL', 'LSR', 'ROL', 'ROR', 'ROXL', 'ROXR'])}.W ${dst().replace(/^D\d$/, '(A0)')}`,
  () => `${pick(['BTST', 'BCHG', 'BCLR', 'BSET'])} ${pick([`#${rnd(40)}`, D()])},${pick([D(), mem().replace(/^DATA\+4\(PC\)$/, '(A0)')])}`,
  () => `S${pick(['EQ', 'NE', 'CS', 'CC', 'MI', 'PL', 'VS', 'VC', 'GT', 'GE', 'LT', 'LE', 'HI', 'LS', 'T', 'F'])} ${dst()}`,
  () => `${pick(['ADDX', 'SUBX'])}.${sz()} ${pick([`${D()},${D()}`, '-(A1),-(A2)'])}`,
  () => `${pick(['ABCD', 'SBCD'])} ${pick([`${D()},${D()}`, '-(A1),-(A2)'])}`,
  () => `NBCD ${dst()}`,
  () => `CMPM.${sz()} (A1)+,(A2)+`,
  () => `MOVEQ #${pick([0, 1, -1, 127, -128, 55])},${D()}`,
  () => { const s = pick(['W', 'L']); return `MOVEM.${s} D0-D2/A1,-(A7)\n MOVEM.${s} (A7)+,D0-D2/A1`; },
  () => `MOVEM.${pick(['W', 'L'])} ${pick(['(A0)', 'DATA', '4(A1)'])},D3/D4`,
  () => `MOVEP.${pick(['W', 'L'])} ${pick(['D1,0(A0)', '2(A1),D2'])}`,
  () => `LEA ${pick(['(A0)', '4(A1)', '2(A0,D6.W)', 'DATA', 'DATA(PC)', '$7FF0', '$FFFF8000'])},A${rnd(3)}`,
  () => `PEA ${pick(['(A0)', 'DATA', '$1234'])}\n ADDQ.L #4,A7`,
  () => `LINK A2,#-8\n UNLK A2`,
  () => `MOVE ${pick([D(), '#$1F', '#0', '#$FF'])},CCR`,
  () => `MOVE SR,${D()}`,
  () => `MOVE ${pick(['#$2000', '#$2700', '#$201F'])},SR`,
  () => `${pick(['ORI', 'ANDI', 'EORI'])} #${pick(['$1F', '$04', '$FF', '$00'])},CCR`,
  () => `${pick(['ORI', 'ANDI', 'EORI'])} #${pick(['$2000', '$2700', '$201F'])},SR`,
  () => `TAS ${dst()}`,
  () => `CHK #${pick([0, 5, 100, -1])},${D()}`,
  () => `TRAPV`,
  () => `NOP`,
  () => `${pick(['BFTST', 'BFCHG', 'BFCLR', 'BFSET'])} ${pick([D(), '(A0)', 'DATA+2'])}{${pick(['0', '5', '31', 'D6'])}:${pick(['1', '8', '20', '32', 'D6'])}}`,
  () => `${pick(['BFEXTU', 'BFEXTS', 'BFFFO'])} ${pick([D(), '(A0)', 'DATA'])}{${pick(['0', '3', '28', 'D6'])}:${pick(['1', '8', '13', '32'])}},${D()}`,
  () => `BFINS ${D()},${pick([D(), '(A1)', 'DATA+4'])}{${pick(['0', '7', '30'])}:${pick(['1', '9', '24', '32'])}}`,
  () => `MOVE.L ${D()},${pick(['(A3)', '$1001', '1(A0)'])}`,
  () => `MOVE.W ${pick(['$2001', '1(A0)'])},${D()}`,
];

export function program() {
  const lines = [' ORG $1000', 'START LEA DATA,A0', ' LEA DATA+16,A1', ' LEA DATA+64,A2', ' LEA $3001,A3', ' MOVEQ #4,D6'];
  for (let r = 0; r < 6; r++) lines.push(` MOVE.L #$${(((rnd(0x10000) << 16) | rnd(0x10000)) >>> 0).toString(16)},D${r}`);
  for (let i = 0; i < 25; i++) {
    lines.push(' LEA DATA,A0', ' LEA DATA+16,A1', ' LEA DATA+64,A2', ' MOVEQ #4,D6');
    if (rnd(3) === 0) lines.push(` MOVE #$${rnd(32).toString(16)},CCR`);
    lines.push(` ${pick(templates)()}`);
  }
  lines.push(' BSR SUB', ' BRA SKIP', 'SUB ADDQ.L #1,D0', ' RTS', 'SKIP DBRA D5,SKIP2', 'SKIP2 SIMHALT');
  lines.push(' ORG $3000', 'DATA DC.L $01234567,$89ABCDEF,$7FFF8000,$FFFFFFFF,$00000001,$80000000', ' DCB.B 64,$5A', ' DS.B 32', ' END START');
  return lines.join('\n');
}

test('Sim68K port matches EASy68K Sim68K on random programs', { skip: !oracle && 'g++ is not available to build the Sim68K oracle' }, t => {
  let compared = 0;
  for (let n = 0; n < 1500; n++) {
    const source = program();
    const assembly = assembleProgram({ files: { 'main.X68': source }, entry: 'main.X68', bitFields: true });
    assert.ok(assembly.ok, `${JSON.stringify(assembly.diagnostics)}\n${source}`);
    for (const exceptions of n % 4 === 3 ? [true] : [false]) {
      const bitfield = n % 2 === 1, want = runOracle(assembly, { exceptions, bitfield }), got = runPort(assembly, { exceptions, bitfield });
      for (let i = 0; i < want.length; i++) {
        if (got[i] !== want[i]) {
          const pc = (i === 0 ? assembly.entry : parseInt(want[i - 1].slice(0, 8), 16)) >>> 0;
          const ins = assembly.instructions.find(x => x.address === pc);
          assert.fail(`program ${n} (exceptions ${exceptions}) step ${i} at $${hex(pc, 6)} ${ins?.source ?? ''}\n want ${want[i]}\n  got ${got[i]}\n\n${source}`);
        }
      }
      assert.equal(got.length, want.length, `program ${n}: step count`);
      compared += want.length;
    }
  }
  t.diagnostic(`${compared} instructions compared with Sim68K`);
});

test('example programs match EASy68K Sim68K', { skip: !oracle && 'no oracle' }, async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  for (const dir of ['examples/stepping', 'examples/regressions']) for (const f of readdirSync(dir).filter(x => x.endsWith('.X68'))) {
    const source = readFileSync(`${dir}/${f}`, 'utf8').replace(/^\s*(MOVEQ\s+#\d+,D0\s*\n\s*)?TRAP\s+#15\s*$/gm, ' NOP');
    const assembly = assembleProgram({ files: { 'main.X68': source }, entry: 'main.X68' });
    assert.ok(assembly.ok, f);
    assert.deepEqual(runPort(assembly, { steps: 5000 }), runOracle(assembly, { steps: 5000 }), f);
  }
});

