const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { start, login } = require('./fixture.cjs');

// Simula o testador local. Toda proxy fora de "alive" está offline.
async function engine(page, alive, options = {}) {
  const calls = [];
  await page.route('http://127.0.0.1:5000/**', async (route) => {
    if (options.off) { await route.abort('connectionrefused'); return; }
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ headers }); return; }
    if (route.request().url().endsWith('/health')) { await route.fulfill({ headers, json: { service: 'dxrk-checker', internet: options.internet ? options.internet() : true } }); return; }
    const input = route.request().postDataJSON();
    calls.push(...input.proxies);
    await route.fulfill({ headers, json: input.proxies.map((proxy) => { const hit = alive[proxy]; return hit ? { proxy, status: 'Online', quality: 'Bom', ms: 500, city: 'X', protocol: hit[0], countryCode: hit[1], country: hit[2] || 'English' } : { proxy, status: 'Offline', quality: 'Ruim', ms: null, country: '—', city: '—', countryCode: '', protocol: '' }; }) });
  });
  return calls;
}
const stock = async (site) => (await site.post('inventory', site.OWNER)).data.proxies;

test('online vão para país e protocolo certos; offline são descartadas e saem do estoque', async ({ page }, testInfo) => {
  const site = await start();
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  try {
    const calls = await engine(page, { '192.0.2.50:80': ['http', 'DE'], '192.0.2.51:1080': ['socks5', 'BR'], 'socks4://192.0.2.52:1080': ['socks4', 'BO'], '192.0.2.53:80': ['http', '', '—'], '203.0.113.2:1080': ['socks5', 'BR'] });
    await page.goto(site.base);
    await login(page, 'chefe', site.ADMIN);
    await expect(page.locator('#page-admin')).toBeVisible();
    await page.locator('[data-page="testar"]').click();
    await expect(page.locator('#engine-status')).toContainText('Testador ligado');
    await page.locator('#check-input').fill('Proxy\tStatus\tPaís\n192.0.2.50:80\n192.0.2.50:80\n192.0.2.51:1080\tOnline\tBrazil\nsocks4://192.0.2.52:1080\n192.0.2.53:80\n192.0.2.99:80\nuser:senha@192.0.2.60:80\n203.0.113.1:1080\n203.0.113.2:1080');
    await page.locator('#check-start').click();
    await expect(page.locator('#checker-message')).toContainText('Teste concluído. 5 online de 7 testadas. 4 novas no estoque · 1 já estava lá · 1 offline removida do estoque');
    const now = await stock(site), find = (ip) => now.find((proxy) => proxy.ip === ip);
    expect([find('192.0.2.50').country, find('192.0.2.50').protocol]).toEqual(['Alemanha', 'http']);
    expect([find('192.0.2.51').country, find('192.0.2.51').protocol]).toEqual(['Brasil', 'socks5']);
    expect([find('192.0.2.52').country, find('192.0.2.52').protocol]).toEqual(['Bolívia', 'socks4']);
    expect(find('192.0.2.53').country).toBe('Não identificado');
    expect(find('192.0.2.99')).toBeUndefined();
    expect(find('203.0.113.1')).toBeUndefined();
    expect(now).toHaveLength(33);
    expect(calls.filter((proxy) => proxy.endsWith('203.0.113.1:1080'))).toHaveLength(2);
    await page.locator('.check-country[data-name="Brasil"] summary').click();
    await expect(page.locator('.check-country[data-name="Brasil"]')).toContainText('192.0.2.51:1080');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    fs.mkdirSync('test-results', { recursive: true });
    await page.waitForTimeout(4500);
    await page.screenshot({ path: 'test-results/testar-' + testInfo.project.name + '.png', fullPage: true });
    expect(errors).toEqual([]);
  } finally { await site.close(); }
});

test('internet caindo no meio não apaga o estoque e proxy em uso nunca é removida', async ({ page }) => {
  const site = await start();
  try {
    await site.post('activate', '', { token: site.tokens[0], nick: 'alice', sessionKey: site.key('alice') });
    await site.post('allocate', site.key('alice'), { country: 'BR', quantity: 5, requestId: 'pedido_alice_000001' });
    let checks = 0, broken = true;
    await engine(page, {}, { internet: () => !broken || ++checks < 3 });
    await page.goto(site.base + '/#testar');
    await login(page, 'chefe', site.ADMIN);
    await expect(page.locator('#page-testar')).toBeVisible();
    await expect(page.locator('#engine-status')).toContainText('Testador ligado');
    await page.locator('#check-stock').click();
    await expect(page.locator('#checker-message')).toContainText('Nada foi removido do estoque');
    expect(await stock(site)).toHaveLength(30);
    broken = false;
    await page.locator('#check-stock').click();
    await expect(page.locator('#checker-message')).toContainText('25 offline removidas do estoque');
    const left = await stock(site);
    expect(left).toHaveLength(5);
    expect(left.every((proxy) => proxy.nick === 'alice')).toBe(true);
  } finally { await site.close(); }
});

test('testador desligado mostra como ligar; amigo não vê a página; envio manual funciona', async ({ page, browser }) => {
  const site = await start();
  try {
    const options = { off: true };
    await engine(page, { '192.0.2.50:80': ['http', 'DE'] }, options);
    await page.goto(site.base + '/#testar');
    await login(page, 'chefe', site.ADMIN);
    await expect(page.locator('#engine-help')).toBeVisible();
    options.off = false;
    await page.locator('#engine-retry').click();
    await expect(page.locator('#engine-help')).toBeHidden();
    await page.locator('#check-auto').uncheck();
    await page.locator('#check-input').fill('192.0.2.50:80');
    await page.locator('#check-start').click();
    await expect(page.locator('#checker-message')).toContainText('Nada foi enviado ao estoque ainda');
    expect(await stock(site)).toHaveLength(30);
    await page.locator('#check-save').click();
    await expect(page.locator('#checker-message')).toContainText('1 nova no estoque');
    expect(await stock(site)).toHaveLength(31);
    const friend = await (await browser.newContext()).newPage();
    await friend.goto(site.base + '/#testar');
    await login(friend, 'amigo', site.tokens[0]);
    await expect(friend.locator('#topbar-nick')).toHaveText('amigo');
    await expect(friend.locator('#page-testar')).toBeHidden();
    await expect(friend.locator('.nav-item[data-page="testar"]')).toBeHidden();
  } finally { await site.close(); }
});
