const { test, expect } = require('@playwright/test');
const { start, login } = require('./fixture.cjs');

test('devolve um proxy, depois o pacote, e recupera devolução com resposta perdida', async ({ page }) => {
  const site = await start();
  try {
    let lose = false;
    await page.route(site.base + '/api', async (route) => {
      const response = await route.fetch();
      if (lose && route.request().postDataJSON().action === 'release') { lose = false; await route.abort('failed'); } else await route.fulfill({ response });
    });
    await page.goto(site.base);
    await login(page, 'alice', site.tokens[0]);
    await page.locator('#country').selectOption('Brasil');
    await page.locator('#allocate-button').click();
    await expect(page.locator('#allocation-result')).toBeVisible();
    await page.locator('[data-page="pacotes"]').click();
    await page.locator('[data-release-proxy]').first().click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#panel-proxy-count')).toHaveText('4');
    lose = true;
    await page.locator('[data-release-batch]').click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#pending-release-banner')).toBeVisible();
    await page.reload();
    await page.locator('#retry-release').click();
    await expect(page.locator('#release-feedback')).toContainText('4 já estavam devolvidos');
    await expect(page.locator('#panel-proxy-count')).toHaveText('0');
    await expect(page.locator('#stat-available')).toHaveText('30');
  } finally { await site.close(); }
});
