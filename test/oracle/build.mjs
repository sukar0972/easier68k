// Builds the EASy68K oracles from the bundled original sources (GPL): Sim68K's
// CPU (sim68k/) and Edit68K's assembler (edit68k/), with the Windows user
// interface replaced by stubs. See README.md here.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, readdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
function build(name, flags) {
  const src = join(here, name), bin = join(here, 'bin'), out = join(bin, `${name}-oracle`);
  const files = readdirSync(src);
  const sources = files.filter(f => f.endsWith('.cpp')).map(f => join(src, f));
  const newest = Math.max(...files.map(f => statSync(join(src, f)).mtimeMs));
  if (existsSync(out) && statSync(out).mtimeMs >= newest) return out;
  mkdirSync(bin, { recursive: true });
  const work = mkdtempSync(join(bin, 'build-'));
  try {
    const compiled = join(work, name);
    execFileSync('g++', ['-O1', '-fpermissive', '-w', '-no-pie', ...flags, '-o', compiled, ...sources], { stdio: 'pipe' });
    renameSync(compiled, out);
    return out;
  } catch (error) {
    if (error.code === 'ENOENT' && error.path === 'g++') return null;
    throw error;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
export const buildOracle = () => build('sim68k', []);
export const buildAssemblerOracle = () => build('edit68k', ['-fno-operator-names']);
