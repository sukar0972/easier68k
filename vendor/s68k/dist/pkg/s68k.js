/* @ts-self-types="./s68k.d.ts" */
import * as wasm from "./s68k_bg.wasm";
import { __wbg_set_wasm } from "./s68k_bg.js";

__wbg_set_wasm(wasm);
wasm.__wbindgen_start();
export {
    Condition, Cpu, Debugger, Flags, Interpreter, InterpreterStatus, Memory, Register, Size, TargetDirection, WasmAssembly, wasm_assemble, wasm_get_instruction_table, wasm_parse_line
} from "./s68k_bg.js";
