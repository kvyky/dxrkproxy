const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const Core = require('../core.js');
const { createApp, tokenMatches } = require('../server.cjs');

const accessToken = 'test_access_' + 'a'.repeat(32);
const adminToken = 'test_admin_' + 'b'.repeat(32);
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const hashes = { accessTokenHash: hash(accessToken), adminTokenHash: hash(adminToken), adminTokens: [1, 2, 3].map((n) => ({ name: 'Admin ' + n, hash: hash('extra_admin_' + n) })) };

async function fixture(t, count = 20) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dxrk-tests-'));
  const proxies = Core.parseImport(Array.from({ length: count }, (_, i) => `socks4://203.0.113.${i + 1}:1080:BR`).join('\n'));
  fs.writeFileSync(path.join(folder, 'inventory.json'), JSON.stringify(proxies));
  fs.writeFileSync(path.join(folder, 'chaves.txt'), 'PRIVATE_TOKEN_SHOULD_NEVER_BE_SERVED');
  const server = createApp({ dataDir: folder, hashes });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(folder, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (action, values = {}) => (await fetch(base + '/api', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, accessKey: accessToken, adminKey: adminToken, ...values }) })).json();
  return { base, post, folder, server };
}

test('token de alta entropia é verificado pelo hash no servidor', () => {
  assert.equal(tokenMatches(accessToken, hashes.accessTokenHash), true);
  assert.equal(tokenMatches(accessToken + 'x', hashes.accessTokenHash), false);
  assert.equal(tokenMatches(null, hashes.accessTokenHash), false);
  assert.equal(tokenMatches('x'.repeat(1000), hashes.accessTokenHash), false);
});

test('servidor exige token para estado, histórico e reserva e exige token admin separado', async (t) => {
  const { post } = await fixture(t);
  for (const action of ['state', 'allocate']) assert.equal((await post(action, { accessKey: '' })).code, 'AUTH');
  for (const action of ['inventory', 'import']) assert.equal((await post(action, { adminKey: accessToken })).code, 'AUTH');
  assert.equal((await post('state')).data.summary.available, 20);
  assert.equal((await post('inventory')).data.proxies.length, 20);
});

test('requisições HTTP simultâneas não redistribuem endereços e replay é idempotente', async (t) => {
  const { post, folder } = await fixture(t);
  const inputs = Array.from({ length: 4 }, (_, i) => ({ nick: 'amigo' + i, country: 'Brasil', protocol: 'socks4', quantity: 5, requestId: 'pedido_simultaneo_000' + i }));
  const results = await Promise.all(inputs.map((input) => post('allocate', input)));
  assert.ok(results.every((result) => result.ok));
  const addresses = results.flatMap((result) => result.data.allocation.map(Core.key));
  assert.equal(new Set(addresses).size, 20);
  assert.equal((await post('state')).data.summary.available, 0);
  const replay = await post('allocate', inputs[0]);
  assert.equal(replay.data.repeated, true);
  assert.deepEqual(replay.data.allocation, results[0].data.allocation);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'inventory.json'))).filter((proxy) => proxy.status === 'em_uso').length, 20);
});

test('arquivos privados, diretórios e fonte do backend não são servidos', async (t) => {
  const { base } = await fixture(t);
  for (const target of ['/private/inventory.json', '/private/chaves.txt', '/private', '/backend/token-config.cjs', '/backend/Token.gs', '/server.cjs', '/README.md', '/%2e%2e/private/chaves.txt']) {
    const response = await fetch(base + target);
    assert.equal(response.status, 404, target);
    assert.ok(!(await response.text()).includes('PRIVATE_TOKEN'));
  }
  const config = await (await fetch(base + '/config.js')).text();
  assert.ok(config.includes("backendType: 'local'"));
  assert.ok(!config.includes(accessToken));
});

test('bloqueio ocupado, origem externa e importação inválida não alteram o estoque', async (t) => {
  const { base, post, folder } = await fixture(t);
  const before = fs.readFileSync(path.join(folder, 'inventory.json'), 'utf8');
  fs.writeFileSync(path.join(folder, 'inventory.lock'), String(process.pid));
  assert.equal((await post('state')).code, 'BUSY');
  fs.unlinkSync(path.join(folder, 'inventory.lock'));
  const denied = await fetch(base + '/api', { method: 'POST', headers: { Origin: 'https://example.com' }, body: JSON.stringify({ action: 'state', accessKey: accessToken }) });
  assert.equal(denied.status, 403);
  assert.equal((await post('import', { text: '999.0.0.1:80:BR' })).code, 'VALIDATION');
  assert.equal(fs.readFileSync(path.join(folder, 'inventory.json'), 'utf8'), before);
});

test('primeira retirada cria TXT privado por nick, login conserva ID e não expõe token', async (t) => {
  const { post, folder, base } = await fixture(t);
  assert.equal((await post('login', { nick: 'João' })).code, 'NOT_REGISTERED');
  const allocated = await post('allocate', { nick: 'João', country: 'Brasil', quantity: 5, requestId: 'pedido_cadastro_000001' });
  assert.equal(allocated.data.user.nick, 'João');
  const files = fs.readdirSync(path.join(folder, 'usuarios'));
  assert.equal(files.length, 1);
  assert.ok(files[0].startsWith('joao--') && files[0].endsWith('.txt'));
  const file = path.join(folder, 'usuarios', files[0]);
  const user = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(user.authType, 'group-token');
  assert.equal(user.tokenHash, hashes.accessTokenHash);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(accessToken));
  assert.equal((await post('login', { nick: 'joao', accessKey: 'errado' })).code, 'AUTH');
  const login = await post('login', { nick: '  JOAO ' });
  assert.equal(login.ok, true);
  assert.equal(login.data.history[0].proxies.length, 5);
  assert.equal(login.data.user.nick, 'João');
  assert.equal(login.data.user.tokenHash, undefined);
  assert.equal(fs.readdirSync(path.join(folder, 'usuarios')).length, 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).id, user.id);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).lastLoginAt);
  assert.equal((await fetch(base + '/private/usuarios/' + files[0])).status, 404);
});

test('devolução exige token, cadastro e proprietário e replay não modifica o novo dono', async (t) => {
  const { post } = await fixture(t, 10);
  const allocation = await post('allocate', { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' });
  await post('allocate', { nick: 'bob', country: 'Brasil', quantity: 5, requestId: 'pedido_bob_00000001' });
  const items = allocation.data.allocation;
  assert.equal((await post('release', { nick: 'alice', items, accessKey: '' })).code, 'AUTH');
  assert.equal((await post('release', { nick: 'desconhecido', items })).code, 'NOT_REGISTERED');
  assert.equal((await post('release', { nick: 'bob', items })).code, 'FORBIDDEN');
  assert.equal((await post('state')).data.summary.available, 0);
  const returned = await post('release', { nick: 'alice', items });
  assert.equal(returned.data.released, 5);
  assert.equal(returned.data.history.length, 0);
  assert.equal(returned.data.summary.available, 5);
  assert.equal((await post('allocate', { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' })).code, 'RELEASED');
  await post('allocate', { nick: 'bob', country: 'Brasil', quantity: 5, requestId: 'pedido_bob_00000002' });
  const replay = await post('release', { nick: 'alice', items });
  assert.equal(replay.data.released, 0);
  assert.equal(replay.data.alreadyReleased, 5);
  assert.equal(replay.data.summary.available, 0);
  const bob = await post('login', { nick: 'bob' });
  assert.equal(bob.data.history.flatMap((batch) => batch.proxies).length, 10);
});

test('devolução simultânea com retirada mantém uma única reserva por endereço', async (t) => {
  const { post } = await fixture(t, 5);
  const first = await post('allocate', { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' });
  const [returned, allocated] = await Promise.all([
    post('release', { nick: 'alice', items: first.data.allocation }),
    post('allocate', { nick: 'bob', country: 'Brasil', quantity: 5, requestId: 'pedido_bob_00000001' })
  ]);
  assert.equal(returned.data.released, 5);
  assert.ok(allocated.ok || allocated.code === 'INSUFFICIENT');
  const inventory = (await post('inventory')).data.proxies;
  assert.equal(new Set(inventory.map(Core.key)).size, 5);
  assert.equal(inventory.filter((proxy) => proxy.status === 'em_uso' && proxy.nick === 'alice').length, 0);
  assert.ok(inventory.every((proxy) => proxy.status === 'disponivel' || proxy.nick === 'bob'));
});

test('tokens ADMIN entram no site, veem pessoas e liberam proxies; o token do grupo não', async (t) => {
  const { post, folder } = await fixture(t);
  const pack = (nick, id) => post('allocate', { nick, country: 'Brasil', protocol: 'socks4', quantity: 5, requestId: id });
  const alice = (await pack('alice', 'pedido_alice_000001')).data.allocation;
  for (const n of [1, 2, 3]) {
    assert.deepEqual((await post('state', { accessKey: 'extra_admin_' + n })).data.session, { role: 'ADMIN', name: 'Admin ' + n });
    assert.equal((await post('inventory', { adminKey: 'extra_admin_' + n })).data.people[0].nick, 'alice');
  }
  assert.equal((await post('state')).data.session.role, 'USER');
  for (const adminKey of [accessToken, '', null, 'extra_admin_4']) assert.equal((await post('admin-release', { adminKey, items: alice })).code, 'AUTH');
  const freed = await post('admin-release', { adminKey: 'extra_admin_2', items: alice });
  assert.equal(freed.data.released, 5);
  assert.equal(freed.data.summary.available, 20);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'inventory.json')))[0].releases[0].releasedBy, 'Admin 2');
  // Tela antiga do admin não derruba a reserva do novo dono.
  await pack('bob', 'pedido_bob_00000001');
  const stale = await post('admin-release', { items: alice });
  assert.deepEqual([stale.data.released, stale.data.skipped], [0, 5]);
  assert.equal((await post('state', { nick: 'bob' })).data.history[0].proxies.length, 5);
  assert.equal((await post('inventory')).data.people.find((person) => person.nick === 'alice').returned, 5);
});
