const { test, expect } = require('@playwright/test');
const { start, login } = require('./fixture.cjs');

test('retira de 5 em 5 por país, o saldo cai e o pacote fica no painel', async ({ page }) => {
  const site = await start();
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(site.base);
    await login(page, 'kayky', site.tokens[0]);
    await expect(page.locator('#country')).toContainText('Brasil · 20 disponíveis');
    await page.locator('#protocol').selectOption('socks5');
    await expect(page.locator('#country')).toContainText('Brasil · 12 disponíveis');
    await page.locator('#country').selectOption('Brasil');
    expect(await page.locator('#quantity option').evaluateAll((options) => options.map((option) => option.value))).toEqual(['5', '10']);
    await page.locator('#quantity').selectOption('10');
    await page.locator('#allocate-button').click();
    await expect(page.locator('#allocation-result')).toContainText('Em uso por kayky');
    const list = (await page.locator('#allocation-result textarea').inputValue()).split('\n');
    expect(new Set(list).size).toBe(10);
    expect(list.every((line) => line.startsWith('socks5://'))).toBe(true);
    await expect(page.locator('#stat-available')).toHaveText('20');
    await page.locator('[data-page="pacotes"]').click();
    await expect(page.locator('#panel-proxy-count')).toHaveText('10');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally { await site.close(); }
});

test('retirada com resposta perdida é recuperada sem tirar outro pacote', async ({ page }) => {
  const site = await start();
  try {
    let lose = true;
    await page.route(site.base + '/api', async (route) => {
      const response = await route.fetch();
      if (lose && route.request().postDataJSON().action === 'allocate') { lose = false; await route.abort('failed'); } else await route.fulfill({ response });
    });
    await page.goto(site.base);
    await login(page, 'kayky', site.tokens[0]);
    await page.locator('#country').selectOption('Brasil');
    await page.locator('#allocate-button').click();
    await expect(page.locator('#allocation-error')).toContainText('Seu pedido está salvo');
    await page.reload();
    await page.locator('#allocate-button').click();
    await expect(page.locator('#allocation-result')).toContainText('Seu pedido foi recuperado');
    await expect(page.locator('#stat-available')).toHaveText('25');
  } finally { await site.close(); }
});
