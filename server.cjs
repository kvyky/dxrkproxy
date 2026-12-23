/* dxrkProxy — servidor local sem dependências, com estoque privado e reserva atômica. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Core = require('./core.js');

function fail(code, message) { const error = new Error(message); error.code = code; throw error; }
function createApp(options = {}) {
  const root = options.root || __dirname;
  const dataDir = options.dataDir || path.join(root, 'private');
  const hashes = options.hashes || require('./backend/token-config.cjs');
  const inventoryFile = path.join(dataDir, 'inventory.json');
  const accessFile = path.join(dataDir, 'access.json');
  const hash = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
  if (!/^[a-f0-9]{64}$/.test(hashes.adminTokenHash || '')) throw new Error('Configure o token principal com: node tools/setup_access.cjs');
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(inventoryFile)) fs.writeFileSync(inventoryFile, '[]\n', { flag: 'wx', mode: 0o600 });
  if (!fs.existsSync(accessFile)) fs.writeFileSync(accessFile, JSON.stringify(Core.seedAdmins(hashes.adminTokens, new Date().toISOString()), null, 2) + '\n', { flag: 'wx', mode: 0o600 });

  function readList(file) {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(list)) fail('INVENTORY', 'O arquivo ' + path.basename(file) + ' é inválido.');
    return list;
  }

  function writeList(file, list) {
    const temp = file + '.' + crypto.randomUUID() + '.tmp';
    const descriptor = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(descriptor, JSON.stringify(list, null, 2) + '\n'); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    try { fs.renameSync(temp, file); }
    catch (error) { fs.rmSync(temp, { force: true }); throw error; }
  }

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
    return withLock(() => {
      const proxies = readList(inventoryFile);
      Core.validateInventory(proxies);
      const env = { hash, random: () => crypto.randomBytes(32).toString('hex'), now: new Date().toISOString(), ownerHash: hashes.adminTokenHash };
      const result = Core.operate({ proxies, access: readList(accessFile) }, input, env);
      if (result.proxiesChanged) writeList(inventoryFile, result.proxies);
      if (result.accessChanged) writeList(accessFile, result.access);
      return result.data;
    });
  }

  const assets = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/styles.css': ['styles.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/checker-page.js': ['checker-page.js', 'text/javascript'], '/core.js': ['core.js', 'text/javascript'] };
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
      if (pathname === '/api' || pathname === '/api/health') return send(200, { ok: true, service: 'dxrkProxy', version: 4 });
      if (pathname === '/config.js') return send(200, "window.DXRK_PROXY_CONFIG = { apiUrl: location.origin + '/api', groupName: 'dxrkProxy' };", 'text/javascript');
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
        send(200, { ok: false, code: error.code || 'SERVER', message: ['AUTH', 'VALIDATION', 'INVENTORY', 'BUSY', 'INSUFFICIENT', 'CONFLICT', 'RELEASED', 'FORBIDDEN', 'NOT_FOUND', 'TOKEN_USED', 'NICK_TAKEN'].includes(error.code) ? error.message : 'Não foi possível confirmar a operação. Tente novamente para recuperar o mesmo pedido.' });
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

module.exports = { createApp };
