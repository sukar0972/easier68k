import { test, expect } from '@playwright/test';
import { steppingPrograms } from '../fixtures/stepping-programs.js';

const hex = n => (n >>> 0).toString(16).toUpperCase().padStart(8,'0');
async function state(page) {
  return page.evaluate(() => ({
    registers: Object.fromEntries([...document.querySelectorAll('.register-cell')].map(e => [e.querySelector('span').textContent,e.querySelector('b').textContent])),
    flags: document.querySelector('#sr-value').textContent,
    pc: document.querySelector('#sim-pc').textContent,
    line: document.querySelector('.sim-code-row.pc-line')?.dataset.line ?? null,
  }));
}
async function enterInput(page, input) {
  await expect(page.locator('#sim-status')).toHaveText('Waiting for input');
  await page.locator('#terminal-input').fill(input);
  await page.locator('#terminal-input').press('Enter');
}

for (const example of steppingPrograms) test(`line by line: ${example.name}`, async ({page}, testInfo) => {
  test.setTimeout(60000);
  const errors=[]; page.on('pageerror', e=>errors.push(e.message));
  await page.goto('/app/');
  await page.locator('#source-editor').fill(example.source);
  await page.keyboard.press('F9');
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-tab="simulator"]').click();
  await expect(page.locator('.run-button')).toBeEnabled();

  const registers=Object.fromEntries(Array.from({length:16},(_,i)=>[i<8?`D${i}`:`A${i-8}`,hex(i===15?0x1000000:0)]));
  const snapshots=[await state(page)], transcript=[];
  for (const [index,step] of example.steps.entries()) {
    const context=`${example.name}, step ${index+1}: ${example.instructions[step.i]}`;
    await expect(page.locator('.sim-code-row.pc-line'),context).toHaveAttribute('data-line',String(step.i+1));
    // The PC shown in the toolbar is the address of the highlighted source line.
    await expect(page.locator('#sim-pc'),context).toHaveText(`$${(await page.locator('.sim-code-row.pc-line .addr').textContent()).trim()}`);
    // Alternate the actual toolbar control and F11 shortcut.
    if(index%2) await page.keyboard.press('F11'); else await page.locator('[data-action="step-into"]').click();
    if(step.input) await enterInput(page,step.input);
    for(const [name,value] of Object.entries(step.regs))registers[name]=hex(value);
    await expect.poll(async()=>(await state(page)).registers,{message:context}).toEqual(registers);
    for(const [name,value] of Object.entries(step.flags??{})) {
      await expect(page.locator('.cpu-flag').filter({has:page.locator('b',{hasText:new RegExp(`^${name}$`)})}).locator('i'),context).toHaveText(String(value));
    }
    if(step.depth!==undefined){
      await page.locator('[data-simview="stack"]').click();
      await expect(page.locator('.call-frame'),context).toHaveCount(step.depth);
      await page.locator('[data-simview="source"]').click();
    }
    if(step.memory){
      await page.locator('[data-simview="memory"]').click();
      await page.locator('#memory-address-input').fill(step.memory.address.toString(16));
      await page.locator('[data-action="mem-go"]').click();
      const actual=await page.locator('.memory-byte').evaluateAll((els,n)=>els.slice(0,n).map(e=>parseInt(e.value,16)),step.memory.bytes.length);
      expect(actual,context).toEqual(step.memory.bytes);
      await page.locator('[data-simview="source"]').click();
    }
    if(step.output)await expect(page.locator('#sim-console'),context).toContainText(step.output);
    await expect(page.locator('#sim-console'),context).not.toContainText(/Runtime error|Program stopped with exception/);
    const snapshot=await state(page);snapshots.push(snapshot);transcript.push({instruction:example.instructions[step.i],...snapshot});
  }
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await page.locator('[data-simview="trace"]').click();await expect(page.locator('.trace-row')).toHaveCount(example.steps.length);
  await page.locator('[data-simview="source"]').click();

  // Rewind every executed instruction and check all registers, SR, PC and highlight.
  for(let i=snapshots.length-2;i>=0;i--){
    await page.locator('[data-action="undo"]').click();
    await expect.poll(()=>state(page),{message:`${example.name}, rewind to step ${i}`}).toEqual(snapshots[i]);
  }
  await page.locator('[data-action="reload"]').click();
  await page.locator('.run-button').click();
  const input=example.steps.find(s=>s.input)?.input;if(input)await enterInput(page,input);
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  expect((await state(page)).registers,'Run and single-step must have the same result').toEqual(registers);
  expect(errors).toEqual([]);
  await testInfo.attach('program.X68',{body:example.source,contentType:'text/plain'});
  await testInfo.attach('steps.json',{body:JSON.stringify(transcript,null,2),contentType:'application/json'});
});
