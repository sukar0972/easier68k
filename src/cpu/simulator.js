// The Web68K simulator: runs assembled 68000 machine code on the M68k core and
// gives the workbench stepping, undo, a call stack and EASy68K's TRAP #15
// tasks. The interrupt objects and answers keep the shapes the workbench's
// host handlers use. The task semantics follow EASy68K's Sim68K (CODE9.CPP,
// SIMOPS2.CPP, simIOu.cpp) as documented by the s68k interpreter (MIT).

import { M68k, CpuException, hex } from './m68k.js';

export const InterpreterStatus = Object.freeze({ Running: 0, Interrupt: 1, Terminated: 2, TerminatedWithException: 3, Paused: 4 });
const St = InterpreterStatus;
const STACK_START = 0x01000000;
const DISPLAY_LIMIT = 255, LINE_LIMIT = 79, NAME_LIMIT = 255, STRING_LIMIT = 16384, FILE_HANDLES = 8;
const F_SUCCESS = 0, F_EOF = 1, F_ERROR = 2, F_READONLY = 3;

// Windows-1252
const HIGH = ['€', '\u0081', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u008D', 'Ž', '\u008F',
  '\u0090', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u009D', 'ž', 'Ÿ'];
const character = b => (b >= 0x80 && b <= 0x9F ? HIGH[b - 0x80] : String.fromCharCode(b));
const decode = bytes => Array.from(bytes, character).join('');
function typedByte(ch) {
  const c = ch.codePointAt(0);
  if (c <= 0x7F || (c >= 0xA0 && c <= 0xFF)) return c;
  const i = HIGH.indexOf(ch);
  return i >= 0 ? 0x80 + i : 0x3F;
}
const typedLine = line => [...String(line ?? '')].filter((_, i, all) => !all.slice(0, i + 1).some(c => c === '\r' || c === '\n')).slice(0, LINE_LIMIT).map(typedByte);
const typedKey = key => (key === '\n' ? 13 : typedByte(String(key ?? '\r')[0] ?? '\r'));
function atoi(bytes) {
  let i = 0;
  while (i < bytes.length && [32, 9, 10, 11, 12, 13].includes(bytes[i])) i++;
  let neg = false;
  if (bytes[i] === 45) { neg = true; i++; } else if (bytes[i] === 43) i++;
  let v = 0;
  for (; i < bytes.length && bytes[i] >= 48 && bytes[i] <= 57; i++) v = (Math.imul(v, 10) + (bytes[i] - 48)) >>> 0;
  return neg ? (-v) | 0 : v | 0;
}
const decimal = v => String(v | 0);
function inField(value, width) {
  const w = (width << 24) >> 24, n = decimal(value), cols = Math.abs(w);
  return w < 0 ? n.padEnd(cols) : n.padStart(cols);
}

class TrapError extends Error {}

/** The newest `size` steps, kept in a ring so recording a step costs no copying. */
class History {
  constructor(size) { this.items = new Array(size); this.start = 0; this.length = 0; }
  push(item) {
    const size = this.items.length;
    this.items[(this.start + this.length) % size] = item;
    if (this.length < size) this.length++; else this.start = (this.start + 1) % size;
  }
  pop() {
    if (!this.length) return undefined;
    this.length--;
    const i = (this.start + this.length) % this.items.length, item = this.items[i];
    this.items[i] = undefined;
    return item;
  }
  newest(count) {
    const out = [];
    for (let k = 1; k <= Math.min(count, this.length); k++) out.push(this.items[(this.start + this.length - k) % this.items.length]);
    return out;
  }
}

export class Program {
  constructor(assembly) {
    this.assembly = assembly;
    this.byAddress = new Map(assembly.instructions.map(i => [i.address, i]));
    let end = 0;
    for (const i of assembly.instructions) end = Math.max(end, i.address + i.size);
    this.endAddress = end;
    this.addresses = assembly.instructions.map(i => i.address);
  }
  getEntryPoint() { return this.assembly.entry; }
  getEndAddress() { return this.endAddress; }
  getInstructionCount() { return this.assembly.instructions.length; }
  getInstructionAddresses() { return [...this.addresses]; }
  getSymbols() { return this.assembly.symbols; }
  getInfo() { return { entryPoint: this.getEntryPoint(), endAddress: this.endAddress, instructionCount: this.getInstructionCount(), symbols: this.getSymbols() }; }
  instructionAt(address) { return this.byAddress.get(address >>> 0) ?? null; }
  dispose() {}
}

export class Interpreter {
  constructor(program, options = {}) {
    this.program = program;
    this.keepHistory = options.keep_history !== false;
    this.historySize = Math.max(1, Number(options.history_size) || 2000);
    this.cpu = new M68k();
    for (const [address, byte] of program.assembly.image) this.cpu.mem[address & 0xFFFFFF] = byte;
    this.cpu.pc = program.getEntryPoint() >>> 0;
    this.cpu.a[7] = STACK_START;
    this.stackTop = STACK_START;
    this.history = new History(this.historySize);
    this.nextId = 1;
    this.callStack = [];
    this.inputSettings = { echo: true, prompt: true, line_feed: true };
    this.interrupt = null;
    this.termination = null;
    this.status = St.Running;
    this.poke = null;
    this.cpu.hooks.trap15 = () => this.trap15();
    this.cpu.hooks.simhalt = () => { this.status = St.Paused; };
    this.cpu.hooks.call = target => {
      const symbol = Object.values(program.getSymbols()).find(s => s.value === target && s.kind === 'label');
      this.callStack = [...this.callStack, {
        address: target, source_address: this.cpu.rl(this.cpu.a[7] >>> 0), registers: this.registers(),
        label_name: symbol?.name ?? `$${hex(target)}`, label_location: symbol?.location ?? null, sp: this.cpu.a[7] >>> 0,
      }];
    };
    this.cpu.hooks.ret = () => { if (this.callStack.length) this.callStack = this.callStack.slice(0, -1); };
    if (!program.getInstructionCount() || this.reachedBottom()) this.terminate({ type: 'EndOfProgram' });
  }
  dispose() { this.cpu = null; }

  registers() { return [...Array.from(this.cpu.d, v => v >>> 0), ...Array.from(this.cpu.a, v => v >>> 0)]; }
  reachedBottom() { const pc = this.cpu.pc >>> 0; return pc >= this.program.endAddress && !this.program.instructionAt(pc); }
  terminate(termination) {
    this.termination = termination;
    this.status = termination.type === 'Exception' ? St.TerminatedWithException : St.Terminated;
  }

  snapshot(kind) {
    return {
      id: this.nextId++, kind, pc: this.cpu.pc >>> 0, sr: this.cpu.sr, d: Int32Array.from(this.cpu.d), a: Int32Array.from(this.cpu.a),
      otherSp: this.cpu.otherSp, writes: [], status: this.status, termination: this.termination, stackTop: this.stackTop,
      callStack: this.callStack, inputSettings: { ...this.inputSettings }, interrupt: this.interrupt, stopped: this.cpu.stopped,
    };
  }
  record(step) {
    if (!this.keepHistory) return;
    this.history.push(step);
  }

  step() {
    if (!this.cpu) return St.Terminated;
    if (this.status === St.Terminated || this.status === St.TerminatedWithException || this.status === St.Interrupt) return this.status;
    if (this.status === St.Paused) {
      if (this.reachedBottom()) { this.terminate({ type: 'EndOfProgram' }); return this.status; }
      this.status = St.Running;
    }
    const step = this.snapshot('instruction');
    step.status = St.Running;
    const spBefore = this.cpu.a[7] >>> 0;
    this.cpu.journal = step.writes;
    try {
      this.cpu.step();
      if (this.cpu.stopped) this.terminate({ type: 'Exception', value: 'STOP instruction: execution halted' });
    } catch (error) {
      if (error instanceof CpuException || error instanceof TrapError) this.terminate({ type: 'Exception', value: error.message });
      else { this.cpu.journal = null; throw error; }
    } finally {
      if (this.cpu) this.cpu.journal = null;
    }
    const sp = this.cpu.a[7] >>> 0;
    if (Math.abs(sp - spBefore) > 4096 || sp > this.stackTop) this.stackTop = sp;
    this.record(step);
    if (this.status === St.Running && this.reachedBottom()) this.terminate({ type: 'EndOfProgram' });
    return this.status;
  }
  stepGetStatus() { return this.step(); }

  canUndo() { return this.history.length > 0; }
  getUndoHistory(amount) { return this.history.newest(amount).map(s => ({ id: s.id, kind: s.kind, pc: s.pc, location: this.program.instructionAt(s.pc)?.location ?? null, mutations: [], writes: [] })); }
  undo() {
    const step = this.history.pop();
    if (!step) throw new Error('Nothing to undo');
    const mem = this.cpu.mem, w = step.writes;
    for (let i = w.length - 2; i >= 0; i -= 2) mem[w[i]] = w[i + 1];
    this.cpu.d.set(step.d); this.cpu.a.set(step.a); this.cpu.sr = step.sr; this.cpu.otherSp = step.otherSp; this.cpu.pc = step.pc;
    this.cpu.stopped = step.stopped;
    this.status = step.status; this.termination = step.termination; this.stackTop = step.stackTop;
    this.callStack = step.callStack; this.inputSettings = step.inputSettings; this.interrupt = step.interrupt;
    return { id: step.id, kind: step.kind, pc: step.pc };
  }

  // ---- pokes: host edits between instructions, undone as one step
  beginPoke() { if (!this.poke) { this.poke = this.snapshot('poke'); this.cpu.journal = this.poke.writes; } }
  endPoke() {
    const poke = this.poke;
    this.poke = null;
    if (!poke) return false;
    this.cpu.journal = null;
    const changed = poke.writes.length || this.cpu.d.some((v, i) => v !== poke.d[i]) || this.cpu.a.some((v, i) => v !== poke.a[i]);
    if (changed) this.record(poke);
    return !!changed;
  }
  writeMemoryBytes(address, data) {
    for (let i = 0; i < data.length; i++) {
      const a = (address + i) & 0xFFFFFF;
      if (this.cpu.journal) this.cpu.journal.push(a, this.cpu.mem[a]);
      this.cpu.mem[a] = data[i];
    }
  }
  readMemoryBytes(address, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.cpu.mem[(address + i) & 0xFFFFFF];
    return out;
  }
  setRegisterValue(register, value, size = 4) {
    const type = register.type === 1 || register.type === 'Address' ? 'a' : 'd';
    const r = register.value & 7, m = size === 1 ? 0xFF : size === 2 ? 0xFFFF : 0xFFFFFFFF;
    const cur = this.cpu[type][r] >>> 0;
    this.cpu[type][r] = size === 4 ? value >>> 0 : (cur & ~m) | (value & m);
  }
  getRegisterValue(register) { return (register.type === 1 || register.type === 'Address' ? this.cpu.a : this.cpu.d)[register.value & 7] >>> 0; }

  getCpuSnapshot() { const values = this.registers(), sr = this.cpu.sr; return { getRegistersValues: () => values, getSr: () => sr }; }
  getPc() { return this.cpu.pc >>> 0; }
  getSr() { return this.cpu.sr; }
  getSp() { return this.cpu.a[7] >>> 0; }
  getStackTop() { return this.stackTop; }
  getStatus() { return this.status; }
  hasTerminated() { return this.status === St.Terminated || this.status === St.TerminatedWithException; }
  getTermination() { return this.termination; }
  getCallStack() { return this.callStack; }
  getInputSettings() { return { ...this.inputSettings }; }
  getCurrentInterrupt() { return this.status === St.Interrupt ? this.interrupt : null; }
  getInstructionAt(address) { return this.program.instructionAt(address); }
  getNextInstruction() { return this.program.instructionAt(this.cpu.pc); }
  getCurrentLocation() { return this.program.instructionAt(this.cpu.pc)?.location ?? null; }

  // ---- TRAP #15 -----------------------------------------------------------------------
  readString(address, limit) {
    const bytes = [];
    for (let i = 0; i < limit; i++) { const b = this.cpu.mem[(address + i) & 0xFFFFFF]; if (!b) break; bytes.push(b); }
    return decode(bytes);
  }
  readNullTerminated(address, task) {
    const bytes = [];
    for (;;) {
      const b = this.cpu.mem[(address + bytes.length) & 0xFFFFFF];
      if (!b) break;
      if (bytes.length === STRING_LIMIT) throw new TrapError(`Invalid TRAP #15 task ${task}: the string at (A1) has no NUL in its first ${STRING_LIMIT} bytes`);
      bytes.push(b);
    }
    return decode(bytes);
  }
  readPath(address) { return this.readString(address >>> 0, NAME_LIMIT).replaceAll('\\', '/'); }
  setD(r, v, size = 4) { this.setRegisterValue({ type: 'Data', value: r }, v, size); }
  fileResult(r) { this.setD(0, r, 2); }

  trap15() {
    const c = this.cpu, D = i => c.d[i] >>> 0, A = i => c.a[i] >>> 0;
    const task = D(0) & 0xFF;
    const w = i => (D(i) << 16) >> 16, b = i => D(i) & 0xFF;
    const bad = reason => { throw new TrapError(`Invalid TRAP #15 task ${task}: ${reason}`); };
    let it;
    switch (task) {
      case 0: case 1: {
        const text = this.readString(A(1), Math.min(D(1) & 0xFFFF, DISPLAY_LIMIT));
        it = { type: task === 0 ? 'DisplayStringWithCRLF' : 'DisplayStringWithoutCRLF', value: text }; break;
      }
      case 2: it = { type: 'ReadKeyboardString' }; break;
      case 3: it = { type: 'DisplayNumber', value: decimal(D(1)) }; break;
      case 4: it = { type: 'ReadNumber' }; break;
      case 5: it = { type: 'ReadChar' }; break;
      case 6: it = { type: 'DisplayChar', value: character(b(1)) }; break;
      case 7: it = { type: 'CheckKeyboardInput' }; break;
      case 8: it = { type: 'GetTime' }; break;
      case 9: this.terminate({ type: 'TerminateTask' }); return;
      case 12: case 16: {
        const v = b(1), s = { ...this.inputSettings };
        if (task === 12) s.echo = v !== 0;
        else if (v === 0) s.prompt = false; else if (v === 1) s.prompt = true;
        else if (v === 2) s.line_feed = false; else if (v === 3) s.line_feed = true;
        else bad(`D1.B is ${v}, and task 16 takes 0 or 1 to turn the input prompt off or on, and 2 or 3 to turn the line feed after Enter off or on`);
        this.inputSettings = s; return;
      }
      case 13: case 14: it = { type: task === 13 ? 'DisplayStringWithCRLF' : 'DisplayStringWithoutCRLF', value: this.readNullTerminated(A(1), task) }; break;
      case 15: {
        const base = b(2);
        if (base < 2 || base > 36) bad(`D2.B is ${base}, and a base is 2 to 36`);
        it = { type: 'DisplayNumberInBase', value: D(1).toString(base).toUpperCase() }; break;
      }
      case 17: it = { type: 'DisplayStringAndNumber', value: this.readNullTerminated(A(1), task) + decimal(D(1)) }; break;
      case 18: it = { type: 'DisplayStringAndReadNumber', value: this.readNullTerminated(A(1), task) }; break;
      case 19: {
        const r = D(1);
        it = { type: 'GetKeyState', value: r === 0 ? { type: 'LastKeys' } : { type: 'Keys', value: [r >>> 24, (r >>> 16) & 255, (r >>> 8) & 255, r & 255] } }; break;
      }
      case 20: it = { type: 'DisplaySignedNumberInField', value: inField(D(1), b(2)) }; break;
      case 23: it = { type: 'Delay', value: D(1) }; break;
      case 24: it = { type: 'SetSimulatorShortcuts', value: D(1) }; break;
      case 61: {
        const m = b(1);
        if (m > 2) bad(`D1.B is ${m}, and task 61 reads the mouse with 0 (its state now), 1 (at the last button up) or 2 (at the last button down)`);
        it = { type: 'ReadMouse', value: m }; break;
      }
      case 11: {
        const r = D(1) & 0xFFFF;
        it = r === 0xFF00 ? { type: 'ClearScreen' } : r === 0x00FF ? { type: 'GetTextCursorPosition' } : { type: 'SetTextCursorPosition', value: [r >> 8, r & 0xFF] }; break;
      }
      case 33: {
        const r = D(1);
        it = r === 0 ? { type: 'GetScreenSize' } : r === 1 || r === 2 ? { type: 'SetScreenMode', value: r } : { type: 'SetScreenSize', value: [r >>> 16, r & 0xFFFF] }; break;
      }
      case 80: it = { type: 'SetPenColor', value: D(1) }; break;
      case 81: it = { type: 'SetFillColor', value: D(1) }; break;
      case 82: it = { type: 'DrawPixel', value: [w(1), w(2)] }; break;
      case 83: it = { type: 'GetPixelColor', value: [w(1), w(2)] }; break;
      case 84: it = { type: 'DrawLine', value: [w(1), w(2), w(3), w(4)] }; break;
      case 85: it = { type: 'DrawLineTo', value: [w(1), w(2)] }; break;
      case 86: it = { type: 'MoveTo', value: [w(1), w(2)] }; break;
      case 87: it = { type: 'DrawRectangle', value: [w(1), w(2), w(3), w(4)] }; break;
      case 88: it = { type: 'DrawEllipse', value: [w(1), w(2), w(3), w(4)] }; break;
      case 89: it = { type: 'FloodFill', value: [w(1), w(2)] }; break;
      case 90: it = { type: 'DrawUnfilledRectangle', value: [w(1), w(2), w(3), w(4)] }; break;
      case 91: it = { type: 'DrawUnfilledEllipse', value: [w(1), w(2), w(3), w(4)] }; break;
      case 92: {
        const m = b(1);
        if (![2, 4, 16, 17].includes(m)) bad(`D1.B is ${m}, and the drawing modes are 2 (move without drawing), 4 (draw), 16 (double buffering off) and 17 (double buffering on); the bitwise modes are not supported`);
        it = { type: 'SetDrawingMode', value: m }; break;
      }
      case 93: it = { type: 'SetPenWidth', value: b(1) }; break;
      case 94: it = { type: 'Repaint' }; break;
      case 95: it = { type: 'DrawText', value: [w(1), w(2), this.readNullTerminated(A(1), task)] }; break;
      case 96: it = { type: 'GetPenPosition' }; break;
      case 70: it = { type: 'PlaySound', value: this.readPath(A(1)) }; break;
      case 71: it = { type: 'LoadSound', value: { path: this.readPath(A(1)), index: b(1) } }; break;
      case 72: it = { type: 'PlayLoadedSound', value: b(1) }; break;
      case 73: it = { type: 'PlaySoundDirectX', value: this.readPath(A(1)) }; break;
      case 74: it = { type: 'LoadSoundDirectX', value: { path: this.readPath(A(1)), index: b(1) } }; break;
      case 75: it = { type: 'PlayLoadedSoundDirectX', value: b(1) }; break;
      case 76: it = { type: 'ControlSound', value: { index: b(1), control: D(2) } }; break;
      case 77: it = { type: 'ControlSoundDirectX', value: { index: b(1), control: D(2) } }; break;
      default:
        if (task >= 50 && task <= 59) { it = this.fileTask(task); if (!it) return; break; }
        throw new TrapError(`TRAP #15 task ${task} is not supported`);
    }
    this.interrupt = it;
    this.status = St.Interrupt;
  }
  fileTask(task) {
    const c = this.cpu, n = c.d[1] >>> 0, handle = n < FILE_HANDLES ? n : null, address = c.a[1] >>> 0;
    const fits = (addr, count) => (addr & 0xFFFFFF) + count <= 0x1000000;
    let it = null;
    switch (task) {
      case 50: it = { type: 'CloseAllFiles' }; break;
      case 51: it = { type: 'OpenFile', value: this.readPath(address) }; break;
      case 52: it = { type: 'NewFile', value: this.readPath(address) }; break;
      case 53: case 54: {
        const count = c.d[2] >>> 0;
        if (handle !== null && count > 0 && fits(address, count)) {
          it = task === 53 ? { type: 'ReadFile', value: { handle, count } } : { type: 'WriteFile', value: { handle, bytes: this.readMemoryBytes(address, count) } };
        }
        break;
      }
      case 55: { const offset = c.d[2] | 0; if (handle !== null && offset >= 0) it = { type: 'PositionFile', value: { handle, offset } }; break; }
      case 56: if (handle !== null) it = { type: 'CloseFile', value: handle }; break;
      case 57: it = { type: 'DeleteFile', value: this.readPath(address) }; break;
      case 58: {
        const m = c.d[1] >>> 0;
        if (m > 1) throw new TrapError(`Invalid TRAP #15 task 58: D1.L is ${m}, and task 58 takes 0 for the dialog that opens a file or 1 for the one that saves one`);
        it = { type: 'FileDialog', value: { mode: m ? 'Save' : 'Open', title: address ? this.readString(address, NAME_LIMIT) : '', filter: c.a[2] ? this.readString(c.a[2] >>> 0, NAME_LIMIT) : '', path: this.readPath(c.a[3] >>> 0) } };
        break;
      }
      case 59: it = { type: 'FileExists', value: this.readPath(address) }; break;
    }
    if (!it) this.fileResult(F_ERROR);
    return it;
  }

  answerInterrupt(answer) {
    const pending = this.getCurrentInterrupt();
    if (!pending) throw new Error('No interrupt is waiting for an answer');
    if (answer?.type !== 'Terminate' && answer?.type !== pending.type) throw new Error(`A ${answer?.type} answer cannot answer a ${pending.type} interrupt`);
    const last = this.history.newest(1)[0];
    this.cpu.journal = last ? last.writes : null;
    try { if (answer.type !== 'Terminate') this.applyAnswer(pending, answer); }
    finally { this.cpu.journal = null; }
    this.interrupt = null;
    if (answer.type === 'Terminate') this.terminate({ type: 'TerminatedByHost' });
    else if (this.reachedBottom()) this.terminate({ type: 'EndOfProgram' });
    else this.status = St.Running;
  }
  applyAnswer(pending, answer) {
    const v = answer.value, c = this.cpu;
    switch (answer.type) {
      case 'ReadKeyboardString': {
        const bytes = typedLine(v);
        this.writeMemoryBytes(c.a[1] >>> 0, Uint8Array.from([...bytes, 0]));
        this.setD(1, bytes.length); break;
      }
      case 'ReadNumber': case 'DisplayStringAndReadNumber': this.setD(1, atoi(typedLine(v))); break;
      case 'ReadChar': this.setD(1, typedKey(v), 1); break;
      case 'GetTime': this.setD(1, v >>> 0); break;
      case 'GetPixelColor': this.setD(0, v >>> 0); break;
      case 'CheckKeyboardInput': this.setD(1, v ? 1 : 0, 1); break;
      case 'GetKeyState':
        if (v?.type === 'Keys') this.setD(1, v.value.reduce((acc, down) => ((acc << 8) | (down ? 0xFF : 0)) >>> 0, 0));
        else this.setD(1, (((v?.value?.up ?? 0) << 16) | (v?.value?.down ?? 0)) >>> 0);
        break;
      case 'ReadMouse': this.setD(0, v.flags >>> 0); this.setD(1, (((v.y & 0xFFFF) << 16) | (v.x & 0xFFFF)) >>> 0); break;
      case 'GetPenPosition': this.setD(1, v[0], 2); this.setD(2, v[1], 2); break;
      case 'GetScreenSize': this.setD(1, ((v[0] << 16) | (v[1] & 0xFFFF)) >>> 0); break;
      case 'GetTextCursorPosition': this.setD(1, ((v[0] & 0xFF) << 8) | (v[1] & 0xFF), 2); break;
      case 'CloseAllFiles': case 'WriteFile': case 'PositionFile': case 'CloseFile': case 'DeleteFile': this.fileResult(v ? F_SUCCESS : F_ERROR); break;
      case 'OpenFile':
        if (v) { this.setD(1, v.handle); this.fileResult(v.read_only ? F_READONLY : F_SUCCESS); }
        else { this.setD(1, 0xFFFFFFFF); this.fileResult(F_ERROR); }
        break;
      case 'NewFile':
        if (v !== null && v !== undefined) { this.setD(1, v); this.fileResult(F_SUCCESS); }
        else { this.setD(1, 0xFFFFFFFF); this.fileResult(F_ERROR); }
        break;
      case 'ReadFile':
        if (!v) this.fileResult(F_ERROR);
        else if (!v.length) this.fileResult(F_EOF);
        else {
          if (v.length > pending.value.count) throw new Error(`the program asked for at most ${pending.value.count} bytes, and the answer carries ${v.length}`);
          this.writeMemoryBytes(c.a[1] >>> 0, v); this.setD(2, v.length); this.fileResult(F_SUCCESS);
        }
        break;
      case 'FileDialog':
        if (!v) { this.setD(1, 0); this.fileResult(F_SUCCESS); }
        else {
          const bytes = new Uint8Array(NAME_LIMIT + 1);
          [...v].slice(0, NAME_LIMIT).forEach((ch, i) => { bytes[i] = typedByte(ch); });
          this.writeMemoryBytes(c.a[3] >>> 0, bytes); this.setD(1, 1); this.fileResult(F_SUCCESS);
        }
        break;
      case 'FileExists': this.fileResult(v === 'Writable' ? F_SUCCESS : v === 'ReadOnly' ? F_READONLY : F_ERROR); break;
      case 'PlaySound': case 'PlayLoadedSound': case 'PlaySoundDirectX': case 'LoadSoundDirectX': case 'PlayLoadedSoundDirectX': case 'ControlSound': case 'ControlSoundDirectX':
        this.setD(0, v ? 1 : 0, 2); break;
      default: break;
    }
  }
}
