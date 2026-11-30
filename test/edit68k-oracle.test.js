// Compares the JavaScript assembler with EASy68K's own Edit68K assembler,
// built natively from the bundled Edit68Kv5.16.1 sources (see test/oracle).
// Both must produce the same S-record and the same listing, including every
// error and warning line, for each program.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assembleProgram } from '../src/asm/assembler.js';
import { buildAssemblerOracle } from './oracle/build.mjs';

const oracle = buildAssemblerOracle();
const work = oracle ? mkdtempSync(join(tmpdir(), 'edit68k-oracle-')) : null;
test.after(() => { if (work) rmSync(work, { recursive: true, force: true }); });

const normalise = text => text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
const listingBody = text => normalise(text).split('\n').filter((_, i) => i !== 1 && i !== 2).join('\n');

function runOracle(source, { includes = {}, bitFields = false } = {}) {
  for (const f of readdirSync(work)) rmSync(join(work, f), { force: true });
  for (const [name, text] of Object.entries(includes)) writeFileSync(join(work, name.toUpperCase()), text.replace(/\n/g, '\r\n') + '\r\n');
  writeFileSync(join(work, 'T.X68'), source.endsWith('\n') ? source : source + '\n');
  const out = execFileSync(oracle, ['T.X68', bitFields ? '1' : '0'], {
    cwd: work,
    timeout: 1000,
    killSignal: 'SIGKILL',
    maxBuffer: 1 << 26,
  }).toString();
  const [, srec, listing] = out.split(/^=== (?:S68|L68|MESSAGES)\n/m);
  return { srec: normalise(srec), listing: listingBody(listing) };
}
function runPort(source, { includes = {}, bitFields = false } = {}) {
  const r = assembleProgram({ files: { 'T.X68': source, ...includes }, entry: 'T.X68', bitFields });
  return { srec: normalise(r.srec), listing: listingBody(r.listing) };
}

let seed = 0xED68;
const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = a => a[rnd(a.length)];
const num = () => pick(['0', '1', '7', '8', '9', '-1', '127', '128', '255', '256', '-129', '32767', '32768', '-32769', '65535', '65536', '$7F', '$FF', '$FFFF', '$8000', '$12345678', '$FFFFFFFF', '%1010', '@17', "'A'", "'AB'", "'ABC'", "'ABCD'", "'ABCDE'", "''''", '$100000000', '4294967296']);
const sym = () => pick(['VAL', 'BIG', 'NEG', 'START', 'DATA', 'LOOP', 'FWD', 'UNDEF', 'SETV', 'END1', '*']);
const expr = () => pick([num, sym, () => `${num()}${pick(['+', '-', '*', '/', '\\', '&', '!', '|', '^', '<<', '>>'])}${pick([num, sym])()}`, () => `(${num()}+${sym()})*2`, () => `-${sym()}`, () => `~${num()}`, () => `${sym()}/0`, () => `${num()}<${num()}`, () => `(${num()}`])();
const D = () => `D${rnd(8)}`, A = () => pick(['A0', 'A1', 'A6', 'A7', 'SP']);
const ea = () => pick([D, A, () => `(${A()})`, () => `(${A()})+`, () => `-(${A()})`, () => `${expr()}(${A()})`, () => `(${expr()},${A()})`,
  () => `${pick(['0', '4', '-2', '127', '-129', 'VAL'])}(${A()},${D()}${pick(['', '.W', '.L', '.B'])})`, () => `(${A()},${D()})`, () => `${expr()}`, () => `${expr()}.W`, () => `${expr()}.L`,
  () => `#${expr()}`, () => `#${num()}.L`, () => `${pick(['DATA', 'LOOP', 'FWD', '*+4'])}(PC)`, () => `${pick(['DATA', '0'])}(PC,${D()})`, () => '(PC)', () => '( A0 )', () => `( 4 , A1 )`, () => pick(['SR', 'CCR', 'USP'])])();
const sizes = () => pick(['', '', '.B', '.W', '.L', '.S', '.X']);
const ops = ['MOVE', 'MOVEA', 'MOVEQ', 'ADD', 'ADDA', 'ADDI', 'ADDQ', 'ADDX', 'SUB', 'SUBA', 'SUBI', 'SUBQ', 'SUBX', 'CMP', 'CMPA', 'CMPI', 'CMPM',
  'AND', 'ANDI', 'OR', 'ORI', 'EOR', 'EORI', 'NOT', 'NEG', 'NEGX', 'CLR', 'TST', 'TAS', 'EXT', 'SWAP', 'EXG', 'MULU', 'MULS', 'DIVU', 'DIVS', 'CHK',
  'ABCD', 'SBCD', 'NBCD', 'ASL', 'ASR', 'LSL', 'LSR', 'ROL', 'ROR', 'ROXL', 'ROXR', 'BTST', 'BCHG', 'BCLR', 'BSET', 'LEA', 'PEA', 'JMP', 'JSR',
  'BRA', 'BSR', 'BEQ', 'BNE', 'BHS', 'BLO', 'BGT', 'DBRA', 'DBF', 'DBEQ', 'SEQ', 'ST', 'SF', 'SHI', 'LINK', 'UNLK', 'MOVEP', 'MOVEM', 'TRAP', 'TRAPV',
  'RTS', 'RTE', 'RTR', 'NOP', 'ILLEGAL', 'RESET', 'STOP', 'BFSET', 'BFEXTU', 'BFINS', 'FOO', 'MOVE.Q'];
function instruction() {
  const op = pick(ops), size = sizes();
  const operands = pick([() => '', () => ea(), () => `${ea()},${ea()}`, () => `${ea()},${ea()}`, () => `${ea()},${ea()}`,
    () => `${pick(['D0-D3/A0', 'D0', 'A6/D1-D2', 'D0-A7', 'REGS', 'VAL', 'D0-D1-D2'])},${pick(['-(SP)', '(A0)', 'DATA', '(A0)+'])}`,
    () => `${pick(['(SP)+', 'DATA', '4(A0)'])},${pick(['D0-D3/A0', 'REGS', 'D7'])}`, () => `${D()},${pick(['D0', '(A0)', 'DATA'])}{${pick(['0', '5', 'D1', '32', '-1'])}:${pick(['1', '8', '32', 'D2', '0', '33'])}}`,
    () => `#${pick(['0', '15', '16', '-1'])}`, () => `${D()},${pick(['LOOP', 'FWD', 'START', '*', '*+2', '*+200', '*-32770'])}`, () => pick(['LOOP', 'FWD', '*+2', '*', '*+130', '*-126', '$1001', 'UNDEF'])])();
  return `${op}${op.includes('.') ? '' : size} ${operands}`.trimEnd();
}
function directive() {
  return pick([
    () => `DC${pick(['', '.B', '.W', '.L', '.S'])} ${pick([expr, () => `'Text, with spaces'`, () => `'It''s',0`, () => `${expr()},${expr()},'ab'`, () => `'abc'`])()}`,
    () => `DS${pick(['', '.B', '.W', '.L'])} ${pick(['0', '1', '3', '-1', 'FWD', 'VAL'])}`,
    () => `DCB${pick(['', '.B', '.W', '.L'])} ${pick(['2', '3', '0', '-1', 'FWD'])},${expr()}`,
    () => `ORG ${pick(['$2000', '$2001', 'FWD', '*+16', '$4000'])}`,
    () => `OPT ${pick(['CEX', 'NOCEX', 'MEX', 'NOMEX', 'SEX', 'NOSEX', 'WAR', 'NOWAR', 'CRE', 'BAD', 'CEX,MEX'])}`,
    () => 'LIST', () => 'NOLIST', () => 'PAGE', () => `FAIL ${pick(['custom message', ''])}`,
    () => `OFFSET ${pick(['0', '$100'])}\nFIELD1 DS.W 1\nFIELD2 DS.L 1\n ORG ${pick(['$2400', '*'])}`,
  ])();
}
function block() {
  return pick([
    () => ` IF.${pick(['B', 'W', 'L'])} ${D()} <${pick(['EQ', 'NE', 'GT', 'LT', 'HS', 'LO', 'MI'])}> #${num()} THEN${pick(['', '.S', '.L'])}\n NOP\n${pick(['', ' ELSE\n MOVEQ #1,D0\n'])} ENDI`,
    () => ` IF <${pick(['EQ', 'CS', 'VS'])}> OR ${D()} <NE> ${D()} THEN\n NOP\n ENDI`,
    () => ` IF (A0)+ <GT> D1 AND #5 <LE> D2 THEN.S\n NOP\n ENDI`,
    () => ` WHILE ${D()} <${pick(['GT', 'NE'])}> #0 DO\n SUBQ.W #1,${D()}\n ENDW`,
    () => ' WHILE <T> DO\n NOP\n ENDW',
    () => ` REPEAT\n ADDQ.W #1,D1\n UNTIL D1 <${pick(['EQ', 'GE'])}> #10 DO${pick(['', '.S'])}`,
    () => ` FOR${pick(['', '.B', '.L'])} D${rnd(8)} = #${rnd(5)} ${pick(['TO', 'DOWNTO'])} #${rnd(9)} ${pick(['', 'BY #2 '])}DO${pick(['', '.S'])}\n NOP\n ENDF`,
    () => ` DBLOOP D${rnd(8)} = #${rnd(9)}\n NOP\n UNLESS${pick(['', ' <F>', ` D1 <EQ> #3`])}`,
    () => ` IFEQ ${expr()}\n NOP\n ENDC`, () => ` IFNE VAL-${num()}\n MOVEQ #2,D0\n IFLT NEG\n NOP\n ENDC\n ENDC`,
    () => ` IFC '${pick(['A', 'B'])}','A'\n NOP\n ENDC`, () => ` IFNC ABC,ABD\n NOP\n ENDC`, () => ' IFGE 1\n ENDC\n ENDC',
    () => ` MAC1${pick(['', '.L', '.B'])} ${pick(['D1,D2', '#5,D3', '<a, b>,D0', '', 'D1,,D2', `''`])}`,
    () => ` MAC2 ${pick(['1', '2', '1,2', ''])}`,
    () => `LBL${rnd(99)}${pick([':', '', ': '])}${pick(['', ' NOP', ' ; comment', '* not comment'])}`,
    () => `.loc${rnd(3)} ${pick(['NOP', 'BRA .loc1', 'DBRA D0,.loc0'])}`,
    () => `X${rnd(9)} EQU ${expr()}`, () => `SETV SET ${expr()}`, () => `REGS REG ${pick(['D0-D2/A3', 'D7', 'X'])}`,
    () => `THISLABELISWAYTOOLONGFORTHEASSEMBLERTOKEEP NOP`, () => `1BAD NOP`, () => ` INCLUDE ${pick(['inc.x68', '"inc.x68"', 'missing.x68'])}`,
    () => `\t${instruction()}`, () => `\t${instruction()} ; trailing comment`, () => `* ${instruction()}`, () => `; full comment`, () => '',
  ])();
}
const MACROS = `MAC1 MACRO\n ADD.\\0 \\1,\\2\n IFARG 3\n NOP\n ENDC\nlab\\@ NOP\n MOVEQ #NARG,D7\n ENDM\nMAC2 MACRO\n IFEQ \\1-1\n MEXIT\n ENDC\n MOVE.W #\\1,D\\1\n ENDM`;
const INCLUDE = 'INCVAL EQU 42\n MOVEQ #INCVAL,D0\n MOVEQ #999,D1\n NOP';

function program() {
  const lines = [pick([' ORG $1000', ' ORG $1001', '']), MACROS, 'VAL EQU 10', 'BIG EQU $12345', 'NEG EQU -5', 'SETV SET 1', 'REGS REG D0-D2/A3', 'START'];
  const n = 8 + rnd(30);
  for (let i = 0; i < n; i++) {
    const r = rnd(10);
    lines.push(r < 5 ? ` ${instruction()}` : r < 7 ? ` ${directive()}` : block());
    if (rnd(12) === 0) lines.push('LOOP NOP');
  }
  lines.push('FWD NOP', ' SIMHALT', 'DATA DC.L $1234', 'END1', pick([' END START', ' END', ' END FWD', ' END $1001', ' END UNDEF', '']));
  return lines.join('\n');
}

test('assembler port matches EASy68K Edit68K on random programs', { skip: !oracle && 'g++ is not available to build the Edit68K oracle' }, t => {
  let lines = 0;
  for (let n = 0; n < 1500; n++) {
    const source = program(), options = { includes: { 'inc.x68': INCLUDE }, bitFields: n % 3 === 0 };
    let want;
    try {
      want = runOracle(source, options);
    } catch (cause) {
      throw new Error(`Edit68K oracle failed on program ${n}\n${source}`, { cause });
    }
    const got = runPort(source, options);
    if (got.listing !== want.listing) {
      const w = want.listing.split('\n'), g = got.listing.split('\n');
      const firstDiff = w.findIndex((line, index) => line !== g[index]);
      const i = firstDiff < 0 ? w.length : firstDiff;
      assert.fail(`program ${n}: listing differs at line ${i + 1}\n want: ${w[i]}\n  got: ${g[i]}\n\n${w.slice(Math.max(0, i - 4), i + 2).join('\n')}\n\nsource:\n${source}`);
    }
    assert.equal(got.srec, want.srec, `program ${n}: S-record\n${source}`);
    lines += want.listing.split('\n').length;
  }
  t.diagnostic(`${lines} listing lines identical`);
});

test('example programs assemble exactly as in EASy68K', { skip: !oracle && 'no oracle' }, () => {
  for (const dir of ['examples/stepping', 'examples/regressions']) for (const f of readdirSync(dir).filter(x => x.endsWith('.X68'))) {
    const source = readFileSync(`${dir}/${f}`, 'utf8');
    assert.deepEqual(runPort(source), runOracle(source), f);
  }
});
