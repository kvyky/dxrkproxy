const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { createApp } = require('../../server.cjs');
const Core = require('../../core.js');

const token = 'test_access_' + 'a'.repeat(32);

async function panelFixture() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dxrk-panel-'));
  let proxies = Core.parseImport(Array.from({ length: 15 }, (_, i) => `http://203.0.113.${i + 1}:8080:BR`).join('\n'));
  proxies = Core.allocate(proxies, { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' }, new Date().toISOString()).proxies;
  proxies = Core.allocate(proxies, { nick: 'bob', country: 'Brasil', quantity: 5, requestId: 'pedido_bob_00000001' }, new Date().toISOString()).proxies;
  fs.writeFileSync(path.join(folder, 'inventory.json'), JSON.stringify(proxies));
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const server = createApp({ dataDir: folder, hashes: { accessTokenHash: hash(token), adminTokenHash: hash('admin_fixture_token') } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { folder, base: 'http://127.0.0.1:' + server.address().port, async close() { await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); fs.rmSync(folder, { recursive: true, force: true }); } };
}

async function login(page, nick, password = token) {
  await page.locator('#history-nick').fill(nick);
  await page.locator('#history-token').fill(password);
  await page.locator('#history-form button').click();
}

test('painel usa nick e token, devolve individualmente e por pacote e mantém cadastros TXT', async ({ page }, testInfo) => {
  const fixture = await panelFixture();
  try {
    await page.goto(fixture.base + '/#pacotes', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#panel-login')).toBeVisible();
    await expect(page.locator('#connection-dialog')).toBeHidden();
    await login(page, 'alice', 'errado');
    await expect(page.locator('#panel-error')).toContainText('Token de acesso inválido');
    await login(page, 'alice');
    await expect(page.locator('#panel-content')).toBeVisible();
    await expect(page.locator('#panel-proxy-count')).toHaveText('5');
    await expect(page.locator('#history-list .assignment-tag')).toHaveText('Em uso por alice');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    fs.mkdirSync('test-results', { recursive: true });
    await page.screenshot({ path: 'test-results/painel-' + testInfo.project.name + '.png', fullPage: true });
    await page.locator('[data-release-proxy]').first().click();
    await page.locator('#cancel-release').click();
    await expect(page.locator('#panel-proxy-count')).toHaveText('5');
    await page.locator('[data-release-proxy]').first().click();
    await expect(page.locator('#release-dialog')).toContainText('1 proxy será devolvido por alice');
    await page.locator('#confirm-release').click();
    await expect(page.locator('#panel-proxy-count')).toHaveText('4');
    await expect(page.locator('#release-feedback')).toContainText('1 proxy devolvido');
    await expect(page.locator('#stat-available')).toHaveText('6');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#panel-proxy-count')).toHaveText('4');
    await page.locator('#panel-logout').click();
    await login(page, 'bob');
    await expect(page.locator('#panel-proxy-count')).toHaveText('5');
    await expect(page.locator('#history-list .assignment-tag')).toHaveText('Em uso por bob');
    await page.locator('#panel-logout').click();
    await login(page, 'ALICE');
    await expect(page.locator('#panel-proxy-count')).toHaveText('4');
    await page.locator('[data-release-batch]').click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#panel-proxy-count')).toHaveText('0');
    await expect(page.locator('#history-list')).toContainText('Nenhum proxy em uso');
    await expect(page.locator('#stat-available')).toHaveText('10');
    const users = fs.readdirSync(path.join(fixture.folder, 'usuarios'));
    expect(users).toHaveLength(2);
    expect(users.every((file) => file.endsWith('.txt'))).toBe(true);
    expect(fs.readFileSync(path.join(fixture.folder, 'usuarios', users[0]), 'utf8')).not.toContain(token);
    const inventory = JSON.parse(fs.readFileSync(path.join(fixture.folder, 'inventory.json'), 'utf8'));
    expect(inventory.filter((proxy) => proxy.nick === 'bob')).toHaveLength(5);
    await page.locator('#panel-logout').click();
    await login(page, 'alice');
    await expect(page.locator('#panel-proxy-count')).toHaveText('0');
  } finally { await fixture.close(); }
});

test('devolução com resposta perdida é confirmada após recarregar sem liberar outra reserva', async ({ page }) => {
  const fixture = await panelFixture();
  try {
    let loseResponse = true;
    let releaseCalls = 0;
    await page.route(fixture.base + '/api', async (route) => {
      const input = route.request().postDataJSON();
      if (input.action !== 'release') { await route.continue(); return; }
      releaseCalls++;
      const response = await route.fetch();
      if (loseResponse) { loseResponse = false; await route.abort('failed'); }
      else await route.fulfill({ response });
    });
    await page.goto(fixture.base + '/#pacotes', { waitUntil: 'domcontentloaded' });
    await login(page, 'alice');
    await page.locator('[data-release-proxy]').first().click();
    await page.locator('#confirm-release').click();
    await expect(page.locator('#pending-release-banner')).toBeVisible();
    await expect(page.locator('#release-feedback')).toContainText('Confirmar devolução');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#panel-proxy-count')).toHaveText('4');
    await expect(page.locator('#pending-release-banner')).toBeVisible();
    await page.locator('#retry-release').click();
    await expect(page.locator('#pending-release-banner')).toBeHidden();
    await expect(page.locator('#panel-proxy-count')).toHaveText('4');
    await expect(page.locator('#release-feedback')).toContainText('1 já estavam devolvidos');
    expect(releaseCalls).toBe(2);
    const inventory = JSON.parse(fs.readFileSync(path.join(fixture.folder, 'inventory.json'), 'utf8'));
    expect(inventory.filter((proxy) => proxy.status === 'disponivel')).toHaveLength(6);
    expect(inventory.filter((proxy) => proxy.nick === 'bob')).toHaveLength(5);
  } finally { await fixture.close(); }
});
