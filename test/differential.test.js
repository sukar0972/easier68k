// Runs every example program on the old s68k source interpreter and on the
// new machine-code simulator, and compares data registers, condition codes
// and program output after every instruction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { S68k, Interpreter as OldInterpreter, InterpreterStatus as OldStatus } from '@specy/s68k';
import { Machine, Status } from '../src/machine.js';

const dirs = ['examples/stepping', 'examples/regressions'];
const programs = dirs.flatMap(d => readdirSync(d).filter(f => f.endsWith('.X68')).map(f => `${d}/${f}`));
const inputs = ['42', '7', 'hello', '3'];

function answer(interrupt, out, queue) {
  const { type, value } = interrupt;
  if (/^Display/.test(type)) { out.push(type === 'DisplayStringWithCRLF' ? `${value}\n` : value); return { type }; }
  if (['ReadNumber', 'ReadKeyboardString', 'DisplayStringAndReadNumber'].includes(type)) {
    if (type === 'DisplayStringAndReadNumber') out.push(value);
    return { type, value: queue.shift() ?? '0' };
  }
  if (type === 'ReadChar') return { type, value: 'x' };
  if (type === 'GetTime') return { type, value: 0 };
  if (type === 'CheckKeyboardInput') return { type, value: false };
  return { type };
}

for (const file of programs) test(`old and new simulators agree on ${file}`, () => {
  const source = readFileSync(file, 'utf8');
  const old = S68k.assemble({ files: { 'main.X68': source }, entry: 'main.X68' });
  assert.ok(old.program, `old assembler: ${JSON.stringify(old.diagnostics)}`);
  const cpu = new OldInterpreter(old.program, { keep_history: false, history_size: 1 });
  const machine = new Machine();
  const now = machine.assemble({ 'main.X68': source }, 'main.X68');
  assert.ok(now.program, `new assembler: ${JSON.stringify(now.diagnostics)}`);
  const oldOut = [], newOut = [], oldQ = [...inputs], newQ = [...inputs];
  let steps = 0;
  for (; steps < 20000; steps++) {
    const line = machine.next()?.location?.line;
    assert.equal(line, cpu.getNextInstruction()?.location?.line, `${file}: same source line before step ${steps}`);
    let a = cpu.step(), b = machine.step();
    if (a === OldStatus.Interrupt) { cpu.answerInterrupt(answer(cpu.getCurrentInterrupt(), oldOut, oldQ)); a = cpu.getStatus(); }
    if (b === Status.Interrupt) { machine.answer(answer(machine.pendingInterrupt(), newOut, newQ)); b = machine.status(); }
    const oldRegs = cpu.getCpuSnapshot().getRegistersValues().slice(0, 8).map(v => v >>> 0);
    const newRegs = machine.registers().slice(0, 8).map(v => v >>> 0);
    assert.deepEqual(newRegs, oldRegs, `${file}: D registers after step ${steps} (line ${line + 1})`);
    assert.equal(machine.cpu.getSr() & 31, cpu.getSr() & 31, `${file}: CCR after step ${steps} (line ${line + 1})`);
    if (a !== OldStatus.Running) { assert.equal(b, a, `${file}: status after step ${steps}`); break; }
    assert.equal(b, Status.Running, `${file}: still running after step ${steps}`);
  }
  assert.equal(newOut.join(''), oldOut.join(''), `${file}: output`);
  machine.dispose();
});
