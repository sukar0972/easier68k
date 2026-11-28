import { test, expect } from '@playwright/test';

const editor = page => page.locator('#source-editor');
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('web68k-studio-v1')).project);
async function assemble(page, source) {
  await page.goto('/');
  await editor(page).fill(source);
  await page.keyboard.press('F9');
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-tab="simulator"]').click();
}

test('declining a replace or delete keeps the source', async ({ page }) => {
  await page.goto('/');
  const original = await editor(page).inputValue();
  page.on('dialog', dialog => dialog.type() === 'prompt' ? dialog.accept('HELLO.X68') : dialog.dismiss());
  for (const command of ['New source', 'Close file']) {
    await page.getByRole('link', { name: 'File', exact: true }).click();
    await page.getByRole('link', { name: command, exact: true }).click();
    await expect(editor(page)).toHaveValue(original);
  }
});

test('breakpoints follow edits and a leading newline survives reload', async ({ page }) => {
  await page.goto('/');
  await page.locator('#source-gutter [data-breakline="2"]').click();
  const source = '\n' + await editor(page).inputValue();
  await editor(page).fill(source);
  await expect(page.locator('#source-gutter .breakpoint-dot.set')).toHaveAttribute('data-breakline', '3');
  await page.reload();
  await expect(editor(page)).toHaveValue(source);
});

test('a stale tab does not overwrite newer work', async ({ context }) => {
  const first = await context.newPage(), second = await context.newPage();
  await first.goto('/'); await second.goto('/');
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
