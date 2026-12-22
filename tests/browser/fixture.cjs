const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createApp } = require('../../server.cjs');
const Core = require('../../core.js');
const { OWNER, ADMIN, hash, key } = require('../rules.cjs');

exports.start = async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dxrk-browser-'));
  const proxies = Core.parseImport([...Array.from({ length: 12 }, (_, i) => `socks5://203.0.113.${i + 1}:1080:BR`), ...Array.from({ length: 8 }, (_, i) => `http://192.0.2.${i + 1}:80:BR`), ...Array.from({ length: 10 }, (_, i) => `http://198.51.100.${i + 1}:80:US`)].join('\n'));
  fs.writeFileSync(path.join(folder, 'inventory.json'), JSON.stringify(proxies));
  const server = createApp({ dataDir: folder, hashes: { adminTokenHash: hash(OWNER), adminTokens: [{ name: 'Admin 1', hash: hash(ADMIN) }] } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (action, accessKey, values) => (await fetch(base + '/api', { method: 'POST', body: JSON.stringify({ action, accessKey, ...values }) })).json();
  const tokens = (await post('tokens-create', OWNER, { quantity: 5 })).data.created;
  return { base, post, tokens, OWNER, ADMIN, key, folder, async close() { await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); fs.rmSync(folder, { recursive: true, force: true }); } };
};
exports.login = async (page, nick, token) => {
  await page.locator('#login-nick').fill(nick);
  await page.locator('#login-token').fill(token);
  await page.locator('#login-button').click();
};
