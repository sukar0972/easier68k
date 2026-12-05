import { test, expect } from '@playwright/test';
import {toSRecord} from '../../src/binutils.js';

async function load(page,source){
  await page.goto('/app/');await page.locator('#source-editor').fill(source);await page.keyboard.press('F9');
  await expect(page.locator('#status-text')).toContainText('Assembled');await page.locator('[data-tab="simulator"]').click();
}
const action=(page,name)=>page.locator(`[data-action="${name}"]`).click();
const register=(page,index)=>page.locator(`[data-edit-register="Data:${index}"] b`);
const inputProgram=' ORG $1000\nSTART MOVEQ #4,D0\n TRAP #15\n ADDQ #1,D1\n SIMHALT\n END START';

test('rewinding a pending input removes the obsolete form and permits stepping again',async({page})=>{
  await load(page,inputProgram);await action(page,'step-into');await action(page,'step-into');
  await expect(page.locator('#terminal-input')).toBeVisible();await action(page,'undo');
  await expect(page.locator('#terminal-input')).toHaveCount(0);await expect(page.locator('#sim-status')).toHaveText('Paused');
  await action(page,'step-into');await page.locator('#terminal-input').fill('41');await page.locator('#terminal-input').press('Enter');
  await action(page,'step-into');await expect(register(page,1)).toHaveText('0000002A');
});

test('register edits and board reset are unavailable while a task is awaiting input',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await load(page,inputProgram);await action(page,'run');
  await expect(page.locator('#sim-status')).toHaveText('Waiting for input');
  await expect(page.locator('[data-edit-register="Data:0"]')).toBeDisabled();
  await page.locator('[data-simview="hardware"]').click();await expect(page.locator('[data-action="reset-hardware"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('rewinding a delayed task prevents its old completion from answering a replayed task',async({page})=>{
  await load(page,' ORG $1000\nSTART MOVEQ #23,D0\n MOVEQ #60,D1\n TRAP #15\n MOVEQ #42,D2\n SIMHALT\n END START');
  await action(page,'step-into');await action(page,'step-into');await action(page,'step-into');
  await expect(page.locator('#sim-status')).toHaveText('Handling simulator task');
  await page.waitForTimeout(250);await action(page,'undo');await action(page,'step-into');
  // The old 600-ms timer must not complete the newly replayed 600-ms task.
  await page.waitForTimeout(400);await expect(page.locator('#sim-status')).toHaveText('Handling simulator task');
  await expect(page.locator('#sim-console')).not.toContainText('Runtime error');
  await expect(page.locator('#sim-status')).toHaveText('Paused');await action(page,'step-into');await expect(register(page,2)).toHaveText('0000002A');
});

test('temporary run-to-cursor targets never get saved as user breakpoints',async({page})=>{
  await load(page,inputProgram);await page.locator('.sim-code-row[data-line="3"]').click();await action(page,'run-to');
  await expect(page.locator('#sim-status')).toHaveText('Waiting for input');
  // Sidebar preferences persist the project while the temporary target exists.
  await action(page,'toggle-sidebar');
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('web68k-studio-v1')));
  expect(saved.breakpoints).toEqual([]);
  await page.locator('#terminal-input').fill('41');await page.locator('#terminal-input').press('Enter');
  await expect(register(page,1)).toHaveText('00000029');
  await page.locator('[data-simview="breakpoints"]').click();await expect(page.locator('.breakpoint-row')).toHaveCount(0);
});

test('large ASR sets carry/extend for subsequent SCS and ADDX instructions',async({page})=>{
  await load(page,' ORG $1000\nSTART MOVEQ #-1,D0\n MOVEQ #32,D1\n ASR.L D1,D0\n SCS D2\n MOVEQ #0,D3\n ADDX.L D3,D3\n SIMHALT\n END START');
  await action(page,'run');await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(register(page,0)).toHaveText('FFFFFFFF');await expect(register(page,2)).toHaveText('000000FF');await expect(register(page,3)).toHaveText('00000001');
});

test('signed division overflow cannot panic or poison subsequent execution',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await load(page,' ORG $1000\nSTART MOVE.L #$80000000,D0\n MOVEQ #-1,D1\n DIVS.W D1,D0\n SIMHALT\n END START');
  await action(page,'step-into');await action(page,'step-into');await action(page,'step-into');await expect(register(page,0)).toHaveText('80000000');
  await expect(page.locator('.cpu-flag').filter({has:page.locator('b',{hasText:/^V$/})}).locator('i')).toHaveText('1');
  await action(page,'undo');await action(page,'step-into');await action(page,'run');await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await action(page,'reload');await action(page,'run');await expect(page.locator('#sim-status')).toHaveText('SIMHALT');expect(errors).toEqual([]);
});

test('rewind restores a file handle position before replaying a read',async({page})=>{
  const source=' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #51,D0\n TRAP #15\n LEA $2100,A1\n MOVEQ #1,D2\n MOVEQ #53,D0\n TRAP #15\n SIMHALT\n ORG $2000\nNAME DC.B "input.dat",0\n END START';
  await load(page,source);await page.locator('#data-input').setInputFiles({name:'input.dat',mimeType:'application/octet-stream',buffer:Buffer.from([65,66])});await page.keyboard.press('F9');await expect(page.locator('#status-text')).toContainText('Assembled');
  for(let i=0;i<7;i++)await action(page,'step-into');
  await action(page,'undo');await action(page,'step-into');await page.locator('[data-simview="memory"]').click();await page.locator('#memory-address-input').fill('2100');await action(page,'mem-go');
  await expect(page.locator('.memory-byte').first()).toHaveValue('41');
});

test('rewind removes a text output before replay instead of duplicating it',async({page})=>{
  await load(page,' ORG $1000\nSTART MOVEQ #6,D0\n MOVEQ #65,D1\n TRAP #15\n SIMHALT\n END START');
  await page.locator('.sim-logbar [data-action="clear-console"]').click();
  for(let i=0;i<3;i++)await action(page,'step-into');await expect(page.locator('#sim-console')).toHaveText('A');
  await action(page,'undo');await expect(page.locator('#sim-console')).not.toHaveText('A');
  await action(page,'step-into');await expect(page.locator('#sim-console')).toHaveText('A');
});

test('file writes keep arbitrary bytes for text extensions and rewind removes the write',async({page})=>{
  const source=' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #52,D0\n TRAP #15\n LEA BYTES,A1\n MOVEQ #4,D2\n MOVEQ #54,D0\n TRAP #15\n SIMHALT\n ORG $2000\nNAME DC.B "binary.txt",0\nBYTES DC.B $FF,$80,$00,$FE\n END START';
  await load(page,source);for(let i=0;i<7;i++)await action(page,'step-into');
  let saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('web68k-studio-v1')).project);
  expect(Buffer.from(saved.binaries['binary.txt'],'base64')).toEqual(Buffer.from([255,128,0,254]));
  await action(page,'undo');saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('web68k-studio-v1')).project);
  expect(saved.binaries['binary.txt']).toBe('');
  await action(page,'step-into');saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('web68k-studio-v1')).project);
  expect(Buffer.from(saved.binaries['binary.txt'],'base64')).toEqual(Buffer.from([255,128,0,254]));
});

test('invalid and overly sparse S-record imports preserve data and output range',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/app/');await page.locator('[data-tab="easybin"]').click();
  await page.locator('#bin-file-input').setInputFiles({name:'valid.bin',mimeType:'application/octet-stream',buffer:Buffer.from([65,66,67,68])});
  await page.locator('#bin-length').fill('2');await page.locator('#bin-length').press('Tab');
  await page.locator('#bin-srecord').fill('S1052000414200');await action(page,'bin-load-srec');await expect(page.locator('#bin-length')).toHaveValue('2');
  const low=toSRecord(Uint8Array.of(1),0,0,'S3').split(/\r?\n/).filter(l=>l.startsWith('S3'));
  const high=toSRecord(Uint8Array.of(2),0xffffffff,0,'S3').split(/\r?\n/).filter(l=>l.startsWith('S3'));
  const sparse=[...low,...high].join('\n');await page.locator('#bin-srecord').fill(sparse);await action(page,'bin-load-srec');
  await expect(page.locator('.toast')).toContainText('16 MiB');await expect(page.locator('.bin-byte').first()).toHaveValue('41');await expect(page.locator('#bin-length')).toHaveValue('2');
  await page.locator('#bin-file-input').setInputFiles({name:'sparse.s37',mimeType:'text/plain',buffer:Buffer.from(sparse)});await expect(page.locator('.toast')).toContainText('16 MiB');await expect(page.locator('#bin-length')).toHaveValue('2');expect(errors).toEqual([]);
});

test('import format accounts for an entry point above the data address range',async({page})=>{
  await page.goto('/app/');await page.locator('[data-tab="easybin"]').click();await page.locator('#bin-srecord').fill(toSRecord(Uint8Array.of(1),0x1000,0x1000000,'S3'));await action(page,'bin-load-srec');
  await expect(page.locator('#bin-format')).toHaveValue('S3');await expect(page.locator('#bin-entry')).toHaveValue('1000000');
});

test('prototype property names are not phantom project files',async({page})=>{
  await load(page,' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #0,D1\n MOVEQ #59,D0\n TRAP #15\n SIMHALT\n ORG $2000\nNAME DC.B "constructor",0\n END START');
  await action(page,'run');await expect(register(page,0)).toHaveText('00000002');
});

test('files a program creates or deletes update the project data list while it runs',async({page})=>{
  const make=' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #52,D0\n TRAP #15\n LEA DATA,A1\n MOVEQ #3,D2\n MOVEQ #54,D0\n TRAP #15\n MOVEQ #56,D0\n TRAP #15\n SIMHALT\nNAME DC.B "OUT.BIN",0\nDATA DC.B "XYZ"\n END START';
  const remove=' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #57,D0\n TRAP #15\n SIMHALT\nNAME DC.B "OUT.BIN",0\n END START';
  const listed=page.locator('.file-tree [data-bin="OUT.BIN"]');
  await load(page,make);await expect(listed).toHaveCount(0);
  for(let i=0;i<4;i++)await action(page,'step-into');
  await expect(listed).toHaveCount(1);
  await page.locator('[data-action="run"]').click();await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(listed).toHaveCount(1);await expect(page.locator('.data-group span')).toHaveText('1');
  await page.locator('[data-tab="editor"]').click();await page.locator('#source-editor').fill(remove);await page.keyboard.press('F9');
  await expect(page.locator('#status-text')).toContainText('Assembled');await page.locator('[data-tab="simulator"]').click();
  await page.locator('[data-action="run"]').click();await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(listed).toHaveCount(0);await expect(page.locator('.data-group span')).toHaveText('0');
});
