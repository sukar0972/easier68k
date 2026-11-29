// Runs the assembler off the page's main thread.
import { assembleProgram } from './assembler.js';

self.onmessage = event => {
  try { self.postMessage(assembleProgram(event.data)); }
  catch (error) { self.postMessage({ ok: false, error: error.message || String(error), diagnostics: [] }); }
};
