import test from 'node:test';
import assert from 'node:assert/strict';
import { Machine, Status } from '../src/machine.js';

// The oracle uses integer arithmetic and condition-code truth tables, never
// the interpreter's evaluator. Each vector executes real assembled source.
const widths = [['B',8],['W',16],['L',32]];
const limit = bits => 1n << BigInt(bits);
const mask = bits => limit(bits)-1n;
const signed = (v,bits) => v >= limit(bits)/2n ? v-limit(bits) : v;
const nz = (r,bits) => (r === 0n ? 4 : 0) | (r & (limit(bits)/2n) ? 8 : 0);
const pack = (v,bits) => Number((0xa5a55a00n & (0xffffffffn ^ mask(bits))) | (v & mask(bits))) >>> 0;
function values(bits) {
  const m=mask(bits), s=limit(bits)/2n;
  let seed=0x4d36384b;
  const random=Array.from({length:8},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return BigInt(seed)&m;});
  return [...new Set([0n,1n,2n,m,m-1n,s,s-1n,s+1n,...random])];
}
function machineFor(operation) {
  const m=new Machine();const r=m.assemble({'main.X68':` ORG $1000\nSTART MOVE.W D7,CCR\n ${operation}\n BRA START\n END START`},'main.X68');
  assert.ok(r.program,JSON.stringify(r.diagnostics));return m;
}
function seed(m,a,b,ccr) {
  m.cpu.setRegisterValue({type:'Data',value:0},a);
  m.cpu.setRegisterValue({type:'Data',value:1},b);
  m.cpu.setRegisterValue({type:'Data',value:7},ccr);
  assert.equal(m.step(),Status.Running);assert.equal(m.cpu.getSr()&31,ccr);
}
function check(m,result,ccr,context) {
  assert.equal(m.step(),Status.Running,context);
  assert.equal(m.registers()[0]>>>0,result>>>0,`${context}: D0`);
  assert.equal(m.cpu.getSr()&31,ccr,`${context}: XNZVC`);
}

for(const [suffix,bits] of widths)for(const op of ['ADD','SUB','CMP','AND','OR','EOR'])test(`independent ${op}.${suffix} result/flags boundaries and seeded vectors`,t=>{
  const m=machineFor(`${op}.${suffix} D1,D0`), vs=values(bits);let count=0;
  try{for(const a of vs)for(const b of vs)for(const initial of [0,16,31]){
    seed(m,pack(a,bits),Number(b),initial);
    let r,flags;
    if(['ADD','SUB','CMP'].includes(op)){
      const subtract=op!=='ADD',wide=subtract?a-b:a+b;r=wide&mask(bits);
      const carry=subtract?a<b:wide>=limit(bits);
      const total=subtract?signed(a,bits)-signed(b,bits):signed(a,bits)+signed(b,bits);
      const overflow=total< -limit(bits)/2n||total>=limit(bits)/2n;
      flags=nz(r,bits)|(carry?1:0)|(overflow?2:0)|(op==='CMP'?initial&16:carry?16:0);
    }else{
      r=op==='AND'?a&b:op==='OR'?a|b:a^b;flags=nz(r,bits)|(initial&16);
    }
    const expected=op==='CMP'?pack(a,bits):pack(r,bits),context=`${op}.${suffix} a=${a.toString(16)} b=${b.toString(16)} initial=${initial}`;
    check(m,expected,flags,context);
    if(count%37===0){m.undo();assert.equal(m.registers()[0]>>>0,pack(a,bits));assert.equal(m.cpu.getSr()&31,initial);check(m,expected,flags,context+' replay');}
    assert.equal(m.registers()[1]>>>0,Number(b));m.step();count++;
  }}finally{m.dispose();}t.diagnostic(`${count} independent vectors`);
});

function shift(op,input,count,bits,initial) {
  let r=input,c=0,x=!!(initial&16),v=false;
  for(let i=0;i<count;i++){
    const left=op.endsWith('L'),oldSign=!!(r&(limit(bits)/2n));
    c=left?Number((r>>BigInt(bits-1))&1n):Number(r&1n);
    const oldX=x;
    if(left)r=(r<<1n)&mask(bits);else r>>=1n;
    if(op==='ASR'&&oldSign)r|=limit(bits)/2n;
    if(op==='ASL'&&oldSign!==!!(r&(limit(bits)/2n)))v=true;
    if(op==='ROL')r|=BigInt(c);if(op==='ROR'&&c)r|=limit(bits)/2n;
    if(op==='ROXL')r|=BigInt(oldX);if(op==='ROXR'&&oldX)r|=limit(bits)/2n;
    if(!['ROL','ROR'].includes(op))x=!!c;
  }
  if(!count&&op.startsWith('ROX'))c=Number(x);
  // EASy68K's Sim68K computes ASL's V as cc_update CASE_4 does: from the top
  // count+1 bits of the operand (the shift taken modulo 32 as on x86), or set
  // when the count is the operand width or more and bit 0 is set. A real
  // 68000 differs for large counts.
  if(op==='ASL'&&count){
    const m=mask(bits),src=input&m,keep=BigInt(Number(m)>>>((count+1)&31)),top=m&~keep;
    v=(count>bits-1&&(src&1n))?true:!((top&src)===0n||(top&~src&m)===0n);
  }
  return {r,flags:nz(r,bits)|(x?16:0)|(c?1:0)|(v?2:0)};
}
for(const [suffix,bits] of widths)for(const op of ['LSL','LSR','ASL','ASR','ROL','ROR','ROXL','ROXR'])test(`independent ${op}.${suffix} counts 0 through beyond operand width`,t=>{
  const m=machineFor(`${op}.${suffix} D1,D0`);let count=0;
  try{for(const a of values(bits))for(const n of [...Array.from({length:68},(_,i)=>i),127,255])for(const initial of [0,16,31]){
    seed(m,pack(a,bits),n,initial);const expected=shift(op,a,n&63,bits,initial);
    check(m,pack(expected.r,bits),expected.flags,`${op}.${suffix} a=${a.toString(16)} count=${n} initial=${initial}`);m.step();count++;
  }}finally{m.dispose();}t.diagnostic(`${count} independent vectors`);
});

const conditions={T:()=>true,F:()=>false,HI:f=>!f.C&&!f.Z,LS:f=>f.C||f.Z,CC:f=>!f.C,CS:f=>f.C,NE:f=>!f.Z,EQ:f=>f.Z,VC:f=>!f.V,VS:f=>f.V,PL:f=>!f.N,MI:f=>f.N,GE:f=>f.N===f.V,LT:f=>f.N!==f.V,GT:f=>!f.Z&&f.N===f.V,LE:f=>f.Z||f.N!==f.V};
function condition(ccr,name){return !!conditions[name]({N:!!(ccr&8),Z:!!(ccr&4),V:!!(ccr&2),C:!!(ccr&1)});}
test('all Scc conditions across every CCR combination preserve flags and upper register bytes',t=>{
  let count=0;
  for(const name of Object.keys(conditions)){
    const m=machineFor(`S${name} D0`);
    try{for(let ccr=0;ccr<32;ccr++){
      seed(m,0xdeadbe12,0,ccr);check(m,condition(ccr,name)?0xdeadbeff:0xdeadbe00,ccr,`S${name} CCR=${ccr}`);m.step();count++;
    }}finally{m.dispose();}
  }t.diagnostic(`${count} condition vectors`);
});

test('all conditional branches and DBcc paths across every CCR combination',t=>{
  let count=0;
  for(const name of Object.keys(conditions))for(const db of [false,true]){
    if(!db&&['T','F'].includes(name))continue;
    const op=db?`DB${name} D0,TARGET`:`B${name} TARGET`;
    const m=new Machine();const r=m.assemble({'main.X68':` ORG $1000\nSTART MOVE.W D7,CCR\n ${op}\n NOP\n BRA START\nTARGET NOP\n BRA START\n END START`},'main.X68');
    assert.ok(r.program,JSON.stringify(r.diagnostics));
    try{for(let ccr=0;ccr<32;ccr++)for(const counter of db?[0,1,0xffff]:[0]){
      const original=(0xa5a50000|counter)>>>0;seed(m,original,0,ccr);m.step();
      const pass=condition(ccr,name),decrement=db&&!pass,low=decrement?(counter-1)&0xffff:counter;
      const taken=db?decrement&&low!==0xffff:pass;
      // MOVE.W D7,CCR is 2 bytes and the branch 4, so TARGET is at $100A.
      assert.equal(m.cpu.getPc(),taken?0x100a:0x1006,`${op} CCR=${ccr} counter=${counter}`);
      assert.equal(m.registers()[0]>>>0,(0xa5a50000|low)>>>0);assert.equal(m.cpu.getSr()&31,ccr);
      m.step();m.step();count++;
    }}finally{m.dispose();}
  }t.diagnostic(`${count} branch/counter vectors`);
});

for(const [suffix,bits] of widths)for(const op of ['ADDX','SUBX'])test(`independent ${op}.${suffix} extend and cumulative zero`,t=>{
  const m=machineFor(`${op}.${suffix} D1,D0`);let count=0;
  try{for(const a of values(bits))for(const b of values(bits))for(const ccr of [0,4,16,20,31]){
    const x=BigInt(!!(ccr&16)),sub=op==='SUBX',wide=sub?a-b-x:a+b+x,r=wide&mask(bits),carry=sub?wide<0n:wide>=limit(bits);
    const total=sub?signed(a,bits)-signed(b,bits)-x:signed(a,bits)+signed(b,bits)+x;
    const overflow=total< -limit(bits)/2n||total>=limit(bits)/2n;
    const flags=(nz(r,bits)&8)|(r===0n&&ccr&4?4:0)|(carry?17:0)|(overflow?2:0);
    seed(m,pack(a,bits),Number(b),ccr);check(m,pack(r,bits),flags,`${op}.${suffix} ${a},${b} CCR=${ccr}`);m.step();count++;
  }}finally{m.dispose();}t.diagnostic(`${count} independent vectors`);
});

for(const op of ['MULU','MULS'])test(`independent ${op} signed/unsigned word multiplication`,t=>{
  const m=machineFor(`${op}.W D1,D0`);let count=0;
  try{for(const a of values(16))for(const b of values(16))for(const ccr of [0,16]){
    const r=(op==='MULS'?signed(a,16)*signed(b,16):a*b)&0xffffffffn;
    seed(m,pack(a,16),Number(b),ccr);check(m,Number(r),nz(r,32)|(ccr&16),`${op} ${a},${b}`);m.step();count++;
  }}finally{m.dispose();}t.diagnostic(`${count} independent vectors`);
});

for(const op of ['DIVU','DIVS'])test(`independent ${op} quotient, signed remainder and overflow`,t=>{
  const m=machineFor(`${op}.W D1,D0`);let count=0;
  const dividends=[0n,1n,0xffffn,0x10000n,0x7fffffffn,0x80000000n,0xffffffffn,0xfffffffbn,123456789n];
  try{for(const a of dividends)for(const b of values(16).filter(v=>v!==0n))for(const ccr of [0,16]){
    const dividend=op==='DIVS'?signed(a,32):a,divisor=op==='DIVS'?signed(b,16):b,q=dividend/divisor,rem=dividend%divisor;
    const overflow=op==='DIVS'?(q< -32768n||q>32767n):q>65535n;
    seed(m,Number(a),Number(b),ccr);assert.equal(m.step(),Status.Running,`${op} ${a}/${b}`);
    if(overflow){assert.equal(m.registers()[0]>>>0,Number(a));assert.equal(m.cpu.getSr()&19,(ccr&16)|2);}
    else{assert.equal(m.registers()[0]>>>0,Number(((rem&0xffffn)<<16n)|(q&0xffffn)));assert.equal(m.cpu.getSr()&31,nz(q&0xffffn,16)|(ccr&16));}
    m.step();count++;
  }}finally{m.dispose();}t.diagnostic(`${count} independent vectors`);
});

for(const op of ['ABCD','SBCD'])test(`independent ${op} packed decimal carry and cumulative zero`,t=>{
  const m=machineFor(`${op} D1,D0`),decimal=[0,1,9,10,19,49,50,90,99],bcd=n=>((Math.floor(n/10)<<4)|(n%10));let count=0;
  try{for(const a of decimal)for(const b of decimal)for(const ccr of [0,4,16,20]){
    const x=Number(!!(ccr&16)),wide=op==='ABCD'?a+b+x:a-b-x,carry=wide<0||wide>99,result=(wide+100)%100;
    seed(m,pack(BigInt(bcd(a)),8),bcd(b),ccr);m.step();assert.equal(m.registers()[0]>>>0,pack(BigInt(bcd(result)),8),`${op} ${a},${b},${x}`);
    assert.equal(m.cpu.getSr()&21,(carry?17:0)|(result===0&&ccr&4?4:0));m.step();count++;
  }}finally{m.dispose();}t.diagnostic(`${count} independent vectors`);
});
