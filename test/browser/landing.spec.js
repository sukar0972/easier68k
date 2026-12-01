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
