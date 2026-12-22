/**
 * @OnlyCurrentDoc
 * dxrkProxy — Google Apps Script V8, vinculado à planilha (Extensões > Apps Script).
 * Arquivos do projeto: Código (este), Core (core.js) e Token (Token.gs).
 * As regras ficam em Core. Aqui há apenas a leitura e a gravação da planilha.
 */
var PROXY_HEADERS = ['proxy', 'etiqueta', 'ip', 'porta', 'protocolo', 'pais', 'pais_codigo', 'status', 'nick', 'retirado_em', 'pedido_id', 'pedido_quantidade', 'pedido_protocolo', 'historico_devolucoes'];
var ACCESS_HEADERS = ['id', 'identificacao', 'cargo', 'situacao', 'nick', 'criado_em', 'usado_em', 'ultima_retirada', 'cancelado', 'token_hash', 'sessao_hash'];

function sha256_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8).map(function (byte) { return ((byte + 256) % 256).toString(16).padStart(2, '0'); }).join('');
}

function random_() { return sha256_(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()); }

function sheet_(name) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('Execute setup no editor do Apps Script antes de usar o site.');
  return sheet;
}

/** Execute uma vez pelo editor. Pode repetir: não apaga dados. */
function setup() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    [['Proxies', PROXY_HEADERS], ['Acessos', ACCESS_HEADERS]].forEach(function (item) {
      var sheet = spreadsheet.getSheetByName(item[0]) || spreadsheet.insertSheet(item[0]);
      if (sheet.getLastRow()) return;
      sheet.getRange(1, 1, 1, item[1].length).setValues([item[1]]).setFontWeight('bold').setBackground('#e9edff');
      sheet.setFrozenRows(1);
    });
    var access = readAccess_();
    if (!access.length) writeAccess_(ProxyPoolCore.seedAdmins(DEFAULT_ADMIN_TOKENS, new Date().toISOString()));
    var proxies = readProxies_();
    if (!proxies.length && typeof ESTOQUE_INICIAL !== 'undefined') writeProxies_(ProxyPoolCore.importProxies([], ESTOQUE_INICIAL).proxies);
    return 'Pronto: ' + readProxies_().length + ' proxies e ' + readAccess_().length + ' tokens.';
  } finally {
    lock.releaseLock();
  }
}

function rows_(name, headers) {
  var rows = sheet_(name).getDataRange().getValues();
  if (headers.some(function (header, index) { return rows[0][index] !== header; })) throw new Error('Os cabeçalhos da aba ' + name + ' foram alterados.');
  return rows.slice(1).filter(function (row) { return row.some(function (value) { return value !== ''; }); }).map(function (row) {
    var item = {};
    headers.forEach(function (header, index) { item[header] = row[index] instanceof Date ? row[index].toISOString() : String(row[index]); });
    return item;
  });
}

function save_(name, headers, rows) {
  var sheet = sheet_(name);
  var previous = Math.max(0, sheet.getLastRow() - 1);
  while (rows.length < previous) rows.push(headers.map(function () { return ''; }));
  if (rows.length) {
    if (sheet.getMaxRows() < rows.length + 1) sheet.insertRowsAfter(sheet.getMaxRows(), rows.length + 1 - sheet.getMaxRows());
    // Texto puro: a planilha não converte nicks como "007" nem interpreta fórmulas. Uma única gravação.
    sheet.getRange(2, 1, rows.length, headers.length).setNumberFormat('@').setValues(rows);
  }
  SpreadsheetApp.flush();
}

function readProxies_() {
  var proxies = rows_('Proxies', PROXY_HEADERS).map(function (row) {
    return { ip: row.ip, port: Number(row.porta), protocol: row.protocolo || 'http', country: row.pais, countryCode: row.pais_codigo, status: row.status || 'disponivel', nick: row.nick, assignedAt: row.retirado_em, requestId: row.pedido_id, requestQuantity: Number(row.pedido_quantidade), requestProtocol: row.pedido_protocolo, releases: row.historico_devolucoes ? JSON.parse(row.historico_devolucoes) : [] };
  });
  ProxyPoolCore.validateInventory(proxies);
  return proxies;
}

function writeProxies_(proxies) {
  save_('Proxies', PROXY_HEADERS, proxies.map(function (proxy) {
    return [proxy.protocol + '://' + ProxyPoolCore.key(proxy), ProxyPoolCore.proxyLabel(proxy), proxy.ip, String(proxy.port), proxy.protocol, proxy.country, proxy.countryCode || '', proxy.status, proxy.nick, proxy.assignedAt, proxy.requestId, proxy.requestQuantity ? String(proxy.requestQuantity) : '', proxy.requestProtocol || '', proxy.releases && proxy.releases.length ? JSON.stringify(proxy.releases) : ''];
  }));
}

function readAccess_() {
  return rows_('Acessos', ACCESS_HEADERS).map(function (row) {
    return { id: row.id, hint: row.identificacao, role: row.cargo === 'ADMIN' ? 'ADMIN' : 'USER', nick: row.nick, createdAt: row.criado_em, usedAt: row.usado_em, lastWithdrawalAt: row.ultima_retirada, revoked: row.cancelado === 'sim', tokenHash: row.token_hash, sessionHash: row.sessao_hash };
  });
}

function writeAccess_(access) {
  save_('Acessos', ACCESS_HEADERS, access.map(function (entry) {
    return [entry.id, entry.hint, entry.role, ProxyPoolCore.accessLabel(entry), entry.nick, entry.createdAt, entry.usedAt, entry.lastWithdrawalAt, entry.revoked ? 'sim' : '', entry.tokenHash, entry.sessionHash];
  }));
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() { return json_({ ok: true, service: 'dxrkProxy', version: 4 }); }

function doPost(event) {
  var lock, acquired = false;
  try {
    if (!event || !event.postData || event.postData.contents.length > 250000) return json_({ ok: false, code: 'VALIDATION', message: 'Requisição inválida ou muito grande.' });
    var input;
    try { input = JSON.parse(event.postData.contents); } catch (error) { return json_({ ok: false, code: 'VALIDATION', message: 'O corpo deve ser JSON válido.' }); }
    lock = LockService.getScriptLock();
    acquired = lock.tryLock(20000);
    if (!acquired) return json_({ ok: false, code: 'BUSY', message: 'Há outra operação em andamento. Tente novamente em instantes.' });
    var env = { hash: sha256_, random: random_, now: new Date().toISOString(), ownerHash: DEFAULT_OWNER_TOKEN_HASH };
    var result = ProxyPoolCore.operate({ proxies: readProxies_(), access: readAccess_() }, input, env);
    if (result.proxiesChanged) writeProxies_(result.proxies);
    if (result.accessChanged) writeAccess_(result.access);
    return json_({ ok: true, data: result.data });
  } catch (error) {
    // Não registra tokens nem proxies.
    return json_({ ok: false, code: error.code || 'SERVER', message: error.code ? error.message : 'Não foi possível concluir. Tente novamente; um pedido repetido não retira outro pacote.' });
  } finally {
    if (acquired) lock.releaseLock();
  }
}
