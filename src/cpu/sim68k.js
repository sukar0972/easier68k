// The EASy68K simulator CPU, ported to JavaScript from Sim68K v5.16.1
// (RUN.CPP, UTILS.CPP, CODE1.CPP to CODE9.CPP, OPCODES.H, DEF.H). Original
// authors: Paul McKee, Charles Kelly and Eric Nelson. EASy68K is free software
// under the GNU General Public License; this port is distributed under the
// same terms.
//
// The port keeps Sim68K's own arithmetic and condition code rules (cc_update),
// its cycle counts, its memory filled with $FF, and its halts and messages, so
// programs behave as they do in EASy68K, including where Sim68K differs from
// a real 68000. A C pointer to a register or to memory becomes a small
// reference object; C's 32 bit `long` arithmetic is kept with `| 0`.

export const MEMSIZE = 0x01000000;
const ADDRMASK = 0x00ffffff;
export const BYTE_MASK = 0xff, WORD_MASK = 0xffff, LONG_MASK = -1;
const cbit = 0x0001, vbit = 0x0002, zbit = 0x0004, nbit = 0x0008, xbit = 0x0010, intmsk = 0x0700, sbit = 0x2000, tbit = 0x8000;
const bit_1 = 0x1, bit_2 = 0x2, bit_3 = 0x4, bit_4 = 0x8, bit_5 = 0x10, bit_6 = 0x20, bit_7 = 0x40, bit_8 = 0x80, bit_9 = 0x100, bit_10 = 0x200, bit_11 = 0x400, bit_12 = 0x800;
const DATA_ADDR = 0x0ffd, MEMORY_ADDR = 0x0ffc, CONTROL_ADDR = 0x07e4, ALTERABLE_ADDR = 0x01ff, ALL_ADDR = 0x0fff;
const DATA_ALT_ADDR = DATA_ADDR & ALTERABLE_ADDR, MEM_ALT_ADDR = MEMORY_ADDR & ALTERABLE_ADDR, CONT_ALT_ADDR = CONTROL_ADDR & ALTERABLE_ADDR;
export const SUCCESS = 0, BAD_INST = 1, NO_PRIVILEGE = 2, CHK_EXCEPTION = 3, STOP_TRAP = 5, TRAPV_TRAP = 6, TRAP_TRAP = 7,
  DIV_BY_ZERO = 8, BUS_ERROR = 0xA, ADDR_ERROR = 0xB, LINE_1010 = 0xC, LINE_1111 = 0xD, TRACE_EXCEPTION = 0xE, ROM_MAP = 0xF, FAILURE = 0x1111;
const N_A = 0, GEN = 1, ZER = 2, UND = 3, CASE_1 = 4, CASE_2 = 5, CASE_3 = 6, CASE_4 = 7, CASE_5 = 8, CASE_6 = 9, CASE_7 = 10, CASE_8 = 11, CASE_9 = 12;
const READ = 0xffff, WRITE = 0;
const Invalid = 0x01, Protected = 0x02, Read = 0x04, Rom = 0x10;
const SEG7 = 0xE00000, LED = 0xE00010, SWITCH = 0xE00012, PB = 0xE00014;
export const VERSION = 0x00051001;

const move_bw_times = [
  [4, 4, 8, 8, 8, 12, 14, 12, 16], [4, 4, 8, 8, 8, 12, 14, 12, 16], [8, 8, 12, 12, 12, 16, 18, 16, 20], [8, 8, 12, 12, 12, 16, 18, 16, 20],
  [10, 10, 14, 14, 14, 18, 20, 18, 22], [12, 12, 16, 16, 16, 20, 22, 20, 24], [14, 14, 18, 18, 18, 22, 24, 22, 26], [12, 12, 16, 16, 16, 20, 22, 20, 24],
  [16, 16, 20, 20, 20, 24, 26, 24, 28], [12, 12, 16, 16, 16, 20, 22, 20, 24], [14, 14, 18, 18, 18, 22, 24, 22, 26], [8, 8, 12, 12, 12, 16, 18, 16, 20]];
const move_l_times = [
  [4, 4, 12, 12, 12, 16, 18, 16, 20], [4, 4, 12, 12, 12, 16, 18, 16, 20], [12, 12, 20, 20, 20, 24, 26, 24, 28], [12, 12, 20, 20, 20, 24, 26, 24, 28],
  [14, 14, 22, 22, 22, 26, 28, 26, 30], [16, 16, 24, 24, 24, 28, 30, 28, 32], [18, 18, 26, 26, 26, 30, 32, 30, 34], [16, 16, 24, 24, 24, 28, 30, 28, 32],
  [20, 20, 28, 28, 28, 32, 34, 32, 36], [16, 16, 24, 24, 24, 28, 30, 28, 32], [18, 18, 26, 26, 26, 30, 32, 30, 34], [12, 12, 20, 20, 20, 24, 26, 24, 28]];
const movem_t_r_times = [0, 0, 12, 12, 0, 16, 18, 16, 20, 16, 18];
const mover_t_m_times = [0, 0, 8, 0, 8, 12, 14, 12, 16, 0, 0];

const offsets = [0, 15, 16, 18, 20, 53, 57, 60, 61, 65, 68, 69, 73, 80, 83, 86, 87];
const inst_arr = [
  [0x0000, 0x0a3c, 'EORI_TO_CCR'], [0x0000, 0x0a7c, 'EORI_TO_SR'], [0x0000, 0x003c, 'ORI_TO_CCR'], [0x0000, 0x007c, 'ORI_TO_SR'],
  [0x0000, 0x023c, 'ANDI_TO_CCR'], [0x0000, 0x027c, 'ANDI_TO_SR'], [0x0ec7, 0x0108, 'MOVEP'], [0x00ff, 0x0200, 'ANDI'],
  [0x00ff, 0x0000, 'ORI'], [0x00ff, 0x0400, 'SUBI'], [0x00ff, 0x0600, 'ADDI'], [0x00ff, 0x0800, 'BIT_OP'],
  [0x00ff, 0x0a00, 'EORI'], [0x00ff, 0x0c00, 'CMPI'], [0x0eff, 0x0100, 'BIT_OP'], [0x0fff, 0x1000, 'MOVE'],
  [0x0e3f, 0x2040, 'MOVEA'], [0x0fff, 0x2000, 'MOVE'], [0x0e3f, 0x3040, 'MOVEA'], [0x0fff, 0x3000, 'MOVE'],
  [0x0000, 0x4afc, 'ILLEGAL'], [0x0000, 0x4e70, 'RESET'], [0x0000, 0x4e71, 'NOP'], [0x0000, 0x4e72, 'STOP'],
  [0x0000, 0x4e73, 'RTE'], [0x0000, 0x4e75, 'RTS'], [0x0000, 0x4e76, 'TRAPV'], [0x0000, 0x4e77, 'RTR'],
  [0x0007, 0x4e50, 'LINK'], [0x0007, 0x4e58, 'UNLK'], [0x0007, 0x4e60, 'MOVE_USP'], [0x0007, 0x4e68, 'MOVE_USP'],
  [0x0007, 0x4840, 'SWAP'], [0x0007, 0x4880, 'EXT'], [0x0007, 0x48c0, 'EXT'], [0x000f, 0x4e40, 'TRAP'],
  [0x003f, 0x40c0, 'MOVE_FR_SR'], [0x003f, 0x44c0, 'MOVE_TO_CCR'], [0x003f, 0x46c0, 'MOVE_TO_SR'], [0x003f, 0x4800, 'NBCD'],
  [0x003f, 0x4840, 'PEA'], [0x003f, 0x4ac0, 'TAS'], [0x003f, 0x4e80, 'JSR'], [0x003f, 0x4ec0, 'JMP'],
  [0x007f, 0x4c80, 'MOVEM'], [0x007f, 0x4880, 'MOVEM'], [0x00ff, 0x4200, 'CLR'], [0x00ff, 0x4000, 'NEGX'],
  [0x00ff, 0x4400, 'NEG'], [0x00ff, 0x4600, 'NOT'], [0x00ff, 0x4a00, 'TST'], [0x0e3f, 0x4180, 'CHK'],
  [0x0e3f, 0x41c0, 'LEA'], [0x0f07, 0x50c8, 'DBCC'], [0x0f3f, 0x50c0, 'SCC'], [0x0eff, 0x5100, 'SUBQ'],
  [0x0eff, 0x5000, 'ADDQ'], [0x00ff, 0x6000, 'BRA'], [0x00ff, 0x6100, 'BSR'], [0x0fff, 0x6000, 'BCC'],
  [0x0eff, 0x7000, 'MOVEQ'], [0x0e0f, 0x8100, 'SBCD'], [0x0e3f, 0x80c0, 'DIVU'], [0x0e3f, 0x81c0, 'DIVS'],
  [0x0fff, 0x8000, 'OR'], [0x0f3f, 0x90c0, 'SUBA'], [0x0ecf, 0x9100, 'SUBX'], [0x0fff, 0x9000, 'SUB'],
  [0x0fff, 0xa000, 'LINE1010'], [0x0f3f, 0xb0c0, 'CMPA'], [0x0ec7, 0xb108, 'CMPM'], [0x0eff, 0xb000, 'CMP'],
  [0x0eff, 0xb100, 'EOR'], [0x0e07, 0xc140, 'EXG'], [0x0e07, 0xc148, 'EXG'], [0x0e07, 0xc188, 'EXG'],
  [0x0e0f, 0xc100, 'ABCD'], [0x0e3f, 0xc1c0, 'MULS'], [0x0e3f, 0xc0c0, 'MULU'], [0x0fff, 0xc000, 'AND'],
  [0x0f3f, 0xd0c0, 'ADDA'], [0x0ecf, 0xd100, 'ADDX'], [0x0fff, 0xd000, 'ADD'], [0x073f, 0xe8c0, 'BIT_FIELD'],
  [0x073f, 0xe0c0, 'SHIFT_ROT'], [0x0fff, 0xe000, 'SHIFT_ROT'], [0x0fff, 0xf000, 'LINE1111'],
];

const hx = v => (v >>> 0).toString(16).padStart(4, '0');   // printf("%4x")
// References that stand for C pointers: a register, memory, or a variable.
const REG_D = 0, REG_A = 1, MEM = 2, VAR = 3;

export class Sim68K {
  constructor() {
    this.memory = new Uint8Array(MEMSIZE).fill(0xFF);   // Sim68K erases memory to $FF
    this.D = new Int32Array(8);
    this.A = new Int32Array(9);
    this.PC = 0; this.SR = 0x2000; this.OLD_PC = -1;
    this.A[7] = 0x00FF0000;   // user stack
    this.A[8] = 0x01000000;   // supervisor stack
    this.inst = 0; this.cycles = 0;
    this.source = 0; this.dest = 0; this.result = 0; this.global_temp = 0;
    this.EV1 = 0; this.EV2 = 0; this.EA1 = null; this.EA2 = null;
    this.exceptions = false; this.bitfield = false; this.simhalt_on = true;
    this.halt = false; this.trace_bit = false; this.errflg = false; this.exec_result = 0;
    this.stopInstruction = false; this.irq = 0;
    this.maps = {};
    this.messages = [];
    this.journal = null;
    this.hooks = { trap15: null, call: null, ret: null };
    this.vars = { result: 0, global_temp: 0 };
  }

  message(text) { this.messages.push(text); }
  haltSimulator() { this.halt = true; }
  a_reg(r) { return r === 7 && (this.SR & sbit) ? 8 : r; }

  // ---- memory (UTILS.CPP) ------------------------------------------------------
  memoryMapCheck(mapt, loc, bytes) {
    if ((loc >= SEG7 && loc <= SEG7 + 15) || loc === LED || loc === SWITCH || loc === PB) return SUCCESS;
    const busError = () => {
      if (this.exceptions) { this.PC = this.req(0x8, LONG_MASK, this.PC); this.exceptionHandler(0, loc, WRITE); }
      else { this.haltSimulator(); this.message(`Bus Error: Instruction at ${hx(this.OLD_PC)} accessing address ${hx(loc)}`); }
      return BUS_ERROR;
    };
    if (loc < 0 || loc > MEMSIZE - 1) return busError();
    const m = this.maps, inside = map => map && loc + bytes - 1 >= map.start && loc <= map.end;
    if ((mapt & Invalid) && inside(m.invalid)) return busError();
    if ((mapt & Protected) && inside(m.protected) && !(this.SR & sbit)) return busError();
    if ((mapt & Read) && inside(m.read)) return busError();
    if ((mapt & Rom) && inside(m.rom)) return ROM_MAP;
    return SUCCESS;
  }
  setByte(a, v) {
    if (this.journal) this.journal.push(a, this.memory[a]);
    this.memory[a] = v;
  }
  mem_put(data, loc, size) {
    const bytes = size === WORD_MASK ? 2 : size === LONG_MASK ? 4 : 1;
    if (loc % 2 !== 0 && size !== BYTE_MASK) {
      if (this.exceptions) { this.PC = this.req(0xc, LONG_MASK, this.PC); this.exceptionHandler(0, loc, WRITE); }
      else { this.haltSimulator(); this.message(`Address Error: Instruction at ${hx(this.OLD_PC)} accessing address ${hx(loc)}`); }
      return ADDR_ERROR;
    }
    loc &= ADDRMASK;
    const code = this.memoryMapCheck(Invalid | Protected | Read | Rom, loc, bytes);
    if (code === BUS_ERROR) return code;
    if (code === ROM_MAP) return SUCCESS;
    for (let i = 0; i < bytes; i++) this.setByte((loc + i) & ADDRMASK, (data >>> ((bytes - 1 - i) * 8)) & 0xFF);
    return SUCCESS;
  }
  /** mem_req: returns an error code and leaves the value in this.mr. */
  mem_req(loc, size) {
    if (loc % 2 !== 0 && size !== BYTE_MASK) {
      if (this.exceptions) { this.OLD_PC = (this.PC - 2) | 0; this.PC = this.req(0xc, LONG_MASK, this.PC); this.exceptionHandler(0, loc, READ); }
      else { this.haltSimulator(); this.message(`Address Error: Instruction at ${hx(this.OLD_PC)} accessing address ${hx(loc)}`); }
      return ADDR_ERROR;
    }
    loc &= ADDRMASK;
    if (!((loc >= SEG7 && loc <= SEG7 + 15) || loc === LED || loc === SWITCH || loc === PB)) {
      const m = this.maps;
      const fault = () => {
        if (this.exceptions) { this.PC = this.req(0x8, LONG_MASK, this.PC); this.exceptionHandler(0, loc, WRITE); }
        else { this.haltSimulator(); this.message(`Bus Error: Instruction at ${hx(this.OLD_PC)} accessing address ${hx(loc)}`); }
        return BUS_ERROR;
      };
      if (m.invalid && loc >= m.invalid.start && loc <= m.invalid.end) return fault();
      if (m.protected && loc >= m.protected.start && loc <= m.protected.end && !(this.SR & sbit)) return fault();
    }
    const mem = this.memory;
    let temp = mem[loc];
    if (size !== BYTE_MASK) {
      temp = (temp << 8) | mem[(loc + 1) & ADDRMASK];
      if (size !== WORD_MASK) temp = (temp << 16) | (mem[(loc + 2) & ADDRMASK] << 8) | mem[(loc + 3) & ADDRMASK];
    }
    this.mr = temp | 0;
    return SUCCESS;
  }
  /** mem_req that returns the value, or `old` when the read failed (C leaves the variable unchanged). */
  req(loc, size, old) { return this.mem_req(loc, size) ? old : this.mr; }
  /** mem_request(&PC, ...): read at PC and advance it. */
  fetch(size, old = 0) {
    const r = this.mem_req(this.PC, size === LONG_MASK ? LONG_MASK : WORD_MASK);
    if (r) { this.lastErr = r; return old; }
    this.lastErr = 0;
    let v = this.mr;
    if (size === BYTE_MASK) v &= 0xff;
    this.PC = (this.PC + (size === LONG_MASK ? 4 : 2)) | 0;
    return v;
  }
  /** mem_request(&A[n], ...): read at an address register and advance it. */
  popA(n, size, old = 0) {
    const r = this.mem_req(this.A[n], size === LONG_MASK ? LONG_MASK : WORD_MASK);
    if (r) return old;
    let v = this.mr;
    if (size === BYTE_MASK) v &= 0xff;
    this.A[n] = (this.A[n] + (size === LONG_MASK ? 4 : 2)) | 0;
    return v;
  }

  // put() and value_of() for a reference
  put(ref, src, size) {
    switch (ref.k) {
      case REG_D: this.D[ref.i] = (src & size) | (this.D[ref.i] & ~size); break;
      case REG_A: this.A[ref.i] = (src & size) | (this.A[ref.i] & ~size); break;
      case MEM: this.mem_put(src, ref.a, size); break;
      case VAR: this.vars[ref.n] = (src & size) | (this.vars[ref.n] & ~size); break;
    }
  }
  value_of(ref, size) {
    switch (ref.k) {
      case REG_D: return this.D[ref.i] & size;
      case REG_A: return this.A[ref.i] & size;
      case MEM: return this.mem_req(ref.a, size) ? 0 : this.mr;
      case VAR: return this.vars[ref.n] & size;
    }
  }
  /** *EA1 read as a C long: a register, or four bytes of memory in host (little endian) order. */
  deref(ref) {
    if (ref.k === REG_D) return this.D[ref.i];
    if (ref.k === REG_A) return this.A[ref.i];
    if (ref.k === VAR) return this.vars[ref.n];
    const m = this.memory, a = ref.a;
    return m[a] | (m[(a + 1) & ADDRMASK] << 8) | (m[(a + 2) & ADDRMASK] << 16) | (m[(a + 3) & ADDRMASK] << 24);
  }
  mref(addr) { return { k: MEM, a: addr & ADDRMASK }; }
  inc_cyc(n) { this.cycles += n; }

  from_2s_comp(number, size) {
    if (size === LONG_MASK) return number | 0;
    if (size === WORD_MASK) return number & 0x8000 ? -(((~number) + 1) & WORD_MASK) : number;
    return number & 0x80 ? -(((~number) + 1) & BYTE_MASK) : number;
  }
  sign_extend(number, size_from) {
    let r = number & size_from;
    if (size_from === WORD_MASK && (number & 0x8000)) r |= 0xffff0000;
    if (size_from === BYTE_MASK && (number & 0x80)) r |= 0xff00;
    return r | 0;
  }
  decode_size() {
    switch ((this.inst >> 6) & 3) { case 0: return BYTE_MASK; case 1: return WORD_MASK; case 2: return LONG_MASK; }
    return 0;
  }
  eff_addr_code(inst, start) {
    inst >>= start;
    let mode, reg;
    if (start) { mode = inst & 7; reg = (inst >> 3) & 7; } else { reg = inst & 7; mode = (inst >> 3) & 7; }
    if (mode !== 7) return mode;
    return reg <= 4 ? 7 + reg : 12;
  }

  cc_update(x, n, z, v, c, source, dest, result, sizeMask, shiftCount) {
    let x_bit = this.SR & xbit, n_bit = this.SR & nbit, z_bit = this.SR & zbit, v_bit = this.SR & vbit, c_bit = this.SR & cbit;
    source &= sizeMask; dest &= sizeMask; result &= sizeMask;
    let size, Sm, Rm, Dm;
    if (sizeMask === BYTE_MASK) { size = 8; Sm = source & 0x80; Rm = result & 0x80; Dm = dest & 0x80; }
    if (sizeMask === WORD_MASK) { size = 16; Sm = source & 0x8000; Rm = result & 0x8000; Dm = dest & 0x8000; }
    if (sizeMask === LONG_MASK) { size = 32; Sm = source & 0x80000000; Rm = result & 0x80000000; Dm = dest & 0x80000000; }
    switch (n) {
      case ZER: n_bit = 0; break;
      case GEN: n_bit = Rm ? 1 : 0; break;
      case UND: n_bit = n_bit ? 0 : 1; break;
    }
    switch (z) {
      case UND: z_bit = z_bit ? 0 : 1; break;
      case GEN: z_bit = result === 0 ? 1 : 0; break;
      case CASE_1: z_bit = z_bit && result === 0 ? 1 : 0; break;
    }
    switch (v) {
      case ZER: v_bit = 0; break;
      case UND: v_bit = v_bit ? 0 : 1; break;
      case CASE_1: v_bit = (Sm && Dm && !Rm) || (!Sm && !Dm && Rm) ? 1 : 0; break;
      case CASE_2: v_bit = (!Sm && Dm && !Rm) || (Sm && !Dm && Rm) ? 1 : 0; break;
      case CASE_3: v_bit = Dm && Rm ? 1 : 0; break;
      case CASE_4: {
        // C shifts by shiftCount+1 modulo 32 on the x86 it was built for
        const mask = (~(sizeMask >>> ((shiftCount + 1) & 31))) & sizeMask;
        if ((shiftCount > (size - 1)) & source) v_bit = 1;
        else v_bit = (mask & source) === 0 || (mask & ~source) === 0 ? 0 : 1;
        break;
      }
    }
    switch (c) {
      case UND: c_bit = c_bit ? 0 : 1; break;
      case ZER: c_bit = 0; break;
      case CASE_1: c_bit = x_bit; break;
      case CASE_2:
        if (shiftCount > size) shiftCount %= size;
        if (shiftCount === 0) shiftCount = size;
        c_bit = (dest >>> ((shiftCount - 1) & 31)) & 1; break;
      case CASE_3:
        shiftCount %= size;
        c_bit = shiftCount === 0 ? dest & 1 : (dest >>> ((size - shiftCount) & 31)) & 1; break;
      case CASE_4: c_bit = Dm || Rm ? 1 : 0; break;
      case CASE_5: c_bit = (Sm && Dm) || (!Rm && Dm) || (Sm && !Rm) ? 1 : 0; break;
      case CASE_6: c_bit = (Sm && !Dm) || (Rm && !Dm) || (Sm && Rm) ? 1 : 0; break;
      case CASE_7:
        if (shiftCount > size) shiftCount = size;
        c_bit = (dest >> ((shiftCount - 1) & 31)) & 1; break;
      case CASE_8: c_bit = shiftCount > size ? 0 : (dest >>> ((shiftCount - 1) & 31)) & 1; break;
      case CASE_9: c_bit = shiftCount > size ? 0 : (dest >>> ((size - shiftCount) & 31)) & 1; break;
    }
    if (x === GEN) x_bit = c_bit;
    let sr = this.SR & 0xffe0;
    if (x_bit) sr |= xbit; if (n_bit) sr |= nbit; if (z_bit) sr |= zbit; if (v_bit) sr |= vbit; if (c_bit) sr |= cbit;
    this.SR = sr;
  }
  check_condition(c) {
    const SR = this.SR, N = SR & nbit, Z = SR & zbit, V = SR & vbit, C = SR & cbit;
    switch (c) {
      case 0: return true; case 1: return false;
      case 2: return !C && !Z; case 3: return !!(C || Z);
      case 4: return !C; case 5: return !!C;
      case 6: return !Z; case 7: return !!Z;
      case 8: return !V; case 9: return !!V;
      case 10: return !N; case 11: return !!N;
      case 12: return (N && V) || (!N && !V); case 13: return (N && !V) || (!N && V);
      case 14: return (N && V && !Z) || (!N && !V && !Z); case 15: return (N && !V) || (!N && V) || !!Z;
    }
    return false;
  }

  // ---- effective addresses (RUN.CPP) ---------------------------------------------
  eff_addr(size, mask, add_times) {
    const inst = this.inst;
    const move = ((inst & 0xf000) === 0x1000 || (inst & 0xf000) === 0x2000 || (inst & 0xf000) === 0x3000) && mask === DATA_ALT_ADDR;
    const addr = move ? (inst >> 6) & 0x3f : inst & 0x3f;
    let mode, reg, legal = false, error = SUCCESS, bwinc = 0, linc = 0;
    if (move) { reg = (addr & 0x38) >> 3; mode = addr & 7; } else { mode = (addr & 0x38) >> 3; reg = addr & 7; }
    const setReg = ref => { const v = this.value_of(ref, size); if (move) { this.EA2 = ref; this.EV2 = v; } else { this.EA1 = ref; this.EV1 = v; } };
    const setMem = a => {
      const ref = this.mref(a);
      if (move) this.EA2 = ref; else this.EA1 = ref;
      error = this.mem_req(a | 0, size);
      if (!error) { if (move) this.EV2 = this.mr; else this.EV1 = this.mr; }
    };
    const incSize = () => (size === BYTE_MASK ? (reg === 7 ? 2 : 1) : size === WORD_MASK ? 2 : 4);
    switch (mode) {
      case 0: if (mask & bit_1) { setReg({ k: REG_D, i: reg }); legal = true; } break;
      case 1: if ((mask & bit_2) && size !== BYTE_MASK) { setReg({ k: REG_A, i: this.a_reg(reg) }); legal = true; } break;
      case 2: if (mask & bit_3) { const r = this.a_reg(reg); setMem(this.A[r]); bwinc = 4; linc = 8; legal = true; } break;
      case 3: if (mask & bit_4) {
        const inc = incSize(), r = this.a_reg(reg);
        setMem(this.A[r]); this.A[r] = (this.A[r] + inc) | 0; bwinc = 4; linc = 8; legal = true;
      } break;
      case 4: if (mask & bit_5) {
        const inc = incSize(), r = this.a_reg(reg);
        this.A[r] = (this.A[r] - inc) | 0; setMem(this.A[r]); bwinc = 6; linc = 10; legal = true;
      } break;
      case 5: if (mask & bit_6) {
        const r = this.a_reg(reg);
        const ext = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK);
        setMem((this.A[r] + ext) | 0); bwinc = 8; linc = 12; legal = true;
      } break;
      case 6: if (mask & bit_7) {
        const r = this.a_reg(reg);
        setMem((this.A[r] + this.indexed()) | 0); bwinc = 10; linc = 14; legal = true;
      } break;
      case 7:
        switch (reg) {
          case 0: if (mask & bit_8) {
            let ext = this.fetch(WORD_MASK);
            if (ext >= 0x8000) ext = (0xFFFF0000 | ext) | 0;
            setMem(ext); bwinc = 8; linc = 12; legal = true;
          } break;
          case 1: if (mask & bit_9) { const ext = this.fetch(LONG_MASK); setMem(ext); bwinc = 12; linc = 16; legal = true; } break;
          case 2: if (mask & bit_10) {
            const ext = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK);
            setMem((this.PC + ext - 2) | 0); bwinc = 8; linc = 12; legal = true;
          } break;
          case 3: if (mask & bit_11) {
            const off = this.indexed();
            setMem((this.PC - 2 + off) | 0); bwinc = 10; linc = 14; legal = true;
          } break;
          case 4: if (mask & bit_12) {
            const ext = size === BYTE_MASK || size === WORD_MASK ? this.fetch(WORD_MASK) : this.fetch(LONG_MASK);
            this.vars.global_temp = ext;
            setReg({ k: VAR, n: 'global_temp' }); bwinc = 4; linc = 8; legal = true;
          } break;
        }
        break;
    }
    if (!legal) return BAD_INST;
    if (add_times) this.inc_cyc(size !== LONG_MASK ? bwinc : linc);
    return error;
  }
  /** The displacement plus index of an indexed mode's extension word. */
  indexed() {
    const ext = this.fetch(WORD_MASK);
    let disp = this.sign_extend(ext & 0xff, BYTE_MASK);
    disp = this.from_2s_comp(disp, WORD_MASK);
    let ind = ext & 0x8000 ? this.A[this.a_reg((ext & 0x7000) >> 12)] : this.D[(ext & 0x7000) >> 12];
    if (!(ext & 0x0800)) { ind = this.sign_extend(ind, WORD_MASK); ind = this.from_2s_comp(ind, LONG_MASK); }
    return (disp + ind) | 0;
  }
  eff_addr_noread(size, mask, add_times) {
    const inst = this.inst;
    const move = ((inst & 0xf000) === 0x1000 || (inst & 0xf000) === 0x2000 || (inst & 0xf000) === 0x3000) && mask === DATA_ALT_ADDR;
    const addr = move ? (inst >> 6) & 0x3f : inst & 0x3f;
    let mode, reg, value = null, bwinc = 0, linc = 0;
    if (move) { reg = (addr & 0x38) >> 3; mode = addr & 7; } else { mode = (addr & 0x38) >> 3; reg = addr & 7; }
    const incSize = () => (size === BYTE_MASK ? (reg === 7 ? 2 : 1) : size === WORD_MASK ? 2 : 4);
    switch (mode) {
      case 0: if (mask & bit_1) value = { k: REG_D, i: reg }; break;
      case 1: if (mask & bit_2) value = { k: REG_A, i: this.a_reg(reg) }; break;
      case 2: if (mask & bit_3) { value = this.mref(this.A[this.a_reg(reg)]); bwinc = 4; linc = 8; } break;
      case 3: if (mask & bit_4) { const inc = incSize(), r = this.a_reg(reg); value = this.mref(this.A[r]); this.A[r] = (this.A[r] + inc) | 0; bwinc = 4; linc = 8; } break;
      case 4: if (mask & bit_5) { const inc = incSize(), r = this.a_reg(reg); this.A[r] = (this.A[r] - inc) | 0; value = this.mref(this.A[r]); bwinc = 6; linc = 10; } break;
      case 5: if (mask & bit_6) { const r = this.a_reg(reg); const ext = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK); value = this.mref(this.A[r] + ext); bwinc = 8; linc = 12; } break;
      case 6: if (mask & bit_7) { const r = this.a_reg(reg); value = this.mref(this.A[r] + this.indexed()); bwinc = 10; linc = 14; } break;
      case 7:
        switch (reg) {
          case 0: if (mask & bit_8) { value = this.mref(this.fetch(WORD_MASK)); bwinc = 8; linc = 12; } break;
          case 1: if (mask & bit_9) { value = this.mref(this.fetch(LONG_MASK)); bwinc = 12; linc = 16; } break;
          case 2: if (mask & bit_10) { const ext = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK); value = this.mref(this.PC + ext - 2); bwinc = 8; linc = 12; } break;
          case 3: if (mask & bit_11) { const off = this.indexed(); value = this.mref(this.PC - 2 + off); bwinc = 10; linc = 14; } break;
          case 4: if (mask & bit_12) { this.vars.global_temp = size === BYTE_MASK || size === WORD_MASK ? this.fetch(WORD_MASK) : this.fetch(LONG_MASK); value = { k: VAR, n: 'global_temp' }; bwinc = 4; linc = 8; } break;
        }
        break;
    }
    if (!value) return FAILURE;
    if (add_times) this.inc_cyc(size !== LONG_MASK ? bwinc : linc);
    if (move) this.EA2 = value; else this.EA1 = value;
    return SUCCESS;
  }
  /** The address an EA reference points at, as (EA1 - &memory[0]) in C. */
  addrOf(ref) { return ref.k === MEM ? ref.a : 0; }

  // ---- exceptions (RUN.CPP) ---------------------------------------------------------
  exceptionHandler(clas, loc, r_w) {
    const A = this.A;
    if (A[8] % 2 || A[8] < 0 || (A[8] >>> 0) > MEMSIZE) {
      this.message('Error during Exception Handler: SSP odd or outside memory space ');
      this.message(`at location ${hx(A[8])}`);
      this.halt = true;
      return;
    }
    const putAt = (v, size) => this.mem_put(v, A[8] & ADDRMASK, size);
    if (clas === 1 || clas === 2) {
      A[8] -= 4; putAt(this.OLD_PC, LONG_MASK);
      A[8] -= 2; putAt(this.SR, WORD_MASK);
    } else {
      this.inc_cyc(50);   // fifty clock cycles for the address or bus exception
      A[8] -= 4; putAt((this.OLD_PC + 2) | 0, LONG_MASK);
      A[8] -= 2; putAt(this.SR, WORD_MASK);
      A[8] -= 2; putAt(this.inst, WORD_MASK);
      A[8] -= 4; putAt(loc, LONG_MASK);
      A[8] -= 2;
      let infoWord = loc === this.OLD_PC + 2 ? 0x6 : 0x5;
      if (r_w === READ) infoWord |= 0x10;
      putAt(infoWord, WORD_MASK);
    }
    this.SR = (this.SR | sbit) & ~tbit & 0xffff;
    this.trace_bit = false;
  }
  vector(address) { this.PC = this.req(address, LONG_MASK, this.PC); }

  // ---- the instruction cycle (RUN.CPP exec_inst) ------------------------------------------
  exec_inst() {
    if (this.exec_result === ADDR_ERROR || this.exec_result === BUS_ERROR) this.errflg = true;
    this.exec_result = this.mem_req(this.PC, WORD_MASK);
    if (!this.exec_result) { this.inst = this.mr & 0xffff; this.PC = (this.PC + 2) | 0; }
    if (!this.exec_result) {
      const inst = this.inst;
      const start = offsets[(inst & 0xf000) >> 12], finish = offsets[((inst & 0xf000) >> 12) + 1] - 1;
      for (let i = start; i <= finish || this.exec_result === BAD_INST; i++) {
        if (this.exec_result === BAD_INST || (inst & ~inst_arr[i][0] & 0xffff) === inst_arr[i][1]) {
          this.trace_bit = !!(this.SR & tbit);
          if (this.exec_result !== BAD_INST) this.exec_result = this[inst_arr[i][2]]();
          if (this.errflg && this.exec_result !== ADDR_ERROR && this.exec_result !== BUS_ERROR) this.errflg = false;
          this.afterInstruction();
          break;
        }
        if (i === finish) this.exec_result = BAD_INST;
      }
    }
    if (this.errflg) { this.halt = true; this.message('Address or Bus error during exception processing. Execution halted'); }
  }
  afterInstruction() {
    const r = this.exec_result;
    if (r === SUCCESS && !(this.exceptions || (this.SR & tbit))) return;
    const at = hx(this.OLD_PC);
    if (this.exceptions) {
      this.OLD_PC = this.PC;
      switch (r) {
        case BAD_INST: this.inc_cyc(34); this.OLD_PC -= 2; this.vector(0x10); this.exceptionHandler(1, 0, READ); break;
        case NO_PRIVILEGE: this.inc_cyc(34); this.vector(0x20); this.exceptionHandler(1, 0, READ); break;
      }
      const intMask = (0xFF80 >> (7 - ((this.SR & intmsk) >> 8))) | 0x40;
      if (this.irq & intMask) this.irqHandler();
      if (this.trace_bit) { this.inc_cyc(34); this.vector(0x24); this.exceptionHandler(2, 0, READ); this.OLD_PC = this.PC; }
      switch (r) {
        case STOP_TRAP:
          this.halt = true;
          if (!this.stopInstruction) { this.stopInstruction = true; this.message('STOP instruction. Execution halted'); }
          break;
        case TRAP_TRAP: this.inc_cyc(38); this.vector(128 + (this.inst & 0x0f) * 4); this.exceptionHandler(2, 0, READ); break;
        case DIV_BY_ZERO: this.inc_cyc(42); this.vector(0x14); this.exceptionHandler(2, 0, READ); break;
        case CHK_EXCEPTION: this.inc_cyc(44); this.vector(0x18); this.exceptionHandler(2, 0, READ); break;
        case TRAPV_TRAP: this.inc_cyc(34); this.vector(0x1C); this.exceptionHandler(2, 0, READ); break;
        case TRACE_EXCEPTION: this.inc_cyc(34); this.vector(0x24); this.exceptionHandler(2, 0, READ); break;
        case LINE_1010: this.inc_cyc(34); this.vector(0x28); this.exceptionHandler(2, 0, READ); break;
        case LINE_1111: this.inc_cyc(34); this.vector(0x2C); this.exceptionHandler(2, 0, READ); break;
      }
      return;
    }
    const stop = text => { this.halt = true; this.message(text); };
    switch (r) {
      case SUCCESS: break;
      case BAD_INST: stop(`Illegal instruction found at location ${at}. Execution halted`); break;
      case NO_PRIVILEGE: stop(`supervisor privilege violation at location ${at}. Execution halted`); break;
      case CHK_EXCEPTION: stop(`CHK exception occurred at location ${at}. Execution halted`); break;
      case STOP_TRAP: stop(`STOP instruction executed at location ${at}. Execution halted`); break;
      case TRAP_TRAP: stop(`TRAP exception occurred at location ${at}. Execution halted`); break;
      case TRAPV_TRAP: stop(`TRAPV exception occurred at location ${at}. Execution halted`); break;
      case DIV_BY_ZERO: stop(`Divide by zero occurred at location ${at}. Execution halted`); break;
      case ADDR_ERROR: case BUS_ERROR: stop('Execution halted'); break;
      case TRACE_EXCEPTION: stop(`Trace exception occurred at location ${at}. Execution halted`); break;
      case LINE_1010: stop(`Line 1010 Emulator exception occurred at location ${at}. Execution halted`); break;
      case LINE_1111: stop(`Line 1111 Emulator exception occurred at location ${at}. Execution halted`); break;
      default: stop(`Unknown execution error ${hx(r)} occurred at location ${at}. Execution halted`);
    }
    if (this.SR & tbit) stop(`TRACE exception occurred at location ${at}. Execution halted`);
  }
  irqHandler() {
    this.inc_cyc(44);
    this.exceptionHandler(2, 0, READ);
    if (this.halt) return;
    this.SR &= 0xF8FF;
    for (let level = 7; level >= 1; level--) {
      if (this.irq & (1 << (level - 1))) {
        this.SR |= level << 8;
        this.vector(0x60 + level * 4);
        this.irq &= (1 << (level - 1)) - 1;
        break;
      }
    }
  }
  /** One instruction, as Sim68K's runprog does it: OLD_PC is the address it started at. */
  step() {
    this.halt = false;
    this.OLD_PC = this.PC;
    this.exec_inst();
    this.OLD_PC = this.PC;
  }

  // ---- CODE1.CPP -----------------------------------------------------------------------
  MOVE() {
    let size;
    switch ((this.inst >> 12) & 3) { case 1: size = BYTE_MASK; break; case 3: size = WORD_MASK; break; case 2: size = LONG_MASK; break; default: return BAD_INST; }
    let error = this.eff_addr(size, ALL_ADDR, false);
    if (error) return error;
    error = this.eff_addr(size, DATA_ALT_ADDR, false);
    if (error) return error;
    this.dest = this.EV2;
    this.put(this.EA2, this.EV1, size);
    this.EV2 = this.value_of(this.EA2, size);
    const src = this.eff_addr_code(this.inst, 0), dst = this.eff_addr_code(this.inst, 6);
    this.inc_cyc(size === LONG_MASK ? move_l_times[src][dst] : move_bw_times[src][dst]);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.EV1, this.dest, this.EV2, size, 0);
    return SUCCESS;
  }
  MOVEP() {
    if ((this.inst & 0x100) === 0) return BAD_INST;
    const temp = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK);
    let address = (this.A[this.a_reg(this.inst & 7)] + temp) | 0;
    const direction = this.inst & 0x80;
    let size, count;
    if (this.inst & 0x40) { size = LONG_MASK; count = 4; } else { size = WORD_MASK; count = 2; }
    const reg = (this.inst >> 9) & 7, Dx = this.D[reg] & size;
    for (; count > 0; count--) {
      const disp = 8 * (count - 1);
      if (direction) this.mem_put((Dx >> disp) & BYTE_MASK, address, BYTE_MASK);
      else {
        const t = this.req(address, BYTE_MASK, 0);
        const D = this.D;
        switch (count) {
          case 4: D[reg] = (D[reg] & 0x00ffffff) | (t << 24); break;
          case 3: D[reg] = (D[reg] & 0xff00ffff) | (t << 16); break;
          case 2: D[reg] = (D[reg] & 0xffff00ff) | (t << 8); break;
          case 1: D[reg] = (D[reg] & 0xffffff00) | t; break;
        }
      }
      address += 2;
    }
    this.inc_cyc(size === LONG_MASK ? 24 : 16);
    return SUCCESS;
  }
  MOVEA() {
    const size = this.inst & 0x1000 ? WORD_MASK : LONG_MASK;
    const src = this.eff_addr_code(this.inst, 0);
    this.inc_cyc(size === WORD_MASK ? move_bw_times[src][1] : move_l_times[src][1]);
    const error = this.eff_addr(size, ALL_ADDR, false);
    if (error) return error;
    if (size === WORD_MASK) this.EV1 = this.sign_extend(this.EV1, WORD_MASK);
    this.A[this.a_reg((this.inst >> 9) & 7)] = this.EV1;
    return SUCCESS;
  }
  MOVE_FR_SR() {
    const error = this.eff_addr(WORD_MASK, DATA_ALT_ADDR, true);
    if (error) return error;
    this.put(this.EA1, this.SR, WORD_MASK);
    this.inc_cyc(this.inst & 0x0030 ? 8 : 6);
    return SUCCESS;
  }
  MOVE_TO_CCR() {
    const error = this.eff_addr(WORD_MASK, DATA_ADDR, true);
    if (error) return error;
    this.SR = ((this.EV1 & BYTE_MASK) | (this.SR & ~BYTE_MASK)) & 0xffff;
    this.inc_cyc(12);
    return SUCCESS;
  }
  MOVE_TO_SR() {
    if (!(this.SR & sbit)) return NO_PRIVILEGE;
    const error = this.eff_addr(WORD_MASK, DATA_ADDR, true);
    if (error) return error;
    this.SR = this.EV1 & WORD_MASK;
    this.inc_cyc(12);
    return SUCCESS;
  }
  MOVEM() {
    const inst = this.inst, D = this.D, A = this.A;
    const saveAn = A[this.a_reg(inst & 7)];
    const mask_list = this.fetch(WORD_MASK);
    const size = inst & 0x0040 ? LONG_MASK : WORD_MASK;
    const direction = inst & 0x0400;
    const modes = direction ? CONTROL_ADDR | bit_4 : CONT_ALT_ADDR | bit_5;
    const error = this.eff_addr(size, modes, false);
    if (error) return error;
    let address = this.addrOf(this.EA1);
    const start = address;
    const predec = (inst & 0x38) === 0x20;
    const displacement = predec ? (size === WORD_MASK ? -2 : -4) : (size === WORD_MASK ? 2 : 4);
    const addr_mode = this.eff_addr_code(inst, 0);
    this.inc_cyc(direction ? movem_t_r_times[addr_mode] : mover_t_m_times[addr_mode]);
    for (let counter = 0; counter < 16; counter++) {
      if (mask_list & (1 << counter)) {
        this.inc_cyc(size === LONG_MASK ? 8 : 4);
        if (direction) {
          let temp;
          if (size === WORD_MASK) temp = this.sign_extend(this.req(address, WORD_MASK, 0), WORD_MASK);
          else temp = this.req(address, LONG_MASK, 0);
          if (counter < 8) D[counter] = temp; else A[this.a_reg(counter - 8)] = temp;
        } else if (predec) {
          if (counter < 8) {
            if ((inst & 7) === 7 - counter) this.mem_put(saveAn, address, size);
            else this.mem_put(A[this.a_reg(7 - counter)], address, size);
          } else this.mem_put(D[15 - counter], address, size);
        } else if (counter < 8) this.mem_put(D[counter], address, size);
        else this.mem_put(A[this.a_reg(counter - 8)], address, size);
        address = (address + displacement) | 0;
      }
    }
    const total = (address - start) | 0;
    if (predec || (inst & 0x38) === 0x18) {
      A[this.a_reg(inst & 7)] = saveAn;
      A[this.a_reg(inst & 7)] += total;
    }
    return SUCCESS;
  }
  MOVE_USP() {
    if (!(this.SR & sbit)) return NO_PRIVILEGE;
    let reg = this.inst & 7;
    if (reg === 7) reg = 8;
    if (this.inst & 8) this.A[reg] = this.A[7]; else this.A[7] = this.A[reg];
    this.inc_cyc(4);
    return SUCCESS;
  }
  MOVEQ() {
    const reg = (this.inst >> 9) & 7;
    this.source = this.inst & 0xff;
    this.dest = this.D[reg];
    this.D[reg] = this.sign_extend(this.source, BYTE_MASK);
    this.D[reg] = this.sign_extend(this.D[reg], WORD_MASK);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.D[reg], LONG_MASK, 0);
    this.inc_cyc(4);
    return SUCCESS;
  }

  // ---- CODE2.CPP -------------------------------------------------------------------
  EXG() {
    const Rx = (this.inst >> 9) & 7, Ry = this.inst & 7, D = this.D, A = this.A;
    let t;
    switch ((this.inst >> 3) & 0x1f) {
      case 0x08: t = D[Rx]; D[Rx] = D[Ry]; D[Ry] = t; break;
      case 0x09: t = A[this.a_reg(Rx)]; A[this.a_reg(Rx)] = A[this.a_reg(Ry)]; A[this.a_reg(Ry)] = t; break;
      case 0x11: t = D[Rx]; D[Rx] = A[this.a_reg(Ry)]; A[this.a_reg(Ry)] = t; break;
      default: return BAD_INST;
    }
    this.inc_cyc(6);
    return SUCCESS;
  }
  LEA() {
    const reg = (this.inst >> 9) & 7;
    if (this.eff_addr_noread(BYTE_MASK, CONTROL_ADDR, false)) return BAD_INST;
    const r = this.a_reg(reg);
    this.A[r] = this.addrOf(this.EA1);
    if ((this.inst & 0x3f) === 0x38) this.A[r] = this.sign_extend(this.A[r], WORD_MASK);
    this.inc_cyc({ 2: 4, 5: 8, 6: 12, 7: 8, 8: 12, 9: 8, 10: 12 }[this.eff_addr_code(this.inst, 0)] ?? 0);
    return SUCCESS;
  }
  PEA() {
    if (this.eff_addr_noread(LONG_MASK, CONTROL_ADDR, false)) return BAD_INST;
    const sp = this.a_reg(7);
    this.A[sp] -= 4;
    let ea = this.addrOf(this.EA1);
    if ((this.inst & 0x3f) === 0x38) ea = this.sign_extend(ea, WORD_MASK);
    this.mem_put(ea, this.A[sp] & ADDRMASK, LONG_MASK);
    this.inc_cyc({ 2: 12, 5: 16, 6: 20, 7: 16, 8: 20, 9: 16, 10: 20 }[this.eff_addr_code(this.inst, 0)] ?? 0);
    return SUCCESS;
  }
  LINK() {
    const reg = this.inst & 7;
    const displacement = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK);
    const sp = this.a_reg(7);
    this.A[sp] -= 4;
    this.mem_put(this.A[reg], this.A[sp] & ADDRMASK, LONG_MASK);
    this.A[reg] = this.A[sp];
    this.A[sp] = (this.A[sp] + displacement) | 0;
    this.inc_cyc(16);
    return SUCCESS;
  }
  UNLK() {
    const reg = this.inst & 7, sp = this.a_reg(7);
    this.A[sp] = this.A[reg];
    this.A[reg] = this.req(this.A[sp], LONG_MASK, this.A[reg]);
    this.A[sp] += 4;
    this.inc_cyc(12);
    return SUCCESS;
  }

  // ---- CODE3.CPP: ADD and SUB -----------------------------------------------------------
  arithCycles(size, toEa) {
    const inst = this.inst;
    if (toEa) this.inc_cyc(size === LONG_MASK ? 12 : 8);
    else if (size === LONG_MASK) this.inc_cyc(!(inst & 0x0030) || (inst & 0x3f) === 0x3c ? 8 : 6);
    else this.inc_cyc(4);
  }
  addSub(isAdd) {
    const inst = this.inst;
    const mask = inst & 0x0100 ? MEM_ALT_ADDR : ALL_ADDR;
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, mask, true);
    if (error) return error;
    const reg = (inst >> 9) & 7;
    const op = (d, s) => (isAdd ? s + d : d - s) | 0;
    if (inst & 0x0100) {
      this.source = isAdd ? this.D[reg] : this.D[reg] & size;
      this.dest = isAdd ? this.EV1 : this.EV1 & size;
      this.put(this.EA1, op(this.dest, this.source), size);
      this.result = this.value_of(this.EA1, size);
    } else {
      this.source = isAdd ? this.EV1 : this.EV1 & size;
      this.dest = isAdd ? this.D[reg] : this.D[reg] & size;
      this.put({ k: REG_D, i: reg }, op(this.dest, this.source), size);
      this.result = isAdd ? this.D[reg] : this.D[reg] & size;
    }
    this.cc_update(GEN, GEN, GEN, isAdd ? CASE_1 : CASE_2, isAdd ? CASE_5 : CASE_6, this.source, this.dest, this.result, size, 0);
    this.arithCycles(size, inst & 0x0100);
    return SUCCESS;
  }
  ADD() { return this.addSub(true); }
  SUB() { return this.addSub(false); }
  addaSuba(isAdd) {
    const size = this.inst & 0x0100 ? LONG_MASK : WORD_MASK;
    const error = this.eff_addr(size, ALL_ADDR, true);
    if (error) return error;
    const reg = this.a_reg((this.inst >> 9) & 7);
    if (size === WORD_MASK) this.EV1 = this.sign_extend(this.EV1, WORD_MASK);
    this.source = this.EV1;
    this.dest = this.A[reg];
    this.A[reg] = isAdd ? (this.source + this.dest) | 0 : (this.dest - this.source) | 0;
    if (size === LONG_MASK) this.inc_cyc(!(this.inst & 0x0030) || (this.inst & 0x3f) === 0x3c ? 8 : 6);
    else this.inc_cyc(8);
    return SUCCESS;
  }
  ADDA() { return this.addaSuba(true); }
  SUBA() { return this.addaSuba(false); }
  immArith(isAdd) {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    this.source = this.fetch(size, this.source);
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.dest = this.EV1;
    this.put(this.EA1, isAdd ? (this.source + this.dest) | 0 : (this.dest - this.source) | 0, size);
    this.result = this.value_of(this.EA1, size);
    this.cc_update(GEN, GEN, GEN, isAdd ? CASE_1 : CASE_2, isAdd ? CASE_5 : CASE_6, this.source, this.dest, this.result, size, 0);
    if (this.inst & 0x0038) this.inc_cyc(size === LONG_MASK ? 20 : 12);
    else this.inc_cyc(size === LONG_MASK ? 16 : 8);
    return SUCCESS;
  }
  ADDI() { return this.immArith(true); }
  SUBI() { return this.immArith(false); }
  quick(isAdd) {
    let size = this.decode_size();
    if (!size) return BAD_INST;
    if ((this.inst & 0x38) === 0x8) size = LONG_MASK;
    const error = this.eff_addr(size, ALTERABLE_ADDR, true);
    if (error) return error;
    this.source = (this.inst >> 9) & 7;
    if (this.source === 0) this.source = 8;
    this.dest = this.EV1;
    this.put(this.EA1, isAdd ? (this.source + this.dest) | 0 : (this.dest - this.source) | 0, size);
    this.result = this.value_of(this.EA1, size);
    if ((this.inst & 0x38) !== 0x8) this.cc_update(GEN, GEN, GEN, isAdd ? CASE_1 : CASE_2, isAdd ? CASE_5 : CASE_6, this.source, this.dest, this.result, size, 0);
    switch (this.inst & 0x38) {
      case 0: this.inc_cyc(size === LONG_MASK ? 8 : 4); break;
      case 8: this.inc_cyc(8); break;
      default: this.inc_cyc(size === LONG_MASK ? 12 : 8);
    }
    return SUCCESS;
  }
  ADDQ() { return this.quick(true); }
  SUBQ() { return this.quick(false); }
  extended(isAdd) {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    let Ry = this.inst & 7, Rx = (this.inst >> 9) & 7, decrement = 1;
    const x = (this.SR & xbit) >> 4;
    const op = (d, s) => (isAdd ? s + d + x : d - s - x) | 0;
    if (this.inst & 0x0008) {
      Rx = this.a_reg(Rx); Ry = this.a_reg(Ry);
      if (size === WORD_MASK) decrement = 2;
      if (size === LONG_MASK) decrement = 4;
      this.A[Ry] -= decrement;
      this.source = this.req(this.A[Ry], size, this.source);
      this.A[Rx] -= decrement;
      const err = this.mem_req(this.A[Rx], size);
      if (err === BUS_ERROR) this.A[Rx] += decrement;
      else {
        if (!err) this.dest = this.mr;
        this.mem_put(op(this.dest, this.source), this.A[Rx] & ADDRMASK, size);
        this.result = this.req(this.A[Rx], size, this.result);
      }
    } else {
      this.source = this.D[Ry] & size;
      this.dest = this.D[Rx] & size;
      this.put({ k: REG_D, i: Rx }, op(this.dest, this.source), size);
      this.result = this.D[Rx] & size;
    }
    this.cc_update(GEN, GEN, CASE_1, isAdd ? CASE_1 : CASE_2, isAdd ? CASE_5 : CASE_6, this.source, this.dest, this.result, size, 0);
    if (size === LONG_MASK) this.inc_cyc(this.inst & 0x0008 ? 30 : 8);
    else this.inc_cyc(this.inst & 0x0008 ? 18 : 4);
    return SUCCESS;
  }
  ADDX() { return this.extended(true); }
  SUBX() { return this.extended(false); }

  // ---- CODE4.CPP -----------------------------------------------------------------------
  DIVS() {
    const error = this.eff_addr(WORD_MASK, DATA_ADDR, true);
    if (error) return error;
    const reg = (this.inst >> 9) & 7;
    this.source = this.from_2s_comp(this.EV1 & WORD_MASK, WORD_MASK);
    this.dest = this.from_2s_comp(this.D[reg], LONG_MASK);
    if (this.source === 0) return DIV_BY_ZERO;
    const q = Math.trunc(this.dest / this.source);
    if (q > 32767 || q < -32768) this.SR |= vbit;
    else {
      this.SR &= ~vbit;
      this.result = q & 0xffff;
      const remainder = (this.dest % this.source) & 0xffff;
      this.D[reg] = this.result | (remainder << 16);
      this.cc_update(N_A, GEN, GEN, N_A, ZER, this.source, this.dest, this.result, WORD_MASK, 0);
    }
    this.inc_cyc(divsCycles(this.dest, this.source));
    return SUCCESS;
  }
  DIVU() {
    const error = this.eff_addr(WORD_MASK, DATA_ADDR, true);
    if (error) return error;
    const reg = (this.inst >> 9) & 7;
    this.source = this.EV1 & WORD_MASK;
    this.dest = this.D[reg];
    if (this.source === 0) return DIV_BY_ZERO;
    const d = this.dest >>> 0, q = Math.floor(d / this.source);
    if (q > WORD_MASK) this.SR |= vbit;
    else {
      this.SR &= ~vbit;
      this.D[reg] = this.result = ((q & 0xffff) | ((d % this.source) << 16)) | 0;
      this.cc_update(N_A, GEN, GEN, N_A, ZER, this.source, this.dest, this.result, WORD_MASK, 0);
    }
    this.inc_cyc(divuCycles(this.dest >>> 0, this.source));
    return SUCCESS;
  }
  MULS() {
    const error = this.eff_addr(WORD_MASK, DATA_ADDR, true);
    if (error) return error;
    const reg = (this.inst >> 9) & 7;
    this.source = this.from_2s_comp(this.EV1 & WORD_MASK, WORD_MASK);
    this.dest = this.from_2s_comp(this.D[reg] & WORD_MASK, WORD_MASK);
    this.D[reg] = this.result = Math.imul(this.source, this.dest);
    this.cc_update(N_A, GEN, GEN, CASE_9, ZER, this.source, this.dest, this.result, LONG_MASK, 0);
    let s17 = this.source & 0xffff, n = 0, m = 0;
    for (let i = 0; i < 16; i++) { if ((s17 & 1) !== m) { n++; m = s17 & 1; } s17 >>= 1; }
    this.inc_cyc(38 + 2 * n);
    return SUCCESS;
  }
  MULU() {
    const error = this.eff_addr(WORD_MASK, DATA_ADDR, true);
    if (error) return error;
    const reg = (this.inst >> 9) & 7;
    this.source = this.EV1 & WORD_MASK;
    this.dest = this.D[reg] & WORD_MASK;
    this.D[reg] = this.result = Math.imul(this.source, this.dest);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.result, LONG_MASK, 0);
    let s17 = this.source & 0xffff, n = 0;
    for (let i = 0; i < 16; i++) { if (s17 & 1) n++; s17 >>= 1; }
    this.inc_cyc(38 + 2 * n);
    return SUCCESS;
  }
  unaryCycles(size) {
    if (this.inst & 0x0030) this.inc_cyc(size === LONG_MASK ? 12 : 8);
    else this.inc_cyc(size === LONG_MASK ? 6 : 4);
  }
  NEG() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.source = this.dest = this.EV1 & size;
    this.put(this.EA1, -this.dest | 0, size);
    this.result = this.value_of(this.EA1, size);
    this.cc_update(GEN, GEN, GEN, CASE_3, CASE_4, this.source, this.dest, this.result, size, 0);
    this.unaryCycles(size);
    return SUCCESS;
  }
  NEGX() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.dest = this.EV1 & size;
    this.put(this.EA1, (-this.dest - ((this.SR & xbit) >> 4)) | 0, size);
    this.result = this.value_of(this.EA1, size);
    this.cc_update(GEN, GEN, CASE_1, CASE_3, CASE_4, this.source, this.dest, this.result, size, 0);
    this.unaryCycles(size);
    return SUCCESS;
  }
  setResult(v, size) { this.vars.result = this.result; this.put({ k: VAR, n: 'result' }, v, size); this.result = this.vars.result; }
  CMP() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, ALL_ADDR, true);
    if (error) return error;
    const reg = (this.inst >> 9) & 7;
    this.source = this.EV1 & size;
    this.dest = this.D[reg] & size;
    this.setResult(this.dest - this.source, size);
    this.cc_update(N_A, GEN, GEN, CASE_2, CASE_6, this.source, this.dest, this.result, size, 0);
    this.inc_cyc(size === LONG_MASK ? 6 : 4);
    return SUCCESS;
  }
  CMPA() {
    const size = this.inst & 0x0100 ? LONG_MASK : WORD_MASK;
    const error = this.eff_addr(size, ALL_ADDR, true);
    if (error) return error;
    const reg = this.a_reg((this.inst >> 9) & 7);
    if (size === WORD_MASK) this.EV1 = this.sign_extend(this.EV1, WORD_MASK);
    this.source = this.EV1;
    this.dest = this.A[reg];
    this.setResult(this.dest - this.source, LONG_MASK);
    this.cc_update(N_A, GEN, GEN, CASE_2, CASE_6, this.source, this.dest, this.result, LONG_MASK, 0);
    this.inc_cyc(6);
    return SUCCESS;
  }
  CMPI() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    this.source = this.fetch(size, this.source);
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.dest = this.EV1 & size;
    this.setResult(this.dest - this.source, size);
    this.cc_update(N_A, GEN, GEN, CASE_2, CASE_6, this.source, this.dest, this.result, size, 0);
    if (this.inst & 0x0038) this.inc_cyc(size === LONG_MASK ? 12 : 8);
    else this.inc_cyc(size === LONG_MASK ? 14 : 8);
    return SUCCESS;
  }
  CMPM() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const Ry = this.a_reg(this.inst & 7), Rx = this.a_reg((this.inst >> 9) & 7);
    const increment = size === WORD_MASK ? 2 : size === LONG_MASK ? 4 : 1;
    this.source = this.req(this.A[Ry], size, this.source);
    this.A[Ry] += increment;
    const err = this.mem_req(this.A[Rx], size);
    if (err !== BUS_ERROR) {
      if (!err) this.dest = this.mr;
      this.A[Rx] += increment;
      this.setResult(this.dest - this.source, size);
    }
    this.cc_update(N_A, GEN, GEN, CASE_2, CASE_6, this.source, this.dest, this.result, size, 0);
    this.inc_cyc(size === LONG_MASK ? 20 : 12);
    return SUCCESS;
  }
  TST() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.dest = this.value_of(this.EA1, size);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.dest, size, 0);
    this.inc_cyc(4);
    return SUCCESS;
  }
  CLR() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.source = this.dest = this.EV1 & size;
    this.put(this.EA1, 0, size);
    this.result = this.value_of(this.EA1, size);
    this.cc_update(N_A, ZER, GEN, ZER, ZER, this.source, this.dest, this.result, size, 0);
    this.unaryCycles(size);
    return SUCCESS;
  }
  EXT() {
    const reg = this.inst & 7, D = this.D;
    const size = this.inst & 0x0040 ? LONG_MASK : WORD_MASK;
    this.source = this.dest = D[reg] & size;
    if (size === WORD_MASK) D[reg] = (D[reg] & ~WORD_MASK) | (D[reg] & BYTE_MASK) | (0xff00 * ((D[reg] >> 7) & 1));
    else D[reg] = (D[reg] & WORD_MASK) | (((D[reg] >> 15) & 1) ? 0xffff0000 : 0);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, D[reg], size, 0);
    this.inc_cyc(4);
    return SUCCESS;
  }

  // ---- CODE5.CPP: BCD --------------------------------------------------------------------
  bcdOperands() {
    let Rx = (this.inst >> 9) & 7, Ry = this.inst & 7;
    if (this.inst & 0x0008) {
      Rx = this.a_reg(Rx); Ry = this.a_reg(Ry);
      this.A[Ry]--;
      this.source = this.req(this.A[Ry], BYTE_MASK, this.source);
      this.A[Rx]--;
      const err = this.mem_req(this.A[Rx], BYTE_MASK);
      if (err === BUS_ERROR) this.A[Rx]++;
      else if (!err) this.dest = this.mr;
    }
    return { Rx, Ry };
  }
  bcdStore(Rx, carry) {
    if (this.inst & 0x0008) this.mem_put(this.result, this.A[Rx] & ADDRMASK, BYTE_MASK);
    else this.put({ k: REG_D, i: Rx }, this.result, BYTE_MASK);
    if (carry) this.SR |= cbit; else this.SR &= ~cbit;
    this.cc_update(GEN, UND, CASE_1, UND, N_A, this.source, this.dest, this.result, BYTE_MASK, 0);
    this.inc_cyc(this.inst & 0x0008 ? 18 : 6);
    return SUCCESS;
  }
  ABCD() {
    const { Rx, Ry } = this.bcdOperands();
    if (!(this.inst & 0x0008)) { this.source = this.D[Ry] & BYTE_MASK; this.dest = this.D[Rx] & BYTE_MASK; }
    let carry;
    this.result = ((this.SR & xbit) >> 4) + (this.source & 0xf) + (this.dest & 0xf);
    if (this.result > 9) { this.result -= 10; carry = 1; } else carry = 0;
    let t = ((this.source >> 4) & 0xf) + ((this.dest >> 4) & 0xf) + carry;
    if (t > 9) { t -= 10; carry = 1; } else carry = 0;
    this.result = this.result + (t << 4);
    return this.bcdStore(Rx, carry);
  }
  SBCD() {
    const { Rx, Ry } = this.bcdOperands();
    if (!(this.inst & 0x0008)) { this.source = this.D[Ry]; this.dest = this.D[Rx]; }
    let borrow;
    this.result = (this.dest & 0xf) - (this.source & 0xf) - ((this.SR & xbit) >> 4);
    if (this.result < 0) { this.result += 10; borrow = 1; } else borrow = 0;
    let t = ((this.dest >> 4) & 0xf) - ((this.source >> 4) & 0xf) - borrow;
    if (t < 0) { t += 10; borrow = 1; } else borrow = 0;
    this.result = this.result + (t << 4);
    return this.bcdStore(Rx, borrow);
  }
  NBCD() {
    const error = this.eff_addr(BYTE_MASK, DATA_ALT_ADDR, true);
    if (error) return error;
    this.dest = this.EV1 & BYTE_MASK;
    let borrow;
    this.result = 10 - (this.dest & 0xf) - ((this.SR & xbit) >> 4);
    if (this.result < 10) borrow = 1; else { borrow = 0; this.result = 0; }
    let t = 10 - ((this.dest >> 4) & 0xf) - borrow;
    if (t < 10) borrow = 1; else { borrow = 0; t = 0; }
    this.result = this.result + (t << 4);
    if (borrow) this.SR |= cbit; else this.SR &= ~cbit;
    this.put(this.EA1, this.result, BYTE_MASK);
    this.cc_update(GEN, UND, CASE_1, UND, N_A, this.source, this.dest, this.result, BYTE_MASK, 0);
    this.inc_cyc(this.inst & 0x0030 ? 8 : 6);
    return SUCCESS;
  }

  // ---- CODE6.CPP: logic -------------------------------------------------------------------
  logic(op) {
    const inst = this.inst;
    const mask = inst & 0x0100 ? MEM_ALT_ADDR : DATA_ADDR;
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, mask, true);
    if (error) return error;
    const reg = (inst >> 9) & 7;
    if (inst & 0x0100) {
      this.source = this.D[reg] & size; this.dest = this.EV1 & size;
      this.put(this.EA1, op(this.dest, this.source), size);
      this.result = this.value_of(this.EA1, size);
    } else {
      this.source = this.EV1 & size; this.dest = this.D[reg] & size;
      this.put({ k: REG_D, i: reg }, op(this.dest, this.source), size);
      this.result = this.D[reg] & size;
    }
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.result, size, 0);
    this.arithCycles(size, inst & 0x0100);
    return SUCCESS;
  }
  AND() { return this.logic((a, b) => a & b); }
  OR() { return this.logic((a, b) => a | b); }
  immLogic(op) {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    this.source = this.fetch(size, this.source);
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.dest = this.EV1 & size;
    this.put(this.EA1, op(this.source, this.dest), size);
    this.result = this.value_of(this.EA1, size);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.result, size, 0);
    if (this.inst & 0x0038) this.inc_cyc(size === LONG_MASK ? 20 : 12);
    else this.inc_cyc(size === LONG_MASK ? 16 : 8);
    return SUCCESS;
  }
  ANDI() { return this.immLogic((a, b) => a & b); }
  ORI() { return this.immLogic((a, b) => a | b); }
  EORI() { return this.immLogic((a, b) => a ^ b); }
  srImm(op, privileged) {
    if (privileged && !(this.SR & sbit)) return NO_PRIVILEGE;
    const temp = this.fetch(WORD_MASK);
    this.SR = op(this.SR, temp) & 0xffff;
    this.inc_cyc(20);
    return SUCCESS;
  }
  ANDI_TO_CCR() { return this.srImm((sr, t) => sr & (t | 0xff00), false); }
  ANDI_TO_SR() { return this.srImm((sr, t) => sr & t, true); }
  ORI_TO_CCR() { return this.srImm((sr, t) => sr | t, false); }
  ORI_TO_SR() { return this.srImm((sr, t) => sr | t, true); }
  EORI_TO_CCR() { return this.srImm((sr, t) => sr ^ t, false); }
  EORI_TO_SR() { return this.srImm((sr, t) => sr ^ t, true); }
  EOR() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    const reg = (this.inst >> 9) & 7;
    this.source = this.D[reg] & size;
    this.dest = this.EV1 & size;
    this.put(this.EA1, this.EV1 ^ this.D[reg], size);
    this.result = this.value_of(this.EA1, size);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.result, size, 0);
    if (this.inst & 0x0038) this.inc_cyc(size === LONG_MASK ? 12 : 8);
    else this.inc_cyc(size === LONG_MASK ? 8 : 4);
    return SUCCESS;
  }
  NOT() {
    const size = this.decode_size();
    if (!size) return BAD_INST;
    const error = this.eff_addr(size, DATA_ALT_ADDR, true);
    if (error) return error;
    this.source = this.dest = this.EV1 & size;
    this.put(this.EA1, ~this.dest, size);
    this.result = this.value_of(this.EA1, size);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.result, size, 0);
    this.unaryCycles(size);
    return SUCCESS;
  }

  // ---- CODE7.CPP: shifts and bits ------------------------------------------------------------
  SHIFT_ROT() {
    let size, shift_count, type;
    const inst = this.inst;
    if ((inst & 0xc0) === 0xc0) {
      const error = this.eff_addr(WORD_MASK, MEM_ALT_ADDR, true);
      if (error) return error;
      size = WORD_MASK; shift_count = 1;
      this.source = this.dest = this.EV1 & size;
      type = (inst & 0x600) >> 9;
      this.inc_cyc(8);
    } else {
      size = this.decode_size();
      if (!size) return BAD_INST;
      if (inst & 0x20) shift_count = ((this.D[(inst >> 9) & 7] & size) >>> 0) % 64;
      else { shift_count = (inst >> 9) & 7; if (shift_count === 0) shift_count = 8; }
      const reg = inst & 7;
      this.source = this.dest = this.D[reg] & size;
      type = (inst & 0x18) >> 3;
      this.EA1 = { k: REG_D, i: reg };
      this.EV1 = this.value_of(this.EA1, size);
      this.inc_cyc(size === LONG_MASK ? 8 + 2 * shift_count : 6 + 2 * shift_count);
    }
    const direction = inst & 0x100;
    const shift_size = size === LONG_MASK ? 31 : size === WORD_MASK ? 15 : 7;
    const EA = this.EA1, s = this.source, d = this.dest;
    const set = v => { this.put(EA, v, size); this.EV1 = this.value_of(EA, size); };
    if (shift_count === 0) {
      this.cc_update(N_A, GEN, GEN, ZER, type === 2 ? CASE_1 : ZER, s, d, this.EV1, size, shift_count);
      return SUCCESS;
    }
    switch (type) {
      case 0:
        if (direction) {
          set(shift_count >= 32 ? 0 : (this.EV1 & size) << shift_count);
          this.cc_update(GEN, GEN, GEN, CASE_4, CASE_9, s, d, this.EV1, size, shift_count);
        } else {
          const temp_bit = (this.EV1 >> shift_size) & 1;
          for (let c = 1; c <= shift_count; c++) {
            set(((this.EV1 & size) >>> 0) >> 1);
            set(temp_bit ? this.EV1 | (1 << shift_size) : this.EV1 & ~(1 << shift_size));
          }
          this.cc_update(GEN, GEN, GEN, ZER, CASE_7, s, d, this.EV1, size, shift_count);
        }
        break;
      case 1:
        if (direction) {
          set(shift_count >= 32 ? 0 : this.EV1 << shift_count);
          this.cc_update(GEN, GEN, GEN, ZER, CASE_9, s, d, this.EV1, size, shift_count);
        } else {
          set(shift_count >= 32 ? 0 : ((this.EV1 & size) >>> shift_count) | 0);
          this.cc_update(GEN, GEN, GEN, ZER, CASE_8, s, d, this.EV1, size, shift_count);
        }
        break;
      case 2: {
        if (shift_size === 7) { if (shift_count >= 36) shift_count -= 36; if (shift_count >= 18) shift_count -= 18; if (shift_count >= 9) shift_count -= 9; }
        else if (shift_size === 15) { if (shift_count >= 34) shift_count -= 34; if (shift_count >= 17) shift_count -= 17; }
        else if (shift_count >= 33) shift_count -= 33;
        let xflag = (this.SR & xbit) >> 4, ev = this.EV1;
        if (direction) {
          for (let c = 1; c <= shift_count; c++) { const carry = (ev >> shift_size) & 1; ev = (ev << 1) | (xflag ? 1 : 0); xflag = carry; }
        } else {
          const cmask = 1 << shift_size;
          for (let c = 1; c <= shift_count; c++) { const carry = ev & 1; ev = ev >>> 1; if (xflag) ev |= cmask; xflag = carry; }
        }
        set(ev & size);
        if (xflag) this.SR |= xbit; else this.SR &= ~xbit;
        this.cc_update(N_A, GEN, GEN, ZER, CASE_1, s, d, this.EV1, size, shift_count);
        break;
      }
      case 3:
        if (direction) {
          for (let c = 1; c <= shift_count; c++) {
            const temp_bit = (this.EV1 >> shift_size) & 1;
            set((this.EV1 & size) << 1);
            set(temp_bit ? this.EV1 | 1 : this.EV1 & ~1);
          }
          this.cc_update(N_A, GEN, GEN, ZER, CASE_3, s, d, this.EV1, size, shift_count);
        } else {
          for (let c = 1; c <= shift_count; c++) {
            const temp_bit = this.EV1 & 1;
            set(((this.EV1 & size) >>> 0) >> 1);
            set(temp_bit ? this.EV1 | (1 << shift_size) : this.EV1 & ~(1 << shift_size));
          }
          this.cc_update(N_A, GEN, GEN, ZER, CASE_2, s, d, this.EV1, size, shift_count);
        }
        break;
    }
    return SUCCESS;
  }
  SWAP() {
    const reg = this.inst & 7, v = this.D[reg];
    this.D[reg] = ((v & WORD_MASK) << 16) | ((v >>> 16) & 0xffff);
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.D[reg], LONG_MASK, 0);
    this.inc_cyc(4);
    return SUCCESS;
  }
  BIT_OP() {
    const inst = this.inst;
    let bit_no;
    if (inst & 0x100) bit_no = this.D[(inst >> 9) & 7] >>> 0;
    else bit_no = this.fetch(WORD_MASK) & 0xff;
    const mem_reg = inst & 0x38;
    let size;
    if (mem_reg) { bit_no %= 8; size = BYTE_MASK; } else { bit_no %= 32; size = LONG_MASK; }
    const error = this.eff_addr(size, DATA_ADDR, true);
    if (error) return error;
    if ((this.EV1 >> bit_no) & 1) this.SR &= ~zbit; else this.SR |= zbit;
    const bit = 1 << bit_no;
    switch ((inst >> 6) & 3) {
      case 0: this.inc_cyc(mem_reg ? 4 : 6); break;
      case 1:
        if ((this.EV1 >> bit_no) & 1) this.put(this.EA1, this.deref(this.EA1) & ~bit, size);
        else this.put(this.EA1, this.deref(this.EA1) | bit, size);
        this.inc_cyc(8); break;
      case 2: this.put(this.EA1, this.deref(this.EA1) & ~bit, size); this.inc_cyc(mem_reg ? 8 : 10); break;
      case 3: this.put(this.EA1, this.deref(this.EA1) | bit, size); this.inc_cyc(8); break;
    }
    if (mem_reg) this.inc_cyc(4);
    return SUCCESS;
  }
  TAS() {
    const error = this.eff_addr(BYTE_MASK, DATA_ALT_ADDR, true);
    if (error) return error;
    this.cc_update(N_A, GEN, GEN, ZER, ZER, this.source, this.dest, this.deref(this.EA1), BYTE_MASK, 0);
    this.put(this.EA1, this.EV1 | 0x80, BYTE_MASK);
    this.inc_cyc(this.inst & 0x30 ? 10 : 4);
    return SUCCESS;
  }
  BIT_FIELD() {
    if (!this.bitfield) return BAD_INST;
    const inst = this.inst, D = this.D;
    const extra = this.fetch(WORD_MASK);
    let offset = extra & 0x800 ? D[(extra >> 6) & 7] >>> 0 : (extra >> 6) & 0x1f;
    const width = extra & 0x20 ? ((D[extra & 7] - 1) & 0x1f) + 1 : ((extra - 1) & 0x1f) + 1;
    let tmp, cycles, destAddr = 0, bf0 = 0, bf1 = 0, bf4 = 0;
    if ((inst & 0x38) === 0) { tmp = (D[inst & 7] << (offset & 0x1f)) >>> 0; cycles = 7; }
    else {
      const error = this.eff_addr(BYTE_MASK, CONTROL_ADDR, true);
      if (error) return error;
      destAddr = this.addrOf(this.EA1);
      destAddr = (destAddr + ((offset >>> 3) | (offset & 0x80000000 ? ~0x1fffffff : 0))) | 0;
      const b = [];
      for (let i = 0; i < 5; i++) { const e = this.mem_req(destAddr + i, BYTE_MASK); if (e) return e; b.push(this.mr); }
      bf1 = b[1]; bf4 = b[4];
      bf0 = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) | 0;
      tmp = ((bf0 << (offset & 7)) | (bf4 >> (8 - (offset & 7)))) >>> 0;
      cycles = ((offset & 7) + width) > 32 ? 16 : 12;
    }
    tmp = width === 32 ? tmp : tmp >>> (32 - width);
    const x_bit = this.SR & xbit;
    let n_bit = tmp & (1 << (width - 1)) ? 1 : 0, z_bit = tmp === 0 ? 1 : 0;
    const pick = (a, b, c) => (cycles === 7 ? a : cycles === 12 ? b : c);
    const dreg = (extra >> 12) & 7;
    switch ((inst >> 8) & 7) {
      case 0: break;
      case 1: D[dreg] = tmp; cycles = pick(8, 13, 18); break;
      case 2: tmp = ~tmp >>> 0; cycles = pick(12, 16, 24); break;
      case 3: if (n_bit) tmp = (tmp | (width === 32 ? 0 : (-1 << width))) >>> 0; D[dreg] = tmp; cycles = pick(8, 13, 18); break;
      case 4: tmp = 0; cycles = pick(12, 16, 24); break;
      case 5: {
        let m = (1 << (width - 1)) >>> 0;
        while (m) { if (tmp & m) break; m >>>= 1; offset++; }
        D[dreg] = offset; cycles = pick(18, 24, 32); break;
      }
      case 6: tmp = 0xffffffff; cycles = pick(12, 16, 24); break;
      case 7: tmp = D[dreg] >>> 0; n_bit = tmp & (1 << (width - 1)) ? 1 : 0; z_bit = tmp === 0 ? 1 : 0; cycles = pick(10, 15, 21); break;
    }
    this.inc_cyc(cycles);
    let sr = this.SR & 0xffe0;
    if (x_bit) sr |= xbit; if (n_bit) sr |= nbit; if (z_bit) sr |= zbit;
    this.SR = sr;
    switch ((inst >> 8) & 7) {
      case 2: case 4: case 6: case 7: {
        tmp = width === 32 ? tmp : (tmp << (32 - width)) >>> 0;
        if ((inst & 0x38) === 0) {
          const o = offset & 0x1f, r = D[inst & 7] >>> 0;
          D[inst & 7] = ((r & (o === 0 ? 0 : (0xffffffff << (32 - o)))) | (tmp >>> o) | ((o + width) >= 32 ? 0 : (r & (0xffffffff >>> (o + width))))) | 0;
        } else {
          const o = offset & 7;
          bf0 = ((bf0 & (0xff000000 << (8 - o))) | (tmp >>> o) | ((o + width) >= 32 ? 0 : (bf0 & (0xffffffff >>> (o + width))))) | 0;
          this.mem_put(bf0 >> 24, destAddr, BYTE_MASK);
          this.mem_put(bf0 >> 16, destAddr + 1, BYTE_MASK);
          this.mem_put(bf0 >> 8, destAddr + 2, BYTE_MASK);
          this.mem_put(bf0, destAddr + 3, BYTE_MASK);
          if ((o + width) > 32) {
            bf4 = (bf4 & (0xff >> (width - 32 + o))) | (tmp << (8 - o));
            this.mem_put(bf1, destAddr + 4, BYTE_MASK);   // Sim68K writes bf1 here
          }
        }
      }
    }
    return SUCCESS;
  }

  // ---- CODE8.CPP: branches ----------------------------------------------------------------
  branchDisp() {
    let displacement = this.inst & 0xff;
    if (displacement === 0) displacement = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK);
    else displacement = this.from_2s_comp(displacement, BYTE_MASK);
    return displacement;
  }
  BCC() {
    const displacement = this.branchDisp();
    if (this.check_condition((this.inst >> 8) & 0x0f)) { this.PC = (this.OLD_PC + displacement + 2) | 0; this.inc_cyc(10); }
    else this.inc_cyc(this.inst & 0xff ? 8 : 12);
    return SUCCESS;
  }
  DBCC() {
    const displacement = this.from_2s_comp(this.fetch(WORD_MASK), WORD_MASK);
    const reg = this.inst & 7, D = this.D;
    if (this.check_condition((this.inst >> 8) & 0x0f)) this.inc_cyc(12);
    else {
      D[reg] = (D[reg] & ~WORD_MASK) | ((D[reg] - 1) & 0xffff);
      if ((D[reg] & 0xffff) === 0xffff) this.inc_cyc(14);
      else { this.inc_cyc(10); this.PC = (this.OLD_PC + displacement + 2) | 0; }
    }
    return SUCCESS;
  }
  SCC() {
    const error = this.eff_addr(BYTE_MASK, DATA_ALT_ADDR, true);
    if (error) return error;
    const condition = (this.inst >> 8) & 0x0f;
    this.put(this.EA1, this.check_condition(condition) ? BYTE_MASK : 0, BYTE_MASK);
    if ((this.inst & 0x0030) === 0) this.inc_cyc(this.check_condition(condition) ? 6 : 4);
    else this.inc_cyc(8);
    return SUCCESS;
  }
  BRA() {
    const displacement = this.branchDisp();
    this.PC = (this.OLD_PC + displacement + 2) | 0;
    this.inc_cyc(10);
    return SUCCESS;
  }
  BSR() {
    const displacement = this.branchDisp();
    const sp = this.a_reg(7);
    this.A[sp] -= 4;
    this.mem_put(this.PC, this.A[sp] & ADDRMASK, LONG_MASK);
    this.PC = (this.OLD_PC + displacement + 2) | 0;
    this.hooks.call?.(this.PC >>> 0);
    this.inc_cyc(18);
    return SUCCESS;
  }
  JMP() {
    const error = this.eff_addr(WORD_MASK, CONTROL_ADDR, false);
    if (error) return error;
    this.PC = this.addrOf(this.EA1);
    this.inc_cyc({ 2: 8, 5: 10, 6: 14, 7: 10, 8: 12, 9: 10, 10: 14 }[this.eff_addr_code(this.inst, 0)] ?? 0);
    return SUCCESS;
  }
  JSR() {
    const error = this.eff_addr(WORD_MASK, CONTROL_ADDR, false);
    if (error) return error;
    const sp = this.a_reg(7);
    this.A[sp] -= 4;
    this.mem_put(this.PC, this.A[sp] & ADDRMASK, LONG_MASK);
    this.PC = this.addrOf(this.EA1);
    this.hooks.call?.(this.PC >>> 0);
    this.inc_cyc({ 2: 16, 5: 18, 6: 22, 7: 18, 8: 20, 9: 18, 10: 22 }[this.eff_addr_code(this.inst, 0)] ?? 0);
    return SUCCESS;
  }
  RTE() {
    if (!(this.SR & sbit)) return NO_PRIVILEGE;
    const temp = this.popA(8, WORD_MASK, this.SR);
    this.SR = temp & WORD_MASK;
    this.PC = this.popA(8, LONG_MASK, this.PC);
    this.inc_cyc(20);
    return SUCCESS;
  }
  RTR() {
    const sp = this.a_reg(7);
    const temp = this.popA(sp, BYTE_MASK, 0);
    this.SR = (this.SR & 0xff00) | (temp & 0xff);
    this.PC = this.popA(sp, LONG_MASK, this.PC);
    this.hooks.ret?.();
    this.inc_cyc(20);
    return SUCCESS;
  }
  RTS() {
    this.PC = this.popA(this.a_reg(7), LONG_MASK, this.PC);
    this.hooks.ret?.();
    this.inc_cyc(16);
    return SUCCESS;
  }
  NOP() { this.inc_cyc(4); return SUCCESS; }

  // ---- CODE9.CPP ----------------------------------------------------------------------------
  CHK() {
    const reg = (this.inst >> 9) & 7;
    const error = this.eff_addr(WORD_MASK, DATA_ADDR, true);
    if (error) return error;
    this.source = this.from_2s_comp(this.EV1, WORD_MASK);
    this.dest = this.D[reg] & WORD_MASK;
    this.cc_update(N_A, GEN, UND, UND, UND, this.source, this.D[reg], this.D[reg], WORD_MASK, 0);
    if (this.dest < 0 || this.dest > this.source) return CHK_EXCEPTION;
    this.inc_cyc(10);
    return SUCCESS;
  }
  ILLEGAL() { return BAD_INST; }
  RESET() { if (!(this.SR & sbit)) return NO_PRIVILEGE; this.inc_cyc(132); return SUCCESS; }
  STOP() {
    this.inc_cyc(4);
    const temp = this.fetch(WORD_MASK);
    if (!(this.SR & sbit)) return NO_PRIVILEGE;
    const tr_on = !!(this.SR & tbit);
    this.SR = temp & WORD_MASK;
    if (tr_on) this.SR |= tbit;
    if (!(this.SR & sbit)) return NO_PRIVILEGE;
    if (tr_on) return TRACE_EXCEPTION;
    return STOP_TRAP;
  }
  TRAP() {
    if ((this.inst & 0x0f) === 15 && this.hooks.trap15) return this.hooks.trap15();
    return TRAP_TRAP;
  }
  TRAPV() { if (this.SR & vbit) return TRAPV_TRAP; this.inc_cyc(4); return SUCCESS; }
  LINE1010() { return LINE_1010; }
  LINE1111() {
    const temp = this.req(this.PC, WORD_MASK, 0);
    if (this.inst === 0xFFFF && temp === 0xFFFF && this.simhalt_on) {
      this.PC = (this.PC + 2) | 0;
      this.halt = true;
      this.simhalted = true;
      return SUCCESS;
    }
    return LINE_1111;
  }
}

function divuCycles(dividend, divisor) {
  if ((divisor & 0xffff) === 0) return 0;
  if ((dividend >>> 16) >= divisor) return 10;
  let mcycles = 38;
  const hdivisor = (divisor << 16) >>> 0;
  for (let i = 0; i < 15; i++) {
    const temp = dividend | 0;
    dividend = (dividend << 1) >>> 0;
    if (temp < 0) dividend = (dividend - hdivisor) >>> 0;
    else {
      mcycles += 2;
      if (dividend >= hdivisor) { dividend = (dividend - hdivisor) >>> 0; mcycles--; }
    }
  }
  return mcycles * 2;
}
function divsCycles(dividend, divisor) {
  divisor = (divisor << 16) >> 16;
  if (divisor === 0) return 0;
  let mcycles = 6;
  if (dividend < 0) mcycles++;
  const absD = Math.abs(dividend) >>> 0, absS = Math.abs(divisor);
  if ((absD >>> 16) >= absS) return (mcycles + 2) * 2;
  let aquot = Math.floor(absD / absS);
  mcycles += 55;
  if (divisor >= 0) { if (dividend >= 0) mcycles--; else mcycles++; }
  for (let i = 0; i < 15; i++) { if (((aquot << 16) >> 16) >= 0) mcycles++; aquot = (aquot << 1) & 0xffffffff; }
  return mcycles * 2;
}
