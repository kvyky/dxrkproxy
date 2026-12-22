const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { start, login } = require('./fixture.cjs');

test('ADMIN cria token, vê pessoas, libera proxies, importa e cancela acesso', async ({ page, browser }, testInfo) => {
  const site = await start();
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  try {
    await site.post('activate', '', { token: site.tokens[0], nick: 'alice', sessionKey: site.key('alice') });
    await site.post('allocate', site.key('alice'), { country: 'BR', quantity: 5, requestId: 'pedido_alice_000001' });
    await page.goto(site.base);
    await login(page, 'chefe', site.ADMIN);
    await expect(page.locator('#page-admin')).toBeVisible();
    await expect(page.locator('#token-role-field')).toBeHidden();
    await page.reload();
    await expect(page.locator('#people-body tr')).toHaveCount(2);
    await page.locator('#token-quantity').selectOption('1');
    await page.locator('#create-tokens').click();
    await expect(page.locator('#new-tokens')).toBeVisible();
    const token = await page.locator('#new-tokens-list').inputValue();
    const friend = await (await browser.newContext()).newPage();
    await friend.goto(site.base);
    await login(friend, 'novo', token);
    await expect(friend.locator('#topbar-nick')).toHaveText('novo');
    await page.locator('[data-person="alice"]').click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    fs.mkdirSync('test-results', { recursive: true });
    await page.waitForTimeout(500);
    await page.screenshot({ path: 'test-results/admin-' + testInfo.project.name + '.png', fullPage: true });
    await page.locator('#person-body [data-admin-release]').first().click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#person-body tr')).toHaveCount(4);
    await page.locator('#person-release-all').click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#person-title')).toContainText('0 em uso');
    await page.locator('#import-text').fill('192.0.2.200:3128:BR\n192.0.2.200:3128:US');
    await page.locator('#import-button').click();
    await expect(page.locator('#import-feedback')).toContainText('1 proxy adicionado. 1 duplicado ignorado');
    await page.locator('#tokens-body tr', { hasText: 'usado por novo' }).locator('[data-token-revoke]').click();
    await expect(page.locator('#tokens-body')).toContainText('cancelado (era de novo)');
    await friend.locator('#refresh-main').click();
    await expect(friend.locator('#login-error')).toContainText('acesso foi encerrado');
    expect(errors).toEqual([]);
  } finally { await site.close(); }
});

test('dono pode criar outro ADMIN', async ({ page }) => {
  const site = await start();
  try {
    await page.goto(site.base);
    await login(page, 'dono', site.OWNER);
    await page.locator('#token-role').selectOption('ADMIN');
    await page.locator('#token-quantity').selectOption('1');
    await page.locator('#create-tokens').click();
    await expect(page.locator('#new-tokens-list')).toHaveValue(/^dxrk_admin_/);
  } finally { await site.close(); }
});
