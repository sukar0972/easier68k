export function parseSRecord(text) {
  const bytes = new Map();
  let startAddress = 0;
  let header = '';
  const errors = [];
  const addrLengths = { 0: 2, 1: 2, 2: 3, 3: 4, 5: 2, 6: 3, 7: 4, 8: 3, 9: 2 };
  const records = text.split(/\r?\n/).map((line, index) => ({ line: line.trim(), index }));
  for (const { line, index } of records) {
    if (!line) continue;
    if (!/^S[0-9][0-9A-Fa-f]*$/.test(line) || line.length % 2 !== 0) {
      errors.push({ line: index + 1, message: 'Invalid record format.' });
      continue;
    }
    const type = Number(line[1]);
    const addressLength = addrLengths[type];
    if (!addressLength) {
      errors.push({ line: index + 1, message: `Unsupported S${type} record.` });
      continue;
    }
    const count = parseInt(line.slice(2, 4), 16);
    const recordBytes = (line.length - 4) / 2;
    if (recordBytes !== count) {
      errors.push({ line: index + 1, message: `Byte count says ${count}; record contains ${recordBytes}.` });
      continue;
    }
    if(count<addressLength+1){errors.push({line:index+1,message:'Record is shorter than its address and checksum.'});continue;}
    const all = [];
    for (let p = 4; p < line.length; p += 2) all.push(parseInt(line.slice(p, p + 2), 16));
    if ((all.reduce((sum, byte) => sum + byte, count) & 0xff) !== 0xff) {
      errors.push({ line: index + 1, message: 'Checksum does not match.' });
      continue;
    }
    let address = 0;
    for (const b of all.slice(0, addressLength)) address = (address * 256) + b;
    const payload = all.slice(addressLength, -1);
    if (type === 0) header = String.fromCharCode(...payload.filter(x => x >= 32 && x <= 126));
    else if (type === 1 || type === 2 || type === 3) {
      if(address+payload.length-1>2**(addressLength*8)-1){errors.push({line:index+1,message:'Data record exceeds its address width.'});continue;}
      payload.forEach((value, i) => bytes.set(address + i, value));
    }
    else if (type === 7 || type === 8 || type === 9) startAddress = address;
  }
  if (!bytes.size && !errors.length) errors.push({ line: 0, message: 'No S1, S2, or S3 data records were found.' });
  const addresses = [...bytes.keys()].sort((a, b) => a - b);
  return { bytes, startAddress: addresses[0] ?? 0, endAddress: addresses.at(-1) ?? 0,
    entryPoint: startAddress, header, errors };
}

export function denseSRecordBytes(bytes, maxLength=0x1000000){
  if(!bytes.size)return new Uint8Array();
  let first=Infinity,last=-1;
  for(const address of bytes.keys()){if(!Number.isInteger(address)||address<0||address>0xffffffff)throw new Error('Invalid S-record address.');first=Math.min(first,address);last=Math.max(last,address);}
  if(last-first+1>maxLength)throw new Error('S-record address span exceeds 16 MiB.');
  const output=new Uint8Array(last-first+1);for(const [address,value]of bytes)output[address-first]=value;return output;
}

export function toSRecord(data, baseAddress = 0, entryPoint = baseAddress, format = 'S1', header = 'Web68K') {
  if(!['S1','S2','S3'].includes(format))throw new Error('Choose S1, S2, or S3 format.');
  const width = format === 'S3' ? 4 : format === 'S2' ? 3 : 2;
  const type = width === 4 ? 3 : width === 3 ? 2 : 1;
  const max = width === 2 ? 0xffff : width === 3 ? 0xffffff : 0xffffffff;
  if (!Number.isInteger(entryPoint)||entryPoint<0||entryPoint>max)throw new Error(`Entry address does not fit in an ${format} record.`);
  if (!Number.isInteger(baseAddress) || baseAddress < 0 || baseAddress + data.length - 1 > max) throw new Error(`Address range does not fit in an ${format} record.`);
  const make = (recordType, address, bytes, addressWidth) => {
    const fields = [];
    for (let i = addressWidth - 1; i >= 0; i--) fields.push((address >>> (i * 8)) & 0xff);
    const count = addressWidth + bytes.length + 1;
    const checksum = (~(count + fields.reduce((a, b) => a + b, 0) + bytes.reduce((a, b) => a + b, 0))) & 0xff;
    return `S${recordType}${count.toString(16).padStart(2, '0')}${[...fields, ...bytes, checksum].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  };
  const headerBytes = [...new TextEncoder().encode(header)].slice(0, width === 2 ? 250 : 240);
  const lines = [make(0, 0, headerBytes, 2)];
  for (let pos = 0; pos < data.length; pos += 32) lines.push(make(type, baseAddress + pos, [...data.subarray(pos, pos + 32)], width));
  const endType = width === 4 ? 7 : width === 3 ? 8 : 9;
  lines.push(make(endType, entryPoint, [], width));
  return lines.join('\r\n');
}

export function splitBinary(data, count) {
  if (![1, 2, 4].includes(count)) throw new Error('Split must be 1, 2, or 4 files.');
  return Array.from({ length: count }, (_, lane) => Uint8Array.from(data.filter((_, i) => i % count === lane)));
}

export function joinBinary(parts, count) {
  if (count === 1) return parts[0] ?? new Uint8Array();
  const length = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(length);
  let at = 0;
  for (let lane = 0; lane < count; lane++) {
    const p = parts[lane] ?? new Uint8Array();
    for (let i = 0; i < p.length; i++) out[i * count + lane] = p[i];
    at += p.length;
  }
  return out;
}


// All binary exporters use the same address range and zero-fill policy.
export function outputBytes(bytes, dataBase, start, end) {
  const length = end - start + 1;
  if (!Number.isSafeInteger(length) || length <= 0 || length > 0x1000000) {
    throw new Error('Choose an output range between 1 byte and 16 MiB.');
  }
  const output = new Uint8Array(length);
  const overlapStart = Math.max(dataBase, start);
  const overlapEnd = Math.min(dataBase + bytes.length, end + 1);
  if (overlapEnd > overlapStart) output.set(bytes.subarray(overlapStart - dataBase, overlapEnd - dataBase), overlapStart - start);
  return output;
}
