// Builds the Sim68K oracle: EASy68K's own CPU sources (Sim68Kv5.16.1, GPL)
// with the Windows user interface replaced by stubs. The sources in src/ were
// made from the bundled zip by prepare.py; see README.md here.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export function buildOracle() {
  const src = join(here, 'src'), bin = join(here, 'bin'), out = join(bin, 'sim68k-oracle');
  const sources = readdirSync(src).filter(f => f.endsWith('.cpp')).map(f => join(src, f));
  const newest = Math.max(...readdirSync(src).map(f => statSync(join(src, f)).mtimeMs));
  if (existsSync(out) && statSync(out).mtimeMs >= newest) return out;
  try {
    mkdirSync(bin, { recursive: true });
    execFileSync('g++', ['-O1', '-fpermissive', '-w', '-no-pie', '-o', out, ...sources], { stdio: 'pipe' });
    return out;
  } catch { return null; }
}
