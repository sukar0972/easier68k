import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSRecord,toSRecord,denseSRecordBytes} from '../src/binutils.js';

test('dense S-record conversion fills gaps and rejects huge sparse spans before allocation',()=>{
  assert.deepEqual([...denseSRecordBytes(new Map([[0x2000,65],[0x2003,68]]))],[65,0,0,68]);
  assert.throws(()=>denseSRecordBytes(new Map([[0,1],[0xffffffff,2]])),/16 MiB/);
  assert.throws(()=>denseSRecordBytes(new Map([[-1,1]])),/Invalid/);
});
test('S-record data cannot overflow the selected record address width',()=>{
  // S1, count=5, address=$FFFF, two bytes, valid checksum; second byte overflows.
  const result=parseSRecord('S105FFFF414279');
  assert.match(result.errors[0].message,/address width/);assert.equal(result.bytes.size,0);
});
test('S3 records preserve high entry addresses independently of low data addresses',()=>{
  const result=parseSRecord(toSRecord(Uint8Array.of(1,2),0x1000,0x1000000,'S3'));
  assert.deepEqual(result.errors,[]);assert.equal(result.entryPoint,0x1000000);assert.deepEqual([...denseSRecordBytes(result.bytes)],[1,2]);
});
