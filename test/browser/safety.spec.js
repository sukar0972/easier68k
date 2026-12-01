import { test, expect } from '@playwright/test';

const editor = page => page.locator('#source-editor');
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('web68k-studio-v1')).project);
async function assemble(page, source) {
  await page.goto('/app/');
  await editor(page).fill(source);
  await page.keyboard.press('F9');
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-tab="simulator"]').click();
}

test('the instruction limit defaults to on and remembers when switched off', async ({ page }) => {
  await page.goto('/app/');
  const options = page.getByRole('link', { name: 'Options', exact: true });
  const limit = page.getByRole('button', { name: '10 million instruction limit', exact: true });
  await options.click();
  await expect(limit).toHaveAttribute('aria-pressed', 'true');
  await expect(limit).toContainText('On');
  await limit.click();
  await page.reload();
  await options.click();
  await expect(limit).toHaveAttribute('aria-pressed', 'false');
  await expect(limit).toContainText('Off');

  await assemble(page, ' ORG $1000\nSTART BRA START\n END START');
  const run = page.locator('.run-button');
  await run.click();
  await expect(page.locator('#sim-status')).toHaveText('Running');
  await run.click();
  await expect(page.locator('#sim-status')).toHaveText('Paused');
});

test('declining a replace or delete keeps the source', async ({ page }) => {
  await page.goto('/app/');
  const original = await editor(page).inputValue();
  page.on('dialog', dialog => dialog.type() === 'prompt' ? dialog.accept('HELLO.X68') : dialog.dismiss());
  for (const command of ['New source', 'Close file']) {
    await page.getByRole('link', { name: 'File', exact: true }).click();
    await page.getByRole('link', { name: command, exact: true }).click();
    await expect(editor(page)).toHaveValue(original);
  }
});

test('breakpoints follow edits and a leading newline survives reload', async ({ page }) => {
  await page.goto('/app/');
  await page.locator('#source-gutter [data-breakline="2"]').click();
  const source = '\n' + await editor(page).inputValue();
  await editor(page).fill(source);
  await expect(page.locator('#source-gutter .breakpoint-dot.set')).toHaveAttribute('data-breakline', '3');
  await page.reload();
  await expect(editor(page)).toHaveValue(source);
});

test('a stale tab does not overwrite newer work', async ({ context }) => {
  const first = await context.newPage(), second = await context.newPage();
  await first.goto('/app/'); await second.goto('/app/');
  await editor(first).fill('* newer');
  await editor(second).fill('* stale');
  expect((await stored(first)).files['HELLO.X68']).toBe('* newer');
  await expect(second.locator('#status-text')).toContainText('another tab');
});

test('a program cannot delete its own source', async ({ page }) => {
  await assemble(page, ' ORG $1000\nSTART LEA NAME,A1\n MOVEQ #57,D0\n TRAP #15\n SIMHALT\nNAME DC.B \'HELLO.X68\',0\n END START');
  await page.keyboard.press('F5');
  await expect(page.locator('#sim-console')).toContainText('SIMHALT');
  expect((await stored(page)).files['HELLO.X68']).toContain('TRAP');
});

test('tabs work from the keyboard and the source view follows the PC', async ({ page }) => {
  await assemble(page, ' ORG $1000\nSTART NOP\n' + ' NOP\n'.repeat(80) + ' SIMHALT\n END START');
  for (let i = 0; i < 60; i++) await page.keyboard.press('F10');
  await expect(page.locator('.pc-line')).toBeInViewport();
  await page.locator('[data-simview="memory"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-simview="memory"]')).toBeFocused();
  await expect(page.locator('#memory-address-input')).toBeVisible();
});

test('changed registers are highlighted and stay visible on a phone', async ({ page }) => {
  await assemble(page, ' ORG $1000\nSTART MOVEQ #3,D0\n MOVEQ #4,D1\n SIMHALT\n END START');
  await page.keyboard.press('F10');
  await expect(page.locator('.register-cell.changed span')).toHaveText(['D0']);
  await page.keyboard.press('F10');
  await expect(page.locator('.register-cell.changed span')).toHaveText(['D1']);
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(page.locator('.cpu-flag').last()).toBeInViewport();
});

test('an empty stack shows no addresses past memory and bits are numbered from the right', async ({ page }) => {
  await assemble(page, ' ORG $1000\nSTART SIMHALT\n END START');
  await page.locator('[data-simview="stack"]').click();
  await expect(page.locator('.stack-empty')).toBeVisible();
  await expect(page.locator('.memory-row')).toHaveCount(0);
  await page.locator('[data-simview="hardware"]').click();
  await expect(page.locator('[data-button="0"]')).toHaveText('PB7');
});

test('copy program and paste at cursor use the clipboard and can be undone', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/app/');
  await editor(page).fill('AB');
  await page.getByRole('button', { name: 'Copy program' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('AB');
  await editor(page).press('Control+Home');
  await editor(page).press('ArrowRight');
  await page.getByRole('button', { name: 'Paste at cursor' }).click();
  await expect(editor(page)).toHaveValue('AABB');
  await editor(page).press('Control+z');
  await expect(editor(page)).toHaveValue('AB');
});

test('right-click is native and app edits can be undone', async ({ page }) => {
  await page.goto('/app/');
  await editor(page).fill('one');
  await page.evaluate(() => document.addEventListener('contextmenu', e => { window.blocked = e.defaultPrevented; }));
  await editor(page).selectText();
  await editor(page).click({ button: 'right' });
  expect(await page.evaluate(() => window.blocked)).toBe(false);
  expect(await editor(page).evaluate(e => [e.selectionStart, e.selectionEnd])).toEqual([0, 3]);
  await page.keyboard.press('Escape');
  await editor(page).press('Control+End');
  await editor(page).press('Tab');
  await expect(editor(page)).toHaveValue('one    ');
  await editor(page).press('Control+z');
  await expect(editor(page)).toHaveValue('one');
  await page.locator('.source-actions [data-command="Comment selection"]').click();
  await expect(editor(page)).toHaveValue('* one');
  await editor(page).press('Control+z');
  await expect(editor(page)).toHaveValue('one');
});

test('line numbers scroll with a long program', async ({ page }) => {
  await page.goto('/app/');
  await editor(page).fill(Array.from({ length: 200 }, () => ' NOP').join('\n'));
  await editor(page).press('Control+End');
  await expect(page.locator('#source-gutter span').last()).toBeInViewport();
  const offset = () => page.evaluate(() => document.querySelector('#source-editor').scrollTop - document.querySelector('#source-gutter').scrollTop);
  await expect.poll(offset).toBe(0);
});
