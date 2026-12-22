import { test, expect } from '@playwright/test';
import { parseSRecord, toSRecord } from '../../src/binutils.js';

const demo = ' ORG $1000\nSTART MOVEQ #3,D0\n MOVEQ #7,D1\n ADD.W D0,D1\n SIMHALT\nDATA DC.B $41,$42,$43,$44\n END START';
const file = (name, text) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
async function menu(page, group, command) {
  await page.getByRole('link', { name: group, exact: true }).click();
  await page.locator('.dropdown-menu').getByRole('link', { name: command, exact: true }).click();
}
async function load(page, source = demo) {
  await page.goto('/app/');
  await page.locator('#source-editor').fill(source);
  await page.keyboard.press('F9');
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-tab="simulator"]').click();
}
async function view(page, name) { await page.locator(`[data-simview="${name}"]`).click(); }
async function action(page, name) { await page.locator(`[data-action="${name}"]`).click(); }
async function prompts(page, answers, fn) {
  const handler = async dialog => {
    const value = answers.shift();
    if (value === null) await dialog.dismiss(); else await dialog.accept(value);
  };
  page.on('dialog', handler);
  try { await fn(); expect(answers).toHaveLength(0); } finally { page.off('dialog', handler); }
}
async function download(page, fn) {
  const pending = page.waitForEvent('download'); await fn(); const result = await pending;
  const stream = await result.createReadStream(); const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return { name: result.suggestedFilename(), bytes: Buffer.concat(chunks) };
}
const reg = (page, name) => page.locator('.register-cell').filter({ has: page.locator('span', { hasText: new RegExp(`^${name}$`) }) }).locator('b');

test.beforeEach(async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.__auditErrors = errors;
});
test.afterEach(async ({ page }) => { expect(page.__auditErrors).toEqual([]); });

test('memory navigation, row count, byte edits, ASCII, fill, copy, save, and rewind', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await load(page); await view(page, 'memory');
  await page.locator('#memory-address-input').fill('2000'); await action(page, 'mem-go');
  await expect(page.locator('.memory-address').first()).toHaveText('002000:');
  await action(page, 'mem-forward'); await expect(page.locator('#memory-address-input')).toHaveValue('002010');
  await action(page, 'mem-back'); await action(page, 'mem-pageforward');
  await expect(page.locator('#memory-address-input')).toHaveValue('002180');
  await action(page, 'mem-pageback');
  await page.locator('#memory-rows').selectOption('12'); await expect(page.locator('.memory-row')).toHaveCount(12);
  const initial = await page.locator('.memory-byte').first().inputValue();
  await page.locator('.memory-byte').first().fill('41'); await page.keyboard.press('Tab');
  await expect(page.locator('.memory-byte').first()).toHaveValue('41');
  await expect(page.locator('.memory-ascii span').first()).toHaveText('A');
  await action(page, 'undo'); await expect(page.locator('.memory-byte').first()).toHaveValue(initial);
  await prompts(page, ['2000', '4', '42'], () => action(page, 'mem-fill'));
  for (let i = 0; i < 4; i++) await expect(page.locator('.memory-byte').nth(i)).toHaveValue('42');
  await action(page, 'mem-copy'); expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('002000  42 42 42 42');
  const saved = await download(page, () => prompts(page, ['2000', '4'], () => action(page, 'mem-save')));
  expect([...saved.bytes]).toEqual([66,66,66,66]);
  await action(page, 'undo'); await expect(page.locator('.memory-byte').first()).toHaveValue(initial);
});

test('hex cells show both digits at desktop, tablet, and phone widths', async ({ page }) => {
  await load(page); await view(page, 'memory');
  for (const width of [1280,800,600,390]) {
    await page.setViewportSize({ width, height: 800 });
    const metrics = await page.locator('.memory-byte').first().evaluate(e => {
      const s = getComputedStyle(e), canvas = document.createElement('canvas'), c = canvas.getContext('2d'); c.font = s.font;
      return { available: e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), required: c.measureText('FF').width };
    });
    expect(metrics.available).toBeGreaterThanOrEqual(metrics.required);
  }
});

test('memory invalid edits preserve bytes and Enter navigates to an address', async ({ page }) => {
  await load(page); await view(page, 'memory');
  const original = await page.locator('.memory-byte').first().inputValue();
  await page.locator('.memory-byte').first().fill('GG'); await page.keyboard.press('Tab');
  await expect(page.locator('.memory-byte').first()).toHaveValue(original);
  await page.locator('#memory-address-input').fill('2000'); await page.keyboard.press('Enter');
  await expect(page.locator('.memory-address').first()).toHaveText('002000:');
});

test('memory Live off stays frozen during a run and refreshes when stopped', async ({ page }) => {
  await load(page, ' ORG $1000\nSTART MOVE.B #$41,$2000\nLOOP BRA LOOP\n END START'); await view(page, 'memory');
  await page.locator('#memory-address-input').fill('2000'); await action(page, 'mem-go');
  const initial = await page.locator('.memory-byte').first().inputValue();
  await page.locator('#memory-live').uncheck(); await action(page, 'run');
  await expect(page.locator('#sim-status')).toHaveText('Running');
  await expect(page.locator('.memory-byte').first()).toHaveValue(initial);
  await action(page, 'run'); await expect(page.locator('.memory-byte').first()).toHaveValue('41');
});

test('trace into, rewind, step over subroutines, stack frames and navigation', async ({ page }) => {
  await load(page, ' ORG $1000\nSTART BSR ROUTINE\n MOVEQ #5,D2\n SIMHALT\nROUTINE MOVEQ #42,D1\n RTS\n END START');
  await action(page, 'step-into'); await view(page, 'stack');
  await expect(page.locator('.call-frame')).toHaveCount(1);
  await expect(page.locator('.call-frame')).toContainText('ROUTINE');
  const top = await page.locator('.memory-address').first().textContent();
  await action(page, 'stack-up'); expect(await page.locator('.memory-address').first().textContent()).not.toBe(top);
  await action(page, 'stack-down'); await expect(page.locator('.memory-address').first()).toHaveText(top);
  await action(page, 'stack-home'); await action(page, 'undo'); await expect(page.locator('.call-frame')).toHaveCount(0);
  await action(page, 'step-over'); await expect(reg(page,'D1')).toHaveText('0000002A'); await expect(reg(page,'D2')).toHaveText('00000000');
  await expect(page.locator('.call-frame')).toHaveCount(0);
  await page.keyboard.press('F10'); await expect(reg(page,'D2')).toHaveText('00000005');
  await action(page, 'reload'); await expect(reg(page,'D1')).toHaveText('00000000');
});

test('run to cursor stops before selected instruction and preserves real breakpoints', async ({ page }) => {
  await load(page); await page.locator('.sim-code-row[data-line="3"]').click();
  await action(page, 'run-to'); await expect(reg(page,'D1')).toHaveText('00000007');
  await view(page, 'breakpoints'); await expect(page.locator('.breakpoint-row')).toHaveCount(0);
  await view(page, 'source'); await page.locator('[data-breakline="4"][data-file="HELLO.X68"]').click();
  await view(page, 'breakpoints'); await expect(page.locator('.breakpoint-row')).toHaveCount(1);
  await page.locator('[data-remove-breakpoint]').last().click(); await expect(page.locator('.breakpoint-row')).toHaveCount(0);
  await view(page, 'source'); await page.locator('[data-breakline="4"][data-file="HELLO.X68"]').click();
  await view(page, 'breakpoints'); await action(page, 'clear-breakpoints'); await expect(page.locator('.breakpoint-row')).toHaveCount(0);
});

test('register editing, trace clearing, symbols copy, console export and clear', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read','clipboard-write']); await load(page);
  await prompts(page, ['#123'], () => page.locator('[data-edit-register="Data:3"]').click()); await expect(reg(page,'D3')).toHaveText('0000007B');
  await action(page,'undo'); await expect(reg(page,'D3')).toHaveText('00000000');
  await action(page,'run'); await view(page,'trace'); await expect(page.locator('.trace-row')).toHaveCount(4);
  await action(page,'clear-trace'); await expect(page.locator('.trace-row')).toHaveCount(0);
  await view(page,'symbols'); await expect(page.locator('.symbol-row')).not.toHaveCount(0);
  await action(page,'copy-symbols'); expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('START');
  const log = await download(page, () => action(page,'download-log')); expect(log.bytes.toString()).toContain('SIMHALT');
  await view(page,'output'); await page.locator('.subview-head [data-action="clear-console"]').click();
  await expect(page.locator('.output-screen pre')).toBeEmpty();
  await action(page,'clear-graphics'); expect(await page.locator('#graphics-canvas').evaluate(c => c.width)).toBeGreaterThan(0);
});

test('hardware manual masks, reset, and memory view agree', async ({ page }) => {
  await load(page); await view(page,'hardware');
  await page.locator('#led-mask').fill('A5'); await action(page,'set-leds'); await expect(page.locator('.led.on')).toHaveCount(4);
  await page.locator('#seven-value').fill('3F06'); await action(page,'set-seven');
  await expect(page.locator('.seven-seg b').first()).toHaveText('3F'); await expect(page.locator('.seven-seg b').nth(1)).toHaveText('06');
  await action(page,'reset-hardware'); await expect(page.locator('.led.on')).toHaveCount(0); await expect(page.locator('#seven-value')).toHaveValue('0000');
  await view(page,'memory'); await page.locator('#memory-address-input').fill('E00010'); await action(page,'mem-go');
  await expect(page.locator('.memory-byte').first()).toHaveValue('00');
});

test('source new, save as, download, close, project import/export and autosave', async ({ page }) => {
  await page.goto('/app/'); await prompts(page,['SECOND'], () => menu(page,'File','New source'));
  await expect(page.locator('#source-editor')).toBeEmpty(); await page.locator('#source-editor').fill(demo);
  await prompts(page,['RENAMED'], () => menu(page,'File','Save as…'));
  await expect(page.locator('.active-file')).toContainText('RENAMED.X68');
  await page.keyboard.press('Control+s');
  await expect(page.locator('#status-text')).toContainText('in this browser');
  const source = await download(page, () => menu(page,'File','Download source')); expect(source.bytes.toString()).toBe(demo);
  const exported = await download(page, () => menu(page,'File','Export project…'));
  const payload = JSON.parse(exported.bytes); expect(payload.files['RENAMED.X68']).toBe(demo);
  page.once('dialog',d=>d.accept()); await menu(page,'File','Close file'); await expect(page.locator('.tree-file[data-file="RENAMED.X68"]')).toHaveCount(0);
  page.once('dialog',d=>d.accept()); await page.locator('#project-input').setInputFiles(file('backup.json',exported.bytes));
  await expect(page.locator('.tree-file[data-file="RENAMED.X68"]')).toHaveCount(1);
  await page.locator('.tree-file[data-file="RENAMED.X68"]').click(); await page.reload(); await expect(page.locator('#source-editor')).toHaveValue(demo);
});

test('source imports, include and binary data assemble, diagnostics select the bad line', async ({ page }) => {
  await page.goto('/app/');
  await page.locator('#file-input').setInputFiles([file('main.X68',' ORG $1000\n INCLUDE "value.inc"\nSTART MOVEQ #VALUE,D1\n SIMHALT\n INCBIN "data.bin"\n END START'),file('value.inc','VALUE EQU 42')]);
  await page.locator('#data-input').setInputFiles(file('data.bin',[1,2,3,4]));
  await page.locator('.tree-file[data-file="main.X68"]').click(); await page.keyboard.press('F9'); await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-command="Toggle S-record"]').click(); const srec = await download(page, () => action(page,'download-artifact'));
  expect([...parseSRecord(srec.bytes.toString()).bytes.values()].slice(-4)).toEqual([1,2,3,4]);
  await page.locator('.tree-file[data-file="value.inc"]').click(); await page.locator('#source-editor').fill('VALUE EQU 999');
  await page.locator('.tree-file[data-file="main.X68"]').click(); await page.keyboard.press('F9'); await expect(page.locator('#status-text')).toContainText('failed');
  await page.locator('.diagnostic.error').first().click(); await expect(page.locator('[data-tab="editor"]')).toHaveClass(/active/);
});

test('find, find next, replace all, comment, uncomment, selection and editor options', async ({ page }) => {
  await page.goto('/app/'); const ed=page.locator('#source-editor'); await ed.fill('alpha beta alpha\n second line'); await ed.press('Control+Home');
  await page.keyboard.press('Control+f'); await page.locator('#find-query').fill('alpha'); await page.locator('#find-form button[type="submit"]').click();
  expect(await ed.evaluate(e=>[e.selectionStart,e.selectionEnd])).toEqual([0,5]);
  await menu(page,'Edit','Find next'); expect(await ed.evaluate(e=>[e.selectionStart,e.selectionEnd])).toEqual([11,16]);
  await page.keyboard.press('Control+h'); await page.locator('#find-query').fill('alpha'); await page.locator('#replace-query').fill('omega'); await page.locator('#replace-all').check();
  await page.locator('#find-form button[type="submit"]').click(); await expect(ed).toHaveValue('omega beta omega\n second line');
  await menu(page,'Edit','Select all'); await page.locator('[data-command="Comment selection"]').filter({visible:true}).click(); await expect(ed).toHaveValue('* omega beta omega\n*  second line');
  await page.locator('[data-command="Uncomment selection"]').filter({visible:true}).click(); await expect(ed).toHaveValue('omega beta omega\n second line');
  await menu(page,'Options','Editor options…'); await page.locator('#pref-font').fill('18'); await page.locator('#pref-tabs').selectOption('8'); await page.locator('#pref-theme').selectOption('light');
  await page.locator('#editor-settings button').filter({hasText:'Apply'}).click(); await expect(ed).toHaveCSS('font-size','18px'); await expect(page.locator('body')).toHaveAttribute('data-theme','light');
  await page.reload(); await expect(ed).toHaveCSS('font-size','18px');
});

test('Edit menu undo and redo operate on the source', async ({ page }) => {
  await page.goto('/app/'); const ed=page.locator('#source-editor'); await ed.fill(''); await ed.pressSequentially('hello');
  await menu(page,'Edit','Undo'); expect(await ed.inputValue()).not.toBe('hello'); await menu(page,'Edit','Redo'); await expect(ed).toHaveValue('hello');
});

test('malformed and empty project imports leave the current project usable', async ({ page }) => {
  await page.goto('/app/'); const ed=page.locator('#source-editor'); const original=await ed.inputValue();
  for (const data of ['{', JSON.stringify({format:'easy68k-project',files:{}}),JSON.stringify({format:'easy68k-project',files:{bad:12}})]) {
    await page.locator('#project-input').setInputFiles(file('invalid.json',data)); await expect(ed).toHaveValue(original);
  }
});

test('all Help dialogs and View menu entries open their intended content', async ({ page }) => {
  await load(page);
  for (const [command, title] of [['Quick reference','easier68k Workbench'],['Instruction set','68000 instruction set'],['About easier68k','About easier68k']]) {
    await menu(page,'Help',command); await expect(page.locator('#dialog-title')).toHaveText(title); await page.locator('.dialog-actions button').click();
  }
  for (const [command, name] of [['Memory','memory'],['Stack','stack'],['Breakpoints','breakpoints'],['Hardware','hardware'],['Output window','output'],['Trace log','trace'],['Symbol table','symbols'],['Listing','source']]) {
    await menu(page,'View',command); await expect(page.locator(`[data-simview="${name}"]`)).toHaveClass(/active/);
  }
  await action(page,'toggle-sidebar'); await expect(page.locator('.explorer')).toBeHidden(); await action(page,'toggle-sidebar'); await expect(page.locator('.explorer')).toBeVisible();
});

test('EASyBIN S-record formats, edits, relocation, range padding, and split downloads', async ({ page }) => {
  await page.goto('/app/'); await page.locator('[data-tab="easybin"]').click();
  await page.locator('#bin-file-input').setInputFiles(file('sample.bin',[0,1,2,3,4,5,6,7]));
  await page.locator('.bin-byte').first().fill('41'); await page.keyboard.press('Tab'); await expect(page.locator('.bin-memory-row code').first()).toContainText('A');
  await page.locator('#bin-base').fill('1000'); await page.locator('#bin-base').press('Tab'); await page.locator('#bin-entry').fill('1000'); await page.locator('#bin-entry').press('Tab');
  await page.locator('#bin-length').fill('A'); await page.locator('#bin-length').press('Tab');
  const expected=[65,1,2,3,4,5,6,7,0,0];
  for (const format of ['S1','S2','S3']) {
    await page.locator('#bin-format').selectOption(format);
    const result=await download(page,()=>action(page,'bin-save-srec')); const parsed=parseSRecord(result.bytes.toString());
    expect(parsed.errors).toEqual([]); expect(parsed.entryPoint).toBe(0x1000); expect([...parsed.bytes.values()]).toEqual(expected);
  }
  for (const count of [1,2,4]) {
    await page.locator('#bin-split').selectOption(String(count));
    const downloads=[]; const collect=d=>downloads.push(d); page.on('download',collect); await action(page,'bin-export-split');
    await expect.poll(()=>downloads.length).toBe(count); page.off('download',collect);
    for(let i=0;i<count;i++){const stream=await downloads[i].createReadStream();const chunks=[];for await(const c of stream)chunks.push(c);expect([...Buffer.concat(chunks)]).toEqual(expected.filter((_,n)=>n%count===i));}
  }
});

test('EASyBIN paste, invalid checksum, fills, copy, new and file format detection', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read','clipboard-write']); await page.goto('/app/'); await page.locator('[data-tab="easybin"]').click();
  const srec=toSRecord(Uint8Array.of(65,66),0x2000,0x2000,'S2');
  await page.locator('#bin-srecord').fill(srec); await action(page,'bin-load-srec'); await expect(page.locator('#bin-base')).toHaveValue('002000');
  await prompts(page,['2001','3','43'],()=>action(page,'bin-fill'));
  const result=await download(page,()=>action(page,'bin-export-bin'));expect([...result.bytes]).toEqual([65,67,67,67]);
  await action(page,'bin-copy');expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('002000  41 43 43 43');
  await page.locator('#bin-srecord').fill('S1052000414200');await action(page,'bin-load-srec');await expect(page.locator('.toast')).toContainText('Checksum');
  await action(page,'bin-new');await expect(page.locator('.bin-byte')).toHaveCount(0);
  await page.locator('#bin-file-input').setInputFiles(file('sample.s28',srec));await expect(page.locator('.bin-byte')).toHaveCount(2);
});


test('memory edits change program bytes, can be undone, and end-of-memory stays in range', async ({ page }) => {
  // The program is real machine code in memory, so its bytes can be edited like any others.
  await load(page); await view(page,'memory');
  const original=await page.locator('.memory-byte').first().inputValue();
  await page.locator('.memory-byte').first().fill('41'); await page.keyboard.press('Tab');
  await expect(page.locator('.memory-byte').first()).toHaveValue('41');
  await action(page,'undo'); await expect(page.locator('.memory-byte').first()).toHaveValue(original);
  await page.locator('#memory-address-input').fill('FFFFFF'); await page.keyboard.press('Enter');
  await expect(page.locator('.memory-byte')).toHaveCount(1); await expect(page.locator('.memory-byte')).toHaveAttribute('data-address','16777215');
});

test('rewinding a register edit preserves the instruction trace', async ({ page }) => {
  await load(page); await action(page,'step-into'); await view(page,'trace'); await expect(page.locator('.trace-row')).toHaveCount(1);
  await prompts(page,['FF'],()=>page.locator('[data-edit-register="Data:3"]').click()); await action(page,'undo');
  await expect(page.locator('.trace-row')).toHaveCount(1); await action(page,'undo'); await expect(page.locator('.trace-row')).toHaveCount(0);
});

test('listing and symbol exports, dock visibility and print action', async ({ page }) => {
  await load(page); await page.locator('[data-tab="editor"]').click();
  for(const [label,ext,text] of [['listing','.L68','START'],['symbols','.SYM','DATA']]){
    await page.locator(`[data-command="Toggle ${label}"]`).click();
    const result=await download(page,()=>action(page,'download-artifact')); expect(result.name).toContain(ext); expect(result.bytes.toString()).toContain(text);
  }
  await action(page,'toggle-build'); await expect(page.locator('.build-dock')).toBeHidden();
  await page.evaluate(()=>{ window.print=()=>window.__printed=true; }); await menu(page,'File','Print source'); expect(await page.evaluate(()=>window.__printed)).toBe(true);
});

test('auto trace delay, settings cancellation, exception reporting and 68020 exports', async ({ page }) => {
  await load(page); await menu(page,'Options','Simulator options…'); await page.locator('#pref-trace-delay').fill('800');
  await page.locator('#sim-settings button').filter({hasText:'Apply'}).click();
  await page.locator('#auto-trace').check(); await action(page,'run'); await expect(reg(page,'D0')).toHaveText('00000003'); await expect(reg(page,'D1')).toHaveText('00000000');
  await action(page,'run'); await expect(page.locator('#sim-status')).toHaveText('Paused');
  await menu(page,'Options','Simulator options…'); await page.locator('#pref-history').selectOption('500'); await page.locator('#sim-settings button').filter({hasText:'Cancel'}).click();
  await menu(page,'Options','Simulator options…'); await expect(page.locator('#pref-history')).toHaveValue('2000'); await page.locator('#sim-settings button').filter({hasText:'Cancel'}).click();
  // Sim68K's Exceptions option: off by default, so an unknown task halts with Sim68K's message.
  const exceptionsToggle = page.getByRole('button', { name: 'Enable exceptions', exact: true });
  const toggleExceptions = async () => { await page.getByRole('link', { name: 'Options', exact: true }).click(); await exceptionsToggle.click(); };
  await toggleExceptions(); await expect(page.locator('.toast')).toContainText('enabled');
  await toggleExceptions(); await expect(page.locator('.toast').last()).toContainText('disabled');
  await page.locator('[data-tab="editor"]').click(); await page.locator('#source-editor').fill(' ORG $1000\nSTART MOVEQ #99,D0\n TRAP #15\n END START');
  await page.keyboard.press('F9'); await expect(page.locator('#status-text')).toContainText('Assembled'); await page.locator('[data-tab="simulator"]').click(); await action(page,'run');
  await expect(page.locator('#sim-console')).toContainText('TRAP exception occurred at location 1002. Execution halted');
  await page.locator('[data-tab="editor"]').click(); await page.locator('#source-editor').fill(' ORG $1000\nSTART BFSET D0{0:8}\n SIMHALT\n END START');
  const assemblyToggle = page.getByRole('button', { name: '68020 assembly', exact: true });
  const openOptions = () => page.getByRole('link', { name: 'Options', exact: true }).click();
  await openOptions();
  await expect(assemblyToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(assemblyToggle).toContainText('Off');
  await assemblyToggle.click();
  await openOptions();
  await expect(assemblyToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(assemblyToggle).toContainText('On');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F9'); await expect(page.locator('#status-text')).toContainText('Assembled');
  // Sim68K runs bit-field instructions when the program was assembled for them.
  await page.locator('[data-tab="simulator"]').click(); await action(page,'run'); await expect(page.locator('#sim-status')).toHaveText('SIMHALT'); await expect(reg(page,'D0')).toHaveText('FF000000');
});

test('autosave can be disabled without overwriting the saved project', async ({ page }) => {
  await page.goto('/app/'); await page.locator('#source-editor').fill('saved source');
  await menu(page,'Options','Editor options…'); await page.locator('#pref-autosave').uncheck(); await page.locator('#editor-settings button').filter({hasText:'Apply'}).click();
  await page.locator('#source-editor').fill('temporary source'); await page.reload(); await expect(page.locator('#source-editor')).toHaveValue('saved source');
});

test('project file traps create, write, seek, read, close, and delete actual data', async ({ page }) => {
  const source=' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #52,D0\n TRAP #15\n MOVE.L D1,D7\n LEA TEXT,A1\n MOVEQ #3,D2\n MOVEQ #54,D0\n TRAP #15\n MOVEQ #0,D2\n MOVEQ #55,D0\n TRAP #15\n LEA BUFFER,A1\n MOVEQ #3,D2\n MOVEQ #53,D0\n TRAP #15\n MOVEQ #56,D0\n TRAP #15\n SIMHALT\n LEA NAME,A1\n MOVEQ #57,D0\n TRAP #15\n MOVEQ #59,D0\n MOVEQ #0,D1\n TRAP #15\n MOVE.L D0,D6\n MOVEQ #50,D0\n TRAP #15\n SIMHALT\nNAME DC.B "audit.dat",0\nTEXT DC.B "ABC",0\nBUFFER DS.B 8\n END START';
  await load(page,source); await action(page,'run'); await expect(page.locator('#sim-status')).toHaveText('SIMHALT'); await expect(reg(page,'D0')).toHaveText('00000000');
  await view(page,'symbols'); const row=page.locator('.symbol-row').filter({has:page.locator('b',{hasText:/^BUFFER$/})});const address=await row.locator('code').textContent();
  await view(page,'memory'); await page.locator('#memory-address-input').fill(address);await action(page,'mem-go');
  for(const [i,v] of ['41','42','43'].entries())await expect(page.locator('.memory-byte').nth(i)).toHaveValue(v);
  const exported=await download(page,()=>menu(page,'File','Export project…'));expect(JSON.parse(exported.bytes).binaries['audit.dat']).toBe('QUJD');
  await action(page,'run'); await expect(reg(page,'D6')).toHaveText('00000002');
  const deleted=await download(page,()=>menu(page,'File','Export project…'));expect(JSON.parse(deleted.bytes).binaries['audit.dat']).toBeUndefined();
});

test('existing file reads and empty file creation persist without writing', async ({ page }) => {
  await load(page,' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #52,D0\n TRAP #15\n MOVEQ #56,D0\n TRAP #15\n MOVEQ #59,D0\n LEA NAME,A1\n MOVEQ #0,D1\n TRAP #15\n SIMHALT\nNAME DC.B "empty.dat",0\n END START');
  await action(page,'run');await expect(reg(page,'D0')).toHaveText('00000000');
  const result=await download(page,()=>menu(page,'File','Export project…'));expect(JSON.parse(result.bytes).binaries['empty.dat']).toBe('');
});


for(const [play,loadTask,loaded,control] of [[70,71,72,76],[73,74,75,77]])test(`WAV playback, loading, looping and stopping through tasks ${play}-${control}`, async ({page})=>{
  const wav=Buffer.alloc(44+1600);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(1600,40);
  for(let i=0;i<800;i++)wav.writeInt16LE(Math.round(2000*Math.sin(2*Math.PI*440*i/8000)),44+i*2);
  await load(page,` ORG $1000\nSTART LEA NAME,A1\n MOVEQ #${play},D0\n TRAP #15\n MOVE.L D0,D3\n MOVEQ #4,D1\n MOVEQ #${loadTask},D0\n TRAP #15\n MOVEQ #${loaded},D0\n TRAP #15\n MOVE.L D0,D4\n MOVEQ #1,D2\n MOVEQ #${control},D0\n TRAP #15\n MOVE.L D0,D5\n MOVEQ #2,D2\n MOVEQ #${control},D0\n TRAP #15\n MOVEQ #3,D2\n MOVEQ #${control},D0\n TRAP #15\n MOVE.L D0,D6\n SIMHALT\nNAME DC.B "tone.wav",0\n END START`);
  await page.locator('#data-input').setInputFiles(file('tone.wav',wav));await page.keyboard.press('F9');await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.evaluate(()=>{window.__audioStarts=0;const start=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(...args){window.__audioStarts++;return start.apply(this,args);};});
  await action(page,'run');await expect(page.locator('#sim-status')).toHaveText('SIMHALT');for(const r of ['D3','D4','D5','D6'])await expect(reg(page,r)).toHaveText('00000001');
  expect(await page.evaluate(()=>window.__audioStarts)).toBe(3);
});

test('graphics shapes, lines, pen position, double buffering, repaint and fullscreen',async({page})=>{
  const task=(n,regs=[])=>regs.map((value,i)=>` MOVE.L #${value},D${i+1}`).join('\n')+`\n MOVEQ #${n},D0\n TRAP #15\n`;
  const source=' ORG $1000\nSTART NOP\n'+task(80,[255])+task(81,[16711680])+task(93,[2])+task(87,[10,10,40,40])+task(88,[50,50,90,90])+task(90,[100,10,140,40])+task(91,[150,50,190,90])+task(84,[10,100,30,100])+task(86,[30,100])+task(85,[50,100])+task(96)+' MOVE.L D1,D6\n MOVE.L D2,D7\n'+task(92,[17])+task(82,[200,200])+' SIMHALT\n'+task(94)+task(33,[2])+' SIMHALT\n END START';
  await load(page,source);await view(page,'output');await action(page,'run');await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(reg(page,'D6')).toHaveText('00000032');await expect(reg(page,'D7')).toHaveText('00000064');
  const pixel=(x,y)=>page.locator('#graphics-canvas').evaluate((c,[x,y])=>[...c.getContext('2d').getImageData(x,y,1,1).data],[x,y]);
  expect(await pixel(20,20)).toEqual([0,0,255,255]);expect(await pixel(70,70)).toEqual([0,0,255,255]);expect(await pixel(120,20)).toEqual([0,0,0,255]);expect(await pixel(170,70)).toEqual([0,0,0,255]);expect(await pixel(200,200)).toEqual([0,0,0,255]);
  await action(page,'run');await expect(page.locator('body')).toHaveClass(/output-expanded/);expect(await pixel(200,200)).toEqual([255,0,0,255]);
  await page.keyboard.press('Escape');await expect(page.locator('body')).not.toHaveClass(/output-expanded/);
});

test('text formatting, time task, and missing audio return usable results',async({page})=>{
  const source=' ORG $1000\nSTART MOVEQ #8,D0\n TRAP #15\n MOVE.L D1,D6\n MOVEQ #15,D0\n MOVE.L #255,D1\n MOVEQ #16,D2\n TRAP #15\n MOVEQ #6,D0\n MOVEQ #32,D1\n TRAP #15\n MOVEQ #20,D0\n MOVEQ #-5,D1\n MOVEQ #4,D2\n TRAP #15\n LEA NAME,A1\n MOVEQ #70,D0\n TRAP #15\n MOVE.L D0,D7\n SIMHALT\nNAME DC.B "missing.wav",0\n END START';
  await load(page,source);await action(page,'run');await expect(page.locator('#sim-console')).toContainText('FF   -5');
  const time=parseInt(await reg(page,'D6').textContent(),16);expect(time).toBeGreaterThanOrEqual(0);expect(time).toBeLessThan(8640000);await expect(reg(page,'D7')).toHaveText('00000000');
});


test('range dialogs cancel without mutations and reject oversized allocations',async({page})=>{
  await load(page);await view(page,'memory');const initial=await page.locator('.memory-byte').first().inputValue();
  for(const answers of [[null],['2000',null],['2000','4',null]])await prompts(page,answers,()=>action(page,'mem-fill'));
  await expect(page.locator('.memory-byte').first()).toHaveValue(initial);
  await prompts(page,['2000','16777217'],()=>action(page,'mem-fill'));await expect(page.locator('.toast')).toContainText('16 MiB');
  await page.locator('[data-tab="easybin"]').click();await prompts(page,[null],()=>action(page,'bin-fill'));await expect(page.locator('.bin-byte')).toHaveCount(0);
});

test('Download source uses the new name after Save as, and clipboard failure reports failure',async({page})=>{
  await page.goto('/app/');await page.locator('#source-editor').fill(demo);
  await prompts(page,['COPY'],()=>menu(page,'File','Save as…'));
  const result=await download(page,()=>menu(page,'File','Download source'));expect(result.name).toBe('COPY.X68');expect(result.bytes.toString()).toBe(demo);
  await page.keyboard.press('F9');await expect(page.locator('#status-text')).toContainText('Assembled');await page.locator('[data-tab="simulator"]').click();await view(page,'symbols');
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw new Error('denied');}},configurable:true}));
  await action(page,'copy-symbols');await expect(page.locator('.toast')).toContainText('unavailable');
});

test('file open reads imported project data and file dialogs return selected names',async({page})=>{
  const source=' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #51,D0\n TRAP #15\n MOVE.L D1,D7\n LEA BUFFER,A1\n MOVEQ #3,D2\n MOVEQ #53,D0\n TRAP #15\n MOVE.L D2,D6\n MOVEQ #50,D0\n TRAP #15\n MOVEQ #0,D1\n MOVEA.L #0,A1\n MOVEA.L #0,A2\n LEA PATH,A3\n MOVEQ #58,D0\n TRAP #15\n SIMHALT\nNAME DC.B "input.dat",0\nBUFFER DS.B 8\nPATH DCB.B 256,0\n END START';
  await load(page,source);await page.locator('#data-input').setInputFiles(file('input.dat',[65,66,67]));await page.keyboard.press('F9');await expect(page.locator('#status-text')).toContainText('Assembled');
  await prompts(page,['chosen.dat'],()=>action(page,'run'));await expect(page.locator('#sim-status')).toHaveText('SIMHALT');await expect(reg(page,'D6')).toHaveText('00000003');await expect(reg(page,'D7')).toHaveText('00000000');await expect(reg(page,'D1')).toHaveText('00000001');
  await view(page,'symbols');const address=await page.locator('.symbol-row').filter({has:page.locator('b',{hasText:/^PATH$/})}).locator('code').textContent();await view(page,'memory');await page.locator('#memory-address-input').fill(address);await action(page,'mem-go');await expect(page.locator('.memory-ascii').first()).toContainText('chosen.dat');
});


test('Problems tab shows diagnostics on narrow screens and marks the selected artifact',async({page})=>{
  await page.goto('/app/');await page.setViewportSize({width:600,height:800});await page.locator('#source-editor').fill(' ORG $1000\nSTART BADOP\n END START');await page.keyboard.press('F9');await expect(page.locator('#status-text')).toContainText('failed');
  await page.locator('[data-command="Toggle problems"]').click();await expect(page.locator('.problems')).toBeVisible();await expect(page.locator('.diagnostic.error').first()).toBeVisible();await expect(page.locator('#build-artifact')).toBeHidden();
  await page.locator('[data-command="Toggle listing"]').click();await expect(page.locator('[data-command="Toggle listing"]')).toHaveClass(/selected/);await expect(page.locator('[data-command="Toggle problems"]')).not.toHaveClass(/selected/);
});


test('print layout contains the complete source with the workbench hidden',async({page})=>{
  await page.goto('/app/');const source=Array.from({length:200},(_,i)=>`* source line ${i+1}`).join('\n');await page.locator('#source-editor').fill(source);
  await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));await page.emulateMedia({media:'print'});await expect(page.locator('#print-source')).toBeVisible();await expect(page.locator('#print-source')).toHaveText(source);await expect(page.locator('#app')).toBeHidden();
});
