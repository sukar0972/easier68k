/**
 * The condition a `Bcc`, `DBcc` or `Scc` tests.
 *
 * The aliases have no variant of their own: `hs` is [`Condition::CarryClear`]
 * and `lo` is [`Condition::CarrySet`], which is why `bhs` prints back as `bcc`
 * (`tests/corpus/README.md`, "Condition codes").
 * @enum {0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15}
 */
export const Condition = Object.freeze({
    /**
     * `t`, always.
     */
    True: 0, "0": "True",
    /**
     * `f`, never. `dbra` is `dbf`.
     */
    False: 1, "1": "False",
    /**
     * `hi`, unsigned greater than.
     */
    High: 2, "2": "High",
    /**
     * `ls`, unsigned less than or equal.
     */
    LowOrSame: 3, "3": "LowOrSame",
    /**
     * `cc`, also written `hs`: carry clear.
     */
    CarryClear: 4, "4": "CarryClear",
    /**
     * `cs`, also written `lo`: carry set.
     */
    CarrySet: 5, "5": "CarrySet",
    /**
     * `ne`, not equal.
     */
    NotEqual: 6, "6": "NotEqual",
    /**
     * `eq`, equal.
     */
    Equal: 7, "7": "Equal",
    /**
     * `vc`, overflow clear.
     */
    OverflowClear: 8, "8": "OverflowClear",
    /**
     * `vs`, overflow set.
     */
    OverflowSet: 9, "9": "OverflowSet",
    /**
     * `pl`, positive.
     */
    Plus: 10, "10": "Plus",
    /**
     * `mi`, negative.
     */
    Minus: 11, "11": "Minus",
    /**
     * `ge`, signed greater than or equal.
     */
    GreaterThanOrEqual: 12, "12": "GreaterThanOrEqual",
    /**
     * `lt`, signed less than.
     */
    LessThan: 13, "13": "LessThan",
    /**
     * `gt`, signed greater than.
     */
    GreaterThan: 14, "14": "GreaterThan",
    /**
     * `le`, signed less than or equal.
     */
    LessThanOrEqual: 15, "15": "LessThanOrEqual",
});

export class Cpu {
    static __wrap(ptr) {
        const obj = Object.create(Cpu.prototype);
        obj.__wbg_ptr = ptr;
        CpuFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        CpuFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_cpu_free(ptr, 0);
    }
    /**
     * Address register `index`. It throws an `InvalidArgument` for an index
     * past 7.
     * @param {number} index
     * @returns {Register}
     */
    wasm_get_a_reg(index) {
        const ret = wasm.cpu_wasm_get_a_reg(this.__wbg_ptr, index);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return Register.__wrap(ret[0]);
    }
    /**
     * @returns {Uint32Array}
     */
    wasm_get_a_regs_value() {
        const ret = wasm.cpu_wasm_get_a_regs_value(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * @returns {Flags}
     */
    wasm_get_ccr() {
        const ret = wasm.cpu_wasm_get_ccr(this.__wbg_ptr);
        return Flags.__wrap(ret);
    }
    /**
     * Data register `index`. It throws an `InvalidArgument` for an index past
     * 7, where it used to panic and leave the module unusable.
     * @param {number} index
     * @returns {Register}
     */
    wasm_get_d_reg(index) {
        const ret = wasm.cpu_wasm_get_d_reg(this.__wbg_ptr, index);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return Register.__wrap(ret[0]);
    }
    /**
     * @returns {Uint32Array}
     */
    wasm_get_d_regs_value() {
        const ret = wasm.cpu_wasm_get_d_regs_value(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * The whole status register, `$2700` before a program has run.
     * @returns {number}
     */
    wasm_get_sr() {
        const ret = wasm.cpu_wasm_get_sr(this.__wbg_ptr);
        return ret;
    }
}
if (Symbol.dispose) Cpu.prototype[Symbol.dispose] = Cpu.prototype.free;

export class Debugger {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        DebuggerFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_debugger_free(ptr, 0);
    }
}
if (Symbol.dispose) Debugger.prototype[Symbol.dispose] = Debugger.prototype.free;

export class Flags {
    static __wrap(ptr) {
        const obj = Object.create(Flags.prototype);
        obj.__wbg_ptr = ptr;
        FlagsFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        FlagsFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_flags_free(ptr, 0);
    }
}
if (Symbol.dispose) Flags.prototype[Symbol.dispose] = Flags.prototype.free;

export class Interpreter {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        InterpreterFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_interpreter_free(ptr, 0);
    }
    /**
     * Answers the pending interrupt, which is `answerInterrupt(answer)`.
     *
     * It throws a [`RuntimeError`] and changes nothing whenever
     * [`answer_interrupt`](Interpreter::answer_interrupt) refuses the answer,
     * and with an `InvalidAnswer` when the value is not an `InterruptResult`
     * at all — a number where a typed line is a string, say. The interrupt
     * still waits after a refusal. A file read's bytes are taken as a
     * `Uint8Array`, or an array of numbers.
     * @param {any} value
     */
    wasm_answer_interrupt(value) {
        const ret = wasm.interpreter_wasm_answer_interrupt(this.__wbg_ptr, value);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Opens a Poke, which is `beginPoke()`. It throws when one is already
     * open and when an instruction is executing.
     */
    wasm_begin_poke() {
        const ret = wasm.interpreter_wasm_begin_poke(this.__wbg_ptr);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * @returns {boolean}
     */
    wasm_can_undo() {
        const ret = wasm.interpreter_wasm_can_undo(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Closes the open Poke, which is `endPoke()`, and answers whether it
     * recorded a step. It throws when no Poke is open.
     * @returns {boolean}
     */
    wasm_end_poke() {
        const ret = wasm.interpreter_wasm_end_poke(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] !== 0;
    }
    /**
     * @returns {any}
     */
    wasm_get_call_stack() {
        const ret = wasm.interpreter_wasm_get_call_stack(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {Condition} cond
     * @returns {boolean}
     */
    wasm_get_condition_value(cond) {
        const ret = wasm.interpreter_wasm_get_condition_value(this.__wbg_ptr, cond);
        return ret !== 0;
    }
    /**
     * @returns {Cpu}
     */
    wasm_get_cpu_snapshot() {
        const ret = wasm.interpreter_wasm_get_cpu_snapshot(this.__wbg_ptr);
        return Cpu.__wrap(ret);
    }
    /**
     * The pending [`Interrupt`] as `{type, value}`, or `null` when there is
     * none. A file write's bytes are a `Uint8Array`.
     * @returns {any}
     */
    wasm_get_current_interrupt() {
        const ret = wasm.interpreter_wasm_get_current_interrupt(this.__wbg_ptr);
        return ret;
    }
    /**
     * The [`Location`] of the instruction the program counter is on, as
     * `{ file, line, column, end_column }`, or `null` when it is on none.
     * @returns {any}
     */
    wasm_get_current_location() {
        const ret = wasm.interpreter_wasm_get_current_location(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {Flags} flag
     * @returns {boolean}
     */
    wasm_get_flag(flag) {
        _assertClass(flag, Flags);
        var ptr0 = flag.__destroy_into_raw();
        const ret = wasm.interpreter_wasm_get_flag(this.__wbg_ptr, ptr0);
        return ret !== 0;
    }
    /**
     * @returns {Uint8Array}
     */
    wasm_get_flags_as_array() {
        const ret = wasm.interpreter_wasm_get_flags_as_array(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * @returns {number}
     */
    wasm_get_flags_as_number() {
        const ret = wasm.interpreter_wasm_get_flags_as_number(this.__wbg_ptr);
        return ret;
    }
    /**
     * The [`InputSettings`] of tasks 12 and 16, `{echo, prompt, line_feed}`.
     * @returns {any}
     */
    wasm_get_input_settings() {
        const ret = wasm.interpreter_wasm_get_input_settings(this.__wbg_ptr);
        return ret;
    }
    /**
     * @param {number} address
     * @returns {any}
     */
    wasm_get_instruction_at(address) {
        const ret = wasm.interpreter_wasm_get_instruction_at(this.__wbg_ptr, address);
        return ret;
    }
    /**
     * @returns {any}
     */
    wasm_get_last_instruction() {
        const ret = wasm.interpreter_wasm_get_last_instruction(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    wasm_get_last_line_address() {
        const ret = wasm.interpreter_wasm_get_last_line_address(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {any}
     */
    wasm_get_last_step() {
        const ret = wasm.interpreter_wasm_get_last_step(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    wasm_get_last_step_id() {
        const ret = wasm.interpreter_wasm_get_last_step_id(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {any}
     */
    wasm_get_next_instruction() {
        const ret = wasm.interpreter_wasm_get_next_instruction(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    wasm_get_pc() {
        const ret = wasm.interpreter_wasm_get_pc(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {any}
     */
    wasm_get_previous_mutations() {
        const ret = wasm.interpreter_wasm_get_previous_mutations(this.__wbg_ptr);
        return ret;
    }
    /**
     * The register's value at `size`. It throws an `InvalidArgument` for a
     * register that is not `{type: 'Data' | 'Address', value: 0 to 7}`.
     * @param {any} reg
     * @param {Size} size
     * @returns {number}
     */
    wasm_get_register_value(reg, size) {
        const ret = wasm.interpreter_wasm_get_register_value(this.__wbg_ptr, reg, size);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * @returns {number}
     */
    wasm_get_sp() {
        const ret = wasm.interpreter_wasm_get_sp(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * The whole status register, `$2700` before a program has run.
     *
     * Its low byte is the condition codes as the processor numbers them
     * (extend 16, negative 8, zero 4, overflow 2, carry 1), which is **not**
     * the bitfield [`Interpreter::wasm_get_flags_as_number`] answers: that one
     * is this crate's own and the editor has always read it.
     * @returns {number}
     */
    wasm_get_sr() {
        const ret = wasm.interpreter_wasm_get_sr(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    wasm_get_stack_top() {
        const ret = wasm.interpreter_wasm_get_stack_top(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {InterpreterStatus}
     */
    wasm_get_status() {
        const ret = wasm.interpreter_wasm_get_status(this.__wbg_ptr);
        return ret;
    }
    /**
     * Why the program ended, a [`Termination`] as `{type, value}`, or `null`
     * while it has not.
     * @returns {any}
     */
    wasm_get_termination() {
        const ret = wasm.interpreter_wasm_get_termination(this.__wbg_ptr);
        return ret;
    }
    /**
     * The newest `count` steps, newest first: the instructions that have run
     * and the Pokes made between them, each saying which it is in its `kind`.
     * @param {number} count
     * @returns {any}
     */
    wasm_get_undo_history(count) {
        const ret = wasm.interpreter_wasm_get_undo_history(this.__wbg_ptr, count);
        return ret;
    }
    /**
     * @returns {boolean}
     */
    wasm_has_reached_bottom() {
        const ret = wasm.interpreter_wasm_has_reached_bottom(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @returns {boolean}
     */
    wasm_has_terminated() {
        const ret = wasm.interpreter_wasm_has_terminated(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * An Interpreter over the Program of `assembly`, which is
     * `new Interpreter(program, options)`.
     *
     * It **throws** when the assembly built no Program, because there is
     * nothing to run and a caller that has not looked at its Diagnostics is a
     * caller with a bug. `options` is 1.4.2's
     * `{ keep_history, history_size }`; `null` and `undefined` mean the
     * defaults.
     *
     * The Program is copied out of the assembly, so the same assembly can be
     * run again — which is what restarting a program in the editor does — and
     * so that nothing the Interpreter does can reach the Diagnostics beside
     * it.
     * @param {WasmAssembly} assembly
     * @param {any} options
     */
    constructor(assembly, options) {
        _assertClass(assembly, WasmAssembly);
        const ret = wasm.interpreter_wasm_new(assembly.__wbg_ptr, options);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        InterpreterFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {number} address
     * @param {number} size
     * @returns {Uint8Array}
     */
    wasm_read_memory_bytes(address, size) {
        const ret = wasm.interpreter_wasm_read_memory_bytes(this.__wbg_ptr, address, size);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * @returns {InterpreterStatus}
     */
    wasm_run() {
        const ret = wasm.interpreter_wasm_run(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * `breakpoints` is an array of `{ file, line }`, a Location without its
     * columns. `skip_breakpoint_at_pc` defaults to `true`, the "continue"
     * behaviour described on [`Interpreter::run_with_breakpoints`].
     * @param {any} breakpoints
     * @param {number | null} [limit]
     * @param {boolean | null} [skip_breakpoint_at_pc]
     * @returns {InterpreterStatus}
     */
    wasm_run_with_breakpoints(breakpoints, limit, skip_breakpoint_at_pc) {
        const ret = wasm.interpreter_wasm_run_with_breakpoints(this.__wbg_ptr, breakpoints, isLikeNone(limit) ? Number.MAX_SAFE_INTEGER : (limit) >>> 0, isLikeNone(skip_breakpoint_at_pc) ? 0xFFFFFF : skip_breakpoint_at_pc ? 1 : 0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * @param {number} limit
     * @returns {InterpreterStatus}
     */
    wasm_run_with_limit(limit) {
        const ret = wasm.interpreter_wasm_run_with_limit(this.__wbg_ptr, limit);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Writes the register at `size`, into the open Poke if there is one. It
     * throws an `InvalidArgument` for a register that is not one.
     * @param {any} reg
     * @param {number} value
     * @param {Size} size
     */
    wasm_set_register_value(reg, value, size) {
        const ret = wasm.interpreter_wasm_set_register_value(this.__wbg_ptr, reg, value, size);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Run one instruction and answer the status the Interpreter is left in.
     *
     * 1.4.2 serialised that status through `serde` and declared the result a
     * `[instruction, status]` pair, which it never was: the pair had gone
     * before the type was written, and a caller that destructured it read the
     * second character of the string `"Running"`. It answers the same
     * `InterpreterStatus` as [`wasm_run`](Interpreter::wasm_run) now, and
     * `wasm_step_only_status`, which existed to work around it, is gone.
     * @returns {InterpreterStatus}
     */
    wasm_step() {
        const ret = wasm.interpreter_wasm_step(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * @returns {any}
     */
    wasm_undo() {
        const ret = wasm.interpreter_wasm_undo(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @param {number} address
     * @param {Uint8Array} bytes
     */
    wasm_write_memory_bytes(address, bytes) {
        const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.interpreter_wasm_write_memory_bytes(this.__wbg_ptr, address, ptr0, len0);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
}
if (Symbol.dispose) Interpreter.prototype[Symbol.dispose] = Interpreter.prototype.free;

/**
 * @enum {0 | 1 | 2 | 3 | 4}
 */
export const InterpreterStatus = Object.freeze({
    Running: 0, "0": "Running",
    Interrupt: 1, "1": "Interrupt",
    Terminated: 2, "2": "Terminated",
    TerminatedWithException: 3, "3": "TerminatedWithException",
    /**
     * Execution stopped at `simhalt`. Calling any run or step method resumes
     * at the following instruction.
     *
     * This variant is last because wasm-bindgen exports this enum as numbers;
     * keeping the older variants in place preserves their public values.
     */
    Paused: 4, "4": "Paused",
});

export class Memory {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        MemoryFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_memory_free(ptr, 0);
    }
    /**
     * @param {number} address
     * @param {number} size
     * @returns {Uint8Array}
     */
    wasm_read_bytes(address, size) {
        const ret = wasm.memory_wasm_read_bytes(this.__wbg_ptr, address, size);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
}
if (Symbol.dispose) Memory.prototype[Symbol.dispose] = Memory.prototype.free;

export class Register {
    static __wrap(ptr) {
        const obj = Object.create(Register.prototype);
        obj.__wbg_ptr = ptr;
        RegisterFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        RegisterFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_register_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    wasm_get_byte() {
        const ret = wasm.register_wasm_get_byte(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    wasm_get_long() {
        const ret = wasm.register_wasm_get_long(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    wasm_get_word() {
        const ret = wasm.register_wasm_get_word(this.__wbg_ptr);
        return ret;
    }
}
if (Symbol.dispose) Register.prototype[Symbol.dispose] = Register.prototype.free;

/**
 * The width an instruction works at, in bytes.
 *
 * The numbers are the widths themselves, so `Size::Long as usize` is 4.
 * @enum {1 | 2 | 4}
 */
export const Size = Object.freeze({
    /**
     * One byte, `.b`.
     */
    Byte: 1, "1": "Byte",
    /**
     * Two bytes, `.w`.
     */
    Word: 2, "2": "Word",
    /**
     * Four bytes, `.l`.
     */
    Long: 4, "4": "Long",
});

/**
 * Which way a `movem` moves its registers.
 * @enum {0 | 1}
 */
export const TargetDirection = Object.freeze({
    /**
     * The registers are written to memory (`movem.l d0-d2,-(a7)`).
     */
    ToMemory: 0, "0": "ToMemory",
    /**
     * The registers are read back from memory (`movem.l (a7)+,d0-d2`).
     */
    FromMemory: 1, "1": "FromMemory",
});

/**
 * What the Assembler made of a Project, held on the WebAssembly side.
 *
 * It is [`Assembly`] behind a handle: the Diagnostics are read out of it as
 * plain objects, and the [`Program`] stays here, where the Interpreter can
 * take a copy of it without it ever crossing into JavaScript. One assembly
 * builds any number of Interpreters, which is what restarting a program does.
 *
 * JavaScript owns the handle and must `free()` it; the `ts-lib` wrapper does
 * that for the caller as soon as it knows there is no Program to keep.
 */
export class WasmAssembly {
    static __wrap(ptr) {
        const obj = Object.create(WasmAssembly.prototype);
        obj.__wbg_ptr = ptr;
        WasmAssemblyFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmAssemblyFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmassembly_free(ptr, 0);
    }
    /**
     * Every Diagnostic as a plain object
     * (`{ severity, code, message, hint, location, related }`), in source
     * order.
     * @returns {any}
     */
    wasm_get_diagnostics() {
        const ret = wasm.wasmassembly_wasm_get_diagnostics(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @returns {any}
     */
    wasm_get_instruction_addresses() {
        const ret = wasm.wasmassembly_wasm_get_instruction_addresses(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Every assembled instruction address, in ascending order, or `null`
     * when the source did not build a Program.
     *
     * This is a compact index for editor features that annotate the whole
     * build. The full instructions remain on the WebAssembly side and are
     * still read individually through the Interpreter.
     * @returns {Uint32Array}
     */
    wasm_get_layout_items() {
        const ret = wasm.wasmassembly_wasm_get_layout_items(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * What the built Program says about itself ([`ProgramInfo`]), or `null`
     * when the source did not build one.
     *
     * The instructions themselves stay on this side: the Interpreter answers
     * `wasm_get_instruction_at` for the one the editor is looking at, and a
     * program of ten thousand instructions is not worth copying into
     * JavaScript to show a symbol table.
     * @returns {any}
     */
    wasm_get_program_info() {
        const ret = wasm.wasmassembly_wasm_get_program_info(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Whether a Diagnostic stopped the Program from being built.
     * @returns {boolean}
     */
    wasm_has_errors() {
        const ret = wasm.wasmassembly_wasm_has_errors(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Whether there is a Program, which is the same question the other way
     * round: a Program exists exactly when no Diagnostic is an error.
     * @returns {boolean}
     */
    wasm_has_program() {
        const ret = wasm.wasmassembly_wasm_has_program(this.__wbg_ptr);
        return ret !== 0;
    }
}
if (Symbol.dispose) WasmAssembly.prototype[Symbol.dispose] = WasmAssembly.prototype.free;

/**
 * Assemble a Project: `files` is an object of path to `string` (a source File)
 * or `Uint8Array` (a binary File), and `entry` is the path of the Entry file.
 *
 * This is `S68k.assemble`. It always answers a [`WasmAssembly`] — a source
 * that does not build asks for its Diagnostics and drops it — and throws only
 * when `files` is not the object it says it is, which is a mistake in the
 * caller and not in the program being assembled.
 *
 * An Entry file that is missing, or that is binary, is itself a Diagnostic
 * (`unreadable_file`), so the editor's "the file you are looking at has been
 * renamed" is a message in the list like any other. So is a File named by an
 * `include` or an `incbin` line that the object has not got: everything the
 * assembly reads is in `files`, and nothing here touches a disk.
 * @param {SourceFiles} files
 * @param {string} entry
 * @returns {WasmAssembly}
 */
export function wasm_assemble(files, entry) {
    const ptr0 = passStringToWasm0(entry, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.wasm_assemble(files, ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return WasmAssembly.__wrap(ret[0]);
}

/**
 * Every Mnemonic s68k assembles, with the shapes it may be written in.
 *
 * This is `S68k.instructionTable`, for documentation that wants the forms
 * from the assembler that checks them rather than from a copy. It is the
 * [instruction table](assembler::instructions::table) read as data: the
 * implemented rows in the table's order, each Form with its Addressing modes
 * by name. The rows s68k refuses (`rte`, `stop`, `reset`) have no Forms and
 * are left out.
 * @returns {any}
 */
export function wasm_get_instruction_table() {
    const ret = wasm.wasm_get_instruction_table();
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * Read one Source line into its four fields, for the editor's hover.
 *
 * This is `S68k.parseLine`, which replaces 1.4.2's `lexOne`. It never throws
 * and never reports anything: a line out of its File cannot know a Symbol, an
 * address or an instruction's operand rules, so what comes back is what was
 * *written* — the Label, the Operation with its size, every Operand with its
 * Addressing mode, and the Comment — each with the columns it covers, so that
 * the editor can say what is under the cursor.
 * @param {string} text
 * @returns {any}
 */
export function wasm_parse_line(text) {
    const ptr0 = passStringToWasm0(text, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.wasm_parse_line(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}
export function __wbg_Error_30c8987f7c2ed4e2(arg0, arg1) {
    const ret = Error(getStringFromWasm0(arg0, arg1));
    return ret;
}
export function __wbg_Number_14af1003b8dd5ead(arg0) {
    const ret = Number(arg0);
    return ret;
}
export function __wbg_String_8564e559799eccda(arg0, arg1) {
    const ret = String(arg1);
    const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len1 = WASM_VECTOR_LEN;
    getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
    getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
}
export function __wbg___wbindgen_bigint_get_as_i64_a2383202b9353e4c(arg0, arg1) {
    const v = arg1;
    const ret = typeof(v) === 'bigint' ? v : undefined;
    getDataViewMemory0().setBigInt64(arg0 + 8 * 1, isLikeNone(ret) ? BigInt(0) : ret, true);
    getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
}
export function __wbg___wbindgen_boolean_get_5b446f51afd21013(arg0) {
    const v = arg0;
    const ret = typeof(v) === 'boolean' ? v : undefined;
    return isLikeNone(ret) ? 0xFFFFFF : ret ? 1 : 0;
}
export function __wbg___wbindgen_debug_string_4687d8d8c2017d52(arg0, arg1) {
    const ret = debugString(arg1);
    const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len1 = WASM_VECTOR_LEN;
    getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
    getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
}
export function __wbg___wbindgen_in_92f62ee1427d9e49(arg0, arg1) {
    const ret = arg0 in arg1;
    return ret;
}
export function __wbg___wbindgen_is_bigint_b123553bed3bb382(arg0) {
    const ret = typeof(arg0) === 'bigint';
    return ret;
}
export function __wbg___wbindgen_is_function_1f9d30630b8b1d3d(arg0) {
    const ret = typeof(arg0) === 'function';
    return ret;
}
export function __wbg___wbindgen_is_null_e343b7d08827ba72(arg0) {
    const ret = arg0 === null;
    return ret;
}
export function __wbg___wbindgen_is_object_3c45d4f2dde4e749(arg0) {
    const val = arg0;
    const ret = typeof(val) === 'object' && val !== null;
    return ret;
}
export function __wbg___wbindgen_is_string_90b56bc79aad6f6c(arg0) {
    const ret = typeof(arg0) === 'string';
    return ret;
}
export function __wbg___wbindgen_is_undefined_8865fb403f8fe9d8(arg0) {
    const ret = arg0 === undefined;
    return ret;
}
export function __wbg___wbindgen_jsval_eq_02babf21faa37971(arg0, arg1) {
    const ret = arg0 === arg1;
    return ret;
}
export function __wbg___wbindgen_jsval_loose_eq_677f21e468d6b461(arg0, arg1) {
    const ret = arg0 == arg1;
    return ret;
}
export function __wbg___wbindgen_number_get_2e0e7dee9f701a71(arg0, arg1) {
    const obj = arg1;
    const ret = typeof(obj) === 'number' ? obj : undefined;
    getDataViewMemory0().setFloat64(arg0 + 8 * 1, isLikeNone(ret) ? 0 : ret, true);
    getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
}
export function __wbg___wbindgen_string_get_0380ccaa2f57f0d9(arg0, arg1) {
    const obj = arg1;
    const ret = typeof(obj) === 'string' ? obj : undefined;
    var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    var len1 = WASM_VECTOR_LEN;
    getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
    getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
}
export function __wbg___wbindgen_throw_41e9ee4f547fc59a(arg0, arg1) {
    throw new Error(getStringFromWasm0(arg0, arg1));
}
export function __wbg_call_6137034ef55c9d0f() { return handleError(function (arg0, arg1) {
    const ret = arg0.call(arg1);
    return ret;
}, arguments); }
export function __wbg_codePointAt_20b9e085cc95f8b0(arg0, arg1) {
    const ret = arg0.codePointAt(arg1 >>> 0);
    return ret;
}
export function __wbg_done_b41a1d26cdb37fb6(arg0) {
    const ret = arg0.done;
    return ret;
}
export function __wbg_entries_fb6397112b1de25f(arg0) {
    const ret = Object.entries(arg0);
    return ret;
}
export function __wbg_error_757e9472f8410341(arg0, arg1) {
    let deferred0_0;
    let deferred0_1;
    try {
        deferred0_0 = arg0;
        deferred0_1 = arg1;
        console.error(getStringFromWasm0(arg0, arg1));
    } finally {
        wasm.__wbindgen_free(deferred0_0, deferred0_1, 1);
    }
}
export function __wbg_fromCodePoint_269d9850f097439d() { return handleError(function (arg0) {
    const ret = String.fromCodePoint(arg0 >>> 0);
    return ret;
}, arguments); }
export function __wbg_from_296ca31f8d0f1c52(arg0) {
    const ret = Array.from(arg0);
    return ret;
}
export function __wbg_get_658f6698067d9515() { return handleError(function (arg0, arg1) {
    const ret = Reflect.get(arg0, arg1);
    return ret;
}, arguments); }
export function __wbg_get_6c896e0571ddae51(arg0, arg1) {
    const ret = arg0[arg1 >>> 0];
    return ret;
}
export function __wbg_get_unchecked_288889d017702237(arg0, arg1) {
    const ret = arg0[arg1 >>> 0];
    return ret;
}
export function __wbg_get_with_ref_key_6412cf3094599694(arg0, arg1) {
    const ret = arg0[arg1];
    return ret;
}
export function __wbg_instanceof_ArrayBuffer_a99f175873e5d9b8(arg0) {
    let result;
    try {
        result = arg0 instanceof ArrayBuffer;
    } catch (_) {
        result = false;
    }
    const ret = result;
    return ret;
}
export function __wbg_instanceof_Map_b2611749102d7ba3(arg0) {
    let result;
    try {
        result = arg0 instanceof Map;
    } catch (_) {
        result = false;
    }
    const ret = result;
    return ret;
}
export function __wbg_instanceof_Object_67a83cdc00c5d141(arg0) {
    let result;
    try {
        result = arg0 instanceof Object;
    } catch (_) {
        result = false;
    }
    const ret = result;
    return ret;
}
export function __wbg_instanceof_Uint8Array_828cef2aaacafc31(arg0) {
    let result;
    try {
        result = arg0 instanceof Uint8Array;
    } catch (_) {
        result = false;
    }
    const ret = result;
    return ret;
}
export function __wbg_isArray_e15a2ff68ffdbef2(arg0) {
    const ret = Array.isArray(arg0);
    return ret;
}
export function __wbg_isSafeInteger_717808ad6a54bd9e(arg0) {
    const ret = Number.isSafeInteger(arg0);
    return ret;
}
export function __wbg_iterator_e3c31c892080e444() {
    const ret = Symbol.iterator;
    return ret;
}
export function __wbg_length_78dac82682e59660(arg0) {
    const ret = arg0.length;
    return ret;
}
export function __wbg_length_7f3c00c40364105e(arg0) {
    const ret = arg0.length;
    return ret;
}
export function __wbg_length_d4bdea10311bd9cf(arg0) {
    const ret = arg0.length;
    return ret;
}
export function __wbg_new_1dbf7428bba60a42(arg0) {
    const ret = new Uint8Array(arg0);
    return ret;
}
export function __wbg_new_227d7c05414eb861() {
    const ret = new Error();
    return ret;
}
export function __wbg_new_28744009d011f847() {
    const ret = new Map();
    return ret;
}
export function __wbg_new_617a8cdb8bb1130e() {
    const ret = new Object();
    return ret;
}
export function __wbg_new_ee2291f50781bf1d() {
    const ret = new Array();
    return ret;
}
export function __wbg_next_33784799010f1bbe(arg0) {
    const ret = arg0.next;
    return ret;
}
export function __wbg_next_f4aac29c42af995c() { return handleError(function (arg0) {
    const ret = arg0.next();
    return ret;
}, arguments); }
export function __wbg_prototypesetcall_bc27214492979395(arg0, arg1, arg2) {
    Uint8Array.prototype.set.call(getArrayU8FromWasm0(arg0, arg1), arg2);
}
export function __wbg_set_6ae97e73113c4f0b(arg0, arg1, arg2) {
    const ret = arg0.set(arg1, arg2);
    return ret;
}
export function __wbg_set_6be42768c690e380(arg0, arg1, arg2) {
    arg0[arg1] = arg2;
}
export function __wbg_set_bea140a88be9b277(arg0, arg1, arg2) {
    arg0[arg1 >>> 0] = arg2;
}
export function __wbg_stack_3b0d974bbf31e44f(arg0, arg1) {
    const ret = arg1.stack;
    const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len1 = WASM_VECTOR_LEN;
    getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
    getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
}
export function __wbg_value_f3c585ee8f5ba40c(arg0) {
    const ret = arg0.value;
    return ret;
}
export function __wbindgen_generic_0000000000000001(arg0) {
    // Cast intrinsic for `F64 -> Externref`.
    const ret = arg0;
    return ret;
}
export function __wbindgen_generic_0000000000000002(arg0) {
    // Cast intrinsic for `I64 -> Externref`.
    const ret = arg0;
    return ret;
}
export function __wbindgen_generic_0000000000000003(arg0, arg1) {
    // Cast intrinsic for `Ref(Slice(U8)) -> NamedExternref("Uint8Array")`.
    const ret = getArrayU8FromWasm0(arg0, arg1);
    return ret;
}
export function __wbindgen_generic_0000000000000004(arg0, arg1) {
    // Cast intrinsic for `Ref(String) -> Externref`.
    const ret = getStringFromWasm0(arg0, arg1);
    return ret;
}
export function __wbindgen_generic_0000000000000005(arg0) {
    // Cast intrinsic for `U64 -> Externref`.
    const ret = BigInt.asUintN(64, arg0);
    return ret;
}
export function __wbindgen_init_externref_table() {
    const table = wasm.__wbindgen_externrefs;
    const offset = table.grow(4);
    table.set(0, undefined);
    table.set(offset + 0, undefined);
    table.set(offset + 1, null);
    table.set(offset + 2, true);
    table.set(offset + 3, false);
}
const CpuFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_cpu_free(ptr, 1));
const DebuggerFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_debugger_free(ptr, 1));
const FlagsFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_flags_free(ptr, 1));
const InterpreterFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_interpreter_free(ptr, 1));
const MemoryFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_memory_free(ptr, 1));
const RegisterFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_register_free(ptr, 1));
const WasmAssemblyFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmassembly_free(ptr, 1));

function addToExternrefTable0(obj) {
    const idx = wasm.__externref_table_alloc();
    wasm.__wbindgen_externrefs.set(idx, obj);
    return idx;
}

function _assertClass(instance, klass) {
    if (!(instance instanceof klass)) {
        throw new Error(`expected instance of ${klass.name}`);
    }
}

function debugString(val) {
    // primitive types
    const type = typeof val;
    if (type == 'number' || type == 'boolean' || val == null) {
        return  `${val}`;
    }
    if (type == 'string') {
        return `"${val}"`;
    }
    if (type == 'symbol') {
        const description = val.description;
        if (description == null) {
            return 'Symbol';
        } else {
            return `Symbol(${description})`;
        }
    }
    if (type == 'function') {
        const name = val.name;
        if (typeof name == 'string' && name.length > 0) {
            return `Function(${name})`;
        } else {
            return 'Function';
        }
    }
    // objects
    if (Array.isArray(val)) {
        const length = val.length;
        let debug = '[';
        if (length > 0) {
            debug += debugString(val[0]);
        }
        for(let i = 1; i < length; i++) {
            debug += ', ' + debugString(val[i]);
        }
        debug += ']';
        return debug;
    }
    // Test for built-in
    const builtInMatches = /\[object ([^\]]+)\]/.exec(toString.call(val));
    let className;
    if (builtInMatches && builtInMatches.length > 1) {
        className = builtInMatches[1];
    } else {
        // Failed to match the standard '[object ClassName]'
        return toString.call(val);
    }
    if (className == 'Object') {
        // we're a user defined class or Object
        // JSON.stringify avoids problems with cycles, and is generally much
        // easier than looping through ownProperties of `val`.
        try {
            return 'Object(' + JSON.stringify(val) + ')';
        } catch (_) {
            return 'Object';
        }
    }
    // errors
    if (val instanceof Error) {
        return `${val.name}: ${val.message}\n${val.stack}`;
    }
    // TODO we could test for more things here, like `Set`s and `Map`s.
    return className;
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

function getStringFromWasm0(ptr, len) {
    return decodeText(ptr >>> 0, len);
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function handleError(f, args) {
    try {
        return f.apply(this, args);
    } catch (e) {
        const idx = addToExternrefTable0(e);
        wasm.__wbindgen_exn_store(idx);
    }
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(ptr, len) {
    numBytesDecoded += len;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
        cachedTextDecoder.decode();
        numBytesDecoded = len;
    }
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;


let wasm;
export function __wbg_set_wasm(val) {
    wasm = val;
}
