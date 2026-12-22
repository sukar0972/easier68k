import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleApi } from '../assembler.js';
import { assembleInWorker } from '../assembly-run.js';
import { createAppServer } from '../server.js';
import { Machine, Status } from '../src/machine.js';
import { parseSRecord, toSRecord, splitBinary, joinBinary, outputBytes } from '../src/binutils.js';
import { Keyboard } from '../src/keyboard.js';
import { rasterByte } from '../src/graphics.js';

const assemble = source => assembleApi({ source });

test('END entry uses native instruction sizes, expressions, and explicit zero', async () => {
  for (const [expression, expected] of [['START', 0x1002], ['START+2', 0x1004], ['$0', 0]]) {
    const result = await assemble(` ORG $1000\n MOVEQ #0,D0\nSTART MOVEQ #1,D0\n SIMHALT\n END ${expression}`);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.entry, expected);
    const parsed = parseSRecord(result.srec);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.entryPoint, expected);
    assert.equal(parsed.bytes.size, 6, 'MOVEQ, MOVEQ and SIMHALT, whose second $FFFF EASy68K leaves to the $FF filled memory');
  }
});

test('REG aliases emit the same MOVEM mask as an explicit register list', async () => {
  const alias = await assemble(' ORG $1000\nREGS REG D0-D1\nSTART MOVEM.L REGS,-(A7)\n SIMHALT\n END START');
  const explicit = await assemble(' ORG $1000\nSTART MOVEM.L D0-D1,-(A7)\n SIMHALT\n END START');
  assert.equal(alias.ok, true);
  assert.equal(alias.srec, explicit.srec);
  assert.deepEqual([...parseSRecord(alias.srec).bytes.values()].slice(0, 4), [0x48, 0xe7, 0xc0, 0]);
});

test('diagnostics refer to original source lines and include filenames', async () => {
  const bad = await assemble(' ORG $1000\nSTART MOVEQ #1,D0\n MOVEQ #999,D1\n SIMHALT\n END START');
  assert.equal(bad.ok, false);
  assert.equal(bad.diagnostics[0].location.line, 2);
  const included = await assembleApi({ entry: 'main.X68', files: {
    'main.X68': ' ORG $1000\nSTART MOVEQ #0,D0\n INCLUDE "bad.inc"\n END START',
    'bad.inc': ' MOVEQ #999,D1',
  } });
  assert.equal(included.ok, false);
  assert.equal(included.diagnostics[0].location.file, 'bad.inc');
  assert.equal(included.diagnostics[0].location.line, 0);
});

test('sparse ORG segments stay sparse', async () => {
  const result = await assemble(' ORG $1000\nSTART MOVEQ #1,D0\n SIMHALT\n ORG $E00010\n DC.B $42\n END START');
  assert.equal(result.ok, true);
  const parsed = parseSRecord(result.srec);
  assert.equal(parsed.bytes.size, 5);
  assert.equal(parsed.bytes.get(0xe00010), 0x42);
  assert.ok(result.srec.length < 300);
});

test('68020 export preference controls bit-field assembly, and Sim68K runs them', async () => {
  const source = ' ORG $1000\nSTART BFSET D0{0:8}\n SIMHALT\n END START';
  assert.equal((await assemble(source)).ok, false);
  assert.equal((await assembleApi({ source, bitFields: true })).ok, true);
  const machine = new Machine();
  const plain = machine.assemble({ 'main.X68': source }, 'main.X68');
  assert.equal(!!plain.program, false);
  assert.ok(plain.diagnostics.some(d => d.code === 'invalid_opcode'));
  assert.ok(machine.assemble({ 'main.X68': source }, 'main.X68', { bitFields: true }).program);
  assert.equal(machine.step(), Status.Running);
  assert.equal(machine.registers()[0] >>> 0, 0xff000000);
  assert.equal(machine.step(), Status.Paused);
  machine.dispose();
});

test('hardware switches, active-low buttons, LEDs, segments, and rewind use memory', () => {
  const machine = new Machine();
  machine.assemble({ 'main.X68': ' ORG $1000\nSTART MOVE.B $E00012,D1\n MOVE.B $E00014,D2\n MOVE.B D1,$E00010\n MOVE.B #$3F,$E00000\n SIMHALT\n END START' }, 'main.X68');
  machine.hardware.switches = 0xa5; machine.hardware.buttons = 0x80;
  machine.step(); machine.step();
  assert.equal(machine.registers()[1], 0xa5); assert.equal(machine.registers()[2], 0x7f);
  machine.step(); machine.step();
  assert.equal(machine.hardware.leds, 0xa5); assert.equal(machine.hardware.segments[0], 0x3f);
  machine.undo(); machine.syncHardwareOutputs(); assert.equal(machine.hardware.segments[0], 0);
  machine.dispose();
});

test('history preference is honored on assembly and restart', () => {
  const machine = new Machine();
  machine.assemble({ 'main.X68': ' ORG $1000\nSTART ADDQ #1,D0\n BRA START\n END START' }, 'main.X68', { historySize: 2 });
  for (let i = 0; i < 6; i++) machine.step();
  machine.undo(); machine.undo(); assert.equal(machine.cpu.canUndo(), false);
  machine.restart(); for (let i = 0; i < 6; i++) machine.step();
  machine.undo(); machine.undo(); assert.equal(machine.cpu.canUndo(), false);
  machine.dispose();
});

test('sample countdown still computes 45', () => {
  const machine = new Machine();
  machine.assemble({ 'main.X68': ' ORG $1000\nSTART MOVEQ #9,D0\n MOVEQ #0,D1\nLOOP ADD.W D0,D1\n SUBQ.W #1,D0\n BNE LOOP\n SIMHALT\n END START' }, 'main.X68');
  for (let i = 0; i < 100 && machine.status() === Status.Running; i++) machine.step();
  assert.equal(machine.registers()[1], 45); assert.equal(machine.status(), Status.Paused);
  machine.dispose();
});

test('S-record formats round-trip, preserve zero entry, and reject entry truncation', () => {
  for (const format of ['S1', 'S2', 'S3']) {
    const bytes = Uint8Array.of(0, 1, 127, 128, 255);
    const parsed = parseSRecord(toSRecord(bytes, 0x1000, 0, format));
    assert.deepEqual(parsed.errors, []); assert.equal(parsed.entryPoint, 0);
    assert.deepEqual([...parsed.bytes.values()], [...bytes]);
  }
  assert.throws(() => toSRecord(Uint8Array.of(1), 0, 0x10000, 'S1'), /Entry/);
});

test('S-records are uppercase hex, including the byte count', () => {
  // 10 data bytes + 2 address + checksum = $0D, which used to come out as "0d".
  const lines = toSRecord(new Uint8Array(10), 0x1000, 0x1000, 'S1').split(/\r?\n/).filter(Boolean);
  assert.ok(lines.some(line => line.startsWith('S10D1000')), lines.join('\n'));
  for (const line of lines) assert.match(line, /^S[0-9][0-9A-F]+$/);
});

test('export ranges crop and pad consistently across split formats', () => {
  const bytes = Uint8Array.of(1, 2, 3, 4, 5);
  assert.deepEqual([...outputBytes(bytes, 0x1000, 0xfff, 0x1005)], [0, 1, 2, 3, 4, 5, 0]);
  assert.deepEqual([...outputBytes(bytes, 0x1000, 0x1001, 0x1003)], [2, 3, 4]);
  for (const count of [1, 2, 4]) assert.deepEqual(joinBinary(splitBinary(bytes, count), count), bytes);
  assert.throws(() => outputBytes(bytes, 0, 2, 1), /range/);
});

test('keyboard polling, queued input, and last-key state track real events', () => {
  const keys = new Keyboard();
  keys.down({ key: 'a', keyCode: 65 }); keys.down({ key: 'Enter', keyCode: 13 });
  assert.deepEqual(keys.state({ type: 'Keys', value: [65, 66, 13, 0] }).value, [true, false, true, false]);
  assert.equal(keys.readLine(), 'a'); keys.up({ keyCode: 65 });
  assert.deepEqual(keys.state({ type: 'LastKeys' }).value, { up: 65, down: 13 });
  keys.reset(); assert.equal(keys.queue.length, 0);
});

test('raster operations perform pixel logic', () => {
  assert.equal(rasterByte(14, 0xaa, 0x55), 255);
  assert.equal(rasterByte(12, 0xaa, 0x55), 0);
  assert.equal(rasterByte(3, 0xaa, 0), 0x55);
  assert.equal(rasterByte(2, 0xaa, 0), 0xaa);
});

test('HTTP errors do not terminate the server and API requests remain usable', async () => {
  const server = createAppServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/%ZZ`)).status, 400);
    assert.equal((await fetch(`${base}/api/assemble`, { method: 'POST', body: '{' })).status, 400);
    assert.equal((await fetch(`${base}/api/assemble`, { method: 'POST', body: 'null' })).status, 400);
    const response = await fetch(`${base}/api/assemble`, { method: 'POST', body: JSON.stringify({ source: ' ORG $1000\nSTART SIMHALT\n END START' }) });
    assert.equal((await response.json()).ok, true);
    assert.equal((await fetch(base)).status, 200);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('Vite development server exposes the same assembly API', async () => {
  const { createServer } = await import('vite');
  const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}`;
    const response = await fetch(`${base}/api/assemble`, { method: 'POST', body: JSON.stringify({ source: ' ORG $1000\nSTART SIMHALT\n END START' }) });
    assert.equal(response.status, 200); assert.equal((await response.json()).ok, true);
  } finally { await server.close(); }
});

test('a label on its own line assembles', async () => {
  for (const label of ['START', 'START ; entry', 'START:']) {
    const result = await assemble(` ORG $1000\n${label}\n NOP\n END START`);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.equal(result.entry, 0x1000);
  }
});

test('multi-megabyte output does not overflow the stack', async () => {
  const result = await assemble(' ORG $1000\nSTART NOP\n DCB.B $600000,1\n END START');
  assert.equal(result.ok, true);
  assert.equal(result.bytes, 0x600002);
});

test('manual hardware IRQ waits for the priority mask and RTE restores the interrupted state', () => {
  const machine = new Machine();
  try {
    const { assembly } = machine.assemble({ 'IRQ.X68': `
 ORG $68
 DC.L HANDLER
 ORG $1000
START MOVE.W #$2300,SR
 NOP
 MOVE.W #$2000,SR
RESUME SIMHALT
HANDLER MOVEQ #42,D0
 RTE
 END START
` }, 'IRQ.X68', { exceptions: true });
    assert.equal(assembly.ok, true);
    const cpu = machine.cpu;
    const initialSp = cpu.getSsp();
    machine.step();
    assert.equal(cpu.requestIrq(2), true);
    machine.step();
    assert.equal(cpu.getSr(), 0x2300);
    assert.equal(cpu.getSsp(), initialSp);

    machine.step();
    assert.equal(cpu.getPc(), machine.symbols().HANDLER.value);
    assert.equal(cpu.getSr(), 0x2200);
    assert.equal(cpu.getSsp(), initialSp - 6);
    machine.undo();
    assert.equal(cpu.getSr(), 0x2300);
    assert.equal(cpu.getSsp(), initialSp);
    machine.step();
    machine.step();
    machine.step();
    assert.equal(cpu.getPc(), machine.symbols().RESUME.value);
    assert.equal(cpu.getSr(), 0x2000);
    assert.equal(cpu.getSsp(), initialSp);
    assert.equal(machine.registers()[0], 42);
    assert.equal(machine.step(), Status.Paused);
  } finally {
    machine.dispose();
  }
});

test('assembly requests beyond the worker limit are refused, and slots are freed', async () => {
  const body = { source: ' ORG $1000\nSTART SIMHALT\n END START' };
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => assembleInWorker(body)));
  assert.deepEqual(results.map(r => r.status === 'fulfilled' ? r.value.ok : r.reason.status), [true, true, true, true, 503, 503]);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal((await assembleInWorker(body)).ok, true);
});
