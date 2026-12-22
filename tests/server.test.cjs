const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createApp } = require('../server.cjs');
const rules = require('./rules.cjs');

async function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dxrk-tests-'));
  fs.writeFileSync(path.join(folder, 'chaves.txt'), 'PRIVATE_TOKEN_SHOULD_NEVER_BE_SERVED');
  const server = createApp({ dataDir: folder, hashes: { adminTokenHash: rules.hash(rules.OWNER), adminTokens: [{ name: 'Admin 1', hash: rules.hash(rules.ADMIN) }] } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(folder, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (body, headers = {}) => (await fetch(base + '/api', { method: 'POST', headers: { 'Content-Type': 'text/plain', ...headers }, body: JSON.stringify(body) })).json();
  return { base, post, folder };
}

test('servidor local cumpre todas as regras e não grava tokens', async (t) => {
  const { post, folder } = await fixture(t);
  const { created } = await rules.run(post);
  const files = fs.readdirSync(folder).filter((file) => file.endsWith('.json')).map((file) => fs.readFileSync(path.join(folder, file), 'utf8')).join('');
  for (const token of [...created, rules.OWNER, rules.ADMIN, rules.key('alice-celular')]) assert.ok(!files.includes(token));
});

test('dois amigos disputando o mesmo token: só um entra', async (t) => {
  const { post } = await fixture(t);
  const { created: [token] } = (await post({ action: 'tokens-create', accessKey: rules.OWNER, quantity: 1 })).data;
  const results = await Promise.all(['ana', 'beto', 'caio', 'duda'].map((nick) => post({ action: 'activate', token, nick, sessionKey: rules.key(nick) })));
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.ok(results.filter((result) => !result.ok).every((result) => result.code === 'TOKEN_USED'));
});

test('arquivos privados não são servidos, origem externa e bloqueio não alteram nada', async (t) => {
  const { base, post, folder } = await fixture(t);
  for (const file of ['/private/chaves.txt', '/access.json', '/server.cjs', '/backend/token-config.cjs', '/..%2fprivate/chaves.txt']) {
    const response = await fetch(base + file);
    assert.equal(response.status, 404);
    assert.ok(!(await response.text()).includes('PRIVATE_TOKEN'));
  }
  assert.equal((await post({ action: 'state', accessKey: rules.OWNER }, { Origin: 'https://exemplo.com' })).code, 'AUTH');
  fs.writeFileSync(path.join(folder, 'inventory.lock'), '1');
  assert.equal((await post({ action: 'state', accessKey: rules.OWNER })).code, 'BUSY');
});
