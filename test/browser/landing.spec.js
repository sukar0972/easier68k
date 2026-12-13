import { test, expect } from '@playwright/test';

test('the Classic landing opens the workbench, Docs and Features', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '68000 assembly in your browser.' })).toBeVisible();
  await page.getByRole('link', { name: 'Open editor', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(page.locator('#source-editor')).toBeVisible();
  await page.goto('/');
  await page.getByRole('link', { name: 'Docs', exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/$/);
  await expect(page.getByRole('heading', { name: 'Using easier68k' })).toBeVisible();
  await page.getByRole('link', { name: 'Features', exact: true }).click();
  await expect(page).toHaveURL(/\/features\/$/);
  await expect(page.getByRole('heading', { name: "What's in easier68k" })).toBeVisible();
});

test('the Docs and Features pages load every screenshot and link inside the site', async ({ page, request }) => {
  for (const path of ['/docs/', '/features/']) {
    await page.goto(path);
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
    const images = page.locator('main img');
    expect(await images.count()).toBeGreaterThan(0);
    for (const img of await images.all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate(el => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    }
    const hrefs = await page.locator('main a[href^="/"]').evaluateAll(links => links.map(a => a.getAttribute('href')));
    for (const href of new Set(hrefs)) {
      const [target, anchor] = href.split('#');
      expect((await request.get(target)).ok(), href).toBe(true);
      if (anchor) {
        await page.goto(target);
        await expect(page.locator(`#${anchor}`), href).toHaveCount(1);
        await page.goto(path);
      }
    }
  }
  for (const path of ['/docs', '/features', '/app']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(301);
    expect(response.headers().location).toBe(`${path}/`);
  }
  for (const path of ['/app?sign-in', '/app?help=quick']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.headers().location).toBe(path.replace('?', '/?'));
  }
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

test('the guide sidebar marks the section in view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/docs/');
  const sidebar = page.getByRole('navigation', { name: 'Guide sections' });
  await expect(sidebar.locator('[aria-current]')).toHaveText('Your first program');
  await sidebar.getByRole('link', { name: 'Input and output' }).click();
  await expect(sidebar.locator('[aria-current]')).toHaveText('Input and output');
  await page.getByText('My program never stops').click();
  await expect(page.getByText('10 million instruction limit')).toBeVisible();
});
