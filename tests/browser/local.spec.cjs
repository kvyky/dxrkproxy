const { test, expect } = require('@playwright/test');
const { start, login } = require('./fixture.cjs');

test('token vale para uma pessoa, fica salvo no navegador e sair permite voltar com o mesmo nick', async ({ page, context, browser }) => {
  const site = await start();
  try {
    await page.goto(site.base);
    await expect(page.locator('#login-dialog')).toBeVisible();
    await expect(page.locator('.nav-item[data-page="admin"]')).toBeHidden();
    await login(page, 'kayky', 'errado');
    await expect(page.locator('#login-error')).toContainText('Token inválido');
    await login(page, 'kayky', site.tokens[0]);
    await expect(page.locator('#login-dialog')).toBeHidden();
    await expect(page.locator('#stat-available')).toHaveText('30');
    await page.reload();
    await expect(page.locator('#topbar-nick')).toHaveText('kayky');
    await expect(page.locator('#login-dialog')).toBeHidden();
    const tab = await context.newPage();
    await tab.goto(site.base + '/#admin');
    await expect(tab.locator('#topbar-nick')).toHaveText('kayky');
    await expect(tab.locator('#page-admin')).toBeHidden();
    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(site.base);
    await login(stranger, 'intruso', site.tokens[0]);
    await expect(stranger.locator('#login-error')).toContainText('já foi usado');
    await login(stranger, 'Kayky', site.tokens[1]);
    await expect(stranger.locator('#login-error')).toContainText('nick já é de outra pessoa');
    await page.locator('#session-button').click();
    await expect(page.locator('#login-dialog')).toBeVisible();
    await login(stranger, 'kayky', site.tokens[0]);
    await expect(stranger.locator('#topbar-nick')).toHaveText('kayky');
  } finally { await site.close(); }
});

test('login com resposta perdida não perde o token', async ({ page }) => {
  const site = await start();
  try {
    let lose = true;
    await page.route(site.base + '/api', async (route) => {
      const response = await route.fetch();
      if (lose) { lose = false; await route.abort('failed'); } else await route.fulfill({ response });
    });
    await page.goto(site.base);
    await login(page, 'kayky', site.tokens[0]);
    await expect(page.locator('#login-error')).toContainText('Não foi possível confirmar');
    await page.reload();
    await login(page, 'kayky', site.tokens[0]);
    await expect(page.locator('#topbar-nick')).toHaveText('kayky');
  } finally { await site.close(); }
});
