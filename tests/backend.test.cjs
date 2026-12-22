const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const rules = require('./rules.cjs');

function backend(extra = {}) {
  let held = false, busy = false;
  const events = [], sheets = {};
  function makeSheet() {
    const data = []; let maxRows = 10;
    const lastRow = () => { let i = data.length; while (i && !data[i - 1]?.some((value) => value !== '')) i--; return i; };
    return {
      data, getLastRow: lastRow, getMaxRows: () => maxRows, insertRowsAfter(after, count) { maxRows += count; }, setFrozenRows() {},
      getDataRange() { assert.ok(held, 'leitura dentro do lock'); return { getValues: () => data.slice(0, lastRow()).map((row) => [...row]) }; },
      getRange(row, column, height, width) {
        let text = false;
        const range = { setNumberFormat(format) { text = format === '@'; return range; }, setFontWeight: () => range, setBackground: () => range, setValues(values) {
          assert.ok(held, 'gravação dentro do lock'); assert.equal(values.length, height); assert.ok(values.every((cells) => cells.length === width));
          assert.ok(row + height - 1 <= maxRows);
          events.push('write');
          // Como a planilha: sem formato de texto, números perdem zeros à esquerda.
          values.forEach((cells, i) => { data[row - 1 + i] = cells.map((value) => !text && /^\d+$/.test(value) ? Number(value) : value); });
          return range;
        } };
        return range;
      }
    };
  }
  const context = vm.createContext({
    Utilities: { DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, getUuid: () => crypto.randomUUID(), computeDigest: (algorithm, text) => [...crypto.createHash('sha256').update(text).digest()].map((byte) => byte > 127 ? byte - 256 : byte) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (name) => sheets[name] || null, insertSheet: (name) => (sheets[name] = makeSheet()) }), flush() { assert.ok(held); events.push('flush'); } },
    LockService: { getScriptLock: () => ({ tryLock() { if (busy) return false; held = true; return true; }, waitLock() { held = true; }, releaseLock() { assert.ok(held); held = false; events.push('unlock'); } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ setMimeType: () => JSON.parse(text) }) },
    DEFAULT_OWNER_TOKEN_HASH: rules.hash(rules.OWNER), DEFAULT_ADMIN_TOKENS: [{ name: 'Admin 1', hash: rules.hash(rules.ADMIN) }], ...extra
  });
  for (const file of ['core.js', 'backend/Code.gs']) vm.runInContext(fs.readFileSync(file, 'utf8'), context);
  context.setup();
  return { context, sheets, events, busy(value) { busy = value; }, post: (body) => context.doPost({ postData: { contents: JSON.stringify(body) } }) };
}

test('Apps Script cumpre todas as regras e grava dentro do bloqueio', async () => {
  const api = backend();
  const { created } = await rules.run(api.post);
  assert.deepEqual(api.events.slice(api.events.lastIndexOf('write')).slice(0, 3), ['write', 'flush', 'unlock']);
  const cells = JSON.stringify([api.sheets.Proxies.data, api.sheets.Acessos.data]);
  assert.ok(cells.includes('em uso por bob') && cells.includes('usado por bob'));
  for (const token of [...created, rules.OWNER, rules.ADMIN]) assert.ok(!cells.includes(token));
  // setup de novo não apaga nada.
  api.context.setup();
  assert.equal(JSON.stringify([api.sheets.Proxies.data, api.sheets.Acessos.data]), cells);
});

test('nick numérico é preservado e a planilha aceita estoque inicial', () => {
  const api = backend({ ESTOQUE_INICIAL: Array.from({ length: 15 }, (_, i) => `http://192.0.2.${i + 1}:80:BR`).join('\n') });
  const token = api.post({ action: 'tokens-create', accessKey: rules.OWNER, quantity: 1 }).data.created[0];
  api.post({ action: 'activate', token, nick: '007', sessionKey: rules.key('bond') });
  assert.equal(api.post({ action: 'allocate', accessKey: rules.key('bond'), country: 'BR', quantity: 5, requestId: 'pedido_bond_000001' }).data.history[0].nick, '007');
  assert.equal(api.post({ action: 'state', accessKey: rules.key('bond') }).data.summary.available, 10);
});

test('bloqueio ocupado, JSON inválido e planilha com duplicata não gravam', () => {
  const api = backend();
  assert.equal(api.context.doPost({ postData: { contents: 'não é json' } }).code, 'VALIDATION');
  assert.equal(api.post(null).code, 'VALIDATION');
  api.post({ action: 'import', accessKey: rules.OWNER, text: '192.0.2.1:80:BR' });
  api.sheets.Proxies.data.push([...api.sheets.Proxies.data[1]]);
  const writes = api.events.filter((event) => event === 'write').length;
  assert.equal(api.post({ action: 'state', accessKey: rules.OWNER }).code, 'INVENTORY');
  api.busy(true);
  assert.equal(api.post({ action: 'state', accessKey: rules.OWNER }).code, 'BUSY');
  assert.equal(api.events.filter((event) => event === 'write').length, writes);
});
