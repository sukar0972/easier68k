// Types for test/ide/ide.js (the Bombadil spec is TypeScript; the driver is plain JS).
type InPage<Args extends unknown[]> = (document: Document, window: Window, ...args: Args) => Promise<void>;

export declare const PROGRAMS: Record<string, string>;
export declare const TOKENS: string[];
export declare const ACTIONS: {
  load: InPage<[source: string]>;
  mutate: InPage<[kind: string, n: number, token: string]>;
  key: InPage<[name: string]>;
  sim: InPage<[action: string]>;
  view: InPage<[view: string]>;
  file: InPage<[cmd: string, reply: string]>;
  switch: InPage<[n: number]>;
  answer: InPage<[text: string]>;
  cursor: InPage<[line: number]>;
  cloud: InPage<[kind: string, arg: string]>;
};
export type IdeState = {
  ready: boolean; editorTab: boolean; simTab: boolean; startupError: boolean;
  editor: string | null; autosaveLabel: string | null; status: string | null;
  storedOk: boolean; storedActive: string | null; storedText: string | null;
  activeFileLabel: string | null; activeTreeFiles: string[]; treeFiles: string[]; dataFiles: string[];
  storedFiles: string[]; storedBreakpoints: string[]; storedLineCounts: Record<string, number>; storedSources: Record<string, string>;
  simPc: string | null; cpuPc: string | null; simStatus: string | null; runButton: string | null;
  runDisabled: boolean | null; reloadEnabled: boolean; stepEnabled: boolean; undoEnabled: boolean;
  executed: number; traceRows: number; console: string; terminalInput: boolean; diagnostics: string[];
  traceView: boolean; registers: string[]; sr: string | null; problemBadge: number; problemErrors: number;
  statusSourceCount: number; treeSourceCount: number; breakpointBadge: number; breakpointRows: number | null;
  memoryMismatch: string[];
  accountControls: string[]; signedOutButton: boolean; cloudUser: string | null; cloudLoaded: boolean;
  cloudOwners: Record<string, Record<string, string>> | null; cloudConflicts: number;
  cloudAction: { kind: string; arg: string | null; file: string | null; ok: boolean; attempted: boolean; text: string | null; status: string | null } | null;
};
export declare const READERS: {
  ide: (document: Document, window: Window) => IdeState;
  registers: (document: Document) => Record<string, unknown>;
  memory: (document: Document) => string[];
  breakpoints: (document: Document, window: Window) => { stored: string[]; badge: number; gutter: number[]; rows: string[] };
};
