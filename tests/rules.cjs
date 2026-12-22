// Cenário único, executado contra o servidor local e contra o Apps Script simulado.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const OWNER = 'dono_' + 'o'.repeat(32), ADMIN = 'admin_' + 'a'.repeat(32);
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const key = (name) => name.padEnd(40, '_');

module.exports = { OWNER, ADMIN, hash, key, async run(post) {
  const call = async (action, accessKey, values = {}) => post({ action, accessKey, ...values });
  const ok = async (...args) => { const result = await call(...args); assert.equal(result.ok, true, JSON.stringify(result)); return result.data; };
  const code = async (...args) => (await call(...args)).code;
  const enter = (token, nick, session) => ({ token, nick, sessionKey: key(session) });

  // Dono importa e cria tokens; duplicados são ignorados.
  const list = Array.from({ length: 20 }, (_, i) => `socks5://203.0.113.${i + 1}:1080:BR`).join('\n');
  assert.equal((await ok('activate', '', enter(OWNER, 'x1', 'dono'))).session.owner, true);
  assert.equal((await ok('import', OWNER, { text: list + '\n203.0.113.1:1080:US' })).added, 20);
  assert.equal((await ok('import', OWNER, { text: list })).duplicates, 20);
  const { created } = await ok('tokens-create', OWNER, { quantity: 3 });
  assert.equal(new Set(created).size, 3);

  // Um token, uma pessoa.
  assert.equal((await ok('activate', '', enter(created[0], 'Alice', 'alice-pc'))).session.role, 'USER');
  assert.equal((await ok('activate', '', enter(created[0], 'Alice', 'alice-pc'))).session.nick, 'Alice', 'resposta perdida pode ser repetida');
  assert.equal(await code('activate', '', enter(created[0], 'Alice', 'outro-pc')), 'TOKEN_USED');
  assert.equal(await code('activate', '', enter(created[0], 'bob', 'bob-pc')), 'TOKEN_USED');
  assert.equal(await code('activate', '', enter(created[1], 'álice', 'bob-pc')), 'NICK_TAKEN');
  assert.equal(await code('activate', '', enter(created[1], 'admin principal', 'bob-pc')), 'NICK_TAKEN');
  assert.equal((await ok('activate', '', enter(created[1], 'bob', 'bob-pc'))).session.nick, 'bob', 'nick recusado não gasta o token');
  assert.equal(await code('activate', '', enter('inventado', 'zed', 'zed')), 'AUTH');
  assert.equal(await code('state', created[0]), 'AUTH', 'o token cru não abre a API');
  assert.equal(await code('state', ''), 'AUTH');

  // O nick vem do token: não dá para retirar nem devolver no nome de outro.
  const request = { nick: 'bob', country: 'Brasil', protocol: 'socks5', quantity: 5, requestId: 'pedido_alice_000001' };
  const pack = await ok('allocate', key('alice-pc'), request);
  assert.ok(pack.allocation.every((proxy) => proxy.nick === 'Alice'));
  assert.equal(pack.summary.available, 15);
  assert.equal((await ok('allocate', key('alice-pc'), request)).repeated, true);
  assert.equal(await code('allocate', key('alice-pc'), { ...request, quantity: 7, requestId: 'pedido_alice_000002' }), 'VALIDATION');
  assert.equal(await code('allocate', key('alice-pc'), { ...request, quantity: 20, requestId: 'pedido_alice_000003' }), 'INSUFFICIENT');
  const other = await ok('allocate', key('bob-pc'), { ...request, quantity: 10, requestId: 'pedido_bob_00000001' });
  assert.equal(new Set([...pack.allocation, ...other.allocation].map((proxy) => proxy.ip)).size, 15);
  assert.equal(await code('release', key('bob-pc'), { items: pack.allocation }), 'FORBIDDEN');
  assert.equal((await ok('state', key('bob-pc'), { nick: 'Alice' })).history.map((batch) => batch.nick).join(), 'bob');

  // Amigo não administra; ADMIN administra, mas não mexe em outro ADMIN.
  for (const action of ['inventory', 'import', 'admin-release', 'tokens-create', 'token-update']) assert.equal(await code(action, key('alice-pc'), { text: list, items: pack.allocation, quantity: 1 }), 'FORBIDDEN');
  assert.equal((await ok('activate', '', enter(ADMIN, 'chefe', 'chefe-pc'))).session.role, 'ADMIN');
  assert.equal(await code('activate', '', enter(ADMIN, 'chefe2', 'chefe2-pc')), 'TOKEN_USED');
  const panel = await ok('inventory', key('chefe-pc'));
  assert.equal(panel.people.find((person) => person.nick === 'bob').inUse, 10);
  assert.ok(!/tokenHash|sessionHash/.test(JSON.stringify(panel)) && !JSON.stringify(panel).includes(hash(created[2])));
  assert.equal(await code('tokens-create', key('chefe-pc'), { quantity: 1, role: 'ADMIN' }), 'FORBIDDEN');
  assert.equal(await code('token-update', key('chefe-pc'), { id: 'admin-1', operation: 'revoke' }), 'FORBIDDEN');
  assert.equal((await ok('admin-release', key('chefe-pc'), { items: pack.allocation })).released, 5);
  assert.equal((await ok('release', key('alice-pc'), { items: pack.allocation })).alreadyReleased, 5);

  // Sair devolve o token só para o mesmo nick; cancelar encerra na hora.
  await ok('logout', key('alice-pc'));
  assert.equal(await code('state', key('alice-pc')), 'AUTH');
  assert.equal(await code('activate', '', enter(created[0], 'carol', 'carol')), 'TOKEN_USED');
  await ok('activate', '', enter(created[0], 'alice', 'alice-celular'));
  const bob = panel.tokens.find((token) => token.nick === 'bob');
  assert.equal(bob.label, 'usado por bob');
  await ok('token-update', key('chefe-pc'), { id: bob.id, operation: 'revoke' });
  assert.equal(await code('state', key('bob-pc')), 'AUTH');
  assert.equal(await code('activate', '', enter(created[1], 'bob', 'bob-2')), 'AUTH');
  await ok('token-update', key('chefe-pc'), { id: bob.id, operation: 'reset' });
  assert.equal((await ok('activate', '', enter(created[1], 'bob', 'bob-2'))).history[0].proxies.length, 10);
  assert.equal(await code('excluir', OWNER), 'VALIDATION');
  return { created };
} };
