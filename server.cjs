/* dxrkProxy — servidor local sem dependências, com estoque privado e reserva atômica. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Core = require('./core.js');

function fail(code, message) { const error = new Error(message); error.code = code; throw error; }
function tokenMatches(value, expected) {
  if (typeof value !== 'string' || value.length > 512 || !/^[a-f0-9]{64}$/.test(expected || '')) return false;
  const actual = crypto.createHash('sha256').update(value, 'utf8').digest();
  return crypto.timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}

function createApp(options = {}) {
  const root = options.root || __dirname;
  const dataDir = options.dataDir || path.join(root, 'private');
  const hashes = options.hashes || require('./backend/token-config.cjs');
  const inventoryFile = path.join(dataDir, 'inventory.json');
  const usersDir = path.join(dataDir, 'usuarios');
  const admins = [...(hashes.adminTokenHash ? [{ name: 'Admin principal', hash: hashes.adminTokenHash }] : []), ...(hashes.adminTokens || [])];
  const findAdmin = (token) => admins.find((admin) => tokenMatches(token, admin.hash));
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(usersDir, { recursive: true });
  if (!fs.existsSync(inventoryFile)) fs.writeFileSync(inventoryFile, '[]\n', { flag: 'wx', mode: 0o600 });

  function readInventory() {
    const proxies = JSON.parse(fs.readFileSync(inventoryFile, 'utf8'));
    if (!Array.isArray(proxies)) fail('INVENTORY', 'O arquivo de estoque é inválido.');
    Core.validateInventory(proxies);
    return proxies;
  }

  function atomicText(file, text) {
    const temp = file + '.' + crypto.randomUUID() + '.tmp';
    const descriptor = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(descriptor, text); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    try { fs.renameSync(temp, file); }
    catch (error) { fs.rmSync(temp, { force: true }); throw error; }
  }

  function writeInventory(proxies) { atomicText(inventoryFile, JSON.stringify(proxies, null, 2) + '\n'); }

  function userFile(nick) {
    const normalized = Core.normalize(Core.nickname(nick));
    const suffix = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
    const slug = normalized.replace(/[^a-z0-9_-]/g, '_');
    return path.join(usersDir, slug + '--' + suffix + '.txt');
  }

  function readUser(nick) {
    const file = userFile(nick);
    if (!fs.existsSync(file)) return null;
    const user = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Core.normalize(user.nick) !== Core.normalize(nick) || user.authType !== 'group-token') fail('INVENTORY', 'O cadastro desse nick está inconsistente. Consulte o administrador.');
    return user;
  }

  function saveUser(nick, login = false) {
    const now = new Date().toISOString();
    const previous = readUser(nick);
    const user = { id: previous?.id || crypto.randomUUID(), nick: previous?.nick || Core.nickname(nick), authType: 'group-token', tokenHash: hashes.accessTokenHash, createdAt: previous?.createdAt || now, lastLoginAt: login ? now : previous?.lastLoginAt || '', lastWithdrawalAt: login ? previous?.lastWithdrawalAt || '' : now };
    atomicText(userFile(nick), JSON.stringify(user, null, 2) + '\n');
    return user;
  }

  function listUsers() {
    return fs.readdirSync(usersDir).filter((file) => file.endsWith('.txt')).flatMap((file) => {
      try { const user = JSON.parse(fs.readFileSync(path.join(usersDir, file), 'utf8')); return user && typeof user.nick === 'string' ? [user] : []; }
      catch { return []; } // Um cadastro danificado não impede o administrador de ver os outros.
    });
  }

  const publicUser = (user) => ({ nick: user.nick, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt });

  function withLock(operation) {
    const lockPath = path.join(dataDir, 'inventory.lock');
    let descriptor;
    try { descriptor = fs.openSync(lockPath, 'wx', 0o600); }
    catch (error) {
      if (error.code === 'EEXIST') fail('BUSY', 'Há outra operação no estoque. Tente novamente em instantes.');
      throw error;
    }
    try { fs.writeFileSync(descriptor, String(process.pid)); return operation(); }
    finally { if (descriptor !== undefined) { fs.closeSync(descriptor); fs.rmSync(lockPath, { force: true }); } }
  }

  function operation(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || !['state', 'allocate', 'inventory', 'import', 'login', 'release', 'admin-release'].includes(input.action)) fail('VALIDATION', 'Operação inválida.');
    const admin = ['inventory', 'import', 'admin-release'].includes(input.action);
    // Um token ADMIN também abre o site; o token do grupo nunca abre as ações administrativas.
    const administrator = findAdmin(admin ? input.adminKey : input.accessKey);
    if (!administrator && (admin || !tokenMatches(input.accessKey, hashes.accessTokenHash))) fail('AUTH', admin ? 'Token de administrador incorreto.' : 'Token de acesso inválido.');
    const session = administrator ? { role: 'ADMIN', name: administrator.name } : { role: 'USER' };
    return withLock(() => {
      const proxies = readInventory();
      if (input.action === 'login') {
        const nick = Core.nickname(input.nick);
        const known = readUser(nick) || proxies.some((proxy) => Core.normalize(proxy.nick) === Core.normalize(nick) || (proxy.releases || []).some((entry) => Core.normalize(entry.nick) === Core.normalize(nick)));
        if (!known) fail('NOT_REGISTERED', 'Esse nick ainda não está registrado. Use seu nick na primeira retirada para criar o acesso.');
        const user = saveUser(nick, true);
        return { session, user: publicUser(user), summary: Core.summary(proxies), history: Core.history(proxies, user.nick) };
      }
      if (input.action === 'release') {
        const nick = Core.nickname(input.nick);
        if (!readUser(nick)) fail('NOT_REGISTERED', 'Entre com um nick registrado para devolver seus proxies.');
        const returned = Core.release(proxies, input, new Date().toISOString());
        if (returned.released) writeInventory(returned.proxies);
        return { released: returned.released, alreadyReleased: returned.alreadyReleased, summary: Core.summary(returned.proxies), history: Core.history(returned.proxies, nick) };
      }
      if (input.action === 'state') return { session, summary: Core.summary(proxies), history: Core.history(proxies, input.nick) };
      if (input.action === 'inventory') return { session, summary: Core.summary(proxies), proxies, people: Core.people(proxies, listUsers()) };
      if (input.action === 'admin-release') {
        const result = Core.adminRelease(proxies, input, new Date().toISOString(), administrator.name);
        if (result.released) writeInventory(result.proxies);
        return { released: result.released, skipped: result.skipped, summary: Core.summary(result.proxies) };
      }
      if (input.action === 'import') {
        const result = Core.importProxies(proxies, input.text);
        if (result.added) writeInventory(result.proxies);
        return { added: result.added, duplicates: result.duplicates, summary: Core.summary(result.proxies) };
      }
      const result = Core.allocate(proxies, input, new Date().toISOString());
      const user = saveUser(input.nick);
      if (!result.repeated) writeInventory(result.proxies);
      return { user: publicUser(user), allocation: result.allocation, repeated: result.repeated, summary: Core.summary(result.proxies), history: Core.history(result.proxies, input.nick) };
    });
  }

  const assets = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/styles.css': ['styles.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/core.js': ['core.js', 'text/javascript'] };
  const server = http.createServer((request, response) => {
    const send = (status, payload, type = 'application/json') => {
      response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      response.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
    };
    const port = server.address().port;
    const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port, '[::1]:' + port]);
    if (!hosts.has(request.headers.host)) return send(403, { ok: false, code: 'AUTH', message: 'Host não autorizado.' });
    if (request.headers.origin && ![...hosts].map((host) => 'http://' + host).includes(request.headers.origin)) return send(403, { ok: false, code: 'AUTH', message: 'Origem não autorizada.' });
    let pathname;
    try { pathname = new URL(request.url, 'http://localhost').pathname; }
    catch { return send(400, { ok: false, code: 'VALIDATION', message: 'URL inválida.' }); }
    if (request.method === 'GET') {
      if (pathname === '/api' || pathname === '/api/health') return send(200, { ok: true, service: 'dxrkProxy', version: 3 });
      if (pathname === '/config.js') return send(200, "window.DXRK_PROXY_CONFIG = { apiUrl: location.origin + '/api', groupName: 'dxrkProxy', backendType: 'local' };", 'text/javascript');
      if (!Object.hasOwn(assets, pathname)) return send(404, 'Não encontrado.', 'text/plain');
      const [file, type] = assets[pathname];
      return send(200, fs.readFileSync(path.join(root, file), 'utf8'), type);
    }
    if (request.method !== 'POST' || pathname !== '/api') return send(404, 'Não encontrado.', 'text/plain');
    let bytes = 0, oversized = false;
    const chunks = [];
    request.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > 250000) { if (!oversized) { oversized = true; send(413, { ok: false, code: 'VALIDATION', message: 'Requisição muito grande.' }); } return; }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (oversized) return;
      try {
        let input;
        try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { fail('VALIDATION', 'Envie um JSON válido.'); }
        // Sem await entre leitura e gravação. O bloqueio também protege outros processos locais.
        send(200, { ok: true, data: operation(input) });
      } catch (error) {
        send(200, { ok: false, code: error.code || 'SERVER', message: ['AUTH', 'VALIDATION', 'INVENTORY', 'BUSY', 'INSUFFICIENT', 'CONFLICT', 'RELEASED', 'FORBIDDEN', 'NOT_FOUND', 'NOT_REGISTERED'].includes(error.code) ? error.message : 'Não foi possível confirmar a operação. Tente novamente para recuperar o mesmo pedido.' });
      }
    });
    request.on('error', () => { if (!response.writableEnded) send(400, { ok: false, code: 'NETWORK', message: 'Conexão interrompida.' }); });
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4173);
  const server = createApp();
  server.on('error', (error) => { console.error(error.code === 'EADDRINUSE' ? `A porta ${port} já está em uso. Encerre o servidor anterior com Ctrl+C ou defina PORT.` : error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`dxrkProxy: http://127.0.0.1:${port}\nEstoque privado: private/inventory.json\nTokens: private/chaves.txt`));
}

module.exports = { createApp, tokenMatches };
