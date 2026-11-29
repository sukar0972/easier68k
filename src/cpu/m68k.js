// A Motorola 68000 CPU that runs machine code from a 16 MB memory, written
// for Web68K. Condition codes follow the M68000 Programmer's Reference
// Manual; EASy68K's Sim68K (GPL) is the reference for its simulator
// conventions: SIMHALT is the word pair $FFFF $FFFF and TRAP #15 is handled by
// the host. Every change a step makes is journaled so it can be undone.

export const MEMORY_SIZE = 0x01000000;
const ADDR = 0xFFFFFF;
const C = 1, V = 2, Z = 4, N = 8, X = 16, S = 0x2000, T = 0x8000;
const mask = sz => (sz === 1 ? 0xFF : sz === 2 ? 0xFFFF : 0xFFFFFFFF);
const msb = sz => (sz === 1 ? 0x80 : sz === 2 ? 0x8000 : 0x80000000);
const sext = (v, sz) => (sz === 1 ? (v << 24) >> 24 : sz === 2 ? (v << 16) >> 16 : v | 0);
const u = v => v >>> 0;

export class CpuException extends Error {
  constructor(vector, message) { super(message); this.vector = vector; }
}
export const VECTOR_NAMES = {
  2: 'Bus error', 3: 'Address error', 4: 'Illegal instruction', 5: 'Division by zero', 6: 'CHK exception',
  7: 'TRAPV overflow', 8: 'Privilege violation', 9: 'Trace', 10: 'Line 1010 emulator', 11: 'Line 1111 emulator',
};

export class M68k {
  constructor() {
    this.mem = new Uint8Array(MEMORY_SIZE);
    this.d = new Int32Array(8);
    this.a = new Int32Array(8);
    this.otherSp = 0;            // USP while supervisor, SSP while user
    this.pc = 0;
    this.sr = 0x2700;
    this.journal = null;          // memory writes of the current step: [addr, old, ...]
    this.hooks = { trap15: null, simhalt: null, call: null, ret: null };
    this.stopped = false;
  }

  // ---- memory ------------------------------------------------------------------
  rb(a) { return this.mem[a & ADDR]; }
  rw(a) {
    if (a & 1) throw new CpuException(3, `Address error: word read at odd address $${hex(a & ADDR)}`);
    a &= ADDR; return (this.mem[a] << 8) | this.mem[(a + 1) & ADDR];
  }
  rl(a) {
    if (a & 1) throw new CpuException(3, `Address error: long read at odd address $${hex(a & ADDR)}`);
    return u((this.rw(a) << 16) | this.rw(a + 2));
  }
  wb(a, v) {
    a &= ADDR;
    if (this.journal) this.journal.push(a, this.mem[a]);
    this.mem[a] = v & 0xFF;
  }
  ww(a, v) {
    if (a & 1) throw new CpuException(3, `Address error: word write at odd address $${hex(a & ADDR)}`);
    this.wb(a, v >>> 8); this.wb(a + 1, v);
  }
  wl(a, v) {
    if (a & 1) throw new CpuException(3, `Address error: long write at odd address $${hex(a & ADDR)}`);
    this.ww(a, (v >>> 16) & 0xFFFF); this.ww(a + 2, v & 0xFFFF);
  }
  read(a, sz) { return sz === 1 ? this.rb(a) : sz === 2 ? this.rw(a) : this.rl(a); }
  write(a, sz, v) { if (sz === 1) this.wb(a, v); else if (sz === 2) this.ww(a, v); else this.wl(a, v); }
  fetch() { const w = this.rw(this.pc); this.pc = (this.pc + 2) >>> 0; return w; }
  fetchL() { const h = this.fetch(); return u((h << 16) | this.fetch()); }

  // ---- status register -----------------------------------------------------------
  setSR(v) {
    v &= 0xA71F;
    const wasS = !!(this.sr & S), isS = !!(v & S);
    if (wasS !== isS) { const sp = this.a[7]; this.a[7] = this.otherSp; this.otherSp = sp; }
    this.sr = v;
  }
  get usp() { return this.sr & S ? this.otherSp : this.a[7]; }
  set usp(v) { if (this.sr & S) this.otherSp = v | 0; else this.a[7] = v | 0; }
  get ssp() { return this.sr & S ? this.a[7] : this.otherSp; }
  flag(f, on) { this.sr = on ? this.sr | f : this.sr & ~f; }
  nz(v, sz) { v &= mask(sz); this.flag(N, !!(v & msb(sz))); this.flag(Z, (v >>> 0) === 0); }
  logic(v, sz) { this.nz(v, sz); this.sr &= ~(V | C); }
  cond(c) {
    const f = this.sr, n = !!(f & N), z = !!(f & Z), v = !!(f & V), cf = !!(f & C);
    switch (c) {
      case 0: return true; case 1: return false;
      case 2: return !cf && !z; case 3: return cf || z;
      case 4: return !cf; case 5: return cf;
      case 6: return !z; case 7: return z;
      case 8: return !v; case 9: return v;
      case 10: return !n; case 11: return n;
      case 12: return n === v; case 13: return n !== v;
      case 14: return !z && n === v; case 15: return z || n !== v;
    }
  }
  supervisor() { if (!(this.sr & S)) throw new CpuException(8, 'Privilege violation: the instruction needs supervisor mode'); }

  // ---- effective addresses ---------------------------------------------------------
  // An operand is {k:'d'|'a'|'m'|'i', r, addr, v}.
  ea(mode, reg, sz) {
    switch (mode) {
      case 0: return { k: 'd', r: reg };
      case 1: return { k: 'a', r: reg };
      case 2: return { k: 'm', addr: u(this.a[reg]) };
      case 3: {
        const addr = u(this.a[reg]);
        this.a[reg] += sz === 1 && reg === 7 ? 2 : sz;
        return { k: 'm', addr };
      }
      case 4: {
        this.a[reg] -= sz === 1 && reg === 7 ? 2 : sz;
        return { k: 'm', addr: u(this.a[reg]) };
      }
      case 5: { const d = sext(this.fetch(), 2); return { k: 'm', addr: u(this.a[reg] + d) }; }
      case 6: { const base = this.a[reg]; return { k: 'm', addr: this.indexed(base) }; }
      case 7:
        switch (reg) {
          case 0: return { k: 'm', addr: u(sext(this.fetch(), 2)) };
          case 1: return { k: 'm', addr: this.fetchL() };
          case 2: { const base = this.pc; const d = sext(this.fetch(), 2); return { k: 'm', addr: u(base + d) }; }
          case 3: { const base = this.pc; return { k: 'm', addr: this.indexed(base) }; }
          case 4: return { k: 'i', v: sz === 4 ? this.fetchL() : this.fetch() & mask(sz) };
        }
    }
    throw new CpuException(4, 'Illegal instruction: invalid addressing mode');
  }
  indexed(base) {
    const ext = this.fetch();
    const r = (ext >> 12) & 7;
    let idx = ext & 0x8000 ? this.a[r] : this.d[r];
    if (!(ext & 0x800)) idx = sext(idx, 2);
    return u(base + sext(ext & 0xFF, 1) + idx);
  }
  get(op, sz) {
    switch (op.k) {
      case 'd': return u(this.d[op.r]) & mask(sz);
      case 'a': return u(this.a[op.r]) & mask(sz);
      case 'm': return this.read(op.addr, sz);
      case 'i': return op.v >>> 0;
    }
  }
  set(op, sz, v) {
    v = u(v) & mask(sz);
    switch (op.k) {
      case 'd': this.d[op.r] = sz === 4 ? v : (this.d[op.r] & ~mask(sz)) | v; break;
      case 'a': this.a[op.r] = sz === 4 ? v : sext(v, sz); break;
      case 'm': this.write(op.addr, sz, v); break;
      default: throw new CpuException(4, 'Illegal instruction: cannot write an immediate operand');
    }
  }
  push(sz, v) { this.a[7] -= sz; this.write(u(this.a[7]), sz, v); }
  pop(sz) { const v = this.read(u(this.a[7]), sz); this.a[7] += sz; return v; }

  // ---- arithmetic helpers --------------------------------------------------------------
  add(dst, src, sz, x = 0, keepZ = false) {
    const m = mask(sz), r = (dst + src + x);
    const res = u(r) & m;
    const carry = sz === 4 ? (dst >>> 0) + (src >>> 0) + x > 0xFFFFFFFF : r > m;
    const ov = !!(~(dst ^ src) & (dst ^ res) & msb(sz));
    this.flag(C, carry); this.flag(X, carry); this.flag(V, ov); this.flag(N, !!(res & msb(sz)));
    if (keepZ) { if (res) this.sr &= ~Z; } else this.flag(Z, res === 0);
    return res;
  }
  sub(dst, src, sz, x = 0, keepZ = false, setX = true) {
    const m = mask(sz), res = u(dst - src - x) & m;
    const borrow = (src >>> 0) + x > (dst >>> 0);
    const ov = !!((dst ^ src) & (dst ^ res) & msb(sz));
    this.flag(C, borrow); if (setX) this.flag(X, borrow); this.flag(V, ov); this.flag(N, !!(res & msb(sz)));
    if (keepZ) { if (res) this.sr &= ~Z; } else this.flag(Z, res === 0);
    return res;
  }

  exception(vector, message) {
    const target = this.rl(vector * 4);
    if (!target) throw new CpuException(vector, message);
    const sr = this.sr;
    this.setSR((this.sr | S) & ~T);
    this.push(4, this.pc);
    this.push(2, sr);
    this.pc = target;
  }

  // ---- one instruction -----------------------------------------------------------------
  step() {
    const start = this.pc;
    try {
      const op = this.fetch();
      this.execute(op, start);
    } catch (error) {
      if (!(error instanceof CpuException)) throw error;
      // Exceptions with a handler in the vector table are taken; otherwise the run stops.
      const resume = [4, 8, 10, 11].includes(error.vector) ? start : this.pc;
      this.pc = resume;
      this.exception(error.vector, error.message);
    }
  }

  execute(op, start) {
    const line = op >>> 12, mode = (op >> 3) & 7, reg = op & 7, rx = (op >> 9) & 7;
    switch (line) {
      case 0x0: return this.line0(op, mode, reg, rx);
      case 0x1: case 0x2: case 0x3: {
        const sz = line === 1 ? 1 : line === 3 ? 2 : 4;
        const dmode = (op >> 6) & 7;
        if (dmode === 1) {
          if (sz === 1) throw new CpuException(4, 'Illegal instruction');
          const v = this.get(this.ea(mode, reg, sz), sz);
          this.a[rx] = sz === 2 ? sext(v, 2) : v;
          return;
        }
        const v = this.get(this.ea(mode, reg, sz), sz);
        this.set(this.ea(dmode, rx, sz), sz, v);
        this.logic(v, sz);
        return;
      }
      case 0x4: return this.line4(op, mode, reg, rx, start);
      case 0x5: {
        const szc = (op >> 6) & 3;
        if (szc === 3) {
          const c = (op >> 8) & 15;
          if (mode === 1) {   // DBcc
            const disp = sext(this.fetch(), 2), base = this.pc - 2;
            if (!this.cond(c)) {
              const cnt = ((this.d[reg] & 0xFFFF) - 1) & 0xFFFF;
              this.d[reg] = (this.d[reg] & ~0xFFFF) | cnt;
              if (cnt !== 0xFFFF) this.pc = u(base + disp);
            }
            return;
          }
          const dst = this.ea(mode, reg, 1);
          this.set(dst, 1, this.cond(c) ? 0xFF : 0);
          return;
        }
        const sz = [1, 2, 4][szc], q = rx || 8;
        if (mode === 1) {
          if (sz === 1) throw new CpuException(4, 'Illegal instruction');
          this.a[reg] = op & 0x100 ? this.a[reg] - q : this.a[reg] + q;
          return;
        }
        const dst = this.ea(mode, reg, sz), d = this.get(dst, sz);
        this.set(dst, sz, op & 0x100 ? this.sub(d, q, sz) : this.add(d, q, sz));
        return;
      }
      case 0x6: {
        const c = (op >> 8) & 15, base = this.pc;
        let disp = sext(op & 0xFF, 1);
        if (disp === 0) disp = sext(this.fetch(), 2);
        const target = u(base + disp);
        if (c === 1) {   // BSR
          this.push(4, this.pc);
          this.pc = target;
          this.hooks.call?.(target, this.pc === target ? 0 : 0);
          return;
        }
        if (this.cond(c)) this.pc = target;
        return;
      }
      case 0x7: {
        if (op & 0x100) throw new CpuException(4, 'Illegal instruction');
        const v = sext(op & 0xFF, 1);
        this.d[rx] = v; this.logic(v, 4);
        return;
      }
      case 0x8: case 0xC: return this.line8C(op, line, mode, reg, rx);
      case 0x9: case 0xD: return this.line9D(op, line, mode, reg, rx);
      case 0xB: return this.lineB(op, mode, reg, rx);
      case 0xE: return this.lineE(op, mode, reg, rx);
      case 0xA: throw new CpuException(10, `Line 1010 emulator: opcode $${hex(op, 4)}`);
      case 0xF:
        if (op === 0xFFFF && this.rw(this.pc) === 0xFFFF) { this.pc += 2; this.hooks.simhalt?.(); return; }
        throw new CpuException(11, `Line 1111 emulator: opcode $${hex(op, 4)}`);
    }
  }

  line0(op, mode, reg, rx) {
    if (op & 0x100 || (op & 0xF00) === 0x800) {
      if (mode === 1 && op & 0x100) {   // MOVEP
        const disp = sext(this.fetch(), 2), addr = u(this.a[reg] + disp);
        const long = op & 0x40, toMem = op & 0x80;
        if (toMem) {
          const v = this.d[rx];
          if (long) { this.wb(addr, v >>> 24); this.wb(addr + 2, v >>> 16); this.wb(addr + 4, v >>> 8); this.wb(addr + 6, v); }
          else { this.wb(addr, v >>> 8); this.wb(addr + 2, v); }
        } else if (long) this.d[rx] = (this.rb(addr) << 24) | (this.rb(addr + 2) << 16) | (this.rb(addr + 4) << 8) | this.rb(addr + 6);
        else this.d[rx] = (this.d[rx] & ~0xFFFF) | (this.rb(addr) << 8) | this.rb(addr + 2);
        return;
      }
      const kind = (op >> 6) & 3;
      const bitNum = op & 0x100 ? this.d[rx] : this.fetch() & 0xFF;
      const sz = mode === 0 ? 4 : 1;
      const dst = this.ea(mode, reg, sz);
      if (dst.k === 'i' && kind !== 0) throw new CpuException(4, 'Illegal instruction');
      const bit = 1 << (bitNum & (sz === 4 ? 31 : 7));
      const v = this.get(dst, sz);
      this.flag(Z, (v & bit) === 0);
      if (kind === 1) this.set(dst, sz, v ^ bit);
      else if (kind === 2) this.set(dst, sz, v & ~bit);
      else if (kind === 3) this.set(dst, sz, v | bit);
      return;
    }
    const kind = (op >> 9) & 7, szc = (op >> 6) & 3;
    if (szc === 3) throw new CpuException(4, 'Illegal instruction');
    const sz = [1, 2, 4][szc];
    if ((kind === 0 || kind === 1 || kind === 5) && mode === 7 && reg === 4) {   // to CCR / SR
      const imm = this.fetch();
      if (sz === 4) throw new CpuException(4, 'Illegal instruction');
      if (sz === 2) this.supervisor();
      const m = sz === 1 ? 0x1F : 0xA71F;
      const cur = sz === 1 ? this.sr & 0xFF : this.sr;
      let next = kind === 0 ? cur | imm : kind === 1 ? cur & imm : cur ^ imm;
      if (sz === 1) this.sr = (this.sr & 0xFF00) | (next & 0x1F);
      else this.setSR(next & m);
      return;
    }
    const imm = sz === 4 ? this.fetchL() : this.fetch() & mask(sz);
    const dst = this.ea(mode, reg, sz), d = this.get(dst, sz);
    switch (kind) {
      case 0: { const r = d | imm; this.set(dst, sz, r); this.logic(r, sz); return; }
      case 1: { const r = d & imm; this.set(dst, sz, r); this.logic(r, sz); return; }
      case 2: this.set(dst, sz, this.sub(d, imm, sz)); return;
      case 3: this.set(dst, sz, this.add(d, imm, sz)); return;
      case 5: { const r = d ^ imm; this.set(dst, sz, r); this.logic(r, sz); return; }
      case 6: this.sub(d, imm, sz, 0, false, false); return;
    }
    throw new CpuException(4, 'Illegal instruction');
  }

  line4(op, mode, reg, rx, start) {
    if (op === 0x4AFC) throw new CpuException(4, 'Illegal instruction (ILLEGAL)');
    if (op === 0x4E70) { this.supervisor(); return; }                 // RESET
    if (op === 0x4E71) return;                                         // NOP
    if (op === 0x4E72) { const v = this.fetch(); this.supervisor(); this.setSR(v); this.stopped = true; return; }
    if (op === 0x4E73) { this.supervisor(); const sr = this.pop(2); const pc = this.pop(4); this.setSR(sr); this.pc = pc; this.hooks.ret?.(); return; }
    if (op === 0x4E75) { this.pc = this.pop(4); this.hooks.ret?.(); return; }
    if (op === 0x4E76) { if (this.sr & V) throw new CpuException(7, 'TRAPV: overflow flag set'); return; }
    if (op === 0x4E77) { const ccr = this.pop(2); this.sr = (this.sr & 0xFF00) | (ccr & 0x1F); this.pc = this.pop(4); this.hooks.ret?.(); return; }
    if ((op & 0xFFF0) === 0x4E40) {
      const n = op & 15;
      if (n === 15 && this.hooks.trap15) { this.hooks.trap15(); return; }
      this.exception(32 + n, `TRAP #${n} has no handler`);
      return;
    }
    if ((op & 0xFFF8) === 0x4E50) { const disp = sext(this.fetch(), 2); this.push(4, this.a[reg]); this.a[reg] = this.a[7]; this.a[7] += disp; return; }
    if ((op & 0xFFF8) === 0x4E58) { this.a[7] = this.a[reg]; this.a[reg] = this.pop(4); return; }
    if ((op & 0xFFF0) === 0x4E60) { this.supervisor(); if (op & 8) this.a[reg] = this.usp; else this.usp = this.a[reg]; return; }
    if ((op & 0xFFC0) === 0x4E80 || (op & 0xFFC0) === 0x4EC0) {   // JSR / JMP
      const t = this.ea(mode, reg, 4);
      if (t.k !== 'm' || mode === 3 || mode === 4) throw new CpuException(4, 'Illegal instruction');
      if ((op & 0xFFC0) === 0x4E80) { this.push(4, this.pc); this.pc = t.addr; this.hooks.call?.(t.addr); }
      else this.pc = t.addr;
      return;
    }
    if ((op & 0xFFF8) === 0x4840) { const v = u(this.d[reg]); const r = ((v << 16) | (v >>> 16)) >>> 0; this.d[reg] = r; this.logic(r, 4); return; }  // SWAP
    if ((op & 0xFFB8) === 0x4880 && mode === 0) {   // EXT
      if (op & 0x40) { this.d[reg] = sext(this.d[reg], 2); this.logic(this.d[reg], 4); }
      else { const v = sext(this.d[reg], 1) & 0xFFFF; this.d[reg] = (this.d[reg] & ~0xFFFF) | v; this.logic(v, 2); }
      return;
    }
    if ((op & 0xFB80) === 0x4880) return this.movem(op, mode, reg);
    if ((op & 0xF1C0) === 0x41C0) {   // LEA
      const t = this.ea(mode, reg, 4);
      if (t.k !== 'm' || mode === 3 || mode === 4) throw new CpuException(4, 'Illegal instruction');
      this.a[rx] = t.addr; return;
    }
    if ((op & 0xFFC0) === 0x4840) {   // PEA
      const t = this.ea(mode, reg, 4);
      if (t.k !== 'm' || mode === 3 || mode === 4) throw new CpuException(4, 'Illegal instruction');
      this.push(4, t.addr); return;
    }
    if ((op & 0xF1C0) === 0x4180) {   // CHK
      const bound = sext(this.get(this.ea(mode, reg, 2), 2), 2), v = sext(this.d[rx], 2);
      if (v < 0) { this.flag(N, true); throw new CpuException(6, 'CHK: register below zero'); }
      if (v > bound) { this.flag(N, false); throw new CpuException(6, 'CHK: register above upper bound'); }
      return;
    }
    if ((op & 0xFFC0) === 0x40C0) { const t = this.ea(mode, reg, 2); this.set(t, 2, this.sr); return; }   // MOVE from SR
    if ((op & 0xFFC0) === 0x44C0) { const v = this.get(this.ea(mode, reg, 2), 2); this.sr = (this.sr & 0xFF00) | (v & 0x1F); return; }
    if ((op & 0xFFC0) === 0x46C0) { this.supervisor(); const v = this.get(this.ea(mode, reg, 2), 2); this.setSR(v); return; }
    if ((op & 0xFFC0) === 0x4800) {   // NBCD
      const t = this.ea(mode, reg, 1), v = this.get(t, 1);
      this.set(t, 1, this.sbcd(0, v));
      return;
    }
    if ((op & 0xFFC0) === 0x4AC0) { const t = this.ea(mode, reg, 1), v = this.get(t, 1); this.logic(v, 1); this.set(t, 1, v | 0x80); return; }  // TAS
    const szc = (op >> 6) & 3;
    if (szc === 3) throw new CpuException(4, `Illegal instruction: opcode $${hex(op, 4)}`);
    const sz = [1, 2, 4][szc];
    switch (op & 0xFF00) {
      case 0x4000: { const t = this.ea(mode, reg, sz); const v = this.get(t, sz); this.set(t, sz, this.sub(0, v, sz, this.sr & X ? 1 : 0, true)); return; }  // NEGX
      case 0x4200: { const t = this.ea(mode, reg, sz); if (t.k === 'm') this.get(t, sz); this.set(t, sz, 0); this.sr = (this.sr & ~(N | V | C)) | Z; return; }  // CLR
      case 0x4400: { const t = this.ea(mode, reg, sz); const v = this.get(t, sz); this.set(t, sz, this.sub(0, v, sz)); return; }  // NEG
      case 0x4600: { const t = this.ea(mode, reg, sz); const v = ~this.get(t, sz) & mask(sz); this.set(t, sz, v); this.logic(v, sz); return; }  // NOT
      case 0x4A00: { const v = this.get(this.ea(mode, reg, sz), sz); this.logic(v, sz); return; }  // TST
    }
    throw new CpuException(4, `Illegal instruction: opcode $${hex(op, 4)}`);
  }

  movem(op, mode, reg) {
    const sz = op & 0x40 ? 4 : 2, list = this.fetch(), toReg = op & 0x400;
    if (mode === 0 || mode === 1) throw new CpuException(4, 'Illegal instruction');
    if (!toReg && mode === 4) {
      let addr = u(this.a[reg]);
      const original = this.a[reg];
      for (let i = 0; i < 16; i++) if (list & (1 << i)) {
        const r = 15 - i;
        addr = u(addr - sz);
        const v = r >= 8 ? (r - 8 === reg ? original : this.a[r - 8]) : this.d[r];
        this.write(addr, sz, v);
      }
      this.a[reg] = addr; return;
    }
    let addr;
    if (mode === 3) addr = u(this.a[reg]);
    else { const t = this.ea(mode, reg, sz); if (t.k !== 'm') throw new CpuException(4, 'Illegal instruction'); addr = t.addr; }
    for (let i = 0; i < 16; i++) if (list & (1 << i)) {
      if (toReg) {
        const v = sz === 2 ? sext(this.rw(addr), 2) : this.rl(addr);
        if (i < 8) this.d[i] = v; else this.a[i - 8] = v;
      } else this.write(addr, sz, i < 8 ? this.d[i] : this.a[i - 8]);
      addr = u(addr + sz);
    }
    if (mode === 3) this.a[reg] = addr;
  }

  // Packed decimal, as the 68000 computes it (also for digits above 9).
  abcd(d, s) {
    const x = this.sr & X ? 1 : 0;
    let r = (s & 15) + (d & 15) + x;
    if (r > 9) r += 6;
    r += (s & 0xF0) + (d & 0xF0);
    const carry = r > 0x99;
    if (carry) r -= 0xA0;
    r &= 0xFF;
    this.flag(C, carry); this.flag(X, carry);
    if (r) this.sr &= ~Z;   // N and V are undefined; they are left as they were
    return r;
  }
  sbcd(d, s) {
    const x = this.sr & X ? 1 : 0;
    let r = (d & 15) - (s & 15) - x;
    if (r > 9 || r < 0) r -= 6;
    r += (d & 0xF0) - (s & 0xF0);
    const borrow = r > 0x99 || r < 0;
    if (borrow) r += 0xA0;
    r &= 0xFF;
    this.flag(C, borrow); this.flag(X, borrow);
    if (r) this.sr &= ~Z;   // N and V are undefined; they are left as they were
    return r;
  }

  line8C(op, line, mode, reg, rx) {
    const opm = (op >> 6) & 7;
    if (opm === 3 || opm === 7) {   // DIVU/DIVS, MULU/MULS
      const signed = opm === 7, s = this.get(this.ea(mode, reg, 2), 2);
      if (line === 0xC) {
        const r = signed ? Math.imul(sext(s, 2), sext(this.d[rx], 2)) : Math.imul(s, this.d[rx] & 0xFFFF);
        this.d[rx] = r; this.logic(r, 4); return;
      }
      if (s === 0) throw new CpuException(5, 'Division by zero');
      const dividend = this.d[rx];
      let q, rem;
      if (signed) { const dv = sext(s, 2); q = Math.trunc(dividend / dv); rem = dividend - q * dv; if (q > 32767 || q < -32768) { this.sr = (this.sr & ~C) | V; return; } }
      else { const dd = u(dividend); q = Math.floor(dd / s); rem = dd - q * s; if (q > 0xFFFF) { this.sr = (this.sr & ~C) | V; return; } }
      this.d[rx] = ((rem & 0xFFFF) << 16) | (q & 0xFFFF);
      this.logic(q, 2);
      return;
    }
    if ((op & 0x1F0) === 0x100) {   // SBCD / ABCD
      if (mode === 0) { const v = (line === 8 ? this.sbcd : this.abcd).call(this, this.d[rx] & 0xFF, this.d[reg] & 0xFF); this.d[rx] = (this.d[rx] & ~0xFF) | v; }
      else {
        this.a[reg] -= reg === 7 ? 2 : 1; const s = this.rb(this.a[reg]);
        this.a[rx] -= rx === 7 ? 2 : 1; const d = this.rb(this.a[rx]);
        this.wb(this.a[rx], (line === 8 ? this.sbcd : this.abcd).call(this, d, s));
      }
      return;
    }
    if (line === 0xC && (op & 0x130) === 0x100 && opm >= 5) {   // EXG
      const m = (op >> 3) & 0x1F;
      if (m === 0x08) { const t = this.d[rx]; this.d[rx] = this.d[reg]; this.d[reg] = t; return; }
      if (m === 0x09) { const t = this.a[rx]; this.a[rx] = this.a[reg]; this.a[reg] = t; return; }
      if (m === 0x11) { const t = this.d[rx]; this.d[rx] = this.a[reg]; this.a[reg] = t; return; }
    }
    const sz = [1, 2, 4][opm & 3];
    const fn = line === 8 ? (a, b) => a | b : (a, b) => a & b;
    if (opm & 4) {
      const t = this.ea(mode, reg, sz), r = fn(this.get(t, sz), u(this.d[rx]) & mask(sz));
      this.set(t, sz, r); this.logic(r, sz);
    } else {
      if (mode === 1) throw new CpuException(4, 'Illegal instruction');
      const r = fn(this.get(this.ea(mode, reg, sz), sz), u(this.d[rx]) & mask(sz));
      this.set({ k: 'd', r: rx }, sz, r); this.logic(r, sz);
    }
  }

  line9D(op, line, mode, reg, rx) {
    const opm = (op >> 6) & 7, isAdd = line === 0xD;
    if (opm === 3 || opm === 7) {   // ADDA / SUBA
      const sz = opm === 3 ? 2 : 4, v = this.get(this.ea(mode, reg, sz), sz), s = sz === 2 ? sext(v, 2) : v | 0;
      this.a[rx] = isAdd ? this.a[rx] + s : this.a[rx] - s; return;
    }
    const sz = [1, 2, 4][opm & 3];
    if ((opm & 4) && (mode === 0 || mode === 1)) {   // ADDX / SUBX
      const x = this.sr & X ? 1 : 0;
      if (mode === 0) {
        const d = u(this.d[rx]) & mask(sz), s = u(this.d[reg]) & mask(sz);
        this.set({ k: 'd', r: rx }, sz, isAdd ? this.add(d, s, sz, x, true) : this.sub(d, s, sz, x, true));
      } else {
        const st = this.ea(4, reg, sz), s = this.get(st, sz), dt = this.ea(4, rx, sz), d = this.get(dt, sz);
        this.set(dt, sz, isAdd ? this.add(d, s, sz, x, true) : this.sub(d, s, sz, x, true));
      }
      return;
    }
    if (opm & 4) {
      const t = this.ea(mode, reg, sz), d = this.get(t, sz), s = u(this.d[rx]) & mask(sz);
      this.set(t, sz, isAdd ? this.add(d, s, sz) : this.sub(d, s, sz));
    } else {
      if (mode === 1 && sz === 1) throw new CpuException(4, 'Illegal instruction');
      const s = this.get(this.ea(mode, reg, sz), sz), d = u(this.d[rx]) & mask(sz);
      this.set({ k: 'd', r: rx }, sz, isAdd ? this.add(d, s, sz) : this.sub(d, s, sz));
    }
  }

  lineB(op, mode, reg, rx) {
    const opm = (op >> 6) & 7;
    if (opm === 3 || opm === 7) {   // CMPA
      const sz = opm === 3 ? 2 : 4, v = this.get(this.ea(mode, reg, sz), sz);
      this.sub(u(this.a[rx]), u(sz === 2 ? sext(v, 2) : v), 4, 0, false, false); return;
    }
    const sz = [1, 2, 4][opm & 3];
    if (opm & 4) {
      if (mode === 1) {   // CMPM
        const s = this.get(this.ea(3, reg, sz), sz), d = this.get(this.ea(3, rx, sz), sz);
        this.sub(d, s, sz, 0, false, false); return;
      }
      const t = this.ea(mode, reg, sz), r = this.get(t, sz) ^ (u(this.d[rx]) & mask(sz));   // EOR
      this.set(t, sz, r); this.logic(r, sz); return;
    }
    if (mode === 1 && sz === 1) throw new CpuException(4, 'Illegal instruction');
    const s = this.get(this.ea(mode, reg, sz), sz);
    this.sub(u(this.d[rx]) & mask(sz), s, sz, 0, false, false);
  }

  lineE(op, mode, reg, rx) {
    let sz, kind, left = !!(op & 0x100), count, target;
    if (((op >> 6) & 3) === 3) {   // memory shift by one
      if ((op & 0x800)) throw new CpuException(4, `Illegal instruction: opcode $${hex(op, 4)}`);
      sz = 2; kind = (op >> 9) & 3; count = 1; target = this.ea(mode, reg, 2);
    } else {
      sz = [1, 2, 4][(op >> 6) & 3]; kind = (op >> 3) & 3;
      count = op & 0x20 ? this.d[rx] & 63 : (rx || 8);
      target = { k: 'd', r: reg };
    }
    const bits = sz * 8, m = mask(sz), top = msb(sz);
    let v = this.get(target, sz), c = false, ov = false;
    const x = !!(this.sr & X);
    switch (kind) {
      case 0: case 1:   // ASd / LSd
        for (let i = 0; i < count; i++) {
          if (left) { c = !!(v & top); const nv = (v << 1) & m; if (kind === 0 && ((nv ^ v) & top)) ov = true; v = u(nv) & m; }
          else { c = !!(v & 1); v = kind === 0 ? (u(v >>> 1) | (v & top)) & m : v >>> 1; }
        }
        v = u(v) & m;
        if (count) this.flag(X, c);
        this.flag(C, count ? c : false);
        this.flag(V, ov);
        break;
      case 2: {   // ROXd
        let xb = x;
        for (let i = 0; i < count; i++) {
          if (left) { const out = !!(v & top); v = u(((v << 1) | (xb ? 1 : 0))) & m; xb = out; }
          else { const out = !!(v & 1); v = (v >>> 1) | (xb ? top : 0); v = u(v) & m; xb = out; }
        }
        this.flag(X, xb); this.flag(C, xb); this.flag(V, false);
        break;
      }
      case 3:   // ROd
        for (let i = 0; i < count; i++) {
          if (left) { c = !!(v & top); v = u((v << 1) | (c ? 1 : 0)) & m; }
          else { c = !!(v & 1); v = u((v >>> 1) | (c ? top : 0)) & m; }
        }
        this.flag(C, count ? c : false); this.flag(V, false);
        break;
    }
    void bits;
    this.nz(v, sz);
    this.set(target, sz, v);
  }
}

export function hex(v, w = 6) { return (v >>> 0).toString(16).toUpperCase().padStart(w, '0'); }
