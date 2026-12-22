const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { createApp } = require('../../server.cjs');
const Core = require('../../core.js');

test('token ADMIN abre a administração, continua logado e libera proxies de outra pessoa', async ({ page, context }, testInfo) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dxrk-admin-'));
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  let proxies = Core.parseImport(Array.from({ length: 15 }, (_, i) => `socks5://203.0.113.${i + 1}:1080:BR`).join('\n'));
  for (const nick of ['alice', 'bob']) proxies = Core.allocate(proxies, { nick, country: 'Brasil', quantity: 5, requestId: 'pedido_' + nick + '_00000001' }, new Date().toISOString()).proxies;
  fs.writeFileSync(path.join(folder, 'inventory.json'), JSON.stringify(proxies));
  const server = createApp({ dataDir: folder, hashes: { accessTokenHash: hash('grupo'), adminTokenHash: hash('principal'), adminTokens: [{ name: 'Admin 1', hash: hash('token_admin_1') }] } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const errors = [];
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    await page.locator('#access-key').fill('token_admin_1');
    await page.locator('#connect-button').click();
    await expect(page.locator('#admin-content')).toBeVisible();
    await expect(page.locator('#connection-status')).toContainText('Admin 1');
    await page.reload();
    await expect(page.locator('#admin-content')).toBeVisible();
    // Fechar a aba e abrir outra mantém o login.
    const other = await context.newPage();
    await other.goto(base + '/#admin');
    await expect(other.locator('#people-body tr')).toHaveCount(2);
    await page.locator('[data-person="alice"]').click();
    await expect(page.locator('#person-body tr')).toHaveCount(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    fs.mkdirSync('test-results', { recursive: true });
    await page.waitForTimeout(500);
    await page.screenshot({ path: 'test-results/admin-' + testInfo.project.name + '.png', fullPage: true });
    await page.locator('#person-body [data-admin-release]').first().click();
    await page.locator('#cancel-release').click();
    await expect(page.locator('#person-body tr')).toHaveCount(5);
    await page.locator('#person-body [data-admin-release]').first().click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#admin-feedback')).toContainText('1 proxy está disponível');
    await expect(page.locator('#person-body tr')).toHaveCount(4);
    await page.locator('#person-release-all').click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#person-title')).toContainText('0 em uso');
    await page.locator('#inventory-status').selectOption('em_uso');
    await expect(page.locator('#inventory-body tr')).toHaveCount(5);
    await page.locator('#inventory-body [data-admin-release]').first().click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#inventory-body tr')).toHaveCount(4);
    await page.locator('#admin-logout').click();
    await expect(page.locator('#admin-gate')).toBeVisible();
    await expect(other.locator('#admin-gate')).toBeVisible();
    await page.reload();
    await expect(page.locator('#admin-gate')).toBeVisible();
    // O token do grupo não abre a administração.
    await page.locator('#access-key').fill('grupo');
    await page.locator('#connect-button').click();
    await expect(page.locator('#connection-dialog')).toBeHidden();
    await expect(page.locator('#admin-gate')).toBeVisible();
    await page.locator('#admin-key').fill('grupo');
    await page.locator('#admin-login-form button').click();
    await expect(page.locator('#toast')).toContainText('Token de administrador incorreto');
    await expect(page.locator('#admin-content')).toBeHidden();
    // Entrar direto pela tela de Administração também fica salvo.
    await page.locator('#admin-key').fill('token_admin_1');
    await page.locator('#admin-login-form button').click();
    await expect(page.locator('#admin-content')).toBeVisible();
    await page.reload();
    await expect(page.locator('#admin-content')).toBeVisible();
    expect(errors).toEqual([]);
  } finally { await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); fs.rmSync(folder, { recursive: true, force: true }); }
});
