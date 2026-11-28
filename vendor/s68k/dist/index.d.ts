import { Breakpoint, Condition, Cpu as RawCpu, Diagnostic, ExecutionStep, ExecutionStepKind, FileDialogMode, FileExistence, Flags, InputSettings, InstructionForm, InstructionInfo, InstructionLine, Interpreter as RawInterpreter, InterpreterOptions, InterpreterStatus, Interrupt, InterruptResult, KeyStateRequest, KeyStateResult, LineSpan, Location, MutationOperation, OpenedFile, ParsedComment, ParsedLabel, ParsedLine, ParsedLineKind, ParsedOperand, ParsedOperation, ParsedText, PokeWrite, ProgramInfo, ProgramSymbol, Register as RawRegister, RegisterOperand, RelatedLocation, RuntimeError, Severity, Size, StackFrame, Termination, WasmAssembly as RawAssembly } from './pkg/s68k.js';
/** The path a bare source string is filed under, and the entry file's default. */
export declare const DEFAULT_ENTRY_PATH = "main.m68k";
/**
 * The files of a project: a root-relative path with `/` separators, to the text
 * of a source file or to the bytes of a binary one.
 *
 * `include` reads a source file and `incbin` either kind, so the bytes of a
 * sprite or a table go in as a `Uint8Array` under the path the program names.
 */
export type SourceFiles = Record<string, string | Uint8Array>;
/**
 * What to assemble: one source string, or the files of a project and the path
 * of the entry file to start from.
 *
 * Every other file is reached from the entry file through `include` or `incbin`
 * or is not read at all.
 */
export type AssemblySource = string | {
    files: SourceFiles;
    entry: string;
};
export type AssembleOptions = {
    /**
     * The path of the entry file. It names the file every diagnostic points at,
     * so pass the real name of the buffer when assembling one string. Defaults
     * to the project's own `entry`, or to `main.m68k` for a bare string.
     */
    entry?: string;
};
/**
 * What the assembler made of a project: everything it found, and the program
 * when there is one.
 *
 * `program` is present exactly when no diagnostic is an error, so live checking
 * reads `diagnostics` and ignores the rest.
 */
export type AssemblyResult = {
    diagnostics: Diagnostic[];
    program?: Program;
};
export declare enum RegisterType {
    Data = 0,
    Address = 1
}
export declare class Register {
    private register;
    constructor(register: RawRegister);
    getLong(): number;
    getWord(): number;
    getByte(): number;
}
export declare class Cpu {
    cpu: RawCpu;
    constructor(cpu: RawCpu);
    getRegistersValues(): number[];
    /** Throws an `InvalidArgument` for a register number past 7. */
    getRegister(register: number, type: RegisterType): Register;
    getRegisterValue(register: number, type: RegisterType): number;
    /**
     * The whole status register as it was when the snapshot was taken; see
     * {@link Interpreter.getSr}.
     */
    getSr(): number;
}
export type InterruptHandler = (interrupt: Interrupt) => Promise<InterruptResult> | void;
/**
 * A program ready to run: the instructions with their addresses, the initial
 * contents of memory, the symbols and the entry point.
 *
 * It is a handle on the WebAssembly side and holds memory there, so call
 * {@link Program.dispose} when it is no longer needed. The same program can
 * build any number of interpreters, which is what restarting a run does.
 */
export declare class Program {
    private assembly;
    private info;
    /** Wraps what {@link S68k.assemble} built; not meant to be called directly. */
    constructor(assembly: RawAssembly);
    /** The handle the interpreter is built from. */
    getRaw(): RawAssembly;
    /** Entry point, end address, instruction count and every symbol. */
    getInfo(): ProgramInfo;
    /** The address the program starts running at. */
    getEntryPoint(): number;
    /** One past the last byte of the last instruction. */
    getEndAddress(): number;
    getInstructionCount(): number;
    getLayoutItems(): Uint32Array;
    /** Every assembled instruction address, in ascending order. */
    getInstructionAddresses(): number[];
    /** Every symbol of the program, by full name. */
    getSymbols(): Record<string, ProgramSymbol>;
    /** Give back the memory the program holds on the WebAssembly side. */
    dispose(): void;
}
/** What {@link Interpreter.runWithBreakpoints} does with the breakpoint the program counter is on. */
export type RunWithBreakpointsOptions = {
    /**
     * `true` (the default) runs the instruction the program counter is on even
     * when a breakpoint names it, which is what "continue" from a breakpoint
     * needs; `false` stops before it, having run nothing.
     */
    skipBreakpointAtPc?: boolean;
};
export declare class Interpreter {
    private interpreter;
    /**
     * An interpreter over `program`, ready to run from its entry point.
     *
     * `options` defaults to a history of 100 steps, which is what undo needs;
     * pass `{ keep_history: false, history_size: 0 }` to run without one.
     */
    constructor(program: Program, options?: InterpreterOptions);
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
    answerInterrupt(interruptResult: InterruptResult): void;
    /**
     * Why the program ended, or null while it has not: task 9, the end of the
     * program, a `Terminate` answer, or the runtime error it ended with. Undoing
     * the step that ended it takes the end back.
     */
    getTermination(): Termination | null;
    /**
     * How the read tasks show what is typed: the echo of task 12, the input
     * prompt and the line feed after Enter of task 16, all on when a program
     * starts. A host reads them when a read task waits.
     */
    getInputSettings(): InputSettings;
    /**
     * Run one instruction and answer the resulting status. If `SIMHALT`
     * paused the program, this resumes at the following instruction.
     */
    step(): InterpreterStatus;
    /** @deprecated the same call as {@link Interpreter.step}, which answers the status too. */
    stepGetStatus(): InterpreterStatus;
    /**
     * Write bytes into memory.
     *
     * Inside a poke ({@link Interpreter.beginPoke}) the bytes it overwrites are
     * journaled, so undo puts them back; outside one it is a direct write that
     * records nothing, which is what a testcase's preset memory needs.
     */
    writeMemoryBytes(address: number, data: Uint8Array): void;
    /**
     * Open a poke: everything {@link Interpreter.setRegisterValue} and
     * {@link Interpreter.writeMemoryBytes} write until {@link Interpreter.endPoke}
     * becomes one step of the same history the instructions use, undone by one
     * {@link Interpreter.undo} like any other.
     *
     * Throws when a poke is already open and when an instruction is executing,
     * which includes an interrupt waiting for its answer.
     */
    beginPoke(): void;
    /**
     * Close the open poke and answer whether it recorded a step.
     *
     * A poke that wrote nothing, or only values that were already there,
     * records none and answers false; so does one made by an interpreter that
     * keeps no history. Throws when no poke is open.
     */
    endPoke(): boolean;
    /** The instruction that has just run, or null before the first step. */
    getLastInstruction(): InstructionLine | null;
    /**
     * Revert the newest step of the history, instruction or poke alike, and
     * answer it. Undoing a poke puts back every value it wrote and touches
     * nothing else.
     */
    undo(): ExecutionStep;
    getPreviousMutations(): MutationOperation[] | null;
    /**
     * Identity of the newest retained step, instruction or poke, or 0 before
     * execution. A poke has an id of its own, so this moves past it.
     */
    getLastStepId(): number;
    stepWithInterruptHandler(onInterrupt: InterruptHandler): Promise<InterpreterStatus>;
    getConditionValue(condition: Condition): boolean;
    getCpuSnapshot(): Cpu;
    /** The interrupt waiting for its answer, or null. A file write's bytes are a `Uint8Array`. */
    getCurrentInterrupt(): Interrupt | null;
    getPc(): number;
    getStackTop(): number;
    getSp(): number;
    getFlagsAsArray(): boolean[];
    getFlagsAsBitfield(): number;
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
    getSr(): number;
    readMemoryBytes(address: number, length: number): Uint8Array;
    getFlag(flag: Flags): boolean;
    /**
     * Where the instruction the program counter is on was written, or null when
     * it is on none. Replaces 1.4.2's `getCurrentLineIndex`, which could only
     * ever answer a line of one file.
     */
    getCurrentLocation(): Location | null;
    /** The address of the instruction being executed, or 0 before the first step. */
    getCurrentInstructionAddress(): number;
    canUndo(): boolean;
    getCallStack(): StackFrame[];
    /**
     * The newest `amount` steps of the history, newest first. A poke is one of
     * them, in its place among the instructions, told apart by its `kind`.
     */
    getUndoHistory(amount: number): ExecutionStep[];
    getInstructionAt(address: number): InstructionLine | null;
    getStatus(): InterpreterStatus;
    /** Throws an `InvalidArgument` for a register that is not `{type: 'Data' | 'Address', value: 0 to 7}`. */
    getRegisterValue(register: RegisterOperand, size?: Size): number;
    /**
     * Write a register.
     *
     * Inside a poke ({@link Interpreter.beginPoke}) the write is journaled into
     * it; outside one it is direct and records nothing.
     */
    setRegisterValue(register: RegisterOperand, value: number, size?: Size): void;
    getNextInstruction(): InstructionLine | null;
    hasTerminated(): boolean;
    hasReachedBottom(): boolean;
    /** Run until the program pauses, requests an interrupt, or terminates. */
    run(): InterpreterStatus;
    /** Like {@link Interpreter.run}, but execute at most `limit` instructions. */
    runWithLimit(limit: number): InterpreterStatus;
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
    runWithBreakpoints(breakpoints: Breakpoint[], limit?: number, { skipBreakpointAtPc }?: RunWithBreakpointsOptions): InterpreterStatus;
    runWithInterruptHandler(onInterrupt: InterruptHandler): Promise<InterpreterStatus>;
    /** Give back the memory the interpreter holds on the WebAssembly side. */
    dispose(): void;
}
/**
 * The assembler: the front end that turns source files into a program and
 * diagnostics.
 *
 * Every entry point is static; there is nothing to construct.
 */
export declare class S68k {
    private constructor();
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
    static assemble(source: AssemblySource, options?: AssembleOptions): AssemblyResult;
    /**
     * Read one source line into its four fields, for hover and highlighting.
     *
     * It never throws and never reports anything: a line out of its file cannot
     * know a symbol, an address or an instruction's operand rules, so what comes
     * back is what was written, each part with the columns it covers. Replaces
     * 1.4.2's `lexOne`.
     */
    static parseLine(text: string): ParsedLine;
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
    static instructionTable(): InstructionInfo[];
}
export declare enum Flag {
    Carry = 2,
    Overflow = 4,
    Zero = 8,
    Negative = 16,
    Extend = 32
}
export declare function ccrToFlags(ccr: number): {
    carry: number;
    overflow: number;
    zero: number;
    negative: number;
    extend: number;
};
export declare function ccrToFlagsArray(ccr: number): number[];
export type ExecutionStepInternal = {
    id: number;
    /** An instruction the program ran, or a poke the host made between two of them. */
    kind: ExecutionStepKind;
    mutations: MutationOperation[];
    /** What a poke wrote, old and new; empty on an instruction. */
    writes: PokeWrite[];
    pc: number;
    old_ccr: string;
    new_ccr: string;
    /** The whole status register before the step; a number, not a bitfield name. */
    old_sr: number;
    /** The whole status register after it. */
    new_sr: number;
    location?: Location;
};
export { RawAssembly, RawInterpreter, RawCpu, RawRegister, Breakpoint, Condition, Diagnostic, ExecutionStep, ExecutionStepKind, FileDialogMode, FileExistence, Flags, InputSettings, InstructionForm, InstructionInfo, InstructionLine, InterpreterOptions, InterpreterStatus, Interrupt, InterruptResult, KeyStateRequest, KeyStateResult, LineSpan, Location, MutationOperation, OpenedFile, ParsedComment, ParsedLabel, ParsedLine, ParsedLineKind, ParsedOperand, ParsedOperation, ParsedText, PokeWrite, ProgramInfo, ProgramSymbol, RegisterOperand, RelatedLocation, RuntimeError, Severity, Size, StackFrame, Termination, };
