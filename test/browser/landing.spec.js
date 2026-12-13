import { test, expect } from '@playwright/test';

test('the Classic landing opens the workbench and help', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '68000 assembly in your browser.' })).toBeVisible();
  await page.getByRole('link', { name: 'Open editor', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(page.locator('#source-editor')).toBeVisible();
  await page.goto('/');
  await page.getByRole('link', { name: 'Docs', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test(`Classic fits desktop and mobile and steps through the example`, async ({ page }) => {
  await page.goto('/');
  for (const width of [1280, 850, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.locator('.demo').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const step = page.getByRole('button', { name: 'Step' });
  for (let i = 0; i < 3; i++) await step.click();
  await expect(page.locator('#d0')).toHaveText('00000008');
  await step.click();
  await expect(step).toBeDisabled();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.locator('#d0')).toHaveText('00000000');
  for (const name of ['Acknowledgements', 'Terms of service', 'Privacy']) {
    await page.getByRole('button', { name }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
  }
});
