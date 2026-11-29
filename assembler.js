import { normalize } from 'node:path';
import { assembleProgram } from './src/asm/assembler.js';

function safeName(name) {
  const normalized = normalize(String(name || 'main.X68')).replace(/^([/\\]|\.\.(?:[/\\]|$))+/, '').replaceAll('\\', '/');
  return normalized.split('/').filter(part => part && part !== '.' && part !== '..').join('/') || 'main.X68';
}

/** Assemble a request body ({source} or {entry, files, binaries, bitFields}) with the EASy68K assembler. */
export async function assembleApi(body) {
  const fileName = safeName(body.entry || body.fileName || 'main.X68');
  const files = {};
  for (const [name, text] of Object.entries(body.files || { [fileName]: body.source || '' })) files[safeName(name)] = typeof text === 'string' ? text : Uint8Array.from(text);
  const binaries = {};
  for (const [name, b64] of Object.entries(body.binaries || {})) binaries[safeName(name)] = Uint8Array.from(Buffer.from(String(b64), 'base64'));
  const source = String(files[fileName] ?? body.source ?? '');
  const sources = {};
  for (const [name, value] of Object.entries(files)) (typeof value === 'string' ? sources : binaries)[name] = value;
  const result = assembleProgram({ files: sources, binaries, entry: fileName, bitFields: !!body.bitFields });
  if (!result.ok) return { ok: false, diagnostics: result.diagnostics, source };
  const highest = Math.max(result.end, result.entry);
  return {
    ok: true, srec: result.srec, listing: result.listing, base: result.base, entry: result.entry, end: result.end,
    bytes: result.bytes, format: highest > 0xffffff ? 'S3' : highest > 0xffff ? 'S2' : 'S1', diagnostics: result.diagnostics, source,
  };
}
