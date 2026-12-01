import { assembleProgram } from './asm/assembler.js';
import { Program, Interpreter, InterpreterStatus } from './cpu/simulator.js';

export const Status = InterpreterStatus;

export class Machine {
  constructor() {
    this.program = null;
    this.cpu = null;
    this.entry = 0;
    this.assembly = null;
    this.lastSource = '';
    this.options = { historySize: 2000, bitFields: false };
    this.hardware = { switches: 0, buttons: 0, leds: 0, segments: Array(8).fill(0) };
  }

  /** Assemble source files with the EASy68K assembler and load the result. */
  assemble(files, entry, options = {}) {
    const sources = {}, binaries = {};
    for (const [name, value] of Object.entries(files)) (typeof value === 'string' ? sources : binaries)[name] = value;
    const assembly = assembleProgram({ files: sources, binaries, entry, bitFields: options.bitFields ?? this.options.bitFields });
    return this.load(assembly, options);
  }

  /** Load an assembly result (from assembleProgram, possibly made in a worker). */
  load(assembly, options = {}) {
    this.options = { ...this.options, ...options };
    this.lastSource = assembly.entryFile;
    this.assembly = assembly;
    this.stop();
    this.program?.dispose();
    this.program = null;
    if (assembly.ok) {
      this.program = new Program(assembly);
      this.entry = this.program.getEntryPoint();
      this.cpu = new Interpreter(this.program, this.interpreterOptions());
      this.initializeHardware();
    }
    return { diagnostics: assembly.diagnostics, program: this.program ?? undefined, assembly };
  }

  stop() {
    this.cpu?.dispose();
    this.cpu = null;
  }

  restart() {
    if (!this.program) return;
    this.stop();
    this.cpu = new Interpreter(this.program, this.interpreterOptions());
    this.initializeHardware();
  }

  interpreterOptions() { return { keep_history: true, history_size: this.options.historySize, exceptions: !!this.options.exceptions }; }
  cycles() { return this.cpu?.getCycles() ?? 0; }

  dispose() {
    this.stop();
    this.program?.dispose();
    this.program = null;
  }

  symbols() { return this.program?.getSymbols() ?? {}; }
  info() { return this.program?.getInfo() ?? null; }

  listing() {
    if (!this.program || !this.cpu) return [];
    const addresses = this.program.getInstructionAddresses();
    return addresses.map(address => this.cpu.getInstructionAt(address)).filter(Boolean);
  }

  memory(address, length) {
    if (!this.cpu) return new Uint8Array(length);
    try { return this.cpu.readMemoryBytes(address >>> 0, length); }
    catch { return new Uint8Array(length); }
  }

  writeMemory(address, bytes) {
    if (!this.cpu) return;
    this.cpu.beginPoke();
    try { this.cpu.writeMemoryBytes(address >>> 0, bytes); }
    finally { this.cpu.endPoke(); }
  }

  registers() {
    if (!this.cpu) return Array(16).fill(0);
    return this.cpu.getCpuSnapshot().getRegistersValues();
  }

  writeRegister(kind, index, value) {
    if (!this.cpu) return;
    this.cpu.beginPoke();
    try { this.cpu.setRegisterValue({ type: kind, value: index }, value >>> 0); }
    finally { this.cpu.endPoke(); }
  }

  flags() {
    const sr = this.cpu?.getSr() ?? 0x2000;
    return { T: !!(sr & 0x8000), S: !!(sr & 0x2000), I: (sr >> 8) & 7,
      X: !!(sr & 0x10), N: !!(sr & 8), Z: !!(sr & 4), V: !!(sr & 2), C: !!(sr & 1) };
  }

  initializeHardware() {
    this.cpu.writeMemoryBytes(0xe00000, new Uint8Array(17));
    this.syncHardwareInputs(); this.syncHardwareOutputs();
  }

  syncHardwareInputs() {
    if (!this.cpu) return;
    const cpu = this.cpu.cpu;
    if (!cpu) return;
    const switches = this.hardware.switches & 255, buttons = (~this.hardware.buttons) & 255;
    if (cpu.journal) {   // inside a poke: journal the writes so rewind restores them
      this.cpu.writeMemoryBytes(0xe00012, Uint8Array.of(switches));
      this.cpu.writeMemoryBytes(0xe00014, Uint8Array.of(buttons));
    } else { cpu.memory[0xe00012] = switches; cpu.memory[0xe00014] = buttons; }
  }

  syncHardwareOutputs() {
    if (!this.cpu) return;
    const mem = this.cpu.cpu?.memory;
    if (!mem) return;
    this.hardware.leds = mem[0xe00010];
    // Replace (never mutate) the array, and only when a digit changed.
    const seg = this.hardware.segments;
    for (let i = 0; i < 8; i++) if (seg[i] !== mem[0xe00000 + i * 2]) {
      this.hardware.segments = Array.from({ length: 8 }, (_, j) => mem[0xe00000 + j * 2]);
      break;
    }
  }

  step() {
    if (!this.cpu) return Status.Terminated;
    this.syncHardwareInputs();
    try { return this.cpu.step(); }
    finally { this.syncHardwareOutputs(); }
  }
  undo() { return this.cpu?.canUndo() ? this.cpu.undo() : null; }
  next() { return this.cpu?.getNextInstruction() ?? null; }
  status() { return this.cpu?.getStatus() ?? Status.Terminated; }
  stack() { return this.cpu?.getCallStack() ?? []; }
  termination() { return this.cpu?.getTermination() ?? null; }
  pendingInterrupt() { return this.cpu?.getCurrentInterrupt() ?? null; }
  answer(value) { this.cpu?.answerInterrupt(value); }
}

export function diagnosticsHtml(diagnostics) {
  return diagnostics.map(d => `<div class="diagnostic ${d.severity}" data-file="${escapeHtml(d.location.file)}" data-line="${d.location.line}">
    <span class="diag-severity">${d.severity}</span><span class="diag-place">${escapeHtml(d.location.file)}:${d.location.line + 1}:${(d.location.column ?? 0) + 1}</span>
    <span class="diag-message">${escapeHtml(d.message)}${d.hint ? `<small>${escapeHtml(d.hint)}</small>` : ''}</span></div>`).join('') || '<div class="build-ok">No diagnostics.</div>';
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function hex(value, width = 8) { return (value >>> 0).toString(16).toUpperCase().padStart(width, '0'); }
