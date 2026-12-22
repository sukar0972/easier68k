// The Web68K simulator: runs assembled machine code on the Sim68K CPU port and
// gives the workbench stepping, undo, a call stack and EASy68K's TRAP #15
// tasks. The interrupt objects and answers keep the shapes the workbench's
// host handlers use. Task behaviour follows Sim68K's CODE9.CPP.

import { Sim68K, SUCCESS, TRAP_TRAP } from './sim68k.js';

export const InterpreterStatus = Object.freeze({ Running: 0, Interrupt: 1, Terminated: 2, TerminatedWithException: 3, Paused: 4 });
const St = InterpreterStatus;
const DISPLAY_LIMIT = 255, LINE_LIMIT = 79, NAME_LIMIT = 255, STRING_LIMIT = 16384, FILE_HANDLES = 8;
const F_SUCCESS = 0, F_EOF = 1, F_ERROR = 2, F_READONLY = 3;
const hex = (v, w = 6) => (v >>> 0).toString(16).toUpperCase().padStart(w, '0');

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
const typedLine = line => { const out = []; for (const ch of String(line ?? '')) { if (ch === '\r' || ch === '\n' || out.length >= LINE_LIMIT) break; out.push(typedByte(ch)); } return out; };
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
  getInstructionCount() { return this.assembly.instructions.length; }
  getInstructionAddresses() { return [...this.addresses]; }
  getSymbols() { return this.assembly.symbols; }
  getInfo() { return { entryPoint: this.getEntryPoint(), endAddress: this.endAddress, instructionCount: this.getInstructionCount(), symbols: this.getSymbols() }; }
  instructionAt(address) { return this.byAddress.get(address >>> 0) ?? null; }
  dispose() {}
}

// CPU state a step saves for undo. Copied field by field (not with a key loop) so
// every snapshot shares one object shape; this keeps stepping fast.
class CpuState {
  constructor(c) {
    this.D = c.D.slice(); this.A = c.A.slice();
    this.vars = { ...c.vars };
    this.PC = c.PC; this.SR = c.SR; this.OLD_PC = c.OLD_PC; this.cycles = c.cycles; this.exec_result = c.exec_result;
    this.errflg = c.errflg; this.source = c.source; this.dest = c.dest; this.result = c.result; this.EV1 = c.EV1; this.EV2 = c.EV2;
    this.stopInstruction = c.stopInstruction; this.irq = c.irq; this.trace_bit = c.trace_bit; this.simhalted = c.simhalted; this.halt = c.halt;
  }
  restore(c) {
    c.D.set(this.D); c.A.set(this.A);
    c.vars = { ...this.vars };
    c.PC = this.PC; c.SR = this.SR; c.OLD_PC = this.OLD_PC; c.cycles = this.cycles; c.exec_result = this.exec_result;
    c.errflg = this.errflg; c.source = this.source; c.dest = this.dest; c.result = this.result; c.EV1 = this.EV1; c.EV2 = this.EV2;
    c.stopInstruction = this.stopInstruction; c.irq = this.irq; c.trace_bit = this.trace_bit; c.simhalted = this.simhalted; c.halt = this.halt;
  }
}

export class Interpreter {
  constructor(program, options = {}) {
    this.program = program;
    this.keepHistory = options.keep_history !== false;
    this.historySize = Math.max(1, Number(options.history_size) || 2000);
    const cpu = this.cpu = new Sim68K();
    for (const [address, byte] of program.assembly.image) cpu.memory[address & 0xFFFFFF] = byte;
    cpu.PC = cpu.OLD_PC = program.getEntryPoint() | 0;
    cpu.bitfield = !!program.assembly.bitFields;
    cpu.exceptions = !!options.exceptions;
    for (const map of program.assembly.memoryMaps ?? []) cpu.maps[map.kind] = { start: map.start, end: map.end };
    this.stackTop = this.getSp();
    this.history = new History(this.historySize);
    this.nextId = 1;
    this.callStack = [];
    this.inputSettings = { echo: true, prompt: true, line_feed: true };
    this.interrupt = null;
    this.termination = null;
    this.status = St.Running;
    this.poke = null;
    cpu.hooks.trap15 = () => this.trap15();
    const labels = new Map();
    for (const symbol of Object.values(program.getSymbols())) if (symbol.kind === 'label' && !labels.has(symbol.value)) labels.set(symbol.value, symbol);
    cpu.hooks.call = target => {
      const symbol = labels.get(target);
      this.callStack = [...this.callStack, {
        address: target, source_address: cpu.req(cpu.A[cpu.a_reg(7)], -1, 0) >>> 0, registers: this.registers(),
        label_name: symbol?.name ?? `$${hex(target)}`, label_location: symbol?.location ?? null, sp: this.getSp(),
      }];
    };
    cpu.hooks.ret = () => { if (this.callStack.length) this.callStack = this.callStack.slice(0, -1); };
    if (!program.getInstructionCount()) this.terminate({ type: 'EndOfProgram' });
  }
  dispose() { this.cpu = null; }

  /** D0-D7, A0-A6 and the active stack pointer as A7, as Sim68K shows them. */
  registers() { const c = this.cpu; return [...Array.from(c.D, v => v >>> 0), ...Array.from(c.A.subarray(0, 7), v => v >>> 0), c.A[c.a_reg(7)] >>> 0]; }
  terminate(termination) {
    this.termination = termination;
    this.status = termination.type === 'Exception' ? St.TerminatedWithException : St.Terminated;
  }

  snapshot(kind) {
    const c = this.cpu, cpu = new CpuState(c);
    return { id: this.nextId++, kind, cpu, D: cpu.D, A: cpu.A, writes: [], pc: c.PC >>> 0,
      status: this.status, termination: this.termination, stackTop: this.stackTop, callStack: this.callStack,
      inputSettings: { ...this.inputSettings }, interrupt: this.interrupt, messages: c.messages.length };
  }
  record(step) { if (this.keepHistory) this.history.push(step); }

  step() {
    const c = this.cpu;
    if (!c) return St.Terminated;
    // After SIMHALT Sim68K leaves PC on the next instruction; pausing and
    // running again continues from there, so a step resumes a halted program.
    if (this.status !== St.Running && this.status !== St.Paused) return this.status;
    const step = this.snapshot('instruction');   // keeps Paused, so undo returns to the halt
    this.status = St.Running;
    const spBefore = this.getSp(), messages = c.messages.length;
    c.journal = step.writes;
    try { c.step(); } finally { c.journal = null; }
    const sp = this.getSp();
    if (Math.abs(sp - spBefore) > 4096 || sp > this.stackTop) this.stackTop = sp;
    if (this.status === St.Running && c.halt) {
      if (c.simhalted) this.status = St.Paused;
      else if (c.messages.length > messages) this.terminate({ type: 'Exception', value: c.messages.slice(messages).join('\n') });
      else this.terminate({ type: 'TerminateTask' });
    }
    this.record(step);
    return this.status;
  }
  irqEnabled() {
    return Boolean(this.cpu?.exceptions && (this.status === St.Running || this.status === St.Paused));
  }

  requestIrq(level) {
    if (!this.irqEnabled() || !Number.isInteger(level) || level < 1 || level > 7) return false;
    this.cpu.irq |= 1 << (level - 1);
    return true;
  }


  canUndo() { return this.history.length > 0; }
  getUndoHistory(amount) { return this.history.newest(amount).map(s => ({ id: s.id, kind: s.kind, pc: s.pc, location: this.program.instructionAt(s.pc)?.location ?? null, mutations: [], writes: [] })); }
  undo() {
    const step = this.history.pop();
    if (!step) throw new Error('Nothing to undo');
    const c = this.cpu, mem = c.memory, w = step.writes;
    for (let i = w.length - 2; i >= 0; i -= 2) mem[w[i]] = w[i + 1];
    step.cpu.restore(c);
    c.messages.length = step.messages;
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
    const c = this.cpu;
    const changed = poke.writes.length || c.D.some((v, i) => v !== poke.D[i]) || c.A.some((v, i) => v !== poke.A[i]);
    if (changed) this.record(poke);
    return !!changed;
  }
  writeMemoryBytes(address, data) {
    const c = this.cpu;
    for (let i = 0; i < data.length; i++) {
      const a = (address + i) & 0xFFFFFF;
      if (c.journal) c.journal.push(a, c.memory[a]);
      c.memory[a] = data[i];
    }
  }
  readMemoryBytes(address, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.cpu.memory[(address + i) & 0xFFFFFF];
    return out;
  }
  regRef(register) {
    const c = this.cpu, r = register.value & 7;
    if (register.type === 1 || register.type === 'Address') return { arr: c.A, i: r === 7 ? c.a_reg(7) : r };
    return { arr: c.D, i: r };
  }
  setRegisterValue(register, value, size = 4) {
    const { arr, i } = this.regRef(register), m = size === 1 ? 0xFF : size === 2 ? 0xFFFF : 0xFFFFFFFF;
    arr[i] = size === 4 ? value | 0 : ((arr[i] & ~m) | (value & m)) | 0;
  }

  getCpuSnapshot() { const values = this.registers(), sr = this.cpu.SR & 0xFFFF; return { getRegistersValues: () => values, getSr: () => sr }; }
  getPc() { return this.cpu.PC >>> 0; }
  getSr() { return this.cpu.SR & 0xFFFF; }
  getSp() { const c = this.cpu; return c.A[c.a_reg(7)] >>> 0; }
  getUsp() { return this.cpu.A[7] >>> 0; }
  getSsp() { return this.cpu.A[8] >>> 0; }
  getCycles() { return this.cpu.cycles; }
  getStackTop() { return this.stackTop; }
  getStatus() { return this.status; }
  getTermination() { return this.termination; }
  getCallStack() { return this.callStack; }
  getInputSettings() { return { ...this.inputSettings }; }
  getCurrentInterrupt() { return this.status === St.Interrupt ? this.interrupt : null; }
  getInstructionAt(address) { return this.program.instructionAt(address); }
  getNextInstruction() { return this.program.instructionAt(this.cpu.PC); }

  // ---- TRAP #15 -----------------------------------------------------------------------
  readString(address, limit) {
    const bytes = [];
    for (let i = 0; i < limit; i++) { const b = this.cpu.memory[(address + i) & 0xFFFFFF]; if (!b) break; bytes.push(b); }
    return decode(bytes);
  }
  readNullTerminated(address, task) {
    const bytes = [];
    for (;;) {
      const b = this.cpu.memory[(address + bytes.length) & 0xFFFFFF];
      if (!b) break;
      if (bytes.length === STRING_LIMIT) break;
      bytes.push(b);
    }
    return decode(bytes);
  }
  readPath(address) { return this.readString(address >>> 0, NAME_LIMIT).replaceAll('\\', '/'); }
  setD(r, v, size = 4) { this.setRegisterValue({ type: 'Data', value: r }, v, size); }
  fileResult(r) { this.setD(0, r, 2); }

  trap15() {
    const c = this.cpu, D = i => c.D[i] >>> 0, A = i => c.A[i] >>> 0;
    const task = D(0) & 0xFF;
    const w = i => (D(i) << 16) >> 16, b = i => D(i) & 0xFF;
    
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
      case 9: c.halt = true; this.terminate({ type: 'TerminateTask' }); return SUCCESS;
      case 12: case 16: {
        const v = b(1), s = { ...this.inputSettings };
        if (task === 12) s.echo = v !== 0;
        else if (v === 0) s.prompt = false; else if (v === 1) s.prompt = true;
        else if (v === 2) s.line_feed = false; else if (v === 3) s.line_feed = true;
        this.inputSettings = s; return SUCCESS;
      }
      case 13: case 14: it = { type: task === 13 ? 'DisplayStringWithCRLF' : 'DisplayStringWithoutCRLF', value: this.readNullTerminated(A(1), task) }; break;
      case 15: {
        const base = b(2);
        const signed = (base << 24) >> 24;
        if (signed < 2 || signed > 36) return SUCCESS;
        it = { type: 'DisplayNumberInBase', value: D(1).toString(base).toUpperCase() }; break;
      }
      case 17: it = { type: 'DisplayStringAndNumber', value: this.readNullTerminated(A(1), task) + decimal(D(1)) }; break;
      case 18: it = { type: 'DisplayStringAndReadNumber', value: this.readNullTerminated(A(1), task) }; break;
      case 19: {
        const r = D(1);
        it = { type: 'GetKeyState', value: r === 0 ? { type: 'LastKeys' } : { type: 'Keys', value: [r >>> 24, (r >>> 16) & 255, (r >>> 8) & 255, r & 255] } }; break;
      }
      case 20: it = { type: 'DisplaySignedNumberInField', value: inField(D(1), b(2)) }; break;
      case 10: case 21: case 22: case 25: case 60: case 62: return SUCCESS;   // printer, font, text window and automatic IRQs: not simulated
      case 30: c.cycles = 0; return SUCCESS;
      case 31: this.setD(1, c.cycles > 0xFFFFFFFF ? 0 : c.cycles); return SUCCESS;
      case 32:
        switch (b(1)) {
          case 1: this.setD(1, 0xE00000); break;
          case 2: this.setD(1, 0xE00010); break;
          case 3: this.setD(1, 0xE00012); break;
          case 4: this.setD(1, 0x00051001); break;
          case 5: c.exceptions = true; break;
          case 7: this.setD(1, 0xE00014); break;
        }
        return SUCCESS;
      case 23: it = { type: 'Delay', value: D(1) }; break;
      case 24: it = { type: 'SetSimulatorShortcuts', value: D(1) }; break;
      case 61: {
        const m = b(1);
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
        if (task >= 50 && task <= 59) { it = this.fileTask(task); if (!it) return SUCCESS; break; }
        return TRAP_TRAP;   // EASy68K: an unknown task is a TRAP exception
    }
    this.interrupt = it;
    this.status = St.Interrupt;
    return SUCCESS;
  }
  fileTask(task) {
    const c = this.cpu, n = c.D[1] >>> 0, handle = n < FILE_HANDLES ? n : null, address = c.A[1] >>> 0;
    const fits = (addr, count) => (addr & 0xFFFFFF) + count <= 0x1000000;
    let it = null;
    switch (task) {
      case 50: it = { type: 'CloseAllFiles' }; break;
      case 51: it = { type: 'OpenFile', value: this.readPath(address) }; break;
      case 52: it = { type: 'NewFile', value: this.readPath(address) }; break;
      case 53: case 54: {
        const count = c.D[2] >>> 0;
        if (handle !== null && count > 0 && fits(address, count)) {
          it = task === 53 ? { type: 'ReadFile', value: { handle, count } } : { type: 'WriteFile', value: { handle, bytes: this.readMemoryBytes(address, count) } };
        }
        break;
      }
      case 55: { const offset = c.D[2] | 0; if (handle !== null && offset >= 0) it = { type: 'PositionFile', value: { handle, offset } }; break; }
      case 56: if (handle !== null) it = { type: 'CloseFile', value: handle }; break;
      case 57: it = { type: 'DeleteFile', value: this.readPath(address) }; break;
      case 58: {
        const m = c.D[1] >>> 0;
        if (m > 1) break;
        it = { type: 'FileDialog', value: { mode: m ? 'Save' : 'Open', title: address ? this.readString(address, NAME_LIMIT) : '', filter: c.A[2] ? this.readString(c.A[2] >>> 0, NAME_LIMIT) : '', path: this.readPath(c.A[3] >>> 0) } };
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
    if (answer.type === 'Terminate') { this.cpu.halt = true; this.terminate({ type: 'TerminatedByHost' }); }
    else this.status = St.Running;
  }
  applyAnswer(pending, answer) {
    const v = answer.value, c = this.cpu;
    switch (answer.type) {
      case 'ReadKeyboardString': {
        const bytes = typedLine(v);
        this.writeMemoryBytes(c.A[1] >>> 0, Uint8Array.from([...bytes, 0]));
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
          this.writeMemoryBytes(c.A[1] >>> 0, v); this.setD(2, v.length); this.fileResult(F_SUCCESS);
        }
        break;
      case 'FileDialog':
        if (!v) { this.setD(1, 0); this.fileResult(F_SUCCESS); }
        else {
          const bytes = new Uint8Array(NAME_LIMIT + 1);
          [...v].slice(0, NAME_LIMIT).forEach((ch, i) => { bytes[i] = typedByte(ch); });
          this.writeMemoryBytes(c.A[3] >>> 0, bytes); this.setD(1, 1); this.fileResult(F_SUCCESS);
        }
        break;
      case 'FileExists': this.fileResult(v === 'Writable' ? F_SUCCESS : v === 'ReadOnly' ? F_READONLY : F_ERROR); break;
      case 'PlaySound': case 'PlayLoadedSound': case 'PlaySoundDirectX': case 'LoadSoundDirectX': case 'PlayLoadedSoundDirectX': case 'ControlSound': case 'ControlSoundDirectX':
        this.setD(0, v ? 1 : 0, 2); break;
      default: break;
    }
  }
}
