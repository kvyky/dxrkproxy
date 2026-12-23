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

test('ADMIN aplica lista testada com prévia, corrige país e remove proxy', async ({ page }) => {
  const site = await start();
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(site.base);
    await login(page, 'chefe', site.ADMIN);
    await expect(page.locator('#inventory-count')).toHaveText('30');
    const text = 'Proxy\tStatus\tPaís\nsocks5://203.0.113.1:1080\tOffline\tPaís não identificado\nsocks5://203.0.113.2:1080\tOnline\tGermany\nhttp://192.0.2.90:80\tOnline\tNepal\nhttp://192.0.2.91:80\tOnline\tNepal';
    await page.locator('#sync-file').setInputFiles({ name: 'lista.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
    await expect(page.locator('#sync-feedback')).toContainText('Prévia: 2 novos para adicionar, 1 offline para remover, 1 país para corrigir');
    await expect(page.locator('#inventory-count')).toHaveText('30');
    await page.locator('#sync-apply').click();
    await expect(page.locator('#inventory-count')).toHaveText('31');
    await expect(page.locator('#sync-apply')).toBeHidden();
    await page.locator('#inventory-search').fill('203.0.113.2:');
    await expect(page.locator('#inventory-body tr')).toContainText('Alemanha');
    await page.locator('[data-edit-proxy]').click();
    await page.locator('#edit-country').fill('Brasil');
    await page.locator('#edit-save').click();
    await expect(page.locator('#inventory-body tr')).toContainText('Brasil');
    await page.locator('[data-edit-proxy]').click();
    await page.locator('#edit-remove').click();
    await expect(page.locator('#edit-remove')).toHaveText('Confirmar remoção');
    await page.locator('#edit-remove').click();
    await expect(page.locator('#inventory-count')).toHaveText('30');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally { await site.close(); }
});
