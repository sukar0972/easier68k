// The EASy68K assembler, ported to JavaScript from Edit68K v5.16.1
// (ASSEMBLE.CPP, OPPARSE.CPP, EVAL.CPP, BUILD.CPP, CODEGEN.CPP, MOVEM.CPP,
// DIRECTIV.CPP, SYMBOL.CPP, MACRO.CPP, STRUCTURED.CPP, LISTING.CPP,
// OBJECT.CPP and ERROR.CPP). Original authors: Paul McKee and Charles Kelly.
// EASy68K is free software under the GNU General Public License; this port is
// distributed under the same terms.
//
// The port keeps the C program's structure so that its behaviour, including
// its quirks, carries over: a line is scanned with integer "pointers" into a
// string, errors are merged with NEWERROR, and assembly makes two passes.
// Character reads past the end of a string return '\0', as C's terminator does.

import * as T from './tables.js';

const {
  OK, SEVERE, SYNTAX, INV_OPCODE, INV_ADDR_MODE, LABEL_REQUIRED, NO_ENDM, TOO_MANY_ARGS, INVALID_ARG,
  COMMA_EXPECTED, PHASE_ERROR, FILE_ERROR, MACRO_NEST, NO_IF, NO_WHILE, NO_REPEAT, NO_FOR, ENDI_EXPECTED,
  ENDW_EXPECTED, ENDF_EXPECTED, REPEAT_EXPECTED, LABEL_ERROR, NO_DBLOOP, BAD_BITFIELD, ILLEGAL_SYMBOL,
  ERRORN, UNDEFINED, DIV_BY_ZERO, MULTIPLE_DEFS, REG_LIST_UNDEF, INV_FORWARD_REF, INV_LENGTH,
  MINOR, INV_SIZE_CODE, INV_QUICK_CONST, INV_MOVE_QUICK_CONST, INV_VECTOR_NUM, INV_BRANCH_DISP, INV_DISP,
  INV_ABS_ADDRESS, INV_8_BIT_DATA, INV_16_BIT_DATA, NOT_REG_LIST, REG_LIST_SPEC, INV_SHIFT_COUNT,
  INV_OPERATOR, FAIL_ERROR, WARNING, ASCII_TOO_BIG, NUMBER_TOO_BIG, INCOMPLETE, FORCING_SHORT, ODD_ADDRESS,
  END_MISSING, ADDRESS_MISSING, THEN_EXPECTED, DO_EXPECTED, FORWARD_REF, LABEL_TOO_LONG, SEVERITY,
  SIGCHARS, MAX_ARGS, ARG_SIZE, BACKREF, REDEFINABLE, REG_LIST_SYM, MACRO_SYM,
  DnDirect, AnDirect, AnInd, AnIndPost, AnIndPre, AnIndDisp, AnIndIndex, AbsShort, AbsLong, PCDisp,
  PCIndex, IMMEDIATE, SRDirect, CCRDirect, USPDirect, SFCDirect, DFCDirect, VBRDirect,
  BYTE_SIZE, WORD_SIZE, LONG_SIZE, SHORT_SIZE, MEM_SIZE, MACRO_NEST_LIMIT, NEW_PAGE_MARKER,
  instTable, asmMac, errorMessages, errorCodes,
} = T;

// ---- C library helpers -------------------------------------------------------
const at = (s, i) => (i >= 0 && i < s.length ? s[i] : '\0');
const isspace = c => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\v' || c === '\f';
const isdigit = c => c >= '0' && c <= '9';
const isupper = c => c >= 'A' && c <= 'Z';
const isalpha = c => isupper(c) || (c >= 'a' && c <= 'z');
const isalnum = c => isalpha(c) || isdigit(c);
const isxdigit = c => isdigit(c) || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f');
const isRegNum = c => c >= '0' && c <= '7';
const isTerm = c => c === ',' || c === '/' || c === '-' || isspace(c) || c === '\0' || c === '{';
const code = c => c.charCodeAt(0);
const hex = (v, w) => (v >>> 0).toString(16).toUpperCase().padStart(w, '0').slice(-Math.max(w, 1));
const hexN = (v, w) => { const s = (v >>> 0).toString(16).toUpperCase(); return s.length >= w ? s : s.padStart(w, '0'); };
const short = v => (v << 16) >> 16;
const NEWERROR = (e, c) => { e.v = ((c & SEVERITY) > e.v) ? c : e.v; };
const strcmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const ieq = (a, b) => (a ?? '').toUpperCase() === (b ?? '').toUpperCase();

/**
 * Capitalise outside single quotes (strcap). Web68K extension: text inside
 * double quotes is kept too, because DC also takes "double quoted" strings.
 */
function strcap(s) {
  let out = '', quote = '';
  for (const ch of s) {
    out += quote ? ch : ch.toUpperCase();
    if (!quote && (ch === '\'' || ch === '"')) quote = ch;
    else if (ch === quote) quote = '';
  }
  return out;
}
function skipSpace(s, p) { while (isspace(at(s, p))) p++; return p; }

const MAXT = 128;
/**
 * Tokenize a line (ASSEMBLE.CPP tokenize). Returns an array where token[0] is
 * the label or null, and null marks "no token" as `empty` does in C.
 */
function tokenize(instr, delim) {
  const token = Array(MAXT).fill(null);
  const dotDelimiter = delim.includes('.');
  let i = 0, tokN = 0, quoted = false;
  const start = 0;
  while (at(instr, i) !== '\0' && isspace(at(instr, i))) i++;
  if (at(instr, i) !== '*' && at(instr, i) !== ';') {
    if (start !== i) tokN = 1;
    while (at(instr, i) !== '\0' && tokN < MAXT) {
      let parenCount = 0, tok = '';
      while (at(instr, i) !== '\0' && isspace(at(instr, i))) i++;
      if (at(instr, i) === '\'' && at(instr, i + 1) === '\'') { i += 2; token[tokN] = ''; }
      if (dotDelimiter && at(instr, i) === '.') tok += instr[i++];
      while (at(instr, i) !== '\0' && (!delim.includes(at(instr, i)) || parenCount > 0 || quoted)) {
        const ch = instr[i];
        if (ch === '\'') quoted = !quoted;
        if (ch === '(') parenCount++;
        else if (ch === ')') parenCount--;
        tok += ch; i++;
      }
      token[tokN] = (token[tokN] ?? '') + tok;
      if (at(instr, i) !== '\0' && (!dotDelimiter || at(instr, i) !== '.')) i++;
      tokN++;
      while (at(instr, i) !== '\0' && isspace(at(instr, i))) i++;
    }
  }
  return token;
}
const tk = (tokens, i) => tokens[i] ?? '';

const newOp = () => ({ mode: 0, data: 0, field: 0, reg: 0, index: 0, size: 0, backRef: false });

// The mask of legal sizes picks one of the flavor's skeleton masks.
function pickMask(size, flavor, e) {
  if (!size || (size & flavor.sizes)) {
    if (size & (BYTE_SIZE | SHORT_SIZE)) return flavor.bytemask;
    else if (!size || size === WORD_SIZE) return flavor.wordmask;
    else return flavor.longmask;
  }
  NEWERROR(e, INV_SIZE_CODE);
  return flavor.wordmask;
}

function effAddr(op) {
  switch (op.mode) {
    case DnDirect: return 0x00 | op.reg;
    case AnDirect: return 0x08 | op.reg;
    case AnInd: return 0x10 | op.reg;
    case AnIndPost: return 0x18 | op.reg;
    case AnIndPre: return 0x20 | op.reg;
    case AnIndDisp: return 0x28 | op.reg;
    case AnIndIndex: return 0x30 | op.reg;
    case AbsShort: return 0x38;
    case AbsLong: return 0x39;
    case PCDisp: return 0x3A;
    case PCIndex: return 0x3B;
    case IMMEDIATE: return 0x3C;
  }
  throw new Error('INVALID EFFECTIVE ADDRESSING MODE!');
}

const BCC_CODES = [
  ['<GT>', 'BLE', 'BGT', 'BGE', 'BLT'], ['<GE>', 'BLT', 'BGE', 'BGT', 'BLE'], ['<LT>', 'BGE', 'BLT', 'BLE', 'BGT'],
  ['<LE>', 'BGT', 'BLE', 'BLT', 'BGE'], ['<EQ>', 'BNE', 'BEQ', 'BNE', 'BEQ'], ['<NE>', 'BEQ', 'BNE', 'BEQ', 'BNE'],
  ['<HI>', 'BLS', 'BHI', 'BHS', 'BLO'], ['<HS>', 'BLO', 'BHS', 'BHI', 'BLS'], ['<CC>', 'BLO', 'BCC', 'BHI', 'BLS'],
  ['<LO>', 'BHS', 'BLO', 'BLS', 'BHI'], ['<CS>', 'BHS', 'BCS', 'BLS', 'BHI'], ['<LS>', 'BHI', 'BLS', 'BLO', 'BHS'],
  ['<MI>', 'BPL', 'BMI', 'BPL', 'BMI'], ['<PL>', 'BMI', 'BPL', 'BMI', 'BPL'], ['<VC>', 'BVS', 'BVC', 'BVS', 'BVC'],
  ['<VS>', 'BVC', 'BVS', 'BVC', 'BVS'],
];
const RN_EA = 1, EA_IM = 1, EA_RN = 3, IM_EA = 3, IF_CC = 1, LAST_TOKEN = 11;
const stcMask = 0xF0000000, stcMaskI = 0, stcMaskW = 0x10000000, stcMaskF = 0x20000000, stcMaskR = 0x30000000, stcMaskD = 0x40000000;
function getBcc(cc, mode, or) {
  cc = (cc ?? '').toUpperCase();
  for (const row of BCC_CODES) if (cc === row[0]) return row[mode + or];
  return 'B??';
}
const stcName = n => `_${hex(n, 8)}`;

class Reader {
  constructor(file, text) {
    this.file = file;
    // fgets keeps the newline; every line ends with one as an editor saves it.
    this.lines = String(text).split(/\r?\n/);
    if (this.lines.length && this.lines.at(-1) === '') this.lines.pop();
    this.index = 0;
  }
  gets() { return this.index < this.lines.length ? `${this.lines[this.index++]}\n` : null; }
  rewind() { this.index = 0; }
}

export class Assembler {
  constructor({ files = {}, binaries = {}, entry = 'main.X68', bitFields = false, warnings = true } = {}) {
    this.files = files; this.binaries = binaries; this.entry = entry;
    // EASy68K's option defaults (settings.dat): listing, S-records, warnings,
    // cross reference and constant expansion on, macro and structure expansion off.
    this.listFlag = true; this.objFlag = true; this.CEXflag = true; this.BITflag = !!bitFields;
    this.CREflag = true; this.MEXflag = false; this.SEXflag = false; this.WARflag = warnings !== false;
    this.listData = ''; this.listPtr = 10;
    this.symbols = new Map();
    this.tmp = [];            // the macro temp file: every macro definition, line by line
    this.tmpAt = new Map();   // byte offset of a line in the temp file -> its index
    this.tmpBytes = 0;
    this.startAddress = null;
  }

  // ---- symbols (SYMBOL.CPP) ---------------------------------------------------
  lookup(sym, create, e) {
    if (sym[0] === '.') {
      sym = ':' + sym.slice(1);
      let sym2 = (this.globalLabel + sym);
      if (sym2.length >= SIGCHARS) { NEWERROR(e, T.LABEL_TOO_LONG); sym2 = sym2.slice(0, SIGCHARS); }
      sym = sym2;
    }
    let s = this.symbols.get(sym);
    if (s) {
      if (create && !(s.flags & REDEFINABLE)) NEWERROR(e, MULTIPLE_DEFS);
      return s;
    }
    if (create) {
      s = { name: sym, value: 0, flags: 0, kind: 'label', location: null };
      this.symbols.set(sym, s);
      return s;
    }
    NEWERROR(e, UNDEFINED);
    return null;
  }
  define(sym, value, pass2, check, e) {
    const labelIsGlobal = sym[0] !== '.';
    const symbol = this.lookup(sym, !pass2, e);
    if (e.v < ERRORN) {
      if (labelIsGlobal) this.globalLabel = sym.slice(0, SIGCHARS);
      if (pass2) {
        if (check && symbol.value !== value) NEWERROR(e, (symbol.flags & BACKREF) ? MULTIPLE_DEFS : PHASE_ERROR);
        symbol.flags |= BACKREF;
        if (symbol.flags & REDEFINABLE) symbol.value = value;
      } else {
        symbol.value = value | 0;
        symbol.flags = 0;
        symbol.kind = 'label';
        symbol.location = { file: this.currentFile(), line: Math.max(0, this.lineNum - 1) };
      }
    }
    return symbol;
  }
  currentFile() { return this.includeFile || this.entry; }

  // ---- expressions (EVAL.CPP) -------------------------------------------------
  eval(s, p, out, e) {
    const valStack = [], opStack = [];
    let evaluate = true;
    out.backRef = true;
    for (;;) {
      const status = { v: OK }, n = { value: 0, backRef: true };
      p = this.evalNumber(s, p, n, status);
      NEWERROR(e, status.v);
      if (!n.backRef && status.v > ERRORN) { out.backRef = false; return p; }
      else if (e.v > SEVERE) return -1;
      else {
        if (evaluate) valStack.push(n.value | 0);
        out.backRef = out.backRef && n.backRef;
      }
      if (at(s, p) === '>' || at(s, p) === '<') {
        p++;
        if (at(s, p) !== at(s, p - 1)) { NEWERROR(e, SYNTAX); return -1; }
      }
      const prec = precedence(at(s, p));
      while (opStack.length && evaluate && prec <= precedence(opStack.at(-1))) {
        const t = valStack.pop(), i = valStack.pop();
        const r = { value: 0 };
        const st = doOp(i, t, opStack.pop(), r);
        if (st !== OK) {
          NEWERROR(e, this.pass2 ? st : INCOMPLETE);
          evaluate = false;
          out.backRef = false;
        } else valStack.push(r.value);
      }
      const c = at(s, p);
      if (prec) {
        if (evaluate) opStack.push(c);
        p++;
      } else if (c === ',' || c === '(' || c === ')' || c === '\0' || isspace(c) || c === '.' || c === '{' || c === ':' || c === '}') {
        out.value = evaluate ? valStack.pop() : 0;
        return p;
      } else { NEWERROR(e, SYNTAX); return -1; }
    }
  }
  evalNumber(s, p, n, e) {
    n.backRef = true;
    const c = at(s, p);
    if (c === '*') { n.value = this.loc; return p + 1; }
    if (c === '-' || c === '~') {
      const x = { value: 0, backRef: true };
      p = this.evalNumber(s, p + 1, x, e);
      n.backRef = x.backRef;
      n.value = c === '-' ? (-x.value) | 0 : ~x.value;
      return p;
    }
    if (c === '(') {
      const x = { value: 0, backRef: true };
      p = this.eval(s, p + 1, x, e);
      n.backRef = x.backRef;
      if (e.v > SEVERE) return -1;
      if (at(s, p) !== ')') { NEWERROR(e, SYNTAX); return -1; }
      n.value = x.value; return p + 1;
    }
    if (c === '$' && isxdigit(at(s, p + 1))) {
      let x = 0;
      while (isxdigit(at(s, ++p))) {
        if ((x >>> 0) > 0x0FFFFFFF) NEWERROR(e, NUMBER_TOO_BIG);
        const ch = s[p];
        x = (Math.imul(16, x) + (ch > '9' ? code(ch.toUpperCase()) - 55 : code(ch) - 48)) | 0;
      }
      n.value = x; return p;
    }
    if (c === '%' || c === '@' || isdigit(c)) {
      let base = 10;
      if (c === '%') { base = 2; p++; } else if (c === '@') { base = 8; p++; }
      const digit = ch => ch >= '0' && code(ch) < 48 + base;
      if (!digit(at(s, p))) { NEWERROR(e, SYNTAX); return -1; }
      let x = 0;
      while (digit(at(s, p))) {
        const d = code(s[p]) - 48;
        if ((x >>> 0) > Math.floor((0xFFFFFFFF - d) / base)) NEWERROR(e, NUMBER_TOO_BIG);
        x = (Math.imul(base, x) + d) | 0;
        p++;
      }
      n.value = x; return p;
    }
    if (c === '\'') {
      let end = false, i = 0, x = 0;
      p++;
      while (!end && at(s, p) !== '\0') {
        if (s[p] === '\'') {
          if (at(s, p + 1) === '\'') { x = ((x << 8) + code(s[p])) | 0; i++; p++; }
          else end = true;
        } else { x = ((x << 8) + code(s[p])) | 0; i++; }
        p++;
      }
      if (i === 0 || at(s, p) === '\0') { NEWERROR(e, SYNTAX); return -1; }
      else if (i === 3) x = x << 8;
      else if (i > 4) NEWERROR(e, ASCII_TOO_BIG);
      n.value = x; return p;
    }
    if (isalpha(c) || c === '.' || c === '_') {
      let name = '';
      do { if (name.length < SIGCHARS) name += s[p]; p++; } while (isalnum(at(s, p)) || at(s, p) === '_' || at(s, p) === '$');
      const status = { v: OK };
      const symbol = this.lookup(name, false, status);
      if (status.v === OK) {
        if (!(symbol.flags & REG_LIST_SYM)) {
          n.value = symbol.value;
          if (this.pass2) n.backRef = !!(symbol.flags & BACKREF);
        } else { n.value = 0; NEWERROR(e, REG_LIST_SPEC); }
      } else {
        if (this.pass2) {
          if (name.startsWith('.0')) NEWERROR(e, ENDI_EXPECTED);
          else if (name.startsWith('.1')) NEWERROR(e, ENDW_EXPECTED);
          else if (name.startsWith('.2')) NEWERROR(e, ENDF_EXPECTED);
          else if (name.startsWith('.3')) NEWERROR(e, REPEAT_EXPECTED);
          else NEWERROR(e, UNDEFINED);
        } else NEWERROR(e, INCOMPLETE);
        n.backRef = false;
      }
      return p;
    }
    NEWERROR(e, SYNTAX);
    return -1;
  }

  // ---- operands (OPPARSE.CPP) ------------------------------------------------
  /** Parse one operand at p in src.s; may rewrite src.s, as the C code edits its buffer. */
  opParse(src, p, d, e) {
    d.size = 0;
    let s = src.s;
    if (at(s, p) === '(' || at(s, p + 1) === '(') {
      let parenCount = 1, sr = p, out = s.slice(0, p) + at(s, sr++);
      if (at(s, sr) === '(') out += s[sr++];
      while (at(s, sr) !== '\0' && parenCount) {
        const ch = s[sr];
        if (ch === '(') parenCount++;
        else if (ch === ')') parenCount--;
        if (isspace(ch)) sr++;
        else { out += ch; sr++; }
      }
      if (at(s, sr) === '\0' && parenCount) { NEWERROR(e, SYNTAX); return -1; }
      src.s = s = out + s.slice(sr);
    }
    const ev = (q) => { const o = { value: d.data, backRef: d.backRef }; q = this.eval(s, q, o, e); d.data = o.value; d.backRef = o.backRef; return q; };
    const c = k => at(s, p + k);
    const indexTail = (q) => {          // q points at the ',' before the index register
      d.index = code(at(s, q + 2)) - 48;
      if (at(s, q + 1) === 'A') d.index += 8;
      if (at(s, q + 3) === '.') {
        if (at(s, q + 4) === 'W') { d.size = WORD_SIZE; return q + 6; }
        if (at(s, q + 4) === 'L') { d.size = LONG_SIZE; return q + 6; }
        NEWERROR(e, SYNTAX); return -1;
      } else if (at(s, q + 3) === ')') { d.size = WORD_SIZE; return q + 4; }
      NEWERROR(e, SYNTAX); return -1;
    };
    if (c(0) === '#') {
      p = ev(p + 1);
      if (e.v < SEVERE) {
        if (isTerm(c(0)) || c(0) === '.') {
          d.mode = IMMEDIATE;
          if (c(0) === '.' && c(1) === 'L') { d.size = LONG_SIZE; p += 2; }
          return p;
        }
        NEWERROR(e, SYNTAX); return -1;
      }
      return -1;
    }
    if (isRegNum(c(1)) && isTerm(c(2))) {
      if (c(0) === 'D') { d.mode = DnDirect; d.reg = code(c(1)) - 48; return p + 2; }
      if (c(0) === 'A') { d.mode = AnDirect; d.reg = code(c(1)) - 48; return p + 2; }
    }
    if (c(0) === 'S' && c(1) === 'P' && isTerm(c(2))) { d.mode = AnDirect; d.reg = 7; return p + 2; }
    if (c(0) === '(' && ((c(1) === 'A' && isRegNum(c(2))) || (c(1) === 'S' && c(2) === 'P'))) {
      d.reg = c(1) === 'S' ? 7 : code(c(2)) - 48;
      if (c(3) === ')') {
        if (isTerm(c(4))) { d.mode = AnInd; return p + 4; }
        else if (c(4) === '+') { d.mode = AnIndPost; return p + 5; }
      } else if (c(3) === ',' && (c(4) === 'A' || c(4) === 'D') && isRegNum(c(5))) {
        d.mode = AnIndIndex; d.data = 0; d.backRef = true;
        return indexTail(p + 3);
      }
    }
    if (c(0) === '-' && c(1) === '(' && c(4) === ')' && ((c(2) === 'A' && isRegNum(c(3))) || (c(2) === 'S' && c(3) === 'P'))) {
      d.reg = c(2) === 'S' ? 7 : code(c(3)) - 48;
      d.mode = AnIndPre; return p + 5;
    }
    if (c(0) === '(' && c(1) !== 'P' && c(2) !== 'C') {
      const n = s.indexOf(',', p);
      if (n >= 0 && ((at(s, n + 1) === 'A' && isRegNum(at(s, n + 2))) || (at(s, n + 1) === 'S' && at(s, n + 2) === 'P'))) {
        p = ev(p + 1);
        if (p < 0) return -1;
      }
      if ((c(1) === 'A' && isRegNum(c(2))) || (c(1) === 'S' && c(2) === 'P')) {
        d.reg = c(1) === 'S' ? 7 : code(c(2)) - 48;
        if (c(3) === ')') { d.mode = AnIndDisp; return p + 4; }
        else if (c(3) === ',' && (c(4) === 'A' || c(4) === 'D') && isRegNum(c(5))) { d.mode = AnIndIndex; return indexTail(p + 3); }
      }
    }
    if (c(0) === '(') {
      const n = s.indexOf(',', p);
      if (n >= 0 && at(s, n + 1) === 'P' && at(s, n + 2) === 'C') { p = ev(p + 1); if (p < 0) return -1; }
      if (c(1) === 'P' && c(2) === 'C') {
        if (n < 0) { d.data = 0; d.backRef = true; }
        if (c(3) === ')') { d.mode = PCDisp; return p + 4; }
        else if (c(3) === ',' && (c(4) === 'A' || c(4) === 'D') && isRegNum(c(5))) {
          d.mode = PCIndex; d.data = this.loc;
          return indexTail(p + 3);
        }
      }
    }
    if (c(0) === 'S' && c(1) === 'R' && isTerm(c(2))) { d.mode = SRDirect; return p + 2; }
    if (c(0) === 'C' && c(1) === 'C' && c(2) === 'R' && isTerm(c(3))) { d.mode = CCRDirect; return p + 3; }
    if (c(0) === 'U' && c(1) === 'S' && c(2) === 'P' && isTerm(c(3))) { d.mode = USPDirect; return p + 3; }
    if (c(0) === 'S' && c(1) === 'F' && c(2) === 'C' && isTerm(c(3))) { d.mode = SFCDirect; return p + 3; }
    if (c(0) === 'D' && c(1) === 'F' && c(2) === 'C' && isTerm(c(3))) { d.mode = DFCDirect; return p + 3; }
    if (c(0) === 'V' && c(1) === 'B' && c(2) === 'R' && isTerm(c(3))) { d.mode = VBRDirect; return p + 3; }
    p = ev(p);
    if (e.v < SEVERE && p >= 0) {
      if (c(0) === '(' && ((c(1) === 'A' && isRegNum(c(2))) || (c(1) === 'S' && c(2) === 'P'))) {
        d.reg = c(1) === 'S' ? 7 : code(c(2)) - 48;
        if (c(3) === ')') { d.mode = AnIndDisp; return p + 4; }
        else if (c(3) === ',' && (c(4) === 'A' || c(4) === 'D') && isRegNum(c(5))) { d.mode = AnIndIndex; return indexTail(p + 3); }
      }
      if (c(0) === '(' && c(1) === 'P' && c(2) === 'C') {
        if (c(3) === ')') { d.mode = PCDisp; return p + 4; }
        else if (c(3) === ',' && (c(4) === 'A' || c(4) === 'D') && isRegNum(c(5))) { d.mode = PCIndex; return indexTail(p + 3); }
      }
      if (isTerm(c(0)) || e.v === INCOMPLETE || c(0) === '.' || c(0) === '{') {
        if (c(0) === '.' && c(1) === 'L') { d.mode = AbsLong; p += 2; }
        else if (c(0) === '.' && c(1) === 'W') {
          d.data = short(d.data); d.mode = AbsShort; p += 2;
          NEWERROR(e, FORCING_SHORT);
        } else if (!d.backRef || d.data > 32767 || d.data < -32768) d.mode = AbsLong;
        else d.mode = AbsShort;
        return p;
      }
    }
    NEWERROR(e, SYNTAX);
    return -1;
  }

  fieldParse(s, p, d, e) {
    d.field = 0;
    if (at(s, p) !== '{') { NEWERROR(e, BAD_BITFIELD); return p; }
    p = skipSpace(s, p + 1);
    if (at(s, p) === 'D' && isRegNum(at(s, p + 1))) {
      d.field |= 0x0800 | ((code(s[p + 1]) - 48) << 6); p += 2;
    } else {
      if (at(s, p) === '#') p++;
      const o = { value: 0, backRef: true };
      p = this.eval(s, p, o, e);
      if (e.v > SEVERE) { NEWERROR(e, BAD_BITFIELD); return p; }
      if (!o.backRef) NEWERROR(e, INV_FORWARD_REF);
      if (o.value < 0 || o.value > 31) { NEWERROR(e, BAD_BITFIELD); return p; }
      d.field |= o.value << 6;
    }
    p = skipSpace(s, p);
    if (at(s, p) !== ':') { NEWERROR(e, BAD_BITFIELD); return p; }
    p = skipSpace(s, p + 1);
    if (at(s, p) === 'D' && isRegNum(at(s, p + 1))) {
      d.field |= 0x0020 | (code(s[p + 1]) - 48); p += 2;
    } else {
      if (at(s, p) === '#') p++;
      const o = { value: 0, backRef: true };
      p = this.eval(s, p, o, e);
      if (e.v > SEVERE) { NEWERROR(e, BAD_BITFIELD); return p; }
      if (!o.backRef) NEWERROR(e, INV_FORWARD_REF);
      if (o.value < 1 || o.value > 32) { NEWERROR(e, BAD_BITFIELD); return p; }
      d.field |= o.value === 32 ? 0 : o.value;
    }
    if (at(s, p) !== '}') { NEWERROR(e, BAD_BITFIELD); return p; }
    return p + 1;
  }

  // ---- register lists (MOVEM.CPP) ---------------------------------------------
  evalList(s, p, list, e) {
    let regList = 0;
    const c = k => at(s, p + k);
    if ((c(0) === 'A' || c(0) === 'D') && isRegNum(c(1)) && isTerm(c(2))) {
      for (;;) {
        if ((c(0) === 'A' || c(0) === 'D') && isRegNum(c(1))) {
          const reg1 = (c(0) === 'A' ? 8 : 0) + code(c(1)) - 48;
          if (c(2) === '/') { regList |= 1 << reg1; p += 3; }
          else if (c(2) === '-') {
            if ((c(3) === 'A' || c(3) === 'D') && isRegNum(c(4)) && isTerm(c(5))) {
              if (c(5) === '-') { NEWERROR(e, SYNTAX); return -1; }
              const reg2 = (c(3) === 'A' ? 8 : 0) + code(c(4)) - 48;
              for (let r = Math.min(reg1, reg2); r <= Math.max(reg1, reg2); r++) regList |= 1 << r;
              if (c(5) !== '/') { list.value = regList & 0xFFFF; return p + 5; }
              p += 6;
            } else { NEWERROR(e, SYNTAX); return -1; }
          } else { regList |= 1 << reg1; list.value = regList & 0xFFFF; return p + 2; }
        } else { NEWERROR(e, SYNTAX); return -1; }
      }
    }
    if (!isalpha(c(0)) && c(0) !== '.') { NEWERROR(e, SYNTAX); return -1; }
    let name = '';
    do { if (name.length < SIGCHARS) name += s[p]; p++; } while (isalnum(at(s, p)) || at(s, p) === '.' || at(s, p) === '_' || at(s, p) === '$');
    if (!isspace(at(s, p)) && at(s, p) !== ',' && at(s, p) !== '\0') { NEWERROR(e, SYNTAX); return -1; }
    const status = { v: OK };
    const symbol = this.lookup(name, false, status);
    if (status.v < SEVERE) {
      if (status.v === UNDEFINED) NEWERROR(e, status.v);
      else if (this.pass2 && !(symbol.flags & BACKREF)) NEWERROR(e, REG_LIST_UNDEF);
      else if (symbol.flags & REG_LIST_SYM) list.value = symbol.value & 0xFFFF;
      else { NEWERROR(e, NOT_REG_LIST); list.value = 0x1234; }
    } else { NEWERROR(e, status.v); list.value = 0; }
    return p;
  }

  // ---- code generation (CODEGEN.CPP, OBJECT.CPP, LISTING.CPP) -----------------
  output(data, size) {
    if (this.listFlag) this.listObj(data, size);
    if (this.objFlag) this.outputObj(this.loc, data, size);
  }
  extWords(op, size, e) {
    const m = op.mode;
    if (m === DnDirect || m === AnDirect || m === AnInd || m === AnIndPost || m === AnIndPre) return;
    if (m === AnIndDisp || m === PCDisp) {
      if (this.pass2) {
        let disp = op.data;
        if (m === PCDisp) disp = (disp - this.loc) | 0;
        this.output(disp & 0xFFFF, WORD_SIZE);
        if (disp < -32768 || disp > 32767) NEWERROR(e, INV_DISP);
      }
      this.loc += 2;
    } else if (m === AnIndIndex || m === PCIndex) {
      if (this.pass2) {
        let disp = op.data;
        if (m === PCIndex) disp = (disp - this.loc) | 0;
        this.output((op.size === LONG_SIZE ? 0x800 : 0) | (op.index << 12) | (disp & 0xFF), WORD_SIZE);
        if (disp < -128 || disp > 127) NEWERROR(e, INV_DISP);
      }
      this.loc += 2;
    } else if (m === AbsShort) {
      if (this.pass2) {
        this.output(op.data & 0xFFFF, WORD_SIZE);
        if (op.data < -32768 || op.data > 32767) NEWERROR(e, INV_ABS_ADDRESS);
      }
      this.loc += 2;
    } else if (m === AbsLong) {
      if (this.pass2) this.output(op.data, LONG_SIZE);
      this.loc += 4;
    } else if (m === IMMEDIATE) {
      if (!size || size === WORD_SIZE) {
        if (this.pass2) {
          this.output(op.data & 0xFFFF, WORD_SIZE);
          if (op.data < -32768 || op.data > 65535) NEWERROR(e, INV_16_BIT_DATA);
        }
        this.loc += 2;
      } else if (size === BYTE_SIZE) {
        if (this.pass2) {
          this.output(op.data & 0xFF, WORD_SIZE);
          if (op.data < -128 || op.data > 255) NEWERROR(e, INV_8_BIT_DATA);
        }
        this.loc += 2;
      } else if (size === LONG_SIZE) {
        if (this.pass2) this.output(op.data, LONG_SIZE);
        this.loc += 4;
      }
    }
  }

  // Object (S-record) output. The bytes are also kept as a memory image.
  writeObj() {
    const rec = this.sRecord;
    const count = hex(this.byteCount, 2);
    let body = rec.slice(0, 2) + count + rec.slice(4);
    let sum = 0;
    for (let i = 0; i < this.byteCount; i++) sum += parseInt(body.slice(2 + i * 2, 4 + i * 2), 16) || 0;
    body = body.slice(0, 2 + this.byteCount * 2) + hex(~sum & 0xFF, 2);
    this.srec.push(body);
  }
  outputObj(newAddr, data, size) {
    if (this.offsetMode) return;
    if ((this.lineFlag && newAddr !== this.objAddr) || this.byteCount + size > 36) { this.writeObj(); this.lineFlag = false; }
    if (!this.lineFlag) {
      const a = newAddr >>> 0;
      if ((a & 0xFFFF) === a) { this.sRecord = `S1  ${hex(a, 4)}`; this.byteCount = 3; }
      else if ((a & 0xFFFFFF) === a) { this.sRecord = `S2  ${hex(a, 6)}`; this.byteCount = 4; }
      else { this.sRecord = `S3  ${hex(a, 8)}`; this.byteCount = 5; }
      this.objAddr = newAddr; this.lineFlag = true;
    }
    if (size === BYTE_SIZE) { this.sRecord += hex(data & 0xFF, 2); this.byteCount++; }
    else if (size === WORD_SIZE) { this.sRecord += hex(data & 0xFFFF, 4); this.byteCount += 2; }
    else { this.sRecord += hex(data, 8); this.byteCount += 4; }
    for (let i = 0; i < size; i++) this.image.set(((newAddr + i) >>> 0) & 0xFFFFFFFF, (data >>> ((size - 1 - i) * 8)) & 0xFF);
    this.objAddr += size;
  }
  writeMap(name, start, end) {
    this.sRecord = `S0  ${hex(0, 4)}${name}`;
    this.byteCount = 13;
    const data = hex(start, 6);
    for (const ch of data) this.sRecord += hex(code(ch), 2);
    this.sRecord += '2C';
    for (const ch of hex(end, 6)) this.sRecord += hex(code(ch), 2);
    this.byteCount += 13;
    this.writeObj();
  }
  finishObj() {
    if (this.lineFlag) this.writeObj();
    for (const [flag, name, s, e] of [
      ['mapROM', '202020202020524F4D20', 'mapROMStart', 'mapROMEnd'], ['mapRead', '20202020205245414420', 'mapReadStart', 'mapReadEnd'],
      ['mapProtected', '50524F54454354454420', 'mapProtectedStart', 'mapProtectedEnd'], ['mapInvalid', '2020494E56414C494420', 'mapInvalidStart', 'mapInvalidEnd'],
    ]) if (this[flag]) this.writeMap(name, this[s], this[e]);
    this.sRecord = `S8  ${hex(this.startAddress ?? 0, 6)}`;
    this.byteCount = 4;
    this.writeObj();
  }

  // Listing output
  listLoc() {
    this.listData = `${hex(this.loc, 8)}${this.offsetMode || this.showEqual ? '=' : ' '} `;
    this.listPtr = 10;
  }
  setList(at, text) { this.listData = this.listData.slice(0, at).padEnd(at, ' ') + text; }
  listLine(text, lineIdent = '') {
    if (!this.listing) return;
    let out = this.listData.padEnd(32, ' ').slice(0, 32);
    if (!this.continuation) {
      let buf = '';
      for (const ch of text) {
        if (buf.length >= 255 - 8) break;
        if (ch === '\t') buf += ' '.repeat(4 - (buf.length % 4));
        else buf += ch;
      }
      if (buf.length > 0 && !buf.endsWith('\n')) buf += '\n';
      out += lineIdent ? `${String(this.lineNumL68).padStart(6)}${lineIdent} ${buf}` : `${String(this.lineNumL68).padStart(6)}  ${buf}`;
    } else out += '\n';
    this.listing.push(out);
    this.lineNumL68++;
  }
  listText(text) { if (this.listing) this.listing.push(text); }
  listCond(cond) { this.setList(this.listPtr, `               ${cond ? 'FALSE' : 'TRUE'} `); }
  listObj(data, size) {
    if (!this.CEXflag && this.listPtr + size > 31) { this.setList(size === WORD_SIZE ? 26 : 28, '...'); return; }
    if (this.CEXflag && this.listPtr + size > 31) {
      this.listLine(this.line);
      this.listData = '          '; this.listPtr = 10;
      this.continuation = true;
    }
    if (size === BYTE_SIZE) { this.setList(this.listPtr, `${hex(data & 0xFF, 2)} `); this.listPtr += 3; }
    else if (size === WORD_SIZE) { this.setList(this.listPtr, `${hex(data & 0xFFFF, 4)} `); this.listPtr += 5; }
    else { this.setList(this.listPtr, `${hex(data, 8)} `); this.listPtr += 9; }
  }

  printError(errorCode, lineNum) {
    if (errorCode === OK) return;
    if (errorCode < MINOR && errorCode > WARNING && !this.WARflag) return;
    let message = errorCode === FAIL_ERROR ? this.failMessage
      : errorMessages[errorCode] ?? (errorCode > MINOR ? 'ERROR: No message defined' : errorCode > WARNING ? 'WARNING: No message defined' : '');
    if (!message) return;
    this.listText(`Line ${this.lineNumL68} ${message}\n`);
    const file = this.includeFile || this.entry;
    this.diagnostics.push({
      severity: errorCode > MINOR ? 'error' : 'warning', code: errorCodes[errorCode] ?? 'assembler',
      message: message.replace(/^(ERROR|WARNING):\s*/, ''),
      location: { file, line: Math.max(0, lineNum - 1), column: 0, endColumn: 1 }, related: [],
    });
  }

  // ---- instruction builders (BUILD.CPP) ----------------------------------------
  run(name, mask, size, s, d, e) { return this[`b_${name}`](mask, size, s, d, e); }
  b_move(mask, size, s, d, e) {
    if (s.mode === IMMEDIATE && s.backRef && s.size === 0 && size === LONG_SIZE && d.mode === DnDirect && s.data >= -128 && s.data <= 127) {
      this.b_moveq(0x7000, size, s, d, e); return;
    }
    let moveMask = mask | effAddr(s);
    const destCode = effAddr(d) & 0xFF;
    moveMask |= ((destCode & 0x38) << 3) | ((destCode & 7) << 9);
    if (this.pass2) this.output(moveMask & 0xFFFF, WORD_SIZE);
    this.loc += 2;
    this.extWords(s, size, e);
    this.extWords(d, size, e);
  }
  b_zeroOp(mask) { if (this.pass2) this.output(mask, WORD_SIZE); this.loc += 2; }
  b_oneOp(mask, size, s, d, e) {
    if (this.pass2) this.output(mask | effAddr(s), WORD_SIZE);
    this.loc += 2;
    this.extWords(s, size, e);
  }
  b_arithReg(mask, size, s, d, e) {
    const type = mask & 0xF000;
    if ((type === 0xD000 || type === 0x9000) && s.mode === IMMEDIATE && size !== BYTE_SIZE
      && (s.backRef && s.data >= 1 && s.data <= 8) && s.size === 0) {
      if (type === 0xD000) this.b_quickMath(size === LONG_SIZE ? 0x5080 : 0x5040, size, s, d, e);
      else this.b_quickMath(size === LONG_SIZE ? 0x5180 : 0x5140, size, s, d, e);
      return;
    }
    if (this.pass2) this.output((mask | effAddr(s) | (d.reg << 9)) & 0xFFFF, WORD_SIZE);
    this.loc += 2;
    this.extWords(s, size, e);
  }
  b_arithAddr(mask, size, s, d, e) {
    if (this.pass2) this.output((mask | effAddr(d) | (s.reg << 9)) & 0xFFFF, WORD_SIZE);
    this.loc += 2;
    this.extWords(d, size, e);
  }
  b_bitField(mask, size, s, d, e) {
    const type = mask & 0x0700;
    if (this.pass2) {
      this.output((mask | effAddr(type === 0x0700 ? d : s)) & 0xFFFF, WORD_SIZE);
      this.loc += 2;
      if (type === 0x0300 || type === 0x0100 || type === 0x0500) s.field |= d.reg << 12;
      if (type === 0x0700) { d.field |= s.reg << 12; this.output(d.field, WORD_SIZE); }
      else this.output(s.field, WORD_SIZE);
      this.loc += 2;
    } else this.loc += 4;
    this.extWords(type === 0x0700 ? d : s, size, e);
  }
  b_immedInst(mask, size, s, d, e) {
    const type = mask & 0xFF00;
    if ((type === 0x0600 || type === 0x0400) && (s.backRef && s.data >= 1 && s.data <= 8) && s.size === 0) {
      this.b_quickMath((type === 0x0600 ? 0x5000 : 0x5100) | (mask & 0x00C0), size, s, d, e);
      return;
    }
    if (this.pass2) this.output(mask | effAddr(d), WORD_SIZE);
    this.loc += 2;
    this.extWords(s, size, e);
    this.extWords(d, size, e);
  }
  b_quickMath(mask, size, s, d, e) {
    if (this.pass2) {
      this.output(mask | effAddr(d) | ((s.data & 7) << 9), WORD_SIZE);
      if (s.data < 1 || s.data > 8) NEWERROR(e, INV_QUICK_CONST);
    }
    this.loc += 2;
    this.extWords(d, size, e);
  }
  b_movep(mask, size, s, d, e) {
    if (this.pass2) {
      if (s.mode === DnDirect) {
        if (d.mode === AnInd) { d.mode = AnIndDisp; d.data = 0; }
        this.output(mask | (s.reg << 9) | d.reg, WORD_SIZE);
        this.loc += 2;
        this.extWords(d, size, e);
      } else {
        if (s.mode === AnInd) { s.mode = AnIndDisp; s.data = 0; }
        this.output(mask | (d.reg << 9) | s.reg, WORD_SIZE);
        this.loc += 2;
        this.extWords(s, size, e);
      }
    } else this.loc += 4;
  }
  b_moveReg(mask, size, s, d, e) {
    if (this.pass2) this.output(mask | effAddr(d), WORD_SIZE);
    this.loc += 2;
    this.extWords(d, size, e);
  }
  b_staticBit(mask, size, s, d, e) {
    if (this.pass2) {
      this.output(mask | effAddr(d), WORD_SIZE); this.loc += 2;
      this.output(s.data & 0xFF, WORD_SIZE); this.loc += 2;
    } else this.loc += 4;
    this.extWords(d, size, e);
  }
  b_trap(mask, size, s, d, e) {
    if (this.pass2) {
      this.output(mask | (s.data & 0xF), WORD_SIZE);
      if (s.data < 0 || s.data > 15) NEWERROR(e, INV_VECTOR_NUM);
    }
    this.loc += 2;
  }
  b_branch(mask, size, s, d, e) {
    const disp = (s.data - this.loc - 2) | 0;
    const shortDisp = (size === SHORT_SIZE || size === BYTE_SIZE)
      || (size !== LONG_SIZE && size !== WORD_SIZE && s.backRef && disp >= -128 && disp <= 127 && disp !== 0);
    if (this.pass2) {
      if (shortDisp) {
        this.output(mask | (disp & 0xFF), WORD_SIZE); this.loc += 2;
        if (disp < -128 || disp > 127 || !disp) NEWERROR(e, INV_BRANCH_DISP);
      } else {
        this.output(mask, WORD_SIZE); this.loc += 2;
        this.output(disp, WORD_SIZE); this.loc += 2;
        if (disp < -32768 || disp > 32767) NEWERROR(e, INV_BRANCH_DISP);
      }
    } else this.loc += shortDisp ? 2 : 4;
  }
  b_moveq(mask, size, s, d, e) {
    if (this.pass2) {
      this.output(mask | (d.reg << 9) | (s.data & 0xFF), WORD_SIZE);
      if (s.data < -128 || s.data > 255) NEWERROR(e, INV_MOVE_QUICK_CONST);
    }
    this.loc += 2;
  }
  b_immedToCCR(mask, size, s, d, e) {
    if (this.pass2) {
      this.output(mask, WORD_SIZE); this.loc += 2;
      this.output(s.data & 0xFF, WORD_SIZE); this.loc += 2;
      if ((s.data & 0xFF) !== s.data) NEWERROR(e, INV_8_BIT_DATA);
    } else this.loc += 4;
  }
  b_immedWord(mask, size, s, d, e) {
    if (this.pass2) {
      this.output(mask, WORD_SIZE); this.loc += 2;
      this.output(s.data & 0xFFFF, WORD_SIZE); this.loc += 2;
      if (s.data < -32768 || s.data > 65535) NEWERROR(e, INV_16_BIT_DATA);
    } else this.loc += 4;
  }
  b_dbcc(mask, size, s, d, e) {
    const disp = (d.data - this.loc - 2) | 0;
    if (this.pass2) {
      this.output(mask | s.reg, WORD_SIZE); this.loc += 2;
      this.output(disp, WORD_SIZE); this.loc += 2;
      if (disp < -32768 || disp > 32767) NEWERROR(e, INV_BRANCH_DISP);
    } else this.loc += 4;
  }
  b_scc(mask, size, s, d, e) {
    if (this.pass2) this.output(mask | effAddr(s), WORD_SIZE);
    this.loc += 2;
    this.extWords(s, size, e);
  }
  b_shiftReg(mask, size, s, d, e) {
    if (this.pass2) {
      mask |= d.reg;
      if (s.mode === IMMEDIATE) {
        mask |= (s.data & 7) << 9;
        if (s.data < 1 || s.data > 8) NEWERROR(e, INV_SHIFT_COUNT);
      } else mask |= s.reg << 9;
      this.output(mask, WORD_SIZE);
    }
    this.loc += 2;
  }
  b_exg(mask, size, s, d) {
    if (this.pass2) {
      if (s.mode !== d.mode && s.mode === AnDirect) mask |= s.reg | (d.reg << 9);
      else mask |= d.reg | (s.reg << 9);
      this.output(mask, WORD_SIZE);
    }
    this.loc += 2;
  }
  b_twoReg(mask, size, s, d) { if (this.pass2) this.output(mask | (d.reg << 9) | s.reg, WORD_SIZE); this.loc += 2; }
  b_oneReg(mask, size, s) { if (this.pass2) this.output(mask | s.reg, WORD_SIZE); this.loc += 2; }
  b_moveUSP(mask, size, s, d) {
    if (this.pass2) this.output(mask | (s.mode === AnDirect ? s.reg : d.reg), WORD_SIZE);
    this.loc += 2;
  }
  b_link(mask, size, s, d, e) {
    if (this.pass2) {
      this.output(mask | s.reg, WORD_SIZE); this.loc += 2;
      this.output(d.data, WORD_SIZE); this.loc += 2;
      if (d.data < -32768 || d.data > 32767) NEWERROR(e, INV_16_BIT_DATA);
    } else this.loc += 4;
  }

  // ---- line assembly (ASSEMBLE.CPP) ---------------------------------------------
  processFile() {
    this.offsetMode = false; this.showEqual = false; this.pass2 = false;
    this.macroNestLevel = 0; this.noENDM = false;
    this.mapROM = this.mapRead = this.mapProtected = this.mapInvalid = false;
    this.nestLevel = 0;
    const main = new Reader(this.entry, this.files[this.entry] ?? '');
    for (this.pass = 0; this.pass < 2; this.pass++) {
      this.globalLabel = ''; this.labelNum = 0;
      this.stcLabelI = 0x00000000; this.stcLabelW = 0x10000000; this.stcLabelF = 0x20000000;
      this.stcLabelR = 0x30000000; this.stcLabelD = 0x40000000;
      this.stcStack = []; this.dbStack = []; this.forStack = [];
      this.includeNestLevel = 0; this.includeFile = '';
      this.loc = 0; this.sectionLoc = Array(16).fill(0); this.sectI = 0;
      this.lineNum = 1; this.lineNumL68 = 1; this.endFlag = false;
      this.errorCount = this.warningCount = 0;
      this.skipCond = false; this.lineIdent = '';
      this.inFile = main; main.rewind();
      for (;;) {
        if (this.endFlag) break;
        const line = this.inFile.gets();
        if (line === null) break;
        this.line = line;
        const e = { v: OK };
        this.continuation = false; this.skipList = false; this.printCond = false; this.skipCreateCode = false;
        this.assemble(this.line, e, true);
        this.lineNum++;
        this.guard();
      }
      if (!this.pass2) this.pass2 = true;
      else if (!this.endFlag) {
        this.warningCount++;
        this.printError(END_MISSING, this.lineNum);
      }
    }
  }
  guard() {
    if (++this.work > 2_000_000) throw new Error('Assembly is too large or does not terminate (macro or include loop?).');
  }

  assemble(line, e, shared = false) {
    // In C the caller often passes the global line buffer, which MACRO and
    // continuation lines overwrite; the listing then shows the buffer's text.
    if (this.pass2 && this.listFlag) this.listLoc();
    const capLine = strcap(line);
    const p = skipSpace(capLine, 0);
    const token = tokenize(capLine, ', \t\n');
    const comment = at(capLine, p) === '*' || at(capLine, p) === ';';
    if (comment && this.pass2 && this.listFlag) { this.listLine(line, this.lineIdent); return; }
    const op = tk(token, 1).toUpperCase();
    const condition = (test) => {
      if (token[0] !== null) NEWERROR(e, LABEL_ERROR);
      if (this.skipCond) this.nestLevel++;
      else {
        if (token[2] === null) NEWERROR(e, INVALID_ARG);
        else {
          const o = { value: 0, backRef: true }, e2 = { v: 0 };
          this.eval(tk(token, 2), 0, o, e2);
          if (e2.v < ERRORN && !test(o.value)) { this.skipCond = true; this.nestLevel++; }
        }
        this.printCond = true;
      }
    };
    if (op === 'IFC') {
      if (token[0] !== null) NEWERROR(e, LABEL_ERROR);
      if (this.skipCond) this.nestLevel++;
      else {
        if (!ieq(tk(token, 2), tk(token, 3))) { this.skipCond = true; this.nestLevel++; }
        this.printCond = true;
      }
    } else if (op === 'IFNC') {
      if (token[0] !== null) NEWERROR(e, LABEL_ERROR);
      if (this.skipCond) this.nestLevel++;
      else {
        if (token[3] === null) NEWERROR(e, INVALID_ARG);
        else if (ieq(tk(token, 2), tk(token, 3))) { this.skipCond = true; this.nestLevel++; }
        this.printCond = true;
      }
    } else if (op === 'IFEQ') condition(v => v === 0);
    else if (op === 'IFNE') condition(v => v !== 0);
    else if (op === 'IFLT') condition(v => v < 0);
    else if (op === 'IFLE') condition(v => v <= 0);
    else if (op === 'IFGT') condition(v => v > 0);
    else if (op === 'IFGE') condition(v => v >= 0);
    else if (op === 'ENDC') {
      if (token[0] !== null) NEWERROR(e, LABEL_ERROR);
      if (this.nestLevel > 0) this.nestLevel--;
      if (this.nestLevel === 0) this.skipCond = false;
      else this.printCond = false;
    } else if (!this.skipCond && !this.skipCreateCode) {
      this.createCode(capLine, e);
    }
    if (this.pass2) {
      if (e.v > MINOR) this.errorCount++;
      else if (e.v > WARNING) this.warningCount++;
      this.printError(e.v, this.lineNum);
      const text = shared ? this.line : line;
      if (this.printCond && !this.skipList) { this.listCond(this.skipCond); this.listLine(text, this.lineIdent); }
      else if ((this.listFlag && (!this.skipCond && !this.skipList)) || e.v > WARNING) this.listLine(text, this.lineIdent);
    }
  }

  instLookup(s, p, e) {
    let opcode = '';
    do { if (opcode.length < SIGCHARS) opcode += s[p]; p++; } while (isalnum(at(s, p)) || at(s, p) === '_' || at(s, p) === '-');
    let size = 0;
    if (at(s, p) === '.') {
      if (isspace(at(s, p + 2)) || at(s, p + 2) === '\0') {
        const c = at(s, p + 1);
        if (c === 'B') size = BYTE_SIZE;
        else if (c === 'W' || isspace(c)) size = WORD_SIZE;
        else if (c === 'L') size = LONG_SIZE;
        else if (c === 'S') size = SHORT_SIZE;
        else { size = 0; NEWERROR(e, INV_SIZE_CODE); }
        p += 2;
      } else { NEWERROR(e, SYNTAX); return null; }
    } else if (!isspace(at(s, p)) && at(s, p) !== '\0') { NEWERROR(e, SYNTAX); return null; }
    const entry = instTable.get(opcode);
    if (entry) {
      if (entry.flavors?.[0]?.exec === 'bitField' && !this.BITflag) { NEWERROR(e, INV_OPCODE); return null; }
      return { p, entry, size };
    }
    const symbol = this.lookup(opcode, false, e);
    if (e.v < ERRORN && (symbol.flags & MACRO_SYM)) {
      if (this.pass2 && !(symbol.flags & BACKREF)) NEWERROR(e, FORWARD_REF);
      this.macroFP = symbol.value;
      return { p, entry: asmMac, size };
    }
    NEWERROR(e, INV_OPCODE);
    return null;
  }

  createCode(capLine, e) {
    const src = { s: capLine };
    let p = skipSpace(capLine, 0);
    const start = p;
    if (at(capLine, p) === '\0' || at(capLine, p) === '*' || at(capLine, p) === ';') return;
    if (!isalpha(capLine[p]) && capLine[p] !== '.' && capLine[p] !== '_') NEWERROR(e, ILLEGAL_SYMBOL);
    let label = '';
    do { if (label.length < SIGCHARS) label += capLine[p]; p++; } while (isalnum(at(capLine, p)) || at(capLine, p) === '.' || at(capLine, p) === '_' || at(capLine, p) === '$');
    if (label.length >= SIGCHARS) NEWERROR(e, LABEL_TOO_LONG);
    if ((isspace(at(capLine, p)) && start === 0) || at(capLine, p) === ':') {
      if (at(capLine, p) === ':') p++;
      p = skipSpace(capLine, p);
      const c = at(capLine, p);
      if (c === '*' || c === ';' || c === '\0') { this.define(label, this.loc, this.pass2, true, e); return; }
    } else { p = start; label = ''; }
    const found = this.instLookup(capLine, p, e);
    if (e.v > SEVERE || !found) return;
    const { entry, size } = found;
    p = skipSpace(capLine, found.p);
    if (!entry.parseFlag) { this.directive(entry.exec, size, label, capLine.slice(p), e); return; }
    if (this.loc & 1) { this.loc++; this.listLoc(); }
    if (label) this.define(label, this.loc, this.pass2, true, e);
    if (e.v > SEVERE) return;
    const source = newOp(), dest = newOp();
    let sourceParsed = false, destParsed = false;
    const begin = this.loc;
    const finish = (flavor) => {
      const mask = pickMask(size, flavor, e);
      this.run(flavor.exec, mask, size, source, dest, e);
      this.recordInstruction(begin);
    };
    for (const flavor of entry.flavors) {
      if (!sourceParsed && flavor.source) {
        p = this.opParse(src, p, source, e);
        if (e.v > SEVERE) return;
        if (flavor.exec === 'bitField') {
          p = skipSpace(src.s, p);
          if (at(src.s, p) !== ',') { p = this.fieldParse(src.s, p, source, e); if (e.v > SEVERE) return; }
        }
        sourceParsed = true;
      }
      if (!destParsed && flavor.dest) {
        p = skipSpace(src.s, p);
        if (at(src.s, p) !== ',') { NEWERROR(e, COMMA_EXPECTED); return; }
        p = skipSpace(src.s, p + 1);
        p = this.opParse(src, p, dest, e);
        if (e.v > SEVERE) return;
        if (flavor.exec === 'bitField' && flavor.source === DnDirect) {
          p = skipSpace(src.s, p);
          if (at(src.s, p) !== '{') { NEWERROR(e, BAD_BITFIELD); return; }
          p = this.fieldParse(src.s, p, dest, e);
          if (e.v > SEVERE) return;
        }
        if (!isspace(at(src.s, p)) && at(src.s, p) !== '\0') { NEWERROR(e, SYNTAX); return; }
        destParsed = true;
      }
      if (!flavor.source) { finish(flavor); return; }
      else if ((source.mode & flavor.source) && !flavor.dest) {
        const c = at(src.s, p);
        if (c !== '{' && !isspace(c) && c !== '\0') { NEWERROR(e, SYNTAX); return; }
        finish(flavor); return;
      } else if ((source.mode & flavor.source) && (dest.mode & flavor.dest)) { finish(flavor); return; }
    }
    NEWERROR(e, INV_ADDR_MODE);
  }

  recordInstruction(begin) {
    if (!this.pass2 || this.offsetMode || this.loc <= begin) return;
    this.instructions.push({
      address: begin >>> 0, size: this.loc - begin, source: this.line.replace(/\s+$/, '').trim(),
      location: { file: this.currentFile(), line: Math.max(0, this.lineNum - 1), column: 0, endColumn: 1 },
    });
  }

  directive(name, size, label, op, e) { return this[`d_${name}`](size, label, op, e); }

  // ---- directives (DIRECTIV.CPP) -----------------------------------------------
  d_org(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    if (this.offsetMode) { this.loc = this.locOffset; this.offsetMode = false; }
    const o = { value: 0, backRef: true };
    const p = this.eval(op, 0, o, e);
    if (e.v < SEVERE && !o.backRef) NEWERROR(e, INV_FORWARD_REF);
    else if (e.v < ERRORN) {
      if (isspace(at(op, p)) || at(op, p) === '\0') {
        let newLoc = o.value;
        if (newLoc & 1) { NEWERROR(e, ODD_ADDRESS); newLoc++; }
        this.loc = newLoc;
        if (label) this.define(label, this.loc, this.pass2, true, e);
        this.listLoc();
      } else NEWERROR(e, SYNTAX);
    }
  }
  d_section(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (this.offsetMode) { this.loc = this.locOffset; this.offsetMode = false; }
    if (op[0]) {
      const o = { value: 0, backRef: true };
      this.eval(op, 0, o, e);
      if (e.v < SEVERE && !o.backRef) NEWERROR(e, INV_FORWARD_REF);
      else if (e.v < ERRORN) {
        if (o.value < 0 || o.value > 15) { NEWERROR(e, SYNTAX); return; }
        this.sectionLoc[this.sectI] = this.loc;
        this.loc = this.sectionLoc[o.value];
        this.sectI = o.value;
        this.listLoc();
      } else NEWERROR(e, SYNTAX);
    } else if (!label) NEWERROR(e, LABEL_REQUIRED);
    if (label) this.define(label, this.sectI, this.pass2, true, e);
  }
  d_offset(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    if (label) NEWERROR(e, LABEL_ERROR);
    const o = { value: 0, backRef: true };
    const p = this.eval(op, 0, o, e);
    if (e.v < SEVERE && !o.backRef) NEWERROR(e, INV_FORWARD_REF);
    else if (e.v < ERRORN) {
      if (isspace(at(op, p)) || at(op, p) === '\0') {
        if (!this.offsetMode) { this.locOffset = this.loc; this.offsetMode = true; }
        this.loc = o.value;
        this.listLoc();
      } else NEWERROR(e, SYNTAX);
    }
  }
  d_funct_end(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    this.endFlag = true;
    if (!op[0]) { this.startAddress = 0x1000; NEWERROR(e, ADDRESS_MISSING); return; }
    if (label) NEWERROR(e, LABEL_ERROR);
    const o = { value: 0, backRef: true };
    const p = this.eval(op, 0, o, e);
    if (e.v < SEVERE && !o.backRef) NEWERROR(e, INV_FORWARD_REF);
    else if (e.v < ERRORN) {
      if (isspace(at(op, p)) || at(op, p) === '\0') {
        let newLoc = o.value;
        if (newLoc & 1) { NEWERROR(e, ODD_ADDRESS); newLoc++; }
        this.startAddress = newLoc >>> 0;
      } else NEWERROR(e, SYNTAX);
    }
  }
  d_equ(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    const o = { value: 0, backRef: true };
    const p = this.eval(op, 0, o, e);
    if (e.v < SEVERE && !o.backRef) NEWERROR(e, INV_FORWARD_REF);
    else if (e.v < ERRORN) {
      if (isspace(at(op, p)) || at(op, p) === '\0') {
        if (!label) NEWERROR(e, LABEL_REQUIRED);
        else {
          const symbol = this.define(label, o.value, this.pass2, true, e);
          if (symbol && !this.pass2) symbol.kind = 'constant';
          if (this.pass2 && this.listFlag && e.v < MINOR) { this.setList(this.listPtr, `=${hex(o.value, 8)} `); this.listPtr += 10; }
        }
      } else NEWERROR(e, SYNTAX);
    }
  }
  d_set(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    const o = { value: 0, backRef: true };
    const p = this.eval(op, 0, o, e);
    if (e.v < ERRORN) {
      if (isspace(at(op, p)) || at(op, p) === '\0') {
        if (!label) NEWERROR(e, LABEL_REQUIRED);
        else {
          const error = { v: OK };
          const symbol = this.define(label, o.value, this.pass2, false, error);
          if (symbol) { symbol.flags |= REDEFINABLE; symbol.kind = 'variable'; }
          if (this.pass2 && this.listFlag) { this.setList(this.listPtr, `=${hex(o.value, 8)} `); this.listPtr += 10; }
        }
      } else NEWERROR(e, SYNTAX);
    }
  }
  collect(s, i, quote = '\'') {
    let d = '';
    while (at(s, i) !== '\0') {
      if (s[i] === quote) {
        if (at(s, i + 1) === quote) { d += quote; i += 2; }
        else return { d, i: i + 1 };
      } else d += s[i++];
    }
    return { d, i };
  }
  d_dc(size, label, op, e) {
    if (size === SHORT_SIZE) { NEWERROR(e, INV_SIZE_CODE); size = WORD_SIZE; }
    else if (!size) size = WORD_SIZE;
    if ((size & (WORD_SIZE | LONG_SIZE)) && (this.loc & 1)) this.loc++;
    this.showEqual = true; this.listLoc(); this.showEqual = false;
    if (label) this.define(label, this.loc, this.pass2, true, e);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    let i = 0;
    do {
      const saved = i;
      let isString = false;
      if (op[i] === '\'' || op[i] === '"') {
        const r = this.collect(op, i + 1, op[i]);
        if (isspace(at(op, r.i)) || at(op, r.i) === ',') {
          isString = true; i = r.i;
          const chars = [...r.d].map(code);
          // C reads the NULs after the collected string to pad the last word or long.
          let k = 0;
          const next = () => (k < chars.length ? chars[k++] : (k++, 0));
          while (k < chars.length) {
            let outVal = next();
            if (size > BYTE_SIZE) outVal = (outVal << 8) + next();
            if (size > WORD_SIZE) { outVal = (outVal << 16) + (next() << 8); outVal += next(); }
            if (this.pass2) this.output(outVal | 0, size);
            this.loc += size;
          }
        } else i = saved;
      }
      if (!isString) {
        i = skipSpace(op, i);
        const o = { value: 0, backRef: true };
        i = this.eval(op, i, o, e);
        if (e.v > SEVERE) return;
        if (this.pass2) this.output(o.value, size);
        this.loc += size;
        if (size === BYTE_SIZE && (o.value < -128 || o.value > 255)) NEWERROR(e, INV_8_BIT_DATA);
        else if (size === WORD_SIZE && (o.value < -32768 || o.value > 65535)) NEWERROR(e, INV_16_BIT_DATA);
      }
      i = skipSpace(op, i);
    } while (at(op, i++) === ',');
  }
  d_dcb(size, label, op, e) {
    if (size === SHORT_SIZE) { NEWERROR(e, INV_SIZE_CODE); size = WORD_SIZE; }
    else if (!size) size = WORD_SIZE;
    if ((size & (WORD_SIZE | LONG_SIZE)) && (this.loc & 1)) this.loc++;
    this.showEqual = true; this.listLoc(); this.showEqual = false;
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const o = { value: 0, backRef: true };
    let p = this.eval(op, 0, o, e);
    if (e.v < SEVERE && !o.backRef) { NEWERROR(e, INV_FORWARD_REF); return; }
    if (e.v > SEVERE) return;
    if (at(op, p) !== ',') { NEWERROR(e, SYNTAX); return; }
    const blockSize = o.value;
    if (blockSize < 0 || (this.loc + blockSize * size) > MEM_SIZE) { NEWERROR(e, INV_LENGTH); return; }
    const v = { value: 0, backRef: true };
    p = this.eval(op, p + 1, v, e);
    if (e.v < SEVERE) {
      if (!isspace(at(op, p)) && at(op, p) !== '\0') { NEWERROR(e, SYNTAX); return; }
      if (this.pass2) {
        const save = this.CEXflag;
        this.CEXflag = false;
        for (let i = 0; i < blockSize; i++) { this.output(v.value, size); this.loc += size; }
        this.CEXflag = save;
      } else this.loc += blockSize * size;
    }
  }
  d_ds(size, label, op, e) {
    if (size === SHORT_SIZE) { NEWERROR(e, INV_SIZE_CODE); size = WORD_SIZE; }
    else if (!size) size = WORD_SIZE;
    if ((size & (WORD_SIZE | LONG_SIZE)) && (this.loc & 1)) { this.loc++; this.listLoc(); }
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const o = { value: 0, backRef: true };
    const p = this.eval(op, 0, o, e);
    if (e.v < SEVERE && !o.backRef) { NEWERROR(e, INV_FORWARD_REF); return; }
    if (e.v > SEVERE) return;
    if (!isspace(at(op, p)) && at(op, p) !== '\0') { NEWERROR(e, SYNTAX); return; }
    if (o.value < 0) { NEWERROR(e, INV_LENGTH); return; }
    this.loc += o.value * size;
  }
  d_opt(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    if (label) NEWERROR(e, LABEL_ERROR);
    let i = skipSpace(op, 0);
    if (at(op, i) === '\0') { NEWERROR(e, INV_OPCODE); return; }
    let done = false;
    while (isalnum(at(op, i)) && !done) {
      let option = '';
      do { if (option.length < 8) option += op[i]; i++; } while (isalnum(at(op, i)));
      i = skipSpace(op, i);
      if (at(op, i) === ',') i = skipSpace(op, i + 1);
      else done = true;
      switch (option.toUpperCase()) {
        case 'CRE': this.CREflag = true; break;
        case 'MEX': this.MEXflag = true; break;
        case 'NOMEX': this.MEXflag = false; break;
        case 'SEX': this.SEXflag = true; break;
        case 'NOSEX': this.SEXflag = false; break;
        case 'WAR': this.WARflag = true; break;
        case 'NOWAR': this.WARflag = false; break;
        case 'CEX': this.CEXflag = true; break;
        case 'NOCEX': this.CEXflag = false; break;
        case 'BIT':
          this.BITflag = true;
          if (this.pass2 && this.listFlag) this.listLine('*[sim68k]bitfield\n');
          break;
        default: NEWERROR(e, SYNTAX);
      }
    }
  }
  fileName(raw) {
    let s = skipSpace(strcap(raw), 0), name = '', quote = '';
    const text = strcap(raw);
    if (text[s] === '"' || text[s] === '\'') quote = text[s++];
    while (at(text, s) !== '\0' && (text[s] !== ' ' || quote)) {
      if (text[s] === quote) break;
      name += text[s++];
    }
    return name.replace(/\s+$/, '');
  }
  findFile(name, table) {
    const want = name.replaceAll('\\', '/').replace(/^\.\//, '').toUpperCase();
    for (const key of Object.keys(table)) {
      const k = key.replaceAll('\\', '/').toUpperCase();
      if (k === want || k.endsWith(`/${want}`) || want.endsWith(`/${k}`)) return key;
    }
    return null;
  }
  d_include(size, label, fileName, e) {
    if (size) { NEWERROR(e, INV_SIZE_CODE); return; }
    if (!fileName[0]) { NEWERROR(e, FILE_ERROR); return; }
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const name = this.fileName(fileName);
    if (this.pass2 && this.listFlag) this.listLine(this.line);
    const key = this.findFile(name, this.files);
    if (key === null || typeof this.files[key] !== 'string') { NEWERROR(e, FILE_ERROR); return; }
    if (this.includeNestLevel > 32) { NEWERROR(e, FILE_ERROR); return; }
    const saveIn = this.inFile, saveFile = this.includeFile, saveLine = this.lineNum;
    this.inFile = new Reader(key, this.files[key]);
    this.includeFile = key;
    this.includeNestLevel++;
    this.lineNum = 1;
    for (;;) {
      if (this.endFlag) break;
      const line = this.inFile.gets();
      if (line === null) break;
      this.line = line;
      const error = { v: OK };
      this.skipList = false; this.continuation = false; this.printCond = false;
      if (line[0] !== '*' && line[1] !== '~') this.assemble(this.line, error, true);
      this.lineNum++;
      this.guard();
    }
    this.inFile = saveIn; this.includeFile = saveFile; this.lineNum = saveLine;
    this.includeNestLevel--;
    if (this.pass2 && this.listFlag) {
      this.skipList = true;
      this.listLine('-------------------- end include --------------------\n');
    }
  }
  d_incbin(size, label, fileName, e) {
    if (size) { NEWERROR(e, INV_SIZE_CODE); return; }
    if (!fileName[0]) { NEWERROR(e, FILE_ERROR); return; }
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const name = this.fileName(fileName);
    if (this.pass2 && this.listFlag) this.listLine(this.line);
    const key = this.findFile(name, this.binaries) ?? this.findFile(name, this.files);
    if (key === null) { NEWERROR(e, FILE_ERROR); return; }
    const data = this.binaries[key] ?? this.files[key];
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    for (const byte of bytes) {
      if (this.pass2 && this.objFlag) this.outputObj(this.loc, byte, BYTE_SIZE);
      this.loc++;
    }
    if (this.pass2 && this.listFlag) this.skipList = true;
  }
  d_failError(size, label, message, e) {
    if (size) { NEWERROR(e, INV_SIZE_CODE); return; }
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const text = message.replace(/\n$/, '');
    this.failMessage = text ? text.slice(0, 254) : 'ERROR: Unspecified user defined error. ';
    NEWERROR(e, FAIL_ERROR);
  }
  d_listOn() { this.listFlag = true; this.skipList = true; }
  d_listOff() { this.listFlag = false; }
  d_memory(size, label, op, e) {
    if (!this.pass2) return;
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    if (label) NEWERROR(e, LABEL_ERROR);
    let i = skipSpace(op, 0);
    if (at(op, i) === '\0') { NEWERROR(e, INV_OPCODE); return; }
    let operand = '';
    do { if (operand.length < 10) operand += op[i]; i++; } while (isalnum(at(op, i)));
    i = skipSpace(op, i);
    const kind = { ROM: 'mapROM', READ: 'mapRead', PROTECTED: 'mapProtected', INVALID: 'mapInvalid' }[operand.toUpperCase()];
    if (!kind) { NEWERROR(e, SYNTAX); return; }
    const a = { value: 0, backRef: true };
    i = this.eval(op, i, a, e);
    if (e.v < SEVERE && !a.backRef) { NEWERROR(e, INV_FORWARD_REF); return; }
    if (e.v > SEVERE) return;
    i = skipSpace(op, i);
    if (at(op, i) !== ',') { NEWERROR(e, SYNTAX); return; }
    i = skipSpace(op, i + 1);
    const b = { value: 0, backRef: true };
    this.eval(op, i, b, e);
    if (e.v < SEVERE && !b.backRef) { NEWERROR(e, INV_FORWARD_REF); return; }
    if (e.v > SEVERE) return;
    this[kind] = true;
    this[`${kind}Start`] = a.value & 0xFFFFFF;
    this[`${kind}End`] = b.value & 0xFFFFFF;
    this.memoryMaps.push({ kind: kind.slice(3).toLowerCase(), start: a.value & 0xFFFFFF, end: b.value & 0xFFFFFF });
  }
  d_simhalt(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (this.loc & 1) this.loc++;
    this.listLoc();
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const begin = this.loc;
    // As in EASy68K, both words are output at loc: the S-record holds $FFFF at
    // loc only, and the next word is the $FF Sim68K fills memory with.
    if (this.pass2) { this.output(0xFFFF, WORD_SIZE); this.output(0xFFFF, WORD_SIZE); }
    this.loc += LONG_SIZE;
    this.recordInstruction(begin);
  }
  d_page(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (label) NEWERROR(e, LABEL_ERROR);
    this.skipList = true;
    if (this.pass2 && this.listFlag) { this.listText(NEW_PAGE_MARKER); this.listText('\n'); }
  }

  // ---- MOVEM and REG (MOVEM.CPP) ------------------------------------------------
  d_movem(size, label, op, e) {
    const DestModes = AnInd | AnIndDisp | AnIndIndex | AbsShort | AbsLong | AnIndPre;
    const SourceModes = AnInd | AnIndDisp | AnIndIndex | AbsShort | AbsLong | AnIndPost | PCDisp | PCIndex;
    if (this.loc & 1) { this.loc++; this.listLoc(); }
    let instMask;
    if (size === WORD_SIZE) instMask = 0x4880;
    else if (size === LONG_SIZE) instMask = 0x48C0;
    else { if (size) NEWERROR(e, INV_SIZE_CODE); instMask = 0x4880; }
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const begin = this.loc;
    const src = { s: op };
    let status = { v: OK };
    const list = { value: 0 };
    let p = this.evalList(op, 0, list, status);
    if (status.v === OK) {
      p = skipSpace(op, p);
      if (at(op, p) !== ',') { NEWERROR(e, COMMA_EXPECTED); return; }
      p = skipSpace(op, p + 1);
      const memOp = newOp();
      this.opParse(src, p, memOp, status);
      NEWERROR(e, status.v);
      if (status.v < ERRORN) {
        if (memOp.mode & DestModes) {
          if (this.pass2) {
            this.output(instMask | effAddr(memOp), WORD_SIZE); this.loc += 2;
            let regList = list.value;
            if (memOp.mode === AnIndPre) {
              let temp = regList; regList = 0;
              for (let i = 0; i < 16; i++) { regList = (regList << 1) | (temp & 1); temp >>= 1; }
            }
            this.output(regList & 0xFFFF, WORD_SIZE); this.loc += 2;
          } else this.loc += 4;
          this.extWords(memOp, size, e);
          this.recordInstruction(begin);
          return;
        }
        NEWERROR(e, INV_ADDR_MODE); return;
      }
    }
    status = { v: OK };
    const memOp = newOp();
    const src2 = { s: op };
    p = this.opParse(src2, 0, memOp, status);
    NEWERROR(e, status.v);
    if (status.v < ERRORN) {
      const s = src2.s;
      p = skipSpace(s, p);
      if (at(s, p) !== ',') { NEWERROR(e, COMMA_EXPECTED); return; }
      p = skipSpace(s, p + 1);
      if (memOp.mode & SourceModes) {
        status = { v: OK };
        this.evalList(s, p, list, status);
        if (status.v === OK) {
          if (this.pass2) {
            this.output(instMask | 0x0400 | effAddr(memOp), WORD_SIZE); this.loc += 2;
            this.output(list.value, WORD_SIZE); this.loc += 2;
          } else this.loc += 4;
          this.extWords(memOp, size, e);
          this.recordInstruction(begin);
          return;
        }
      } else { NEWERROR(e, INV_ADDR_MODE); return; }
    }
    NEWERROR(e, status.v);
  }
  d_reg(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    if (!op[0]) { NEWERROR(e, SYNTAX); return; }
    const list = { value: 0 };
    this.evalList(op, 0, list, e);
    if (e.v < SEVERE) {
      if (!label) NEWERROR(e, LABEL_REQUIRED);
      else {
        const status = { v: OK };
        const symbol = this.define(label, list.value, this.pass2, true, status);
        NEWERROR(e, status.v);
        if (status.v < ERRORN) { symbol.flags |= REG_LIST_SYM; symbol.kind = 'register list'; }
      }
    }
  }

  // ---- macros (MACRO.CPP) ---------------------------------------------------------
  d_macro(size, label, op, e) {
    if (size) NEWERROR(e, INV_SIZE_CODE);
    const error = { v: OK };
    // The symbol's value is the macro's byte offset in EASy68K's temp file, a
    // Windows text file where each line ends in two bytes.
    if (this.pass === 0) this.macroFP = this.tmpBytes;
    const symbol = this.define(label, this.macroFP, this.pass2, true, error);
    if (error.v === MULTIPLE_DEFS) { NEWERROR(e, MULTIPLE_DEFS); return; }
    if (!symbol) return;
    symbol.flags |= MACRO_SYM;
    if (!this.pass2) symbol.kind = 'macro';
    if (this.pass2 && this.listFlag) this.listLine(this.line);
    for (;;) {
      const line = this.inFile.gets();
      if (line === null) break;
      this.line = line;
      if (this.pass === 0) {
        this.tmpAt.set(this.tmpBytes, this.tmp.length);
        this.tmp.push(line);
        this.tmpBytes += line.length + (line.endsWith('\n') ? 1 : 0);
      }
      this.lineNum++;
      const token = tokenize(line, ' \t\n');
      if (ieq(tk(token, 1), 'MACRO')) { NEWERROR(e, NO_ENDM); this.noENDM = true; return; }
      if (ieq(tk(token, 1), 'ENDM')) return;
      if (this.pass2 && this.listFlag) this.listLine(line);
    }
    NEWERROR(e, NO_ENDM);
    this.noENDM = true;
  }
  d_asmMacro(size, label, arg, e) {
    const args = Array(MAX_ARGS).fill('');
    args[0] = size === BYTE_SIZE ? 'B' : size === LONG_SIZE ? 'L' : 'W';
    let argN = 0;
    this.macroNestLevel++;
    if (this.macroNestLevel > MACRO_NEST_LIMIT) { NEWERROR(e, MACRO_NEST); this.macroNestLevel--; return; }
    this.lineIdent = 'm'.repeat(this.macroNestLevel);
    if (label) this.define(label, this.loc, this.pass2, true, e);
    let cap = strcap(arg), c = 0;
    if (at(cap, 0) !== '\0') argN = 1;
    while (at(cap, c) !== '\0') {
      let text = false, a = '';
      while (at(cap, c) !== '\0' && ((cap[c] !== ',' && !isspace(cap[c])) || text)) {
        const ch = cap[c];
        if (ch === '<') { if (!text) text = true; else a += ch; }
        else if (ch === '>') { if (text) text = false; else a += ch; }
        else if (!text && ch === '\'' && at(cap, c + 1) === '\'') c++;
        else if (a.length < ARG_SIZE && ch !== '\n') a += ch;
        c++;
      }
      args[argN] = a;
      if (at(cap, c) === ',') {
        c++;
        if (at(cap, c) === '\n') {
          if (this.pass2) {
            this.printError(e.v, this.lineNum);
            if (this.listFlag && !this.skipList) this.listLine(this.line, this.lineIdent);
          }
          const next = this.inFile.gets();
          if (next === null) { NEWERROR(e, INVALID_ARG); this.macroNestLevel--; return; }
          this.line = next; this.lineNum++;
          cap = strcap(next); c = 0;
          this.continuation = false;
          if (this.pass2 && this.listFlag) this.listLoc();
          if (cap[0] !== '&') { NEWERROR(e, INVALID_ARG); this.macroNestLevel--; return; }
          c++;
        }
        c = skipSpace(cap, c);
        if (at(cap, c) === '\0') { NEWERROR(e, SYNTAX); this.macroNestLevel--; return; }
        argN++;
        if (argN >= MAX_ARGS) { NEWERROR(e, TOO_MANY_ARGS); this.macroNestLevel--; return; }
      } else break;
    }
    if (this.pass2 && this.listFlag && !this.skipList) { this.listLoc(); this.listLine(this.line, this.lineIdent); }
    this.labelNum++;
    const labelNumA = String(this.labelNum);
    let endmFlag = false, pos = this.tmpAt.get(this.macroFP) ?? this.tmp.length;
    while (!endmFlag && pos < this.tmp.length) {
      const raw = this.tmp[pos++];
      const capLine = strcap(raw);
      const token = tokenize(capLine, ', \t\n');
      const error = { v: OK };
      this.skipList = false; this.printCond = false;
      let mac = '', k = 0;
      while (at(capLine, k) !== '\0' && isspace(capLine[k])) mac += capLine[k++];
      if (at(capLine, k) === '*' || this.skipCond) mac += capLine.slice(k);
      else {
        while (at(capLine, k) !== '\0') {
          while (at(capLine, k) !== '\0' && !isspace(capLine[k])) {
            if (capLine[k] === '\\') {
              k++;
              const ch = at(capLine, k);
              if (ch === '@') { k++; mac += `_${labelNumA}`; }
              else if (isalnum(ch)) {
                let n = -1;
                if (isdigit(ch)) { n = code(ch) - 48; k++; }
                else if (ch >= 'A' && ch <= 'Z') { n = code(ch) - 55; k++; }
                else NEWERROR(error, INVALID_ARG);
                if (n >= 0 && n < MAX_ARGS) mac += args[n];
                else NEWERROR(error, INVALID_ARG);
              } else NEWERROR(error, SYNTAX);
            } else if (capLine.slice(k, k + 4).toUpperCase() === 'NARG' && !isalnum(at(capLine, k + 4))) {
              mac += String(argN); k += 4;
            } else mac += capLine[k++];
          }
          while (at(capLine, k) !== '\0' && isspace(capLine[k])) mac += capLine[k++];
        }
      }
      const tempFP = pos;
      this.continuation = false;
      this.line = mac;
      if (!this.MEXflag) this.skipList = true;
      this.skipCreateCode = false;
      const op1 = tk(token, 1).toUpperCase();
      if (op1 === 'ENDM' || (op1 === 'MEXIT' && !this.skipCond)) {
        if (token[0] !== null) NEWERROR(e, LABEL_ERROR);
        endmFlag = true;
        this.skipCreateCode = true;
      } else if (op1 === 'IFARG') {
        if (token[0] !== null) NEWERROR(e, LABEL_ERROR);
        if (token[2] === null) NEWERROR(e, INVALID_ARG);
        else {
          const o = { value: 0, backRef: true };
          this.eval(tk(token, 2), 0, o, error);
          if (error.v < ERRORN && o.value > 0 && o.value < MAX_ARGS) {
            if (args[o.value] === '') { this.skipCond = true; this.nestLevel++; }
          } else NEWERROR(e, INVALID_ARG);
        }
        this.printCond = true;
        this.skipCreateCode = true;
      }
      if (!this.noENDM) this.assemble(this.line, error, true);
      this.guard();
      pos = tempFP;
    }
    this.skipCreateCode = false;
    this.macroNestLevel--;
    this.lineIdent = 'm'.repeat(this.macroNestLevel);
    this.skipList = true;
  }

  // ---- structured assembly (STRUCTURED.CPP) ---------------------------------------
  assembleStc(line) {
    const error = { v: OK };
    const saved = this.lineIdent;
    this.lineIdent = saved + 's';
    if (!this.SEXflag) this.skipList = true;
    else if (!(this.macroNestLevel > 0 && this.skipList === true)) this.skipList = false;
    const savedLine = this.line;
    this.line = line;
    this.assemble(line, error);
    this.line = savedLine;
    this.lineIdent = saved;
  }
  outCmpBcc(token, last, label) {
    let error = OK, or = 0, n = 0, stcCmp, extent;
    const t = i => token[i] ?? '';
    if (t(n)[0] === '.') {
      const c = t(n)[1];
      if (c === 'B') stcCmp = '\tCMP.B\t'; else if (c === 'W') stcCmp = '\tCMP.W\t'; else if (c === 'L') stcCmp = '\tCMP.L\t';
      else return SYNTAX;
      n++;
    } else stcCmp = '\tCMP.W\t';
    if (last[0] === '.') {
      if (last[1] === 'S') extent = '.S\t'; else if (last[1] === 'L') extent = '.L\t'; else return SYNTAX;
    } else extent = '\t';
    if (t(n + 1) === 'OR' || t(n + 3) === 'OR') { or = 1; extent = '.S\t'; }
    const a = t(n), b = t(n + 2), isReg = x => (x[0] === 'A' || x[0] === 'D') && isRegNum(at(x, 1));
    if (a[0] === '<') this.assembleStc(`\t${getBcc(a, IF_CC, or)}${extent}${label}\n`);
    else if (a[0] === '#') { this.assembleStc(`${stcCmp}${a},${b}\n`); this.assembleStc(`\t${getBcc(t(n + 1), IM_EA, or)}${extent}${label}\n`); }
    else if (b[0] === '#') { this.assembleStc(`${stcCmp}${b},${a}\n`); this.assembleStc(`\t${getBcc(t(n + 1), EA_IM, or)}${extent}${label}\n`); }
    else if (isReg(a)) { this.assembleStc(`${stcCmp}${b},${a}\n`); this.assembleStc(`\t${getBcc(t(n + 1), RN_EA, or)}${extent}${label}\n`); }
    else if (isReg(b)) { this.assembleStc(`${stcCmp}${a},${b}\n`); this.assembleStc(`\t${getBcc(t(n + 1), EA_RN, or)}${extent}${label}\n`); }
    else if (a[0] === '(' && a[3] === ')' && a[4] === '+') { this.assembleStc(`${stcCmp}${a},${b}\n`); this.assembleStc(`\t${getBcc(t(n + 1), RN_EA, or)}${extent}${label}\n`); }
    else error = SYNTAX;
    return error;
  }
  d_asmStructure(size, label, arg, e) {
    if (label) this.define(label, this.loc, this.pass2, true, e);
    const capLine = strcap(this.line);
    if (this.pass2 && this.listFlag && !(this.macroNestLevel > 0 && this.skipList === true)) {
      this.listLoc();
      this.listLine(this.line, this.macroNestLevel > 0 ? this.lineIdent : '');
    }
    const token = tokenize(capLine, '. \t\n');
    const t = i => token[i] ?? '';
    const sub = i => token.slice(i);
    let n = 2;
    if (t(n)[0] === '.') n = 3;
    const findEnd = word => {
      for (let i = 3; i <= LAST_TOKEN; i++) if (t(i) === word) return { found: true, end: t(i + 1).slice(0, 3) };
      return { found: false, end: '' };
    };
    const pop = () => (this.stcStack.length ? this.stcStack.pop() : 0xFFFFFFFF);
    const merge = code => NEWERROR(e, code);
    const op = t(1).toUpperCase();
    try {
      if (op === 'IF') {
        let stcLabel = stcName(this.stcLabelI);
        const { found, end } = findEnd('THEN');
        if (!found) merge(THEN_EXPECTED);
        merge(this.outCmpBcc(sub(2), end, stcLabel));
        if (t(n + 1) === 'OR' || t(n + 3) === 'OR') {
          const first = stcLabel;
          this.stcLabelI++;
          stcLabel = stcName(this.stcLabelI);
          merge(this.outCmpBcc(sub(t(n + 1) === 'OR' ? n + 2 : n + 4), end, stcLabel));
          this.assembleStc(`${first}\n`);
        } else if (t(n + 1) === 'AND') merge(this.outCmpBcc(sub(n + 2), end, stcLabel));
        else if (t(n + 3) === 'AND') merge(this.outCmpBcc(sub(n + 4), end, stcLabel));
        this.stcStack.push(this.stcLabelI);
        this.stcLabelI++;
        this.skipList = true;
      }
      if (t(1) === 'ELSE') {
        const elseLbl = pop();
        if (((elseLbl & stcMask) >>> 0) !== stcMaskI) merge(NO_IF);
        let extent = '\t';
        if (t(2)[0] === '.') {
          if (t(2)[1] === 'S') extent = '.S\t'; else if (t(2)[1] === 'L') extent = '.L\t'; else merge(SYNTAX);
        }
        this.assembleStc(`\tBRA${extent}${stcName(this.stcLabelI)}\n`);
        this.stcStack.push(this.stcLabelI);
        this.stcLabelI++;
        this.assembleStc(`${stcName(elseLbl)}\n`);
        this.skipList = true;
      }
      if (t(1) === 'ENDI') {
        const lbl = pop();
        if (((lbl & stcMask) >>> 0) !== stcMaskI) merge(NO_IF);
        this.assembleStc(`${stcName(lbl)}\n`);
        this.skipList = true;
      }
      if (t(1) === 'WHILE') {
        this.assembleStc(`${stcName(this.stcLabelW)}\n`);
        this.stcStack.push(this.stcLabelW);
        this.stcLabelW++;
        let stcLabel = stcName(this.stcLabelW);
        const { found, end } = findEnd('DO');
        if (!found) merge(DO_EXPECTED);
        if (t(n) !== '<T>') {
          merge(this.outCmpBcc(sub(2), end, stcLabel));
          if (t(n + 1) === 'OR' || t(n + 3) === 'OR') {
            const first = stcLabel;
            this.stcLabelW++;
            stcLabel = stcName(this.stcLabelW);
            merge(this.outCmpBcc(sub(t(n + 1) === 'OR' ? n + 2 : n + 4), end, stcLabel));
            this.assembleStc(`${first}\n`);
          } else if (t(n + 1) === 'AND') merge(this.outCmpBcc(sub(n + 2), end, stcLabel));
          else if (t(n + 3) === 'AND') merge(this.outCmpBcc(sub(n + 4), end, stcLabel));
        }
        this.stcStack.push(this.stcLabelW);
        this.stcLabelW++;
        this.skipList = true;
      }
      if (t(1) === 'ENDW') {
        const endwLbl = pop();
        if (((endwLbl & stcMask) >>> 0) !== stcMaskW) merge(NO_WHILE);
        const whileLbl = pop();
        this.assembleStc(`\tBRA\t${stcName(whileLbl)}\n`);
        this.assembleStc(`${stcName(endwLbl)}\n`);
        this.skipList = true;
      }
      if (t(1) === 'REPEAT') {
        this.assembleStc(`${stcName(this.stcLabelR)}\n`);
        this.stcStack.push(this.stcLabelR);
        this.stcLabelR++;
        this.skipList = true;
      }
      if (t(1) === 'UNTIL') {
        const untilLbl = pop();
        if (((untilLbl & stcMask) >>> 0) !== stcMaskR) merge(NO_REPEAT);
        const stcLabel2 = stcName(untilLbl), stcLabel = stcName(this.stcLabelR);
        const { found, end } = findEnd('DO');
        if (!found) merge(DO_EXPECTED);
        if (t(n + 1) === 'OR' || t(n + 3) === 'OR') {
          merge(this.outCmpBcc(sub(2), end, stcLabel));
          const err = this.outCmpBcc(sub(t(n + 1) === 'OR' ? n + 2 : n + 4), end, stcLabel2);
          this.assembleStc(`${stcLabel}\n`);
          this.stcLabelR++;
          merge(err);
        } else {
          merge(this.outCmpBcc(sub(2), end, stcLabel2));
          if (t(n + 1) === 'AND') merge(this.outCmpBcc(sub(n + 2), end, stcLabel2));
          else if (t(n + 3) === 'AND') merge(this.outCmpBcc(sub(n + 4), end, stcLabel2));
        }
        this.skipList = true;
      }
      if (t(1) === 'FOR') {
        const { found, end } = findEnd('DO');
        if (!found) merge(DO_EXPECTED);
        let extent = '\t', sizeStr = '.W\t';
        if (end[0] === '.') { if (end[1] === 'S') extent = '.S\t'; else if (end[1] === 'L') extent = '.L\t'; else merge(SYNTAX); }
        if (t(2)[0] === '.') {
          const c = t(2)[1];
          if (c === 'B') sizeStr = '.B\t'; else if (c === 'W') sizeStr = '.W\t'; else if (c === 'L') sizeStr = '.L\t'; else merge(SYNTAX);
        }
        if (t(n + 2) !== t(n)) this.assembleStc(`\tMOVE${sizeStr}${t(n + 2)},${t(n)}\n`);
        const stcLabel = stcName(this.stcLabelF);
        this.stcLabelF++;
        const stcLabel2 = stcName(this.stcLabelF);
        this.assembleStc(`\tBRA${extent}${stcLabel2}\n`);
        this.stcStack.push(this.stcLabelF);
        this.assembleStc(`${stcLabel}\n`);
        const down = t(n + 3) === 'DOWNTO';
        this.forStack.push(`\t${down ? 'BGE' : 'BLE'}${extent}${stcLabel}\n`);
        this.forStack.push(`\tCMP${sizeStr}${t(n + 4)},${t(n)}\n`);
        this.forStack.push(t(n + 5) === 'BY' ? `\t${down ? 'SUB' : 'ADD'}${sizeStr}${t(n + 6)},${t(n)}\n` : `\t${down ? 'SUB' : 'ADD'}${sizeStr}#1,${t(n)}\n`);
        this.stcLabelF++;
        this.skipList = true;
      }
      if (t(1) === 'ENDF') {
        const endfLbl = pop();
        if (((endfLbl & stcMask) >>> 0) !== stcMaskF) merge(NO_FOR);
        else {
          this.assembleStc(this.forStack.pop() ?? '');
          this.assembleStc(`${stcName(endfLbl)}\n`);
          this.assembleStc(this.forStack.pop() ?? '');
          this.assembleStc(this.forStack.pop() ?? '');
        }
        this.skipList = true;
      }
      if (t(1) === 'DBLOOP') {
        if (t(2)[0] !== 'D') merge(SYNTAX);
        if (at(t(2), 1) < '0' || at(t(2), 1) > '9' || t(3)[0] !== '=') merge(SYNTAX);
        this.dbStack.push(at(t(2), 1));
        if (t(2) !== t(4)) this.assembleStc(`\tMOVE\t${t(4)},${t(2)}\n`);
        this.assembleStc(`${stcName(this.stcLabelD)}\n`);
        this.stcStack.push(this.stcLabelD);
        this.stcLabelD++;
        this.skipList = true;
      }
      if (t(1) === 'UNLESS') {
        const unlessLbl = pop();
        if (((unlessLbl & stcMask) >>> 0) !== stcMaskD) merge(NO_DBLOOP);
        const stcLabel = `\tD${this.dbStack.pop() ?? ''},${stcName(unlessLbl)}`;
        if (t(n) === '<F>' || t(2) === '') this.assembleStc(`\tDBRA${stcLabel}\n`);
        else {
          let sizeStr = '.W\t';
          if (t(2)[0] === '.') {
            const c = t(2)[1];
            if (c === 'B') sizeStr = '.B\t'; else if (c === 'W') sizeStr = '.W\t'; else if (c === 'L') sizeStr = '.L\t'; else merge(SYNTAX);
          }
          const a = t(n), b = t(n + 2), isReg = x => (x[0] === 'A' || x[0] === 'D') && isRegNum(at(x, 1));
          if (a[0] === '<') this.assembleStc(`\tD${getBcc(a, IF_CC, 0)}${stcLabel}\n`);
          else if (a[0] === '#') { this.assembleStc(`\tCMP${sizeStr}${a},${b}\n`); this.assembleStc(`\tD${getBcc(t(n + 1), IM_EA, 0)}${stcLabel}\n`); }
          else if (b[0] === '#') { this.assembleStc(`\tCMP${sizeStr}${b},${a}\n`); this.assembleStc(`\tD${getBcc(t(n + 1), EA_IM, 0)}${stcLabel}\n`); }
          else if (isReg(a)) { this.assembleStc(`\tCMP${sizeStr}${b},${a}\n`); this.assembleStc(`\tD${getBcc(t(n + 1), RN_EA, 0)}${stcLabel}\n`); }
          else if (isReg(b)) { this.assembleStc(`\tCMP${sizeStr}${a},${b}\n`); this.assembleStc(`\tD${getBcc(t(n + 1), EA_RN, 0)}${stcLabel}\n`); }
          else merge(SYNTAX);
        }
        this.skipList = true;
      }
    } catch (error) {
      if (String(error?.message).startsWith('Assembly is too large')) throw error;
      merge(SYNTAX);
    }
  }

  // ---- driver ----------------------------------------------------------------------
  entryAddress() {
    if (this.startAddress !== null) return this.startAddress;
    let low = Infinity;
    for (const address of this.image.keys()) if (address < low) low = address;
    return Number.isFinite(low) ? low : 0;
  }
  run68k() {
    this.diagnostics = []; this.instructions = []; this.memoryMaps = [];
    this.image = new Map(); this.srec = []; this.listing = []; this.work = 0;
    this.sRecord = ''; this.byteCount = 0; this.lineFlag = false; this.objAddr = 0;
    this.failMessage = '';
    // The S0 header EASy68K writes: "68KPROG   20CREATED BY EASY68K".
    this.srec.push('S021000036384B50524F47202020323043524541544544204259204541535936384B' + hex(~[...Buffer_fromHex('21000036384B50524F47202020323043524541544544204259204541535936384B')].reduce((a, b) => a + b, 0) & 0xFF, 2));
    this.listing.push('00000000 Starting Address\n', 'Assembler used: EASy68K Editor/Assembler v5.16.01 (Web68K port)\n', `Created On: ${new Date().toLocaleString()}\n\n`);
    this.processFile();
    this.finishObj();
    this.listing.push('\n');
    this.listing.push(this.errorCount > 0 ? `${this.errorCount} error${this.errorCount > 1 ? 's' : ''} detected\n` : 'No errors detected\n');
    this.listing.push(this.warningCount > 0 ? `${this.warningCount} warning${this.warningCount > 1 ? 's' : ''} generated\n` : 'No warnings generated\n');
    if (this.CREflag) {
      this.listing.push('\n\nSYMBOL TABLE INFORMATION\n', 'Symbol-name         Value\n', '-------------------------\n');
      const hashOf = n => (isupper(n[0]) ? code(n[0]) - 65 : 26);
      const names = [...this.symbols.keys()].sort((a, b) => hashOf(a) - hashOf(b) || strcmp(a, b));
      for (const name of names) this.listing.push(`${name.padEnd(18)}  ${hexN(this.symbols.get(name).value, 1)}\n`);
    }
    this.listing[0] = `${hex(this.startAddress ?? 0, 8)} Starting Address\n`;
  }
}

function Buffer_fromHex(text) {
  const out = [];
  for (let i = 0; i < text.length; i += 2) out.push(parseInt(text.slice(i, i + 2), 16));
  return out;
}

function precedence(op) {
  switch (op) {
    case '+': case '-': return 1;
    case '&': case '!': case '|': case '^': return 3;
    case '>': case '<': return 4;
    case '*': case '/': case '\\': return 2;
    default: return 0;
  }
}
function doOp(a, b, op, r) {
  switch (op) {
    case '+': r.value = (a + b) | 0; return OK;
    case '-': r.value = (a - b) | 0; return OK;
    case '&': r.value = a & b; return OK;
    case '!': case '|': r.value = a | b; return OK;
    case '^': r.value = a ^ b; return OK;
    case '>': r.value = (a >>> b) | 0; return OK;
    case '<': r.value = a << b; return OK;
    case '*': r.value = Math.imul(a, b); return OK;
    case '/': if (b !== 0) { r.value = (a / b) | 0; return OK; } return DIV_BY_ZERO;
    case '\\': if (b !== 0) { r.value = (a % b) | 0; return OK; } return DIV_BY_ZERO;
  }
  return INV_OPERATOR;
}

/**
 * Assemble a project. `files` maps names to source text, `binaries` maps
 * names to bytes for INCBIN. Returns the S-record, listing, memory image,
 * instruction map, symbols and diagnostics.
 */
export function assembleProgram({ files = {}, binaries = {}, entry, bitFields = false, warnings = true } = {}) {
  const fileName = entry && Object.hasOwn(files, entry) ? entry : Object.keys(files)[0] ?? 'main.X68';
  const asm = new Assembler({ files, binaries, entry: fileName, bitFields, warnings });
  try {
    asm.run68k();
  } catch (error) {
    asm.diagnostics ??= [];
    asm.diagnostics.push({ severity: 'error', code: 'internal_error', message: error.message || String(error), location: { file: fileName, line: Math.max(0, (asm.lineNum ?? 1) - 1), column: 0, endColumn: 1 }, related: [] });
  }
  const errors = asm.diagnostics.filter(d => d.severity === 'error');
  let low = Infinity, high = -1;
  for (const address of asm.image.keys()) { if (address < low) low = address; if (address > high) high = address; }
  const symbols = {};
  for (const s of asm.symbols.values()) {
    if (/^_[0-9A-F]{8}$/.test(s.name)) continue;
    symbols[s.name] = { name: s.name, kind: s.kind, value: s.value >>> 0, location: s.location ?? { file: fileName, line: 0, column: 0 } };
  }
  return {
    ok: errors.length === 0,
    diagnostics: asm.diagnostics,
    srec: asm.srec.join('\r\n') + '\r\n',
    listing: asm.listing.join(''),
    image: asm.image,
    entry: asm.entryAddress() >>> 0,
    base: Number.isFinite(low) ? low : 0,
    end: high,
    bytes: asm.image.size,
    instructions: asm.instructions,
    symbols,
    memoryMaps: asm.memoryMaps ?? [],
    bitFields: !!asm.BITflag,
    entryFile: fileName,
    errorCount: asm.errorCount ?? errors.length,
    warningCount: asm.warningCount ?? 0,
  };
}
