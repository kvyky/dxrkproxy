// Gera tokens de alta entropia e persiste somente seus hashes na configuração do servidor.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const target = path.join(root, 'backend', 'token-config.cjs');
const privateDir = path.join(root, 'private');
fs.mkdirSync(privateDir, { recursive: true });
if (fs.existsSync(target)) {
  console.log('Tokens já configurados. Consulte private/chaves.txt. Nenhum token foi trocado.');
  process.exit(0);
}
const accessToken = 'dxrk_' + crypto.randomBytes(32).toString('base64url');
const adminToken = 'dxrk_admin_' + crypto.randomBytes(32).toString('base64url');
const digest = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const hashes = { accessTokenHash: digest(accessToken), adminTokenHash: digest(adminToken) };
fs.writeFileSync(path.join(privateDir, 'chaves.txt'), `dxrkProxy — chaves privadas\n\nToken para acessar e sacar proxies:\n${accessToken}\n\nToken de administrador (não compartilhar com o grupo):\n${adminToken}\n\nNão publique este arquivo. O servidor e o Apps Script validam o hash SHA-256 do token.\n`, { mode: 0o600, flag: 'wx' });
fs.writeFileSync(target, '// Hashes SHA-256. Os tokens originais não ficam nos arquivos públicos.\nmodule.exports = ' + JSON.stringify(hashes, null, 2) + ';\n');
fs.writeFileSync(path.join(root, 'backend', 'Token.gs'), '// Cole em um arquivo de script chamado Token no Apps Script.\n// O token original não deve ser publicado.\nvar DEFAULT_ACCESS_TOKEN_HASH = ' + JSON.stringify(hashes.accessTokenHash) + ';\n');
console.log('Tokens configurados. Os valores originais estão somente em private/chaves.txt.');
