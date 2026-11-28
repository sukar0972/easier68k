import { mkdtempSync, copyFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const work=mkdtempSync(join(tmpdir(),'web68k-core-build-'));
const revision='10fb0ef1a17a57342686834dac330b9b57f789ea';
const run=(command,args)=>execFileSync(command,args,{cwd:work,stdio:'inherit'});
try{
  run('git',['init','--quiet']);
  run('git',['remote','add','origin','https://github.com/Specy/s68k.git']);
  run('git',['fetch','--quiet','--depth','1','origin',revision]);
  run('git',['checkout','--quiet','--detach','FETCH_HEAD']);
  copyFileSync(join(root,'vendor/s68k/Cargo.lock'),join(work,'Cargo.lock'));
  run('git',['apply',join(root,'patches/s68k-correctness.patch')]);
  run('npm',['exec','--yes','--package=wasm-pack@0.15.0','--','wasm-pack','build','--release','--no-opt','--target','bundler','--out-dir',join(work,'built')]);
  for(const name of readdirSync(join(work,'built')).filter(name=>name.startsWith('s68k'))){
    copyFileSync(join(work,'built',name),join(root,'vendor/s68k/dist/pkg',name));
  }
}finally{rmSync(work,{recursive:true,force:true});}
