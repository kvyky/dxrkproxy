/**
 * dxrkProxy — Google Apps Script V8.
 * Copie também o core.js para um arquivo de script chamado Core.
 * Copie Token.gs para um arquivo Token. Configure SPREADSHEET_ID e ADMIN_KEY.
 */
var HEADERS = ['ip', 'porta', 'pais', 'status', 'nick', 'retirado_em', 'pedido_id', 'pedido_quantidade', 'protocolo', 'pais_codigo', 'pedido_protocolo', 'historico_devolucoes'];
var SHEET_NAME = 'Proxies';

function settings_() {
  var properties = PropertiesService.getScriptProperties().getProperties();
  var defaultHash = typeof DEFAULT_ACCESS_TOKEN_HASH !== 'undefined' ? DEFAULT_ACCESS_TOKEN_HASH : '';
  properties.ACCESS_TOKEN_HASH = properties.ACCESS_TOKEN_HASH || defaultHash || (properties.ACCESS_KEY ? sha256_(properties.ACCESS_KEY) : '');
  if (!properties.SPREADSHEET_ID || !properties.ADMIN_KEY || !/^[a-f0-9]{64}$/.test(properties.ACCESS_TOKEN_HASH)) {
    throw new Error('Configure SPREADSHEET_ID, ADMIN_KEY e o hash do token (arquivo Token ou propriedade ACCESS_TOKEN_HASH).');
  }
  if (properties.ADMIN_KEY.length < 16 || sha256_(properties.ADMIN_KEY) === properties.ACCESS_TOKEN_HASH) {
    throw new Error('O token de administrador deve ter pelo menos 16 caracteres e ser diferente do token do grupo.');
  }
  return properties;
}

function sha256_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8).map(function (byte) { return ((byte + 256) % 256).toString(16).padStart(2, '0'); }).join('');
}

function matchesToken_(value, expected) {
  return typeof value === 'string' && value.length <= 512 && sha256_(value) === expected;
}

function findAdmin_(value, settings) {
  if (typeof value !== 'string' || !value || value.length > 512) return null;
  if (value === settings.ADMIN_KEY) return { name: 'Admin principal' };
  var hash = sha256_(value);
  var admins = typeof DEFAULT_ADMIN_TOKENS !== 'undefined' ? DEFAULT_ADMIN_TOKENS : [];
  return admins.filter(function (admin) { return admin.hash === hash; })[0] || null;
}

function listUsers_() {
  var files = usersFolder_().getFiles();
  var users = [];
  while (files.hasNext()) {
    try {
      var user = JSON.parse(files.next().getBlob().getDataAsString('UTF-8'));
      if (user && typeof user.nick === 'string') users.push(user);
    } catch (error) { /* Ignora arquivos que não são cadastros. */ }
  }
  return users;
}

function usersFolder_() {
  var properties = PropertiesService.getScriptProperties();
  var folderId = properties.getProperties().USERS_FOLDER_ID;
  if (folderId) return DriveApp.getFolderById(folderId);
  var folder = DriveApp.createFolder('dxrkProxy — usuários');
  properties.setProperty('USERS_FOLDER_ID', folder.getId());
  return folder;
}

function userName_(nick) {
  var normalized = ProxyPoolCore.normalize(ProxyPoolCore.nickname(nick));
  return normalized.replace(/[^a-z0-9_-]/g, '_') + '--' + sha256_(normalized).slice(0, 16) + '.txt';
}

function readUser_(nick) {
  var files = usersFolder_().getFilesByName(userName_(nick));
  if (!files.hasNext()) return null;
  var file = files.next();
  var user = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
  if (ProxyPoolCore.normalize(user.nick) !== ProxyPoolCore.normalize(nick) || user.authType !== 'group-token') throw new Error('Cadastro de usuário inconsistente.');
  return { file: file, user: user };
}

function saveUser_(nick, login) {
  var existing = readUser_(nick);
  var previous = existing ? existing.user : {};
  var now = new Date().toISOString();
  var user = { nick: previous.nick || ProxyPoolCore.nickname(nick), authType: 'group-token', tokenHash: settings_().ACCESS_TOKEN_HASH, createdAt: previous.createdAt || now, lastLoginAt: login ? now : previous.lastLoginAt || '', lastWithdrawalAt: login ? previous.lastWithdrawalAt || '' : now };
  var content = JSON.stringify(user, null, 2);
  if (existing) existing.file.setContent(content);
  else usersFolder_().createFile(userName_(nick), content);
  return { nick: user.nick, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt };
}

function sheet_() {
  var sheet = SpreadsheetApp.openById(settings_().SPREADSHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('Execute setup no editor do Apps Script antes de usar o site.');
  return sheet;
}

function setup() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var spreadsheet = SpreadsheetApp.openById(settings_().SPREADSHEET_ID);
    var sheet = spreadsheet.getSheetByName(SHEET_NAME) || spreadsheet.insertSheet(SHEET_NAME);
    if (!sheet.getLastRow()) {
      sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold').setBackground('#e9edff');
      sheet.autoResizeColumns(1, HEADERS.length);
    } else {
      var currentHeaders = sheet.getDataRange().getValues()[0];
      var existingCount = currentHeaders.filter(function (value) { return value !== ''; }).length;
      if ((existingCount === 8 || existingCount === 11) && HEADERS.slice(0, existingCount).every(function (header, index) { return currentHeaders[index] === header; })) {
        sheet.getRange(1, existingCount + 1, 1, HEADERS.length - existingCount).setValues([HEADERS.slice(existingCount)]);
        var migrated = read_(sheet);
        if (migrated.length) write_(sheet, migrated);
      }
    }
    read_(sheet);
    usersFolder_();
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function read_(sheet) {
  if (sheet.getLastRow() > 10001) {
    var oversized = new Error('O limite é de 10000 proxies. Remova as linhas excedentes da planilha.');
    oversized.code = 'INVENTORY';
    throw oversized;
  }
  var rows = sheet.getDataRange().getValues();
  if (HEADERS.some(function (header, index) { return rows[0][index] !== header; })) throw new Error('Os cabeçalhos da aba Proxies foram alterados. Restaure os cabeçalhos indicados no README.');
  var proxies = rows.slice(1).filter(function (row) { return row.some(function (value) { return value !== ''; }); }).map(function (row) {
    return { ip: String(row[0]), port: Number(row[1]), country: String(row[2]), status: String(row[3]), nick: String(row[4]), assignedAt: row[5] instanceof Date ? row[5].toISOString() : String(row[5]), requestId: String(row[6]), requestQuantity: Number(row[7]), protocol: String(row[8] || 'http'), countryCode: String(row[9] || ''), requestProtocol: String(row[10] || ''), releases: row[11] ? JSON.parse(String(row[11])) : [] };
  });
  ProxyPoolCore.validateInventory(proxies);
  return proxies;
}

function write_(sheet, proxies) {
  var rows = proxies.map(function (proxy) { return [proxy.ip, proxy.port, proxy.country, proxy.status, proxy.nick, proxy.assignedAt, proxy.requestId, proxy.requestQuantity || '', proxy.protocol || 'http', proxy.countryCode || '', proxy.requestProtocol || '', proxy.releases && proxy.releases.length ? JSON.stringify(proxy.releases) : '']; });
  var previousSize = Math.max(0, sheet.getLastRow() - 1);
  while (rows.length < previousSize) rows.push(HEADERS.map(function () { return ''; }));
  if (rows.length) {
    if (sheet.getMaxRows() < rows.length + 1) sheet.insertRowsAfter(sheet.getMaxRows(), rows.length + 1 - sheet.getMaxRows());
    // Uma única gravação para o estoque inteiro, dentro do bloqueio compartilhado.
    sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
  }
  SpreadsheetApp.flush();
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return json_({ ok: true, service: 'dxrkProxy', version: 3, message: 'Envie as operações por POST.' });
}

function doPost(event) {
  var lock;
  var acquired = false;
  try {
    if (!event || !event.postData || event.postData.contents.length > 250000) return json_({ ok: false, code: 'VALIDATION', message: 'Requisição inválida ou muito grande.' });
    var input;
    try { input = JSON.parse(event.postData.contents); } catch (error) { return json_({ ok: false, code: 'VALIDATION', message: 'O corpo deve ser JSON válido.' }); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return json_({ ok: false, code: 'VALIDATION', message: 'Requisição inválida.' });
    var settings = settings_();
    var isAdmin = ['inventory', 'import', 'admin-release'].includes(input.action);
    if (!['state', 'allocate', 'inventory', 'import', 'login', 'release', 'admin-release'].includes(input.action)) return json_({ ok: false, code: 'VALIDATION', message: 'Operação desconhecida.' });
    var administrator = findAdmin_(isAdmin ? input.adminKey : input.accessKey, settings);
    var session = administrator ? { role: 'ADMIN', name: administrator.name } : { role: 'USER' };
    if (!administrator && (isAdmin || !matchesToken_(input.accessKey, settings.ACCESS_TOKEN_HASH))) return json_({ ok: false, code: 'AUTH', message: isAdmin ? 'Token de administrador incorreto.' : 'Token de acesso inválido.' });

    lock = LockService.getScriptLock();
    acquired = lock.tryLock(20000);
    if (!acquired) return json_({ ok: false, code: 'BUSY', message: 'Há outra operação em andamento. Tente novamente em instantes.' });
    var sheet = sheet_();
    var proxies = read_(sheet);
    var result;
    if (input.action === 'login') {
      var nick = ProxyPoolCore.nickname(input.nick);
      var known = readUser_(nick) || proxies.some(function (proxy) { return ProxyPoolCore.normalize(proxy.nick) === ProxyPoolCore.normalize(nick) || (proxy.releases || []).some(function (entry) { return ProxyPoolCore.normalize(entry.nick) === ProxyPoolCore.normalize(nick); }); });
      if (!known) return json_({ ok: false, code: 'NOT_REGISTERED', message: 'Esse nick ainda não está registrado. Use seu nick na primeira retirada para criar o acesso.' });
      var user = saveUser_(nick, true);
      result = { session: session, user: user, summary: ProxyPoolCore.summary(proxies), history: ProxyPoolCore.history(proxies, nick) };
    } else if (input.action === 'release') {
      var releaseNick = ProxyPoolCore.nickname(input.nick);
      if (!readUser_(releaseNick)) return json_({ ok: false, code: 'NOT_REGISTERED', message: 'Entre com um nick registrado para devolver seus proxies.' });
      var returned = ProxyPoolCore.release(proxies, input, new Date().toISOString());
      if (returned.released) write_(sheet, returned.proxies);
      result = { released: returned.released, alreadyReleased: returned.alreadyReleased, summary: ProxyPoolCore.summary(returned.proxies), history: ProxyPoolCore.history(returned.proxies, releaseNick) };
    } else if (input.action === 'state') {
      result = { session: session, summary: ProxyPoolCore.summary(proxies), history: ProxyPoolCore.history(proxies, input.nick) };
    } else if (input.action === 'inventory') {
      result = { session: session, summary: ProxyPoolCore.summary(proxies), proxies: proxies, people: ProxyPoolCore.people(proxies, listUsers_()) };
    } else if (input.action === 'admin-release') {
      var freed = ProxyPoolCore.adminRelease(proxies, input, new Date().toISOString(), administrator.name);
      if (freed.released) write_(sheet, freed.proxies);
      result = { released: freed.released, skipped: freed.skipped, summary: ProxyPoolCore.summary(freed.proxies) };
    } else if (input.action === 'import') {
      var imported = ProxyPoolCore.importProxies(proxies, input.text);
      if (imported.added) write_(sheet, imported.proxies);
      result = { added: imported.added, duplicates: imported.duplicates, summary: ProxyPoolCore.summary(imported.proxies) };
    } else {
      var allocated = ProxyPoolCore.allocate(proxies, input, new Date().toISOString());
      var registeredUser = saveUser_(input.nick, false);
      if (!allocated.repeated) write_(sheet, allocated.proxies);
      result = { user: registeredUser, allocation: allocated.allocation, repeated: allocated.repeated, summary: ProxyPoolCore.summary(allocated.proxies), history: ProxyPoolCore.history(allocated.proxies, input.nick) };
    }
    return json_({ ok: true, data: result });
  } catch (error) {
    // Não registra chaves nem o conteúdo dos proxies.
    return json_({ ok: false, code: error.code || 'SERVER', message: error.code ? error.message : 'Não foi possível concluir. Confira as propriedades, a planilha e a implantação do Apps Script. Se era uma retirada, tente novamente para recuperar o mesmo pedido.' });
  } finally {
    if (acquired) lock.releaseLock();
  }
}
