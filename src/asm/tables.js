// Instruction table and constants of the EASy68K assembler, ported from
// Edit68K v5.16.1 (ASM.H, INSTTABL.CPP). EASy68K is free software under the
// GNU General Public License; this port is distributed under the same terms.

// Status values: a 12 bit code with the severity in the upper 4 bits.
export const OK = 0x00;
export const SEVERE = 0x400, SYNTAX = 0x401, INV_OPCODE = 0x402, INV_ADDR_MODE = 0x403,
  LABEL_REQUIRED = 0x404, NO_ENDM = 0x405, TOO_MANY_ARGS = 0x406, INVALID_ARG = 0x407,
  COMMA_EXPECTED = 0x408, PHASE_ERROR = 0x409, FILE_ERROR = 0x40A, MACRO_NEST = 0x40B,
  NO_IF = 0x40C, NO_WHILE = 0x40D, NO_REPEAT = 0x40E, NO_FOR = 0x40F, ENDI_EXPECTED = 0x410,
  ENDW_EXPECTED = 0x411, ENDF_EXPECTED = 0x412, REPEAT_EXPECTED = 0x413, LABEL_ERROR = 0x414,
  NO_DBLOOP = 0x415, DBLOOP_EXPECTED = 0x416, BAD_BITFIELD = 0x417, ILLEGAL_SYMBOL = 0x418;
export const EXCEPTION = 0x999;
export const ERRORN = 0x300, UNDEFINED = 0x301, DIV_BY_ZERO = 0x302, MULTIPLE_DEFS = 0x303,
  REG_MULT_DEFS = 0x304, REG_LIST_UNDEF = 0x305, INV_FORWARD_REF = 0x306, INV_LENGTH = 0x307;
export const MINOR = 0x200, INV_SIZE_CODE = 0x201, INV_QUICK_CONST = 0x202,
  INV_MOVE_QUICK_CONST = 0x203, INV_VECTOR_NUM = 0x204, INV_BRANCH_DISP = 0x205, INV_DISP = 0x206,
  INV_ABS_ADDRESS = 0x207, INV_8_BIT_DATA = 0x208, INV_16_BIT_DATA = 0x209, NOT_REG_LIST = 0x20A,
  REG_LIST_SPEC = 0x20B, INV_SHIFT_COUNT = 0x20C, INV_OPERATOR = 0x20D, FAIL_ERROR = 0x20E;
export const WARNING = 0x100, ASCII_TOO_BIG = 0x101, NUMBER_TOO_BIG = 0x102, INCOMPLETE = 0x103,
  FORCING_SHORT = 0x104, ODD_ADDRESS = 0x105, END_MISSING = 0x106, ADDRESS_MISSING = 0x107,
  THEN_EXPECTED = 0x108, DO_EXPECTED = 0x109, FORWARD_REF = 0x10A, LABEL_TOO_LONG = 0x10B;
export const SEVERITY = 0xF00;

export const SIGCHARS = 33, MAX_ARGS = 36, ARG_SIZE = 256;

// Symbol flags
export const BACKREF = 0x01, REDEFINABLE = 0x02, REG_LIST_SYM = 0x04, MACRO_SYM = 0x08, DS_SYM = 0x10;

// Addressing mode bit masks
export const DnDirect = 0x00001, AnDirect = 0x00002, AnInd = 0x00004, AnIndPost = 0x00008,
  AnIndPre = 0x00010, AnIndDisp = 0x00020, AnIndIndex = 0x00040, AbsShort = 0x00080,
  AbsLong = 0x00100, PCDisp = 0x00200, PCIndex = 0x00400, IMMEDIATE = 0x00800,
  SRDirect = 0x01000, CCRDirect = 0x02000, USPDirect = 0x04000, SFCDirect = 0x08000,
  DFCDirect = 0x10000, VBRDirect = 0x20000;

export const BYTE_SIZE = 1, WORD_SIZE = 2, LONG_SIZE = 4, SHORT_SIZE = 8;
export const MEM_SIZE = 0x00FFFFFF;
export const MACRO_NEST_LIMIT = 256;
export const NEW_PAGE_MARKER = '<------------------------------ PAGE ------------------------------>';

const Data = DnDirect | AnInd | AnIndPost | AnIndPre | AnIndDisp | AnIndIndex | AbsShort | AbsLong | PCDisp | PCIndex | IMMEDIATE;
const Memory = AnInd | AnIndPost | AnIndPre | AnIndDisp | AnIndIndex | AbsShort | AbsLong | PCDisp | PCIndex | IMMEDIATE;
const Control = AnInd | AnIndDisp | AnIndIndex | AbsShort | AbsLong | PCDisp | PCIndex;
const ControlAlt = AnInd | AnIndDisp | AnIndIndex | AbsShort | AbsLong;
const Alter = DnDirect | AnInd | AnIndPost | AnIndPre | AnIndDisp | AnIndIndex | AbsShort | AbsLong;
const All = Data | AnDirect;
const DataAlt = Data & Alter;
const MemAlt = Memory & Alter;
const Absolute = AbsLong | AbsShort;
const GenReg = DnDirect | AnDirect;
const DnControl = DnDirect | Control;
const DnControlAlt = DnDirect | ControlAlt;
const BW = BYTE_SIZE | WORD_SIZE, WL = WORD_SIZE | LONG_SIZE, BWL = BYTE_SIZE | WORD_SIZE | LONG_SIZE;
const BR = SHORT_SIZE | LONG_SIZE | BYTE_SIZE | WORD_SIZE;
void BW;

const f = (source, dest, sizes, exec, bytemask, wordmask, longmask) => ({ source, dest, sizes, exec, bytemask, wordmask, longmask });
const branch = code => [f(Absolute, 0, BR, 'branch', code, code, code)];
const dbcc = code => [f(DnDirect, Absolute, WORD_SIZE, 'dbcc', 0, code, 0)];
const scc = code => [f(DataAlt, 0, BYTE_SIZE, 'scc', code, code, 0)];
const bitField = (source, dest, code) => [f(source, dest, SHORT_SIZE | BWL, 'bitField', code, code, code)];
const shift = (memory, reg, imm) => [
  f(MemAlt, 0, WORD_SIZE, 'oneOp', 0, memory, 0),
  f(DnDirect, DnDirect, BWL, 'shiftReg', reg, reg + 0x40, reg + 0x80),
  f(IMMEDIATE, DnDirect, BWL, 'shiftReg', imm, imm + 0x40, imm + 0x80),
];
const bitOp = (reg, imm, memModes = MemAlt) => [
  f(DnDirect, memModes, BYTE_SIZE, 'arithAddr', reg, reg, 0),
  f(DnDirect, DnDirect, LONG_SIZE, 'arithAddr', 0, reg, reg),
  f(IMMEDIATE, memModes, BYTE_SIZE, 'staticBit', imm, imm, 0),
  f(IMMEDIATE, DnDirect, LONG_SIZE, 'staticBit', 0, imm, imm),
];

const fl = {
  abcd: [f(DnDirect, DnDirect, BYTE_SIZE, 'twoReg', 0xC100, 0xC100, 0), f(AnIndPre, AnIndPre, BYTE_SIZE, 'twoReg', 0xC108, 0xC108, 0)],
  add: [
    f(All, AnDirect, WL, 'arithReg', 0, 0xD0C0, 0xD1C0),
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0600, 0x0640, 0x0680),
    f(IMMEDIATE, AnDirect, WL, 'quickMath', 0, 0x5040, 0x5080),
    f(Data, DnDirect, BWL, 'arithReg', 0xD000, 0xD040, 0xD080),
    f(AnDirect, DnDirect, WL, 'arithReg', 0xD000, 0xD040, 0xD080),
    f(DnDirect, MemAlt, BWL, 'arithAddr', 0xD100, 0xD140, 0xD180),
  ],
  adda: [f(All, AnDirect, WL, 'arithReg', 0, 0xD0C0, 0xD1C0)],
  addi: [f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0600, 0x0640, 0x0680)],
  addq: [f(IMMEDIATE, DataAlt, BWL, 'quickMath', 0x5000, 0x5040, 0x5080), f(IMMEDIATE, AnDirect, WL, 'quickMath', 0, 0x5040, 0x5080)],
  addx: [f(DnDirect, DnDirect, BWL, 'twoReg', 0xD100, 0xD140, 0xD180), f(AnIndPre, AnIndPre, BWL, 'twoReg', 0xD108, 0xD148, 0xD188)],
  and: [
    f(Data, DnDirect, BWL, 'arithReg', 0xC000, 0xC040, 0xC080),
    f(DnDirect, MemAlt, BWL, 'arithAddr', 0xC100, 0xC140, 0xC180),
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0200, 0x0240, 0x0280),
    f(IMMEDIATE, CCRDirect, BYTE_SIZE, 'immedToCCR', 0x023C, 0x023C, 0),
    f(IMMEDIATE, SRDirect, WORD_SIZE, 'immedWord', 0, 0x027C, 0),
  ],
  andi: [
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0200, 0x0240, 0x0280),
    f(IMMEDIATE, CCRDirect, BYTE_SIZE, 'immedToCCR', 0x023C, 0x023C, 0),
    f(IMMEDIATE, SRDirect, WORD_SIZE, 'immedWord', 0, 0x027C, 0),
  ],
  asl: shift(0xE1C0, 0xE120, 0xE100),
  asr: shift(0xE0C0, 0xE020, 0xE000),
  lsl: shift(0xE3C0, 0xE128, 0xE108),
  lsr: shift(0xE2C0, 0xE028, 0xE008),
  rol: shift(0xE7C0, 0xE138, 0xE118),
  ror: shift(0xE6C0, 0xE038, 0xE018),
  roxl: shift(0xE5C0, 0xE130, 0xE110),
  roxr: shift(0xE4C0, 0xE030, 0xE010),
  bchg: bitOp(0x0140, 0x0840),
  bclr: bitOp(0x0180, 0x0880),
  bset: bitOp(0x01C0, 0x08C0),
  btst: bitOp(0x0100, 0x0800, Memory),
  bfchg: bitField(DnControlAlt, 0, 0xEAC0),
  bfclr: bitField(DnControlAlt, 0, 0xECC0),
  bfexts: bitField(DnControl, DnDirect, 0xEBC0),
  bfextu: bitField(DnControl, DnDirect, 0xE9C0),
  bfffo: bitField(DnControl, DnDirect, 0xEDC0),
  bfins: bitField(DnDirect, DnControlAlt, 0xEFC0),
  bfset: bitField(DnControlAlt, 0, 0xEEC0),
  bftst: bitField(DnControl, 0, 0xE8C0),
  chk: [f(Data, DnDirect, WORD_SIZE, 'arithReg', 0, 0x4180, 0)],
  clr: [f(DataAlt, 0, BWL, 'oneOp', 0x4200, 0x4240, 0x4280)],
  cmp: [
    f(Data, DnDirect, BWL, 'arithReg', 0xB000, 0xB040, 0xB080),
    f(AnDirect, DnDirect, WL, 'arithReg', 0xB000, 0xB040, 0xB080),
    f(All, AnDirect, WL, 'arithReg', 0, 0xB0C0, 0xB1C0),
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0C00, 0x0C40, 0x0C80),
    f(AnIndPost, AnIndPost, BWL, 'twoReg', 0xB108, 0xB148, 0xB188),
  ],
  cmpa: [f(All, AnDirect, WL, 'arithReg', 0, 0xB0C0, 0xB1C0)],
  cmpi: [f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0C00, 0x0C40, 0x0C80)],
  cmpm: [f(AnIndPost, AnIndPost, BWL, 'twoReg', 0xB108, 0xB148, 0xB188)],
  divs: [f(Data, DnDirect, WORD_SIZE, 'arithReg', 0, 0x81C0, 0)],
  divu: [f(Data, DnDirect, WORD_SIZE, 'arithReg', 0, 0x80C0, 0)],
  eor: [f(DnDirect, DataAlt, BWL, 'arithAddr', 0xB100, 0xB140, 0xB180), f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0A00, 0x0A40, 0x0A80)],
  eori: [
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0A00, 0x0A40, 0x0A80),
    f(IMMEDIATE, CCRDirect, BYTE_SIZE, 'immedToCCR', 0x0A3C, 0x0A3C, 0),
    f(IMMEDIATE, SRDirect, WORD_SIZE, 'immedWord', 0, 0x0A7C, 0),
  ],
  exg: [
    f(DnDirect, DnDirect, LONG_SIZE, 'exg', 0, 0xC140, 0xC140),
    f(AnDirect, AnDirect, LONG_SIZE, 'exg', 0, 0xC148, 0xC148),
    f(GenReg, GenReg, LONG_SIZE, 'exg', 0, 0xC188, 0xC188),
  ],
  ext: [f(DnDirect, 0, WL, 'oneReg', 0, 0x4880, 0x48C0)],
  illegal: [f(0, 0, 0, 'zeroOp', 0, 0x4AFC, 0)],
  jmp: [f(Control, 0, 0, 'oneOp', 0, 0x4EC0, 0)],
  jsr: [f(Control, 0, 0, 'oneOp', 0, 0x4E80, 0)],
  lea: [f(Control, AnDirect, LONG_SIZE, 'arithReg', 0, 0x41C0, 0x41C0)],
  link: [f(AnDirect, IMMEDIATE, 0, 'link', 0, 0x4E50, 0)],
  move: [
    f(Data, DataAlt, BWL, 'move', 0x1000, 0x3000, 0x2000),
    f(AnDirect, DataAlt, WL, 'move', 0x1000, 0x3000, 0x2000),
    f(All, AnDirect, WL, 'move', 0, 0x3000, 0x2000),
    f(Data, CCRDirect, WORD_SIZE, 'oneOp', 0, 0x44C0, 0),
    f(Data, SRDirect, WORD_SIZE, 'oneOp', 0, 0x46C0, 0),
    f(SRDirect, DataAlt, WORD_SIZE, 'moveReg', 0, 0x40C0, 0),
    f(AnDirect, USPDirect, LONG_SIZE, 'moveUSP', 0, 0x4E60, 0x4E60),
    f(USPDirect, AnDirect, LONG_SIZE, 'moveUSP', 0, 0x4E68, 0x4E68),
  ],
  movea: [f(All, AnDirect, WL, 'move', 0, 0x3000, 0x2000)],
  movep: [
    f(DnDirect, AnIndDisp, WL, 'movep', 0, 0x0188, 0x01C8),
    f(AnIndDisp, DnDirect, WL, 'movep', 0, 0x0108, 0x0148),
    f(DnDirect, AnInd, WL, 'movep', 0, 0x0188, 0x01C8),
    f(AnInd, DnDirect, WL, 'movep', 0, 0x0108, 0x0148),
  ],
  moveq: [f(IMMEDIATE, DnDirect, LONG_SIZE, 'moveq', 0, 0x7000, 0x7000)],
  muls: [f(Data, DnDirect, WORD_SIZE, 'arithReg', 0, 0xC1C0, 0)],
  mulu: [f(Data, DnDirect, WORD_SIZE, 'arithReg', 0, 0xC0C0, 0)],
  nbcd: [f(DataAlt, 0, BYTE_SIZE, 'oneOp', 0x4800, 0x4800, 0)],
  neg: [f(DataAlt, 0, BWL, 'oneOp', 0x4400, 0x4440, 0x4480)],
  negx: [f(DataAlt, 0, BWL, 'oneOp', 0x4000, 0x4040, 0x4080)],
  nop: [f(0, 0, 0, 'zeroOp', 0, 0x4E71, 0)],
  not: [f(DataAlt, 0, BWL, 'oneOp', 0x4600, 0x4640, 0x4680)],
  or: [
    f(Data, DnDirect, BWL, 'arithReg', 0x8000, 0x8040, 0x8080),
    f(DnDirect, MemAlt, BWL, 'arithAddr', 0x8100, 0x8140, 0x8180),
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0000, 0x0040, 0x0080),
    f(IMMEDIATE, CCRDirect, BYTE_SIZE, 'immedToCCR', 0x003C, 0x003C, 0),
    f(IMMEDIATE, SRDirect, WORD_SIZE, 'immedWord', 0, 0x007C, 0),
  ],
  ori: [
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0000, 0x0040, 0x0080),
    f(IMMEDIATE, CCRDirect, BYTE_SIZE, 'immedToCCR', 0x003C, 0x003C, 0),
    f(IMMEDIATE, SRDirect, WORD_SIZE, 'immedWord', 0, 0x007C, 0),
  ],
  pea: [f(Control, 0, LONG_SIZE, 'oneOp', 0, 0x4840, 0x4840)],
  reset: [f(0, 0, 0, 'zeroOp', 0, 0x4E70, 0)],
  rte: [f(0, 0, 0, 'zeroOp', 0, 0x4E73, 0)],
  rtr: [f(0, 0, 0, 'zeroOp', 0, 0x4E77, 0)],
  rts: [f(0, 0, 0, 'zeroOp', 0, 0x4E75, 0)],
  sbcd: [f(DnDirect, DnDirect, BYTE_SIZE, 'twoReg', 0x8100, 0x8100, 0), f(AnIndPre, AnIndPre, BYTE_SIZE, 'twoReg', 0x8108, 0x8108, 0)],
  stop: [f(IMMEDIATE, 0, 0, 'immedWord', 0, 0x4E72, 0)],
  sub: [
    f(All, AnDirect, WL, 'arithReg', 0, 0x90C0, 0x91C0),
    f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0400, 0x0440, 0x0480),
    f(IMMEDIATE, AnDirect, WL, 'quickMath', 0, 0x5140, 0x5180),
    f(Data, DnDirect, BWL, 'arithReg', 0x9000, 0x9040, 0x9080),
    f(AnDirect, DnDirect, WL, 'arithReg', 0x9000, 0x9040, 0x9080),
    f(DnDirect, MemAlt, BWL, 'arithAddr', 0x9100, 0x9140, 0x9180),
  ],
  suba: [f(All, AnDirect, WL, 'arithReg', 0, 0x90C0, 0x91C0)],
  subi: [f(IMMEDIATE, DataAlt, BWL, 'immedInst', 0x0400, 0x0440, 0x0480)],
  subq: [f(IMMEDIATE, DataAlt, BWL, 'quickMath', 0x5100, 0x5140, 0x5180), f(IMMEDIATE, AnDirect, WL, 'quickMath', 0, 0x5140, 0x5180)],
  subx: [f(DnDirect, DnDirect, BWL, 'twoReg', 0x9100, 0x9140, 0x9180), f(AnIndPre, AnIndPre, BWL, 'twoReg', 0x9108, 0x9148, 0x9188)],
  swap: [f(DnDirect, 0, WORD_SIZE, 'oneReg', 0, 0x4840, 0)],
  tas: [f(DataAlt, 0, BYTE_SIZE, 'oneOp', 0x4AC0, 0x4AC0, 0)],
  trap: [f(IMMEDIATE, 0, 0, 'trap', 0, 0x4E40, 0)],
  trapv: [f(0, 0, 0, 'zeroOp', 0, 0x4E76, 0)],
  tst: [f(DataAlt, 0, BWL, 'oneOp', 0x4A00, 0x4A40, 0x4A80)],
  unlk: [f(AnDirect, 0, 0, 'oneReg', 0, 0x4E58, 0)],
};

const conditions = { CC: 4, CS: 5, EQ: 7, F: 1, GE: 12, GT: 14, HI: 2, HS: 4, LE: 15, LO: 5, LS: 3, LT: 13, MI: 11, NE: 6, PL: 10, T: 0, VC: 8, VS: 9 };
for (const [cc, value] of Object.entries(conditions)) {
  const name = cc.toLowerCase();
  if (!['f', 't'].includes(name)) fl[`b${name}`] = branch(0x6000 | (value << 8));
  fl[`db${name}`] = dbcc(0x50C8 | (value << 8));
  fl[`s${name}`] = scc(0x50C0 | (value << 8));
}
fl.bra = branch(0x6000);
fl.bsr = branch(0x6100);
fl.dbra = dbcc(0x51C8);

// Directives and other routines that parse their own operands (parseFlag false).
const own = {
  DBLOOP: 'asmStructure', DC: 'dc', DCB: 'dcb', DS: 'ds', ELSE: 'asmStructure', END: 'funct_end',
  ENDF: 'asmStructure', ENDI: 'asmStructure', ENDW: 'asmStructure', EQU: 'equ', FAIL: 'failError',
  FOR: 'asmStructure', IF: 'asmStructure', INCBIN: 'incbin', INCLUDE: 'include', LIST: 'listOn',
  MACRO: 'macro', MEMORY: 'memory', MOVEM: 'movem', NOLIST: 'listOff', OFFSET: 'offset', OPT: 'opt',
  ORG: 'org', PAGE: 'page', REG: 'reg', REPEAT: 'asmStructure', SECTION: 'section', SET: 'set',
  SIMHALT: 'simhalt', UNLESS: 'asmStructure', UNTIL: 'asmStructure', WHILE: 'asmStructure',
};

export const instTable = new Map();
for (const [name, flavors] of Object.entries(fl)) instTable.set(name.toUpperCase(), { mnemonic: name.toUpperCase(), flavors, parseFlag: true });
for (const [name, exec] of Object.entries(own)) instTable.set(name, { mnemonic: name, flavors: null, parseFlag: false, exec });
export const asmMac = { mnemonic: 'ASMMACRO', flavors: null, parseFlag: false, exec: 'asmMacro' };

export const errorMessages = {
  [NUMBER_TOO_BIG]: 'WARNING: Numeric constant exceeds 32 bits',
  [ASCII_TOO_BIG]: 'WARNING: ASCII constant exceeds 4 characters',
  [INCOMPLETE]: 'WARNING: Evaluation of expression could not be completed',
  [FORCING_SHORT]: 'WARNING: Forcing SHORT addressing disables range checking of extension word',
  [ODD_ADDRESS]: 'WARNING: Origin value is odd (Location counter set to next highest address)',
  [END_MISSING]: 'WARNING: END directive missing, starting address not set',
  [ADDRESS_MISSING]: 'WARNING: Address expected',
  [THEN_EXPECTED]: 'WARNING: THEN expected',
  [DO_EXPECTED]: 'WARNING: DO expected',
  [FORWARD_REF]: "WARNING: Forward reference may cause 'Symbol value differs...' error",
  [LABEL_TOO_LONG]: 'WARNING: Label too long',
  [SYNTAX]: 'ERROR: Invalid syntax',
  [UNDEFINED]: 'ERROR: Undefined symbol',
  [DIV_BY_ZERO]: 'ERROR: Division by zero attempted',
  [INV_OPCODE]: 'ERROR: Invalid opcode',
  [INV_SIZE_CODE]: 'ERROR: Invalid size code',
  [INV_ADDR_MODE]: 'ERROR: Invalid addressing mode',
  [MULTIPLE_DEFS]: 'ERROR: Symbol defined more than once',
  [NO_ENDM]: 'ERROR: ENDM expected',
  [TOO_MANY_ARGS]: 'ERROR: Too many arguments',
  [INVALID_ARG]: 'ERROR: Invalid argument',
  [PHASE_ERROR]: 'ERROR: Symbol value differs between first and second pass',
  [INV_QUICK_CONST]: 'ERROR: Quick immediate data range must be 1 to 8',
  [INV_MOVE_QUICK_CONST]: 'ERROR: Quick immediate data range exceeds 1 byte',
  [INV_VECTOR_NUM]: 'ERROR: Invalid vector number',
  [INV_BRANCH_DISP]: 'ERROR: Branch instruction displacement is out of range or invalid',
  [LABEL_REQUIRED]: 'ERROR: Label required with this directive',
  [INV_DISP]: 'ERROR: Displacement out of range',
  [INV_ABS_ADDRESS]: 'ERROR: Absolute address exceeds 16 bits',
  [INV_8_BIT_DATA]: 'ERROR: Immediate data exceeds 8 bits',
  [INV_16_BIT_DATA]: 'ERROR: Immediate data exceeds 16 bits',
  [NOT_REG_LIST]: 'ERROR: Symbol is not a register list symbol',
  [REG_LIST_SPEC]: 'ERROR: Register list symbol used in an expression',
  [REG_LIST_UNDEF]: 'ERROR: Register list symbol not previously defined',
  [INV_SHIFT_COUNT]: 'ERROR: Invalid constant shift count',
  [INV_OPERATOR]: 'ERROR: Invalid operator',
  [INV_FORWARD_REF]: 'ERROR: Forward references not allowed with this directive',
  [INV_LENGTH]: 'ERROR: Invalid block length',
  [COMMA_EXPECTED]: 'ERROR: Comma expected',
  [FILE_ERROR]: 'ERROR: Unable to access specified file',
  [MACRO_NEST]: 'ERROR: Nested Macro calls are too many levels deep',
  [NO_IF]: 'ERROR: No matching IF statement was found',
  [NO_WHILE]: 'ERROR: No matching WHILE statement was found',
  [NO_REPEAT]: 'ERROR: No matching REPEAT statement was found',
  [NO_DBLOOP]: 'ERROR: No matching DBLOOP statement was found',
  [NO_FOR]: 'ERROR: No matching FOR statement was found',
  [ENDI_EXPECTED]: 'ERROR: IF without ENDI',
  [ENDW_EXPECTED]: 'ERROR: WHILE without ENDW',
  [ENDF_EXPECTED]: 'ERROR: FOR without ENDF',
  [REPEAT_EXPECTED]: 'ERROR: UNTIL without REPEAT',
  [DBLOOP_EXPECTED]: 'ERROR: UNLESS without DBLOOP',
  [LABEL_ERROR]: 'ERROR: Label is not allowed',
  [BAD_BITFIELD]: 'ERROR: Invalid bitfield',
  [ILLEGAL_SYMBOL]: 'ERROR: Illegal symbol',
};

export const errorCodes = {
  [NUMBER_TOO_BIG]: 'number_too_big', [ASCII_TOO_BIG]: 'ascii_too_big', [INCOMPLETE]: 'incomplete',
  [FORCING_SHORT]: 'forcing_short', [ODD_ADDRESS]: 'odd_address', [END_MISSING]: 'end_missing',
  [ADDRESS_MISSING]: 'address_missing', [THEN_EXPECTED]: 'then_expected', [DO_EXPECTED]: 'do_expected',
  [FORWARD_REF]: 'forward_reference', [LABEL_TOO_LONG]: 'label_too_long', [SYNTAX]: 'syntax',
  [UNDEFINED]: 'undefined_symbol', [DIV_BY_ZERO]: 'division_by_zero', [INV_OPCODE]: 'invalid_opcode',
  [INV_SIZE_CODE]: 'invalid_size', [INV_ADDR_MODE]: 'invalid_addressing_mode', [MULTIPLE_DEFS]: 'multiple_definitions',
  [NO_ENDM]: 'endm_expected', [TOO_MANY_ARGS]: 'too_many_arguments', [INVALID_ARG]: 'invalid_argument',
  [PHASE_ERROR]: 'phase_error', [INV_QUICK_CONST]: 'invalid_quick_constant', [INV_MOVE_QUICK_CONST]: 'invalid_moveq_constant',
  [INV_VECTOR_NUM]: 'invalid_vector', [INV_BRANCH_DISP]: 'invalid_branch_displacement', [LABEL_REQUIRED]: 'label_required',
  [INV_DISP]: 'invalid_displacement', [INV_ABS_ADDRESS]: 'invalid_absolute_address', [INV_8_BIT_DATA]: 'invalid_8_bit_data',
  [INV_16_BIT_DATA]: 'invalid_16_bit_data', [NOT_REG_LIST]: 'not_register_list', [REG_LIST_SPEC]: 'register_list_in_expression',
  [REG_LIST_UNDEF]: 'register_list_undefined', [INV_SHIFT_COUNT]: 'invalid_shift_count', [INV_OPERATOR]: 'invalid_operator',
  [INV_FORWARD_REF]: 'invalid_forward_reference', [INV_LENGTH]: 'invalid_length', [COMMA_EXPECTED]: 'comma_expected',
  [FAIL_ERROR]: 'fail', [FILE_ERROR]: 'file_error', [MACRO_NEST]: 'macro_nesting', [NO_IF]: 'no_if', [NO_WHILE]: 'no_while',
  [NO_REPEAT]: 'no_repeat', [NO_DBLOOP]: 'no_dbloop', [NO_FOR]: 'no_for', [ENDI_EXPECTED]: 'endi_expected',
  [ENDW_EXPECTED]: 'endw_expected', [ENDF_EXPECTED]: 'endf_expected', [REPEAT_EXPECTED]: 'repeat_expected',
  [DBLOOP_EXPECTED]: 'dbloop_expected', [LABEL_ERROR]: 'label_not_allowed', [BAD_BITFIELD]: 'invalid_bitfield',
  [ILLEGAL_SYMBOL]: 'illegal_symbol', [EXCEPTION]: 'internal_error',
};
