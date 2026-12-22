const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

function backend() {
  const data = [];
  const events = [];
  let held = false, busy = false, maxRows = 10;
  const range = (row, column, height, width) => ({
    setValues(values) {
      assert.ok(held, 'toda escrita deve ocorrer dentro do lock');
      assert.equal(values.length, height);
      assert.equal(values[0].length, width);
      events.push('write');
      values.forEach((valuesRow, i) => { data[row - 1 + i] ||= []; valuesRow.forEach((value, j) => { data[row - 1 + i][column - 1 + j] = value; }); });
      return range(row, column, height, width);
    }, setFontWeight() { return this; }, setBackground() { return this; }
  });
  const lastRow = () => { let i = data.length; while (i && !data[i - 1]?.some((value) => value !== '')) i--; return i; };
  const sheet = {
    getLastRow: lastRow,
    getDataRange() { assert.ok(held, 'a leitura do estoque deve ocorrer dentro do lock'); events.push('read'); return { getValues: () => data.slice(0, lastRow()).map((row) => [...row]) }; },
    getRange: range, getMaxRows: () => maxRows,
    insertRowsAfter(after, count) { maxRows += count; }, setFrozenRows() {}, autoResizeColumns() {}
  };
  let exists = false;
  const properties = { SPREADSHEET_ID: 'spreadsheet-test', ACCESS_KEY: 'grupo_1234567890123456', ADMIN_KEY: 'admin_1234567890123456' };
  const userFiles = new Map();
  const folder = { getId: () => 'folder-test', getFiles: () => { const files = [...userFiles.values()]; return { hasNext: () => files.length > 0, next: () => files.shift() }; }, getFilesByName: (name) => ({ hasNext: () => userFiles.has(name), next: () => userFiles.get(name) }), createFile(name, text) { let content = text; const file = { getBlob: () => ({ getDataAsString: () => content }), setContent(value) { content = value; } }; userFiles.set(name, file); return file; } };
  const context = vm.createContext({
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }, computeDigest: (algorithm, text) => [...crypto.createHash('sha256').update(text).digest()].map((byte) => byte > 127 ? byte - 256 : byte) },
    PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({ ...properties }), setProperty: (key, value) => { properties[key] = value; } }) },
    DriveApp: { createFolder: () => folder, getFolderById: () => folder },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => exists ? sheet : null, insertSheet: () => { exists = true; return sheet; } }), flush() { assert.ok(held); events.push('flush'); } },
    LockService: { getScriptLock: () => ({ tryLock() { events.push('lock'); if (busy) return false; assert.equal(held, false); held = true; return true; }, waitLock() { assert.equal(held, false); held = true; events.push('lock'); }, releaseLock() { assert.ok(held); held = false; events.push('unlock'); } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }) }
  });
  vm.runInContext(fs.readFileSync('core.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('backend/Code.gs', 'utf8'), context);
  context.setup();
  const post = (action, values = {}) => context.doPost({ postData: { contents: JSON.stringify({ action, accessKey: 'grupo_1234567890123456', adminKey: 'admin_1234567890123456', ...values }) } });
  const add = (count = 15) => post('import', { text: Array.from({ length: count }, (_, i) => `203.0.113.${i + 1}:8080:BR`).join('\n') });
  return { post, add, data, events, context, userFiles, busy(value) { busy = value; } };
}

test('setup é idempotente, importação e reserva gravam antes de liberar o lock', () => {
  const api = backend();
  api.context.setup();
  assert.equal(api.add().data.added, 15);
  const result = api.post('allocate', { nick: 'amigo', country: 'Brasil', quantity: 5, requestId: 'pedido_000000000001' });
  assert.equal(result.ok, true);
  assert.equal(result.data.allocation.length, 5);
  const writeIndex = api.events.lastIndexOf('write');
  assert.deepEqual(api.events.slice(writeIndex), ['write', 'flush', 'unlock']);
  assert.equal(api.data.filter((row) => row[3] === 'em_uso').length, 5);
});

test('chaves do grupo e de administrador são exigidas em cada operação', () => {
  const api = backend();
  assert.equal(api.post('state', { accessKey: 'errada' }).code, 'AUTH');
  assert.equal(api.post('allocate', { accessKey: '' }).code, 'AUTH');
  assert.equal(api.post('inventory', { adminKey: '' }).code, 'AUTH');
  assert.equal(api.post('import', { adminKey: 'grupo_1234567890123456' }).code, 'AUTH');
  assert.equal(api.post('excluir').code, 'VALIDATION');
});

test('lock ocupado retorna BUSY sem ler nem alterar estoque', () => {
  const api = backend();
  const before = api.events.length;
  api.busy(true);
  assert.equal(api.post('allocate', { nick: 'amigo', country: 'Brasil', quantity: 5, requestId: 'pedido_000000000001' }).code, 'BUSY');
  assert.deepEqual(api.events.slice(before), ['lock']);
});

test('reenvio depois de resposta perdida recupera a reserva sem nova escrita', () => {
  const api = backend(); api.add(5);
  const input = { nick: 'amigo', country: 'Brasil', quantity: 5, requestId: 'pedido_000000000001' };
  const first = api.post('allocate', input);
  const writes = api.events.filter((event) => event === 'write').length;
  const replay = api.post('allocate', input);
  assert.equal(replay.data.repeated, true);
  assert.deepEqual(replay.data.allocation, first.data.allocation);
  assert.equal(api.events.filter((event) => event === 'write').length, writes);
});

test('duas retiradas são exclusivas e uma terceira não altera o estoque esgotado', () => {
  const api = backend(); api.add(10);
  const request = (id, nick) => api.post('allocate', { nick, country: 'Brasil', quantity: 5, requestId: id });
  const first = request('pedido_000000000001', 'amigo1');
  const second = request('pedido_000000000002', 'amigo2');
  const addresses = new Set([...first.data.allocation, ...second.data.allocation].map((proxy) => proxy.ip + ':' + proxy.port));
  assert.equal(addresses.size, 10);
  const before = JSON.stringify(api.data);
  assert.equal(request('pedido_000000000003', 'amigo3').code, 'INSUFFICIENT');
  assert.equal(JSON.stringify(api.data), before);
});

test('estado do grupo não expõe proxies de outros nicks nem inventário completo', () => {
  const api = backend(); api.add(10);
  api.post('allocate', { nick: 'amigo1', country: 'Brasil', quantity: 5, requestId: 'pedido_000000000001' });
  const result = api.post('state', { nick: 'amigo2' });
  assert.deepEqual(result.data.history, []);
  assert.equal(result.data.summary.available, 5);
  assert.equal(result.data.proxies, undefined);
  assert.ok(!JSON.stringify(result).includes('203.0.113'));
  assert.equal(api.post('state', { nick: 'AMIGO1' }).data.history[0].proxies.length, 5);
});

test('entrada inválida ou estoque duplicado libera lock e não grava', () => {
  const api = backend(); api.add(5);
  assert.equal(api.context.doPost({ postData: { contents: 'não é json' } }).code, 'VALIDATION');
  assert.equal(api.context.doPost({ postData: { contents: 'null' } }).code, 'VALIDATION');
  api.data.push([...api.data[1]]);
  const writes = api.events.filter((event) => event === 'write').length;
  assert.equal(api.post('allocate', { nick: 'amigo', country: 'Brasil', quantity: 5, requestId: 'pedido_000000000001' }).code, 'INVENTORY');
  assert.equal(api.events.at(-1), 'unlock');
  assert.equal(api.events.filter((event) => event === 'write').length, writes);
});

test('Apps Script registra login em TXT no Drive e devolve proxies sob o bloqueio', () => {
  const api = backend(); api.add(5);
  assert.equal(api.post('login', { nick: 'alice' }).code, 'NOT_REGISTERED');
  const allocated = api.post('allocate', { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' });
  assert.equal(api.userFiles.size, 1);
  const userText = [...api.userFiles.values()][0].getBlob().getDataAsString();
  assert.ok(!userText.includes('grupo_1234567890123456'));
  assert.equal(JSON.parse(userText).authType, 'group-token');
  const login = api.post('login', { nick: 'ALICE' });
  assert.equal(login.ok, true);
  assert.equal(login.data.user.nick, 'alice');
  assert.equal(login.data.history[0].proxies.length, 5);
  assert.equal(api.userFiles.size, 1);
  const returned = api.post('release', { nick: 'alice', items: allocated.data.allocation });
  assert.equal(returned.data.released, 5);
  assert.equal(returned.data.summary.available, 5);
  const writeIndex = api.events.lastIndexOf('write');
  assert.deepEqual(api.events.slice(writeIndex), ['write', 'flush', 'unlock']);
  const replay = api.post('release', { nick: 'alice', items: allocated.data.allocation });
  assert.equal(replay.data.alreadyReleased, 5);
  assert.equal(api.post('allocate', { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' }).code, 'RELEASED');
});

test('setup migra planilhas de 8 e 11 colunas preservando reservas existentes', () => {
  for (const width of [8, 11]) {
    const api = backend(); api.add(5);
    api.post('allocate', { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' });
    api.data.forEach((row) => row.splice(width));
    api.context.setup();
    assert.equal(api.data[0].length, 12);
    assert.equal(api.data[0][11], 'historico_devolucoes');
    const login = api.post('login', { nick: 'alice' });
    assert.equal(login.ok, true);
    assert.equal(login.data.history[0].proxies.length, 5);
    assert.equal(login.data.history[0].proxies[0].protocol, 'http');
    assert.equal(api.post('release', { nick: 'alice', items: login.data.history[0].proxies }).data.released, 5);
  }
});

test('token ADMIN extra abre o site, lista pessoas e libera proxies no Apps Script', () => {
  const api = backend(); api.add(5);
  const token = 'dxrk_admin_extra_1234567890';
  api.context.DEFAULT_ADMIN_TOKENS = [{ name: 'Admin 1', hash: crypto.createHash('sha256').update(token).digest('hex') }];
  const { allocation } = api.post('allocate', { nick: 'alice', country: 'Brasil', quantity: 5, requestId: 'pedido_alice_000001' }).data;
  assert.equal(api.post('state', { accessKey: token }).data.session.role, 'ADMIN');
  assert.equal(api.post('state').data.session.role, 'USER');
  assert.equal(api.post('inventory', { adminKey: token }).data.people[0].inUse, 5);
  assert.equal(api.post('admin-release', { adminKey: 'grupo_1234567890123456', items: allocation }).code, 'AUTH');
  assert.equal(api.post('admin-release', { adminKey: token, items: allocation }).data.released, 5);
  assert.equal(api.post('state').data.summary.available, 5);
});
