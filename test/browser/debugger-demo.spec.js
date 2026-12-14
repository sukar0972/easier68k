import { test, expect } from '@playwright/test';

const editor = page => page.locator('#source-editor');
const coach = page => page.locator('.demo-coach');
const register = (page, name) => page.locator('.register-cell').filter({ has: page.locator('span', { hasText: new RegExp(`^${name}$`) }) });
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('web68k-studio-v1')));
async function openDemoFromHelp(page) {
  await page.getByRole('link', { name: 'Help', exact: true }).click();
  await page.getByRole('link', { name: 'Debugger demo', exact: true }).click();
}

test('the landing page demo stops at a breakpoint and steps into a subroutine', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => { errors.push(`unexpected dialog: ${dialog.message()}`); dialog.dismiss(); });
  await page.goto('/');
  await page.getByRole('link', { name: 'Try the debugger demo' }).click();

  // One click: assembled by the real assembler, run by the simulator, paused before BSR.
  await expect(coach(page)).toHaveAttribute('data-phase', 'break');
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(page.locator('#sim-status')).toHaveText('Paused');
  await expect(page.locator('.sim-code-row.pc-line')).toHaveAttribute('data-line', '4');
  await expect(page.locator('.sim-code-row.pc-line code')).toContainText('BSR     ADDTWO');
  await expect(page.locator('.sim-code-row[data-file="DEBUGDEMO.X68"][data-line="4"] .breakpoint-dot')).toHaveClass(/set/);
  await expect(page.locator('#sim-console')).toContainText('Breakpoint at DEBUGDEMO.X68:5');
  await expect(register(page, 'D0').locator('b')).toHaveText('00000007');
  await expect(register(page, 'D1').locator('b')).toHaveText('00000005');
  await expect(register(page, 'A7').locator('b')).toHaveText('01000000');
  await expect(coach(page).locator('[data-demo="sp"]')).toHaveText('$1000000');
  // The demo is added beside the user's files, not in place of them.
  await expect(page.locator('.tree-file[data-file="HELLO.X68"]')).toBeVisible();
  await expect(page.locator('.tree-file[data-file="DEBUGDEMO.X68"]')).toHaveClass(/active/);

  // The address BSR must push is the instruction after it, as the simulator lists it.
  const returnAddress = (await page.locator('.sim-code-row[data-file="DEBUGDEMO.X68"][data-line="5"] .addr').textContent()).trim();
  const subroutine = (await page.locator('.sim-code-row[data-file="DEBUGDEMO.X68"][data-line="7"] .addr').textContent()).trim();
  await coach(page).getByRole('button', { name: /Trace into/ }).click();

  await expect(coach(page)).toHaveAttribute('data-phase', 'inside');
  await expect(coach(page)).toContainText('Inside ADDTWO');
  await expect(page.locator('#sim-pc')).toHaveText(`$${subroutine}`);
  await expect(page.locator('.sim-code-row.pc-line')).toHaveAttribute('data-line', '7');
  await expect(register(page, 'A7').locator('b')).toHaveText('00FFFFFC');
  await expect(register(page, 'A7')).toHaveClass(/changed/);
  await expect(coach(page).locator('[data-demo="sp"]')).toHaveText('$FFFFFC');
  await expect(coach(page).locator('[data-demo="return"]')).toHaveText(`$${returnAddress}`);
  await expect(coach(page)).toContainText('4 bytes lower');

  await coach(page).getByRole('button', { name: 'Show stack' }).click();
  await expect(page.locator('.call-frame')).toHaveCount(1);
  await expect(page.locator('.call-frame b')).toHaveText('ADDTWO');
  await expect(page.locator('.stack-summary')).toContainText('$FFFFFC');
  // The two highlighted-SP words hold the pushed return address.
  const words = await page.locator('.stack-word').allTextContents();
  const sp = await page.locator('.stack-word.sp-highlight').evaluate(el => [...el.parentNode.children].indexOf(el));
  expect(words.slice(sp, sp + 2).join('')).toBe(returnAddress.padStart(8, '0'));

  await page.keyboard.press('F11'); // ADD.W
  await expect(register(page, 'D0').locator('b')).toHaveText('0000000C');
  await expect(register(page, 'D0')).toHaveClass(/changed/);
  await expect(coach(page)).toContainText('Trace into once more to run RTS');
  await coach(page).getByRole('button', { name: /Trace into/ }).click(); // RTS
  await expect(coach(page)).toHaveAttribute('data-phase', 'returned');
  await expect(register(page, 'A7').locator('b')).toHaveText('01000000');
  await expect(page.locator('#sim-pc')).toHaveText(`$${returnAddress}`);
  await expect(page.locator('.call-frame')).toHaveCount(0);

  await coach(page).getByRole('button', { name: /^Run/ }).click();
  await expect(coach(page)).toHaveAttribute('data-phase', 'done');
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await coach(page).getByRole('button', { name: 'Close the debugger demo' }).click();
  await expect(coach(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the demo guards unsaved edits in the open editor', async ({ page }) => {
  await page.goto('/app/');
  // With autosave off, the open file's edits exist only in the page until saved.
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('link', { name: 'Editor options…' }).click();
  await page.locator('#pref-autosave').uncheck();
  await page.getByRole('button', { name: 'Apply' }).click();
  const edited = `${await editor(page).inputValue()}\n* my unsaved note`;
  await editor(page).fill(edited);
  await expect(page.locator('.active-file')).toContainText('●');

  const messages = [];
  page.once('dialog', dialog => { messages.push(dialog.message()); dialog.dismiss(); });
  await openDemoFromHelp(page);
  await expect.poll(() => messages).toEqual(['HELLO.X68 has unsaved edits. Save them in this browser and open the debugger demo?']);
  await expect(editor(page)).toHaveValue(edited);
  await expect(page.locator('.active-file')).toContainText('●');
  await expect(page.locator('.tree-file[data-file="DEBUGDEMO.X68"]')).toHaveCount(0);
  expect((await stored(page)).project?.files['HELLO.X68'] ?? '').not.toContain('my unsaved note');

  page.once('dialog', dialog => { messages.push(dialog.message()); dialog.accept(); });
  await openDemoFromHelp(page);
  await expect(coach(page)).toHaveAttribute('data-phase', 'break');
  expect(messages).toHaveLength(2);
  expect((await stored(page)).project.files['HELLO.X68']).toBe(edited);
  await page.reload();
  await page.locator('.tree-file[data-file="HELLO.X68"]').click();
  await expect(editor(page)).toHaveValue(edited);
});

test('the demo asks before replacing an edited DEBUGDEMO.X68 and starts from the simulator', async ({ page }) => {
  await page.goto('/app/');
  await page.locator('[data-tab="simulator"]').click();
  await page.getByRole('button', { name: 'Try the debugger demo' }).click();
  await expect(coach(page)).toHaveAttribute('data-phase', 'break');

  await page.locator('[data-tab="editor"]').click();
  await editor(page).fill('* my own version');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.active-file')).not.toContainText('●');
  const messages = [];
  page.once('dialog', dialog => { messages.push(dialog.message()); dialog.dismiss(); });
  await openDemoFromHelp(page);
  await expect.poll(() => messages).toEqual(['Replace the existing file DEBUGDEMO.X68?']);
  await expect(editor(page)).toHaveValue('* my own version');
  await expect(coach(page)).toHaveCount(0);
});

test('restarting the demo keeps the user\'s own breakpoints in an unchanged DEBUGDEMO.X68', async ({ page }) => {
  await page.goto('/app/?demo=debugger');
  await expect(coach(page)).toHaveAttribute('data-phase', 'break');
  // A breakpoint of the user's own on the subroutine's ADD.W line.
  await page.locator('.sim-code-row[data-file="DEBUGDEMO.X68"][data-line="7"] .breakpoint-dot').click();
  await expect.poll(async () => (await stored(page)).breakpoints.sort()).toEqual(['DEBUGDEMO.X68:4', 'DEBUGDEMO.X68:7']);
  await openDemoFromHelp(page);
  await expect(coach(page)).toHaveAttribute('data-phase', 'break');
  await expect(page.locator('.sim-code-row[data-file="DEBUGDEMO.X68"][data-line="7"] .breakpoint-dot')).toHaveClass(/set/);
  expect((await stored(page)).breakpoints.sort()).toEqual(['DEBUGDEMO.X68:4', 'DEBUGDEMO.X68:7']);
});

test('coach buttons keep keyboard focus after they redraw the coach', async ({ page }) => {
  await page.goto('/app/?demo=debugger');
  await expect(coach(page)).toHaveAttribute('data-phase', 'break');
  const trace = coach(page).getByRole('button', { name: /Trace into/ });
  await trace.focus();
  await page.keyboard.press('Enter');
  await expect(coach(page)).toHaveAttribute('data-phase', 'inside');
  await expect(trace).toBeFocused();
  await page.keyboard.press('Enter'); // ADD.W, still inside
  await expect(register(page, 'D0').locator('b')).toHaveText('0000000C');
  await expect(trace).toBeFocused();
  // The view toggle re-renders the whole app; focus stays on the toggle.
  await coach(page).getByRole('button', { name: 'Show stack' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.call-frame')).toHaveCount(1);
  await expect(coach(page).getByRole('button', { name: 'Show source' })).toBeFocused();
});
