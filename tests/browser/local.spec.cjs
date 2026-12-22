const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { createApp } = require('../../server.cjs');
const Core = require('../../core.js');

test('estoque real exige token e mostra saldo exato por país e protocolo', async ({ page }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dxrk-browser-'));
  const token = 'test_access_' + 'a'.repeat(32);
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const proxies = Core.parseImport([
    ...Array.from({ length: 8 }, (_, i) => `http://203.0.113.${i + 1}:8080:BR`),
    ...Array.from({ length: 5 }, (_, i) => `socks4://192.0.2.${i + 1}:1080:BR`),
    ...Array.from({ length: 10 }, (_, i) => `socks4://198.51.100.${i + 1}:1080:US`),
    'http://192.0.2.100:8080:Não identificado'
  ].join('\n'));
  fs.writeFileSync(path.join(folder, 'inventory.json'), JSON.stringify(proxies));
  const server = createApp({ dataDir: folder, hashes: { accessTokenHash: hash(token), adminTokenHash: hash('admin_fixture_token') } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#connection-dialog')).toBeVisible();
    await expect(page.locator('#api-url-field')).toBeHidden();
    await expect(page.locator('#allocate-button')).toBeDisabled();
    await page.locator('#access-key').fill('token-errado');
    await page.locator('#connect-button').click();
    await expect(page.locator('#connection-error')).toContainText('Token de acesso inválido');
    await expect(page.locator('#stat-available')).toHaveText('—');
    await page.locator('#access-key').fill(token);
    await page.locator('#connect-button').click();
    await expect(page.locator('#connection-dialog')).toBeHidden();
    await expect(page.locator('#stat-available')).toHaveText('24');
    await expect(page.locator('#stat-countries')).toHaveText('2');
    const brazil = page.locator('.country-row[data-country="Brasil"]');
    await expect(brazil.locator('.country-count')).toHaveText('13');
    await expect(brazil).toContainText('8 HTTP · 5 SOCKS4');
    await page.locator('#protocol').selectOption('socks4');
    await expect(brazil.locator('.country-count')).toHaveText('5');
    await page.locator('#nick').fill('kayky');
    await page.locator('#country').selectOption('Brasil');
    await page.locator('#allocate-button').click();
    await expect(page.locator('#allocation-result')).toBeVisible();
    const output = await page.locator('#allocation-result textarea').inputValue();
    expect(output.split('\n')).toHaveLength(5);
    expect(output.split('\n').every((line) => line.startsWith('socks4://'))).toBe(true);
    await expect(page.locator('#stat-available')).toHaveText('19');
    await expect(brazil.locator('.country-count')).toHaveText('0');
    await page.locator('#protocol').selectOption('all');
    await expect(brazil.locator('.country-count')).toHaveText('8');
    await expect(brazil).toContainText('8 HTTP · 0 SOCKS4');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#stat-available')).toHaveText('19');
    await expect(page.locator('#connection-dialog')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const privateResponse = await page.request.get(base + '/private/inventory.json');
    expect(privateResponse.status()).toBe(404);
  } finally {
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
