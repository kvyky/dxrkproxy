const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');

const stock = (count = 20, country = 'BR') => Core.parseImport(Array.from({ length: count }, (_, i) => `203.0.113.${i + 1}:8080:${country}`).join('\n'));
const request = (values = {}) => ({ nick: 'kayky', country: 'Brasil', quantity: 5, requestId: 'pedido_000000000001', ...values });
const now = '2026-12-22T15:00:00.000Z';

test('importação aceita CRLF, comentários, siglas e normaliza IP/porta', () => {
  const proxies = Core.parseImport('\uFEFF# Estoque\r\n203.000.113.010:08080:br\r\n\r\n198.51.100.1:3128:EUA\r\n192.0.2.1:9000:Portugal');
  assert.equal(proxies.length, 3);
  assert.deepEqual([proxies[0].ip, proxies[0].port, proxies[0].country], ['203.0.113.10', 8080, 'Brasil']);
  assert.equal(proxies[1].country, 'Estados Unidos');
});

test('deduplica por IP:porta no lote e no estoque, mesmo com outro país', () => {
  const original = stock(1);
  const result = Core.importProxies(original, '203.0.113.1:8080:US\n203.0.113.2:8080:BR\n203.000.113.002:08080:PT\n203.0.113.1:8081:BR');
  assert.equal(result.added, 2);
  assert.equal(result.duplicates, 2);
  assert.equal(result.proxies.length, 3);
  assert.equal(original.length, 1);
});

test('uma linha inválida rejeita todo o lote', () => {
  for (const line of ['256.1.1.1:80:BR', '203.0.113.1:0:BR', '203.0.113.1:65536:BR', '203.0.113.1:3.1:BR', 'proxy.com:80:BR', '203.0.113.1:80', '203.0.113.1:80:=IMPORTXML()', '[::1]:80:BR']) {
    assert.throws(() => Core.importProxies(stock(5), '192.0.2.1:80:BR\n' + line), /Linha 2:/);
  }
  assert.throws(() => Core.parseImport('# sem proxies\n'), /pelo menos/);
  assert.throws(() => Core.parseImport(Array(2002).fill('192.0.2.1:80:BR').join('\n')), /2000/);
});

test('retirada exige nick válido e múltiplos de 5 entre 5 e 100', () => {
  for (const quantity of [0, 1, 6, -5, 105, '5', 5.5, NaN]) assert.throws(() => Core.allocate(stock(), request({ quantity }), now), /de 5 em 5/);
  for (const nick of ['a', '<script>', '=1+1', '@admin', 'a'.repeat(33)]) assert.throws(() => Core.allocate(stock(), request({ nick }), now), /nick/);
  assert.throws(() => Core.allocate(stock(), request({ requestId: 'curto' }), now), /identificador/);
});

test('reserva marca responsável e data, reduz estoque e preserva original', () => {
  const original = stock(15);
  const result = Core.allocate(original, request({ quantity: 10, nick: '  Kayky  Dev ' }), now);
  assert.equal(result.allocation.length, 10);
  assert.equal(Core.summary(result.proxies).available, 5);
  assert.equal(Core.summary(original).available, 15);
  assert.ok(result.allocation.every((proxy) => proxy.nick === 'Kayky Dev' && proxy.status === 'em_uso' && proxy.assignedAt === now && proxy.requestQuantity === 10));
});

test('amigos diferentes nunca recebem o mesmo endereço', () => {
  let proxies = stock(100);
  const addresses = new Set();
  for (let i = 0; i < 20; i++) {
    const result = Core.allocate(proxies, request({ nick: 'amigo' + i, requestId: 'pedido_amigo_000000' + i }), now);
    result.allocation.forEach((proxy) => { assert.ok(!addresses.has(Core.key(proxy))); addresses.add(Core.key(proxy)); });
    proxies = result.proxies;
  }
  assert.equal(addresses.size, 100);
  assert.equal(Core.summary(proxies).available, 0);
  assert.throws(() => Core.allocate(proxies, request({ requestId: 'outro_pedido_0000000' }), now), /Restam 0/);
});

test('reenvio idempotente recupera pacote mesmo quando país está esgotado', () => {
  const first = Core.allocate(stock(5), request(), now);
  const replay = Core.allocate(first.proxies, request({ nick: 'KAYKY' }), '2026-12-23T00:00:00.000Z');
  assert.equal(replay.repeated, true);
  assert.deepEqual(replay.allocation, first.allocation);
  assert.equal(Core.summary(replay.proxies).inUse, 5);
  for (const values of [{ nick: 'outro' }, { quantity: 10 }, { country: 'US' }]) assert.throws(() => Core.allocate(first.proxies, request(values), now), /outro pedido/);
});

test('saldo insuficiente não gera reserva parcial nem altera estoque', () => {
  const original = stock(9);
  assert.throws(() => Core.allocate(original, request({ quantity: 10 }), now), /Restam 9/);
  assert.equal(Core.summary(original).available, 9);
});

test('país sem estoque continua no resumo com zero disponíveis', () => {
  const result = Core.allocate(stock(5), request(), now);
  assert.deepEqual(Core.summary(result.proxies).countries, [{ name: 'Brasil', available: 0, inUse: 5, protocols: { http: { available: 0, inUse: 5 } } }]);
});

test('histórico agrupa por pedido e ignora caixa e acentos do nick', () => {
  let proxies = stock(15);
  proxies = Core.allocate(proxies, request({ nick: 'João' }), now).proxies;
  proxies = Core.allocate(proxies, request({ nick: 'joao', requestId: 'pedido_000000000002' }), '2026-12-22T16:00:00.000Z').proxies;
  proxies = Core.allocate(proxies, request({ nick: 'outro', requestId: 'pedido_000000000003' }), now).proxies;
  const history = Core.history(proxies, ' JOAO ');
  assert.equal(history.length, 2);
  assert.equal(history[0].requestId, 'pedido_000000000002');
  assert.equal(history[0].proxies.length, 5);
  assert.deepEqual(Core.history(proxies, ''), []);
});

test('estoque alterado manualmente com duplicação ou reserva quebrada é bloqueado', () => {
  const proxies = stock(5);
  assert.throws(() => Core.allocate([...proxies, proxies[0]], request(), now), /duplicado/);
  assert.throws(() => Core.allocate([{ ...proxies[0], status: 'em_uso' }], request(), now), /incompleta/);
  assert.throws(() => Core.validateInventory([{ ...proxies[0], nick: 'inconsistente' }]), /reserva anterior/);
});

test('importação preserva protocolos e deduplicação continua por IP:porta', () => {
  const imported = Core.importProxies([], 'socks4://192.0.2.10:1080:ID\nhttp://192.0.2.11:8080:ID\nhttp://192.0.2.10:1080:US');
  assert.equal(imported.added, 2);
  assert.equal(imported.duplicates, 1);
  assert.equal(imported.proxies[0].protocol, 'socks4');
  assert.equal(imported.proxies[0].country, 'Indonésia');
  assert.deepEqual(Core.summary(imported.proxies).protocols, { socks4: { available: 1, inUse: 0 }, http: { available: 1, inUse: 0 } });
  assert.throws(() => Core.parseImport('ftp://192.0.2.10:1080:BR'), /protocolo/);
});

test('retirada por protocolo não mistura HTTP com SOCKS4 e reenvio valida filtro', () => {
  const proxies = [...stock(5), ...stock(5).map((proxy) => ({ ...proxy, ip: proxy.ip.replace('203.0.113', '192.0.2'), protocol: 'socks4' }))];
  const result = Core.allocate(proxies, request({ protocol: 'socks4' }), now);
  assert.ok(result.allocation.every((proxy) => proxy.protocol === 'socks4'));
  assert.equal(Core.summary(result.proxies).protocols.http.available, 5);
  assert.equal(Core.summary(result.proxies).protocols.socks4.available, 0);
  assert.equal(Core.allocate(result.proxies, request({ protocol: 'socks4' }), now).repeated, true);
  assert.throws(() => Core.allocate(result.proxies, request({ protocol: 'http' }), now), /outro pedido/);
  assert.throws(() => Core.allocate(proxies, request({ protocol: 'socks4', quantity: 10 }), now), /Restam 5/);
});

test('devolver um proxy limpa o responsável e permite outra retirada exclusiva', () => {
  const allocated = Core.allocate(stock(10), request(), now);
  const item = allocated.allocation[0];
  const returned = Core.release(allocated.proxies, { nick: 'KAYKY', items: [item] }, now);
  assert.equal(returned.released, 1);
  assert.equal(Core.summary(returned.proxies).available, 6);
  assert.equal(Core.history(returned.proxies, 'kayky')[0].proxies.length, 4);
  const proxy = returned.proxies.find((proxy) => Core.key(proxy) === Core.key(item));
  assert.equal(proxy.nick, '');
  assert.equal(proxy.status, 'disponivel');
  assert.equal(proxy.releases[0].requestId, item.requestId);
  assert.equal(Core.summary(allocated.proxies).available, 5);
  assert.throws(() => Core.allocate(returned.proxies, request(), now), (error) => error.code === 'RELEASED');
});

test('devolução de pacote é idempotente e reenvio não libera uma reserva nova', () => {
  const allocated = Core.allocate(stock(5), request(), now);
  const input = { nick: 'kayky', items: allocated.allocation };
  const returned = Core.release(allocated.proxies, input, now);
  assert.equal(returned.released, 5);
  assert.equal(Core.history(returned.proxies, 'kayky').length, 0);
  const next = Core.allocate(returned.proxies, request({ nick: 'amigo', requestId: 'pedido_000000000002' }), now);
  const replay = Core.release(next.proxies, input, now);
  assert.equal(replay.released, 0);
  assert.equal(replay.alreadyReleased, 5);
  assert.deepEqual(replay.proxies, next.proxies);
  assert.equal(Core.history(replay.proxies, 'amigo')[0].proxies.length, 5);
});

test('devolução rejeita outro dono, reserva errada, seleção repetida e lote parcialmente inválido', () => {
  let allocated = Core.allocate(stock(10), request(), now);
  const first = allocated.allocation[0];
  allocated = Core.allocate(allocated.proxies, request({ nick: 'outro', requestId: 'pedido_000000000002' }), now);
  const other = allocated.allocation[0];
  for (const input of [
    { nick: 'outro', items: [first] },
    { nick: 'kayky', items: [first, other] },
    { nick: 'kayky', items: [{ ...first, requestId: 'pedido_000000000099' }] },
    { nick: 'kayky', items: [first, first] },
    { nick: 'kayky', items: [] }
  ]) assert.throws(() => Core.release(allocated.proxies, input, now));
  assert.equal(Core.summary(allocated.proxies).inUse, 10);
});
