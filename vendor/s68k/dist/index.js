import { Condition, Cpu as RawCpu, Flags, Interpreter as RawInterpreter, InterpreterStatus, Register as RawRegister, Size, WasmAssembly as RawAssembly, wasm_assemble, wasm_get_instruction_table, wasm_parse_line } from './pkg/s68k.js';
/** The path a bare source string is filed under, and the entry file's default. */
export const DEFAULT_ENTRY_PATH = 'main.m68k';
export var RegisterType;
(function (RegisterType) {
    RegisterType[RegisterType["Data"] = 0] = "Data";
    RegisterType[RegisterType["Address"] = 1] = "Address";
})(RegisterType || (RegisterType = {}));
export class Register {
    constructor(register) {
        this.register = register;
    }
    getLong() {
        return this.register.wasm_get_long();
    }
    getWord() {
        return this.register.wasm_get_word();
    }
    getByte() {
        return this.register.wasm_get_byte();
    }
}
export class Cpu {
    constructor(cpu) {
        this.cpu = cpu;
    }
    getRegistersValues() {
        const aReg = this.cpu.wasm_get_a_regs_value();
        const dReg = this.cpu.wasm_get_d_regs_value();
        return [...dReg, ...aReg];
    }
    /** Throws an `InvalidArgument` for a register number past 7. */
    getRegister(register, type) {
        if (type == RegisterType.Data) {
            return new Register(this.cpu.wasm_get_d_reg(register));
        }
        else {
            return new Register(this.cpu.wasm_get_a_reg(register));
        }
    }
    getRegisterValue(register, type) {
        return this.getRegister(register, type).getLong();
    }
    /**
     * The whole status register as it was when the snapshot was taken; see
     * {@link Interpreter.getSr}.
     */
    getSr() {
        return this.cpu.wasm_get_sr();
    }
}
/**
 * A program ready to run: the instructions with their addresses, the initial
 * contents of memory, the symbols and the entry point.
 *
 * It is a handle on the WebAssembly side and holds memory there, so call
 * {@link Program.dispose} when it is no longer needed. The same program can
 * build any number of interpreters, which is what restarting a run does.
 */
export class Program {
    /** Wraps what {@link S68k.assemble} built; not meant to be called directly. */
    constructor(assembly) {
        this.info = null;
        this.assembly = assembly;
    }
    /** The handle the interpreter is built from. */
    getRaw() {
        return this.assembly;
    }
    /** Entry point, end address, instruction count and every symbol. */
    getInfo() {
        if (this.info === null) {
            this.info = this.assembly.wasm_get_program_info();
        }
        return this.info;
    }
    /** The address the program starts running at. */
    getEntryPoint() {
        return this.getInfo().entryPoint;
    }
    /** One past the last byte of the last instruction. */
    getEndAddress() {
        return this.getInfo().endAddress;
    }
    getInstructionCount() {
        return this.getInfo().instructionCount;
    }
    getLayoutItems() {
        return this.assembly.wasm_get_layout_items();
    }
    /** Every assembled instruction address, in ascending order. */
    getInstructionAddresses() {
        return this.assembly.wasm_get_instruction_addresses();
    }
    /** Every symbol of the program, by full name. */
    getSymbols() {
        return this.getInfo().symbols;
    }
    /** Give back the memory the program holds on the WebAssembly side. */
    dispose() {
        this.assembly.free();
    }
}
export class Interpreter {
    /**
     * An interpreter over `program`, ready to run from its entry point.
     *
     * `options` defaults to a history of 100 steps, which is what undo needs;
     * pass `{ keep_history: false, history_size: 0 }` to run without one.
     */
    constructor(program, options = { keep_history: true, history_size: 100 }) {
        this.interpreter = new RawInterpreter(program.getRaw(), options);
    }
    /**
     * Answer the pending interrupt, which finishes the instruction that raised
     * it.
     *
     * Every interrupt is answered by the `InterruptResult` of its own `type`. A
     * display task has nothing to answer but that `type`: the text it carries is
     * ready to display, decoded from Windows-1252 and formatted the way EASy68K
     * formats it. A read task is answered with what was typed, as it was typed —
     * the line for `ReadKeyboardString`, `ReadNumber` and
     * `DisplayStringAndReadNumber`, the key for `ReadChar` — and the interpreter
     * stores and reads it with EASy68K's rules. A file task is answered with
     * what the host's file system did, and the interpreter writes EASy68K's
     * result code for it. `{type: 'Terminate'}` answers any task and ends the
     * program.
     *
     * Throws a `RuntimeError` object, and changes nothing, when no interrupt is
     * pending (`NoPendingInterrupt`), when the answer is not the pending
     * interrupt's or not an answer at all (`InvalidAnswer`), and when what it
     * writes does not fit in memory (`OutOfBounds`); the interrupt then still
     * waits.
     */
    answerInterrupt(interruptResult) {
        this.interpreter.wasm_answer_interrupt(interruptResult);
    }
    /**
     * Why the program ended, or null while it has not: task 9, the end of the
     * program, a `Terminate` answer, or the runtime error it ended with. Undoing
     * the step that ended it takes the end back.
     */
    getTermination() {
        return this.interpreter.wasm_get_termination();
    }
    /**
     * How the read tasks show what is typed: the echo of task 12, the input
     * prompt and the line feed after Enter of task 16, all on when a program
     * starts. A host reads them when a read task waits.
     */
    getInputSettings() {
        return this.interpreter.wasm_get_input_settings();
    }
    /**
     * Run one instruction and answer the resulting status. If `SIMHALT`
     * paused the program, this resumes at the following instruction.
     */
    step() {
        return this.interpreter.wasm_step();
    }
    /** @deprecated the same call as {@link Interpreter.step}, which answers the status too. */
    stepGetStatus() {
        return this.interpreter.wasm_step();
    }
    /**
     * Write bytes into memory.
     *
     * Inside a poke ({@link Interpreter.beginPoke}) the bytes it overwrites are
     * journaled, so undo puts them back; outside one it is a direct write that
     * records nothing, which is what a testcase's preset memory needs.
     */
    writeMemoryBytes(address, data) {
        return this.interpreter.wasm_write_memory_bytes(address, data);
    }
    /**
     * Open a poke: everything {@link Interpreter.setRegisterValue} and
     * {@link Interpreter.writeMemoryBytes} write until {@link Interpreter.endPoke}
     * becomes one step of the same history the instructions use, undone by one
     * {@link Interpreter.undo} like any other.
     *
     * Throws when a poke is already open and when an instruction is executing,
     * which includes an interrupt waiting for its answer.
     */
    beginPoke() {
        this.interpreter.wasm_begin_poke();
    }
    /**
     * Close the open poke and answer whether it recorded a step.
     *
     * A poke that wrote nothing, or only values that were already there,
     * records none and answers false; so does one made by an interpreter that
     * keeps no history. Throws when no poke is open.
     */
    endPoke() {
        return this.interpreter.wasm_end_poke();
    }
    /** The instruction that has just run, or null before the first step. */
    getLastInstruction() {
        return this.interpreter.wasm_get_last_instruction();
    }
    /**
     * Revert the newest step of the history, instruction or poke alike, and
     * answer it. Undoing a poke puts back every value it wrote and touches
     * nothing else.
     */
    undo() {
        return internalExecutionStepToExecutionStep(this.interpreter.wasm_undo());
    }
    getPreviousMutations() {
        return this.interpreter.wasm_get_previous_mutations();
    }
    /**
     * Identity of the newest retained step, instruction or poke, or 0 before
     * execution. A poke has an id of its own, so this moves past it.
     */
    getLastStepId() {
        return this.interpreter.wasm_get_last_step_id();
    }
    async stepWithInterruptHandler(onInterrupt) {
        const status = this.interpreter.wasm_step();
        if (status == InterpreterStatus.Interrupt) {
            let result = await onInterrupt(this.getCurrentInterrupt());
            if (result)
                this.answerInterrupt(result);
        }
        return status;
    }
    getConditionValue(condition) {
        return this.interpreter.wasm_get_condition_value(condition);
    }
    getCpuSnapshot() {
        return new Cpu(this.interpreter.wasm_get_cpu_snapshot());
    }
    /** The interrupt waiting for its answer, or null. A file write's bytes are a `Uint8Array`. */
    getCurrentInterrupt() {
        return this.interpreter.wasm_get_current_interrupt();
    }
    getPc() {
        return this.interpreter.wasm_get_pc();
    }
    getStackTop() {
        return this.interpreter.wasm_get_stack_top();
    }
    getSp() {
        return this.interpreter.wasm_get_sp();
    }
    getFlagsAsArray() {
        return [...this.interpreter.wasm_get_flags_as_array()].map(v => v == 1);
    }
    getFlagsAsBitfield() {
        return this.interpreter.wasm_get_flags_as_number();
    }
    /**
     * The whole status register, `0x2700` before the program has run.
     *
     * Its high byte — trace, supervisor and the interrupt mask — is stored and
     * readable and has no effect: s68k runs every program as supervisor, as
     * EASy68K's simulator does. Its low byte is the condition codes as the
     * processor numbers them (extend 16, negative 8, zero 4, overflow 2,
     * carry 1), which is not the bitfield {@link Interpreter.getFlagsAsBitfield}
     * answers.
     */
    getSr() {
        return this.interpreter.wasm_get_sr();
    }
    readMemoryBytes(address, length) {
        return this.interpreter.wasm_read_memory_bytes(address, length);
    }
    getFlag(flag) {
        return this.interpreter.wasm_get_flag(flag);
    }
    /**
     * Where the instruction the program counter is on was written, or null when
     * it is on none. Replaces 1.4.2's `getCurrentLineIndex`, which could only
     * ever answer a line of one file.
     */
    getCurrentLocation() {
        return this.interpreter.wasm_get_current_location();
    }
    /** The address of the instruction being executed, or 0 before the first step. */
    getCurrentInstructionAddress() {
        return this.interpreter.wasm_get_last_line_address();
    }
    canUndo() {
        return this.interpreter.wasm_can_undo();
    }
    getCallStack() {
        return this.interpreter.wasm_get_call_stack();
    }
    /**
     * The newest `amount` steps of the history, newest first. A poke is one of
     * them, in its place among the instructions, told apart by its `kind`.
     */
    getUndoHistory(amount) {
        return this.interpreter.wasm_get_undo_history(amount).map(internalExecutionStepToExecutionStep);
    }
    getInstructionAt(address) {
        return this.interpreter.wasm_get_instruction_at(address);
    }
    getStatus() {
        return this.interpreter.wasm_get_status();
    }
    /** Throws an `InvalidArgument` for a register that is not `{type: 'Data' | 'Address', value: 0 to 7}`. */
    getRegisterValue(register, size = Size.Long) {
        return this.interpreter.wasm_get_register_value(register, size);
    }
    /**
     * Write a register.
     *
     * Inside a poke ({@link Interpreter.beginPoke}) the write is journaled into
     * it; outside one it is direct and records nothing.
     */
    setRegisterValue(register, value, size = Size.Long) {
        this.interpreter.wasm_set_register_value(register, value, size);
    }
    getNextInstruction() {
        return this.interpreter.wasm_get_next_instruction();
    }
    hasTerminated() {
        return this.interpreter.wasm_has_terminated();
    }
    hasReachedBottom() {
        return this.interpreter.wasm_has_reached_bottom();
    }
    /** Run until the program pauses, requests an interrupt, or terminates. */
    run() {
        return this.interpreter.wasm_run();
    }
    /** Like {@link Interpreter.run}, but execute at most `limit` instructions. */
    runWithLimit(limit) {
        return this.interpreter.wasm_run_with_limit(limit);
    }
    /**
     * Run until one of `breakpoints` is reached, the program pauses, requests
     * an interrupt or ends, or `limit` instructions have run.
     *
     * A breakpoint is a line of a file: a breakpoint on a comment, a directive
     * or a label alone stops nothing, and neither does one on a line of a file
     * this program was not assembled from.
     *
     * `skipBreakpointAtPc` says what a breakpoint on the instruction the
     * program counter is *already* on does, and only that one: it defaults to
     * `true`, which runs it anyway and is what makes "continue" from a
     * breakpoint move. A caller that resumes mid-program — after answering an
     * interrupt, or after its own budget ran out — passes `false`, because the
     * instruction it is about to run has not run yet and a breakpoint on it
     * has not been reported. Every breakpoint the run reaches later stops it
     * before the instruction executes, whichever value this takes.
     */
    runWithBreakpoints(breakpoints, limit, { skipBreakpointAtPc = true } = {}) {
        return this.interpreter.wasm_run_with_breakpoints(breakpoints, limit, skipBreakpointAtPc);
    }
    async runWithInterruptHandler(onInterrupt) {
        const status = this.interpreter.wasm_run();
        if (status == InterpreterStatus.Interrupt) {
            let result = await onInterrupt(this.getCurrentInterrupt());
            if (result)
                this.answerInterrupt(result);
        }
        return status;
    }
    /** Give back the memory the interpreter holds on the WebAssembly side. */
    dispose() {
        this.interpreter.free();
    }
}
/**
 * The assembler: the front end that turns source files into a program and
 * diagnostics.
 *
 * Every entry point is static; there is nothing to construct.
 */
export class S68k {
    constructor() {
    }
    /**
     * Assemble a project and answer everything found, with the program when the
     * source builds one.
     *
     * ```ts
     * const {diagnostics, program} = S68k.assemble('    move.w #1,d0')
     * const withFiles = S68k.assemble({
     *     files: {'main.x68': source, 'lib/io.x68': library, 'data/sprite.bin': bytes},
     *     entry: 'main.x68'
     * })
     * ```
     *
     * A project is assembled from its entry file down: `include` assembles
     * another file of the project where the line is, `incbin` puts a file's
     * bytes in memory, and a file the project has not got is a diagnostic
     * naming the closest one it has. Nothing here reads a disk — the files are
     * the whole of what the assembler can see.
     */
    static assemble(source, options = {}) {
        const isText = typeof source === 'string';
        const entry = options.entry ?? (isText ? DEFAULT_ENTRY_PATH : source.entry);
        const files = isText ? { [entry]: source } : source.files;
        const assembly = wasm_assemble(files, entry);
        const diagnostics = assembly.wasm_get_diagnostics();
        if (!assembly.wasm_has_program()) {
            // Nothing to run and nothing to hold on to: free the handle here so
            // that live checking, which calls this on every keystroke, leaks
            // nothing.
            assembly.free();
            return { diagnostics };
        }
        return { diagnostics, program: new Program(assembly) };
    }
    /**
     * Read one source line into its four fields, for hover and highlighting.
     *
     * It never throws and never reports anything: a line out of its file cannot
     * know a symbol, an address or an instruction's operand rules, so what comes
     * back is what was written, each part with the columns it covers. Replaces
     * 1.4.2's `lexOne`.
     */
    static parseLine(text) {
        return wasm_parse_line(text);
    }
    /**
     * Every mnemonic the assembler accepts, with the forms it may be written
     * in: per form, the addressing modes of each operand position, the sizes,
     * and whether the 68000 reserves it for supervisor mode.
     *
     * ```ts
     * S68k.instructionTable().find(({mnemonic}) => mnemonic === 'andi')?.forms[2]
     * // {operands: [["Im"], ["sr"]], sizes: ["word"], privileged: true}
     * ```
     *
     * The mnemonics come in the table's order and the forms in the order the
     * assembler tries them. Privileged is the 68000's rule: s68k runs every
     * program in supervisor mode, as EASy68K does, so a privileged form still
     * runs. Each call builds a new array.
     */
    static instructionTable() {
        return wasm_get_instruction_table();
    }
}
export var Flag;
(function (Flag) {
    Flag[Flag["Carry"] = 2] = "Carry";
    Flag[Flag["Overflow"] = 4] = "Overflow";
    Flag[Flag["Zero"] = 8] = "Zero";
    Flag[Flag["Negative"] = 16] = "Negative";
    Flag[Flag["Extend"] = 32] = "Extend";
})(Flag || (Flag = {}));
export function ccrToFlags(ccr) {
    return {
        carry: ccr & Flag.Carry,
        overflow: ccr & Flag.Overflow,
        zero: ccr & Flag.Zero,
        negative: ccr & Flag.Negative,
        extend: ccr & Flag.Extend
    };
}
export function ccrToFlagsArray(ccr) {
    return [
        ccr & Flag.Carry,
        ccr & Flag.Overflow,
        ccr & Flag.Zero,
        ccr & Flag.Negative,
        ccr & Flag.Extend
    ].map(v => Number(Boolean(v)));
}
function internalExecutionStepToExecutionStep(step) {
    return {
        ...step,
        old_ccr: {
            bits: stringCCRBitfieldToNumber(step.old_ccr)
        },
        new_ccr: {
            bits: stringCCRBitfieldToNumber(step.new_ccr)
        }
    };
}
const ccrFlags = Object.keys(Flag);
function stringCCRBitfieldToNumber(bitfield) {
    const fields = bitfield.split('|').map(v => v.trim()); // ['Carry', 'Overflow', 'Zero', 'Negative', 'Extend'] etc... the selected flags will be present
    let ccr = 0;
    for (let field of fields) {
        ccr |= Flag[field];
    }
    return ccr;
}
export { RawAssembly, RawInterpreter, RawCpu, RawRegister, Condition, Flags, InterpreterStatus, Size, };
