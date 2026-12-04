import { test, expect } from '@playwright/test';

const source = ' ORG $1000\nSTART MOVEQ #3,D0\n MOVEQ #7,D1\n TRAP #15\n MOVEQ #42,D1\n SIMHALT\n END START';
async function load(page, text = source) {
  await page.goto('/app/');
  await page.locator('#source-editor').fill(text);
  await page.locator('.tab-actions [data-command="Assemble"]').click();
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-tab="simulator"]').click();
  await expect(page.locator('.run-button')).toBeEnabled();
}
async function register(page, name) { return page.locator('.register-cell').filter({ has: page.locator('span', { hasText: new RegExp(`^${name}$`) }) }).locator('b'); }

test('output tasks resume, editor changes invalidate, and reload stays usable', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await page.locator('.run-button').click();
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(await register(page, 'D1')).toHaveText('0000002A');
  await expect(page.locator('#sim-console')).toContainText('7');
  await page.locator('[data-action="reload"]').click();
  await expect(await register(page, 'D1')).toHaveText('00000000');
  await page.locator('[data-tab="editor"]').click();
  await page.locator('#source-editor').fill(' ORG $1000\nSTART MOVEQ #99,D1\n SIMHALT\n END START');
  await page.locator('[data-tab="simulator"]').click();
  await expect(page.locator('.run-button')).toBeDisabled();
  await page.keyboard.press('F5');
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(await register(page, 'D1')).toHaveText('00000063');
  expect(errors).toEqual([]);
});

test('simulator console resizes by drag and keyboard and keeps its size across tabs', async ({ page }) => {
  await load(page);
  const handle = page.getByRole('separator', { name: 'Resize simulator console' });
  const pane = page.locator('#sim-console-pane');
  const initialHeight = (await pane.boundingBox()).height;
  const grip = await handle.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 100);
  await page.mouse.up();
  const expandedHeight = (await pane.boundingBox()).height;
  expect(expandedHeight).toBeGreaterThan(initialHeight + 50);

  await handle.press('ArrowDown');
  const reducedHeight = (await pane.boundingBox()).height;
  expect(reducedHeight).toBeLessThan(expandedHeight);
  await page.locator('[data-tab="editor"]').click();
  await page.locator('[data-tab="simulator"]').click();
  expect((await pane.boundingBox()).height).toBe(reducedHeight);
});

test('simulator console font controls resize the text and save the selected size', async ({ page }) => {
  await load(page);
  const consoleOutput = page.locator('#sim-console');
  await expect(consoleOutput).toHaveCSS('font-size', '11px');
  const larger = page.getByRole('button', { name: 'Increase console font size' });
  await larger.click();
  await larger.click();
  await page.getByRole('button', { name: 'Decrease console font size' }).click();
  await expect(consoleOutput).toHaveCSS('font-size', '12px');
  await page.reload();
  await page.locator('[data-tab="simulator"]').click();
  await expect(consoleOutput).toHaveCSS('font-size', '12px');
});

test('simulator breakpoints toggle and stop before the instruction', async ({ page }) => {
  await load(page);
  const dot = page.locator('.sim-code-row [data-breakline="4"]');
  await dot.click(); await expect(dot).toHaveClass(/set/);
  await page.locator('.run-button').click();
  await expect(page.locator('#sim-console')).toContainText('Breakpoint at HELLO.X68:5');
  await expect(await register(page, 'D1')).toHaveText('00000007');
  await page.locator('.run-button').click();
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(await register(page, 'D1')).toHaveText('0000002A');
});

test('input waits then resumes the original run', async ({ page }) => {
  await load(page, ' ORG $1000\nSTART MOVEQ #4,D0\n TRAP #15\n ADDQ #1,D1\n SIMHALT\n END START');
  await page.locator('.run-button').click();
  await expect(page.locator('#terminal-input')).toBeVisible();
  await page.locator('#terminal-input').fill('41');
  await page.locator('#terminal-input').press('Enter');
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(await register(page, 'D1')).toHaveText('0000002A');
});

test('binary navigation preserves base and exports, length affects every exporter', async ({ page }) => {
  await page.goto('/app/'); await page.locator('[data-tab="easybin"]').click();
  const bytes = Buffer.from(Array.from({ length: 4096 }, (_, i) => i & 255));
  await page.locator('#bin-file-input').setInputFiles({ name: 'data.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await page.locator('[data-action="bin-next"]').click();
  await expect(page.locator('#bin-base')).toHaveValue('000000');
  await expect(page.locator('.bin-memory-row').first().locator('td').first()).toHaveText('000010:');
  await page.locator('#bin-goto').fill('900'); await page.locator('[data-action="bin-goto"]').click();
  await expect(page.locator('.bin-memory-row').first().locator('td').first()).toHaveText('000900:');
  await page.locator('#bin-length').fill('10'); await page.locator('#bin-length').press('Tab');
  await expect(page.locator('#bin-end')).toHaveValue('00000F');
  await page.locator('[data-action="bin-next"]').click();
  await expect(page.locator('#bin-length')).toHaveValue('000010');
  const download = page.waitForEvent('download'); await page.locator('[data-action="bin-export-bin"]').click();
  const file = await download; const stream = await file.createReadStream(); const chunks = []; for await (const chunk of stream) chunks.push(chunk);
  expect(Buffer.concat(chunks)).toEqual(bytes.subarray(0, 16));
});

test('graphics tasks draw and read actual colors, resize, flood fill, and cursor position', async ({ page }) => {
  await load(page, ` ORG $1000
START MOVEQ #80,D0
 MOVE.L #$0000FF,D1
 TRAP #15
 MOVEQ #82,D0
 MOVEQ #10,D1
 MOVEQ #10,D2
 TRAP #15
 MOVEQ #83,D0
 TRAP #15
 MOVE.L D0,D3
 MOVEQ #33,D0
 MOVE.L #$03200258,D1
 TRAP #15
 MOVEQ #33,D0
 MOVEQ #0,D1
 TRAP #15
 MOVE.L D1,D4
 MOVEQ #81,D0
 MOVE.L #$FF0000,D1
 TRAP #15
 MOVEQ #89,D0
 MOVEQ #1,D1
 MOVEQ #1,D2
 TRAP #15
 MOVEQ #83,D0
 TRAP #15
 MOVE.L D0,D5
 MOVEQ #11,D0
 MOVE.W #$0503,D1
 TRAP #15
 MOVEQ #11,D0
 MOVE.W #$00FF,D1
 TRAP #15
 MOVE.L D1,D6
 SIMHALT
 END START`);
  await page.locator('.run-button').click();
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(await register(page, 'D3')).toHaveText('000000FF');
  await expect(await register(page, 'D4')).toHaveText('03200258');
  await expect(await register(page, 'D5')).toHaveText('00FF0000');
  await expect(await register(page, 'D6')).toHaveText(/0503$/);
  await page.locator('[data-simview="output"]').click();
  await expect(page.locator('#graphics-canvas')).toHaveAttribute('width', '800');
  await expect(page.locator('#graphics-canvas')).toHaveAttribute('height', '600');
  const canvas = page.locator('#graphics-canvas');
  const pixel = () => canvas.evaluate(element => [...element.getContext('2d').getImageData(1, 1, 1, 1).data]);
  expect(await pixel()).toEqual([0, 0, 255, 255]);

  await page.locator('[data-action="reload"]').click();
  await expect(canvas).toHaveAttribute('width', '640');
  expect(await pixel()).toEqual([0, 0, 0, 255]);
  await page.locator('.run-button').click();
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  expect(await pixel()).toEqual([0, 0, 255, 255]);

  await page.locator('[data-tab="editor"]').click();
  await page.locator('#source-editor').fill(source);
  await page.locator('.tab-actions [data-command="Assemble"]').click();
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-tab="simulator"]').click();
  await page.locator('[data-simview="output"]').click();
  await expect(canvas).toHaveAttribute('width', '640');
  await expect(canvas).toHaveAttribute('height', '480');
  expect(await pixel()).toEqual([0, 0, 0, 255]);
});

test('pause and reload cancel continuation after asynchronous tasks', async ({ page }) => {
  await load(page, ' ORG $1000\nSTART MOVEQ #23,D0\n MOVEQ #30,D1\n TRAP #15\n MOVEQ #99,D2\n SIMHALT\n END START');
  await page.locator('.run-button').click();
  await expect(page.locator('#sim-status')).toHaveText('Running');
  await page.locator('.run-button').click();
  await page.waitForTimeout(400);
  await expect(await register(page, 'D2')).toHaveText('00000000');
  await page.locator('[data-action="reload"]').click();
  await expect(await register(page, 'D1')).toHaveText('00000000');
  await page.locator('.run-button').click();
  await page.locator('[data-action="reload"]').click();
  await page.waitForTimeout(400);
  await expect(await register(page, 'D2')).toHaveText('00000000');
  await expect(page.locator('#sim-status')).toHaveText('Paused');
});

test('hardware controls drive program memory and momentary active-low buttons', async ({ page }) => {
  await load(page, ' ORG $1000\nSTART MOVE.B $E00012,D1\n MOVE.B $E00014,D2\n MOVE.B D1,$E00010\n SIMHALT\n END START');
  await page.locator('[data-simview="hardware"]').click();
  await page.locator('[data-switch="0"]').click();
  await page.locator('[data-button="0"]').dispatchEvent('pointerdown');
  await page.keyboard.press('F5');
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(await register(page, 'D1')).toHaveText('00000080');
  await expect(await register(page, 'D2')).toHaveText('0000007F');
  await expect(page.locator('#led-mask')).toHaveValue('80');
  await page.locator('[data-button="0"]').dispatchEvent('pointerup');
  await expect(page.locator('[data-button="0"]')).not.toHaveClass(/\bon\b/);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.locator('.board-module.switches').evaluate(panel => {
      const bounds = panel.getBoundingClientRect();
      return [...panel.querySelectorAll('button')].every(button => {
        const { left, right } = button.getBoundingClientRect();
        return left >= bounds.left && right <= bounds.right && button.scrollWidth <= button.clientWidth;
      });
    })).toBe(true);
  }
});

test('keyboard polling observes actual simulator key events', async ({ page }) => {
  await load(page, ' ORG $1000\nSTART MOVEQ #7,D0\n TRAP #15\n MOVE.L D1,D2\n MOVEQ #5,D0\n TRAP #15\n MOVE.L D1,D3\n SIMHALT\n END START');
  await page.keyboard.press('a'); await page.keyboard.press('F5');
  await expect(page.locator('#sim-status')).toHaveText('SIMHALT');
  await expect(await register(page, 'D2')).toHaveText('00000001');
  await expect(await register(page, 'D3')).toHaveText('00000061');
});

test('reassembly ignores stale responses and failed builds cannot execute', async ({ page }) => {
  await page.goto('/app/');
  await page.route('**/api/assemble', async route => {
    const response = await route.fetch();
    if (route.request().postDataJSON().files['HELLO.X68'].includes('#11')) await new Promise(resolve => setTimeout(resolve, 250));
    await route.fulfill({ response });
  });
  await page.locator('#source-editor').fill(' ORG $1000\nSTART MOVEQ #11,D1\n SIMHALT\n END START');
  await page.locator('.tab-actions [data-command="Assemble"]').click();
  await page.locator('#source-editor').fill(' ORG $1000\nSTART MOVEQ #22,D1\n SIMHALT\n END START');
  await page.locator('.tab-actions [data-command="Assemble"]').click();
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.waitForTimeout(300);
  await page.locator('[data-tab="simulator"]').click(); await page.locator('.run-button').click();
  await expect(await register(page, 'D1')).toHaveText('00000016');
  await page.locator('[data-tab="editor"]').click();
  await page.locator('#source-editor').fill(' ORG $1000\nSTART MOVEQ #999,D1\n END START');
  await page.locator('.tab-actions [data-command="Assemble"]').click();
  await expect(page.locator('#status-text')).toContainText('failed');
  await page.locator('[data-tab="simulator"]').click();
  await expect(page.locator('.run-button')).toBeDisabled();
});

test('all simulator views preserve the register panel', async ({ page }) => {
  await load(page);
  for (const view of ['memory', 'stack', 'breakpoints', 'hardware', 'output', 'trace', 'symbols', 'source']) {
    await page.locator(`[data-simview="${view}"]`).click();
    await expect(page.locator('.register-cell')).toHaveCount(16);
  }
});

test('warning and history settings apply and persist', async ({ page }) => {
  await load(page, ' ORG $1001\nSTART MOVEQ #1,D0\n SIMHALT\n END START');
  await page.locator('[data-tab="editor"]').click();
  await expect(page.locator('.diagnostic.warning')).not.toHaveCount(0);
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('link', { name: 'Assembler options…', exact: true }).click();
  await page.locator('#show-warnings').uncheck();
  await page.locator('#dialog [data-action="close-dialog"]').last().click();
  await expect(page.locator('.diagnostic.warning')).toHaveCount(0);
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('link', { name: 'Simulator options…', exact: true }).click();
  await page.locator('#pref-history').selectOption('500');
  await page.locator('#sim-settings').getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('link', { name: 'Simulator options…', exact: true }).click();
  await expect(page.locator('#pref-history')).toHaveValue('500');
  await page.reload();
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('link', { name: 'Simulator options…', exact: true }).click();
  await expect(page.locator('#pref-history')).toHaveValue('500');
});

test('workbench menus support keyboard navigation and layout stays usable at smaller widths', async ({ page }) => {
  await page.goto('/app/');
  const fileMenu = page.getByRole('link', { name: 'File', exact: true });
  await fileMenu.click();
  await expect(fileMenu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'Open project…', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('link', { name: 'New source', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(fileMenu).toHaveAttribute('aria-expanded', 'false');
  await expect(fileMenu).toBeFocused();
  await fileMenu.click();
  await page.locator('#source-editor').click();
  await expect(fileMenu).toHaveAttribute('aria-expanded', 'false');
  await page.locator('[data-tab="easybin"]').click();
  await expect(page.locator('[data-tab="easybin"]')).toHaveClass(/active/);
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('link', { name: 'Editor options…', exact: true }).click();
  await expect(page.locator('#pref-font')).toBeVisible();
  await page.locator('#pref-font').fill('16');
  await page.locator('#editor-settings').getByRole('button', { name: 'Apply' }).click();
  for (const width of [1280, 800, 600]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('[data-tab="editor"]').click();
    const editor = await page.locator('#source-editor').boundingBox();
    expect(editor.width).toBeGreaterThan(200);
    expect(editor.height).toBeGreaterThan(300);
    expect(editor.x + editor.width).toBeLessThanOrEqual(width + 1);
    await expect(page.locator('.tab-actions [data-command="Assemble"]')).toBeInViewport();
    await page.screenshot({ path: `test-results/bootstrap-${width}.png` });
  }
});

test('replacing a source file drops its old breakpoints', async ({ page }) => {
  await page.goto('/app/');
  await page.locator('[aria-label="Toggle breakpoint at line 6"]').click();
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('web68k-studio-v1')).breakpoints);
  await expect.poll(stored).toEqual(['HELLO.X68:5']);
  const answers = ['B', 'HELLO'];
  page.on('dialog', dialog => dialog.type() === 'prompt' ? dialog.accept(answers.shift()) : dialog.accept());
  await page.evaluate(() => document.querySelector('[data-command="New source"]').click());
  await page.evaluate(() => document.querySelector('[data-command="Save as…"]').click());
  await expect(page.locator('.active-file')).toContainText('HELLO.X68');
  await expect.poll(stored).toEqual([]);
  await page.locator('#source-editor').fill(Array.from({ length: 7 }, (_, i) => ` MOVEQ #${i},D0`).join('\n') + '\n END $1000');
  await page.locator('[data-tab="simulator"]').click();
  await expect(page.locator('.sim-tabs [data-simview="breakpoints"] span')).toHaveText('0');
});

test('startup drops malformed and out-of-range breakpoints and keeps colon file names', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('web68k-studio-v1', JSON.stringify({
      project: { name: 'Seeded', files: { 'A:B.X68': ' ORG $1000\nSTART MOVEQ #1,D0\n SIMHALT\n END START' } },
      activeFile: 'A:B.X68',
      breakpoints: ['A:B.X68:1', 'A:B.X68:9', 'A:B.X68:01', 'A:B.X68:-1', 'A:B.X68:x', 'GONE.X68:0', 42, 'nocolon'],
    }));
  });
  await page.goto('/app/');
  await page.locator('.tab-actions [data-command="Assemble"]').click();
  await expect(page.locator('#status-text')).toContainText('Assembled');
  await page.locator('[data-tab="simulator"]').click();
  await page.locator('[data-simview="breakpoints"]').click();
  await expect(page.locator('.breakpoint-row')).toHaveCount(1);
  await expect(page.locator('.breakpoint-row td').nth(1)).toHaveText('A:B.X68');
  await expect(page.locator('.breakpoint-row td').nth(2)).toHaveText('2');
});
