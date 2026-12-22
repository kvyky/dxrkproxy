const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const Core = require('../../core.js');

test('retira pacote, reduz saldo, salva histórico e mantém reserva após recarregar', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#stat-available')).toHaveText('138');
  await page.locator('#nick').fill('kayky');
  await page.locator('#country').selectOption('Brasil');
  await page.locator('#quantity').selectOption('10');
  await page.locator('#allocate-button').click();
  await expect(page.locator('#allocation-result')).toBeVisible();
  await expect(page.locator('#stat-available')).toHaveText('128');
  await expect(page.locator('#allocation-result')).toContainText('Em uso por kayky');
  const list = await page.locator('#allocation-result textarea').inputValue();
  expect(list.split('\n')).toHaveLength(10);
  expect(new Set(list.split('\n')).size).toBe(10);
  await page.locator('[data-page="pacotes"]').click();
  await expect(page.locator('.history-card')).toHaveCount(1);
  await expect(page.locator('.history-card')).toContainText('10 proxies');
  await page.reload();
  await expect(page.locator('.history-card')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('admin importa sem duplicar, filtra tags e exporta CSV e TXT', async ({ page }) => {
  await page.goto('/#admin');
  await page.locator('#admin-key').fill('demo-admin');
  await page.locator('#admin-login-form button').click();
  await expect(page.locator('#admin-content')).toBeVisible();
  await expect(page.locator('#inventory-count')).toHaveText('153');
  await page.locator('#import-text').fill('192.0.2.200:3128:BR\n192.000.2.200:03128:US');
  await page.locator('#import-button').click();
  await expect(page.locator('#import-feedback')).toContainText('1 proxy adicionado. 1 duplicado ignorado');
  await expect(page.locator('#inventory-count')).toHaveText('154');
  await page.locator('#inventory-search').fill('marina');
  await expect(page.locator('#inventory-body tr')).toHaveCount(5);
  await expect(page.locator('#inventory-body')).toContainText('Em uso por marina');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.locator('#export-csv').click()]);
  expect(csv.suggestedFilename()).toBe('estoque-proxies.csv');
  const contents = await fs.readFile(await csv.path(), 'utf8');
  expect(contents).toContain('"Responsável"');
  expect(contents).toContain('"192.0.2.200"');
  const [txt] = await Promise.all([page.waitForEvent('download'), page.locator('#export-txt').click()]);
  expect(await fs.readFile(await txt.path(), 'utf8')).toContain('em uso por marina');
  await page.locator('#admin-logout').click();
  await expect(page.locator('#admin-gate')).toBeVisible();
  await expect(page.locator('#admin-content')).toBeHidden();
});

test('importação inválida não altera o estoque e o layout cabe na tela', async ({ page }) => {
  await page.goto('/#admin');
  await page.locator('#admin-key').fill('demo-admin');
  await page.locator('#admin-login-form button').click();
  await page.locator('#import-text').fill('203.0.113.250:8080:BR\n999.0.0.1:80:US');
  await page.locator('#import-button').click();
  await expect(page.locator('#import-feedback')).toContainText('Linha 2');
  await expect(page.locator('#inventory-count')).toHaveText('153');
  for (const hash of ['retirar', 'pacotes', 'admin']) {
    await page.evaluate((hash) => { location.hash = hash; }, hash);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('pedido com resposta perdida mantém ID após reload e recupera sem reservar outro', async ({ page }) => {
  let proxies = Core.parseImport(Array.from({ length: 10 }, (_, i) => `192.0.2.${i + 1}:8080:BR`).join('\n'));
  let loseFirstResponse = true;
  const requests = [];
  const endpoint = 'https://script.google.com/macros/s/test_backend/exec';
  await page.route(endpoint, async (route) => {
    const payload = route.request().postDataJSON();
    if (payload.action === 'state') {
      await route.fulfill({ json: { ok: true, data: { summary: Core.summary(proxies), history: Core.history(proxies, payload.nick) } } });
    } else if (payload.action === 'allocate') {
      requests.push(payload.requestId);
      const result = Core.allocate(proxies, payload, new Date().toISOString());
      proxies = result.proxies;
      if (loseFirstResponse) { loseFirstResponse = false; await route.abort('failed'); }
      else await route.fulfill({ json: { ok: true, data: { allocation: result.allocation, repeated: result.repeated, summary: Core.summary(proxies), history: Core.history(proxies, payload.nick) } } });
    }
  });
  await page.goto('/');
  await page.locator('#connect-banner').click();
  await page.locator('#api-url').fill(endpoint);
  await page.locator('#access-key').fill('chave_do_grupo_teste');
  await page.locator('#connect-button').click();
  await expect(page.locator('#connection-dialog')).not.toBeVisible();
  await expect(page.locator('#stat-available')).toHaveText('10');
  await page.locator('#nick').fill('kayky');
  await page.locator('#country').selectOption('Brasil');
  await page.locator('#allocate-button').click();
  await expect(page.locator('#allocation-error')).toContainText('Seu pedido está salvo');
  await expect(page.locator('#nick')).toBeDisabled();
  await page.reload();
  await expect(page.locator('#allocate-button')).toContainText('Recuperar meu pedido');
  await expect(page.locator('#stat-available')).toHaveText('5');
  await page.locator('#allocate-button').click();
  await expect(page.locator('#allocation-result')).toContainText('Seu pedido foi recuperado');
  await expect(page.locator('#stat-available')).toHaveText('5');
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
});

test('duas abas retiram endereços exclusivos no modo de demonstração', async ({ page, context }) => {
  const other = await context.newPage();
  await Promise.all([page.goto('/'), other.goto('/')]);
  for (const [target, nick] of [[page, 'amigo1'], [other, 'amigo2']]) {
    await target.locator('#nick').fill(nick);
    await target.locator('#country').selectOption('Brasil');
  }
  await Promise.all([page.locator('#allocate-button').click(), other.locator('#allocate-button').click()]);
  await expect(page.locator('#allocation-result')).toBeVisible();
  await expect(other.locator('#allocation-result')).toBeVisible();
  const first = (await page.locator('#allocation-result textarea').inputValue()).split('\n');
  const second = (await other.locator('#allocation-result textarea').inputValue()).split('\n');
  expect(new Set([...first, ...second]).size).toBe(10);
});
