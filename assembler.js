import { normalize } from 'node:path';
import createVasm from 'romdev-toolchain-vasm/wasm/vasm68k.js';
import { S68k } from '@specy/s68k';

function safeName(name) {
  const normalized = normalize(String(name || 'main.X68')).replace(/^([/\\]|\.\.(?:[/\\]|$))+/, '').replaceAll('\\','/');
  return normalized.split('/').filter(part => part && part !== '.' && part !== '..').join('/') || 'main.X68';
}
function easToVasm(source, entrySymbol) {
  return source.split(/\r?\n/).map(line => {
    const parsed = S68k.parseLine(line);
    if (parsed.kind === 'blank' || parsed.kind === 'comment') return line;
    const operation = parsed.operation;
    if (!operation) {
      if (parsed.label) return `${parsed.label.name}:`;
      return line.trimStart().startsWith('*') ? line : `\t${line.trim()}`;
    }
    const raw = line.slice(operation.nameSpan.start, line.length);
    let converted = raw;
    if (/^SIMHALT\b/i.test(raw.trim())) converted = raw.replace(/^\s*SIMHALT\b/i, 'ILLEGAL');
    if (/^END\b/i.test(raw.trim()) && entrySymbol) {
      const expression = raw.replace(/^END\s*/i, '').split(';')[0].trim();
      if (expression) return `\tSECTION ${entrySymbol},data\n\tDC.L ${expression}\n\tEND`;
    }
    const code = `\t${converted.trim()}`;
    // EQU and SET define a symbol on the same source line. Keep the label
    // attached instead of moving it to a standalone label line.
    if (parsed.label && /^(EQU|SET|REG)$/i.test(operation.name)) return `${parsed.label.name}\t${converted.trim()}`;
    return parsed.label ? `${parsed.label.name}: ${code}` : code;
  }).join('\n');
}
function parseSrec(text) {
  const bytes = new Map(); let entry = 0, low = Infinity, high = -1; const headers = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^S[0-9]/.test(line)) continue;
    const kind = Number(line[1]), count = parseInt(line.slice(2,4),16), width = ({0:2,1:2,2:3,3:4,7:4,8:3,9:2})[kind];
    if (!width || !Number.isFinite(count)) continue;
    const all=[]; for(let p=4;p<line.length;p+=2) all.push(parseInt(line.slice(p,p+2),16));
    let address=0; for(const b of all.slice(0,width)) address=address*256+b;
    if(kind===0){headers.push(all.slice(width,-1));continue;}
    if(kind===1||kind===2||kind===3){const payload=all.slice(width,-1);payload.forEach((b,i)=>{bytes.set(address+i,b);low=Math.min(low,address+i);high=Math.max(high,address+i)});}
    if(kind===7||kind===8||kind===9)entry=address;
  }
  return {bytes,entry,low:Number.isFinite(low)?low:0,high};
}
function encodeSrec(data, base, entry, type=3) {
  const width=type===1?2:type===2?3:4;
  const record=(t,address,bytes,w)=>{const ad=[];for(let i=w-1;i>=0;i--)ad.push(Math.floor(address/2**(i*8))&255);const count=w+bytes.length+1,sum=count+ad.reduce((a,b)=>a+b,0)+bytes.reduce((a,b)=>a+b,0);return `S${t}${count.toString(16).padStart(2,'0')}${[...ad,...bytes,(~sum)&255].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()}`;};
  const lines=[record(0,0,[...new TextEncoder().encode('EASy68K Web Workbench')].slice(0,32),2)];
  let offset=0;while(offset<data.length){let n=Math.min(32,data.length-offset),addr=base+offset;while(n>0&&addr+n-1>=2**(width*8))n--;if(!n)throw new Error('Address range exceeds selected S-record format.');const t=type;lines.push(record(t,addr,[...data.subarray(offset,offset+n)],width));offset+=n;}
  const end=type===1?9:type===2?8:7;lines.push(record(end,entry,[],width));return lines.join('\r\n');
}
function diagnostics(file, stderr, sourceMaps) {
  const result=[];
  for(const raw of stderr.split('\n')){
    if(!/\b(error|warning)\s+\d+/i.test(raw))continue;
    const lineMatch=raw.match(/line\s+(\d+)/i),line=Math.max(0,(Number(lineMatch?.[1]||1)-1));
    const reported = raw.match(/of \"([^\"]+)\"/i)?.[1]?.replace(/^\/work\//, '') || file;
    const mapped = sourceMaps.get(reported)?.[line] ?? line;
    result.push({severity:/\berror\b/i.test(raw)?'error':'warning',code:'vasm',message:raw.replace(/^.*?:\s*/,''),location:{file:reported,line:mapped,column:0,endColumn:1},related:[]});
  }
  if(!result.length&&stderr.trim())result.push({severity:'error',code:'vasm',message:stderr.trim(),location:{file,line:0,column:0,endColumn:1},related:[]});
  return result;
}
export async function assembleApi(body) {
  const fileName=safeName(body.entry||body.fileName||'main.X68');
  const files=body.files||{[fileName]:body.source||''};
  const source=String(files[fileName]??body.source??'');
  const stdout=[],stderr=[],sourceMaps=new Map();
  const entrySymbol = '__easy68k_web_entry';
  let hasEntry = false;
  const m=await createVasm({noInitialRun:true,print:x=>stdout.push(String(x)),printErr:x=>stderr.push(String(x))});
  try {
    m.FS.mkdirTree('/work');m.FS.chdir('/work');
    for(const [name,text] of Object.entries(files)){
      const safe=safeName(name),path=`/work/${safe}`;m.FS.mkdirTree(path.slice(0,path.lastIndexOf('/'))||'/work');
      if (typeof text === 'string') {
        const lines = text.split(/\r?\n/), map = [];
        const converted = lines.map((line, index) => {
          const output = easToVasm(line, entrySymbol);
          if (output.startsWith(`\tSECTION ${entrySymbol},data`)) hasEntry = true;
          for (const ignored of output.split('\n')) map.push(index);
          return output;
        }).join('\n');
        sourceMaps.set(safe, map);
        m.FS.writeFile(path, converted);
      } else m.FS.writeFile(path, Uint8Array.from(text));
    }
    for(const [name,b64] of Object.entries(body.binaries||{})){
      const safe=safeName(name),path=`/work/${safe}`;m.FS.mkdirTree(path.slice(0,path.lastIndexOf('/'))||'/work');
      const bytes=Uint8Array.from(Buffer.from(String(b64),'base64'));m.FS.writeFile(path,bytes);
    }
    const out='/work/program.srec';
    try { m.callMain([body.bitFields ? '-m68020' : '-m68000','-Fsrec','-o',out,fileName]); } catch (e) { if(!String(e).includes('ExitStatus')) stderr.push(String(e)); }
    const errorList=diagnostics(fileName,stderr.join('\n'),sourceMaps);
    let raw='';try{raw=m.FS.readFile(out,{encoding:'utf8'});}catch{}
    if(!raw || errorList.some(x=>x.severity==='error'))return {ok:false,diagnostics:errorList,stdout:stdout.join('\n'),stderr:stderr.join('\n'),source};
    // A separate section lets vasm evaluate END expressions using native addresses.
    // Remove that section before exporting; it is metadata, not program memory.
    let metadata = false, entryBytes = [], programLines = [];
    for (const line of raw.trim().split(/\r?\n/)) {
      if (line.startsWith('S0')) {
        const name = Buffer.from(line.slice(8, -2), 'hex').toString();
        metadata = name === entrySymbol;
      }
      if (metadata) {
        if (/^S[123]/.test(line)) {
          const width = ({ 1: 2, 2: 3, 3: 4 })[line[1]];
          entryBytes.push(...Buffer.from(line.slice(4 + width * 2, -2), 'hex'));
        }
        continue;
      }
      if (!/^S[789]/.test(line)) programLines.push(line);
    }
    const parsed = parseSrec(programLines.join('\n'));
    const entry = hasEntry && entryBytes.length === 4
      ? entryBytes.reduce((value, byte) => value * 256 + byte, 0) : parsed.low;
    const highest=Math.max(parsed.high,entry);
    const type=highest>0xffffff?3:highest>0xffff?2:1;
    const chunks = [];
    let start = null, previous = -2, chunk = [];
    for (const [address, byte] of [...parsed.bytes].sort(([a], [b]) => a - b)) {
      if (address !== previous + 1 && chunk.length) {
        for (const record of encodeSrec(Uint8Array.from(chunk), start, entry, type).split('\r\n').slice(1, -1)) chunks.push(record);
        chunk = [];
      }
      if (!chunk.length) start = address;
      chunk.push(byte); previous = address;
    }
    if (chunk.length) for (const record of encodeSrec(Uint8Array.from(chunk), start, entry, type).split('\r\n').slice(1, -1)) chunks.push(record);
    const framing = encodeSrec(new Uint8Array(), 0, entry, type).split('\r\n');
    const srec = [framing[0], ...chunks, framing.at(-1)].join('\r\n');
    return {ok:true,srec,base:parsed.low,entry,end:parsed.high,bytes:parsed.bytes.size,format:`S${type}`,diagnostics:errorList,stdout:stdout.join('\n'),source};
  } finally { try{m.FS.chdir('/');}catch{} }
}
