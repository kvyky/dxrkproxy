// Gera o token principal e 3 tokens ADMIN. Grava somente os hashes nos arquivos do projeto.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const target = path.join(root, 'backend', 'token-config.cjs');
if (fs.existsSync(target)) {
  console.log('Tokens já configurados. Consulte private/chaves.txt. Nenhum token foi trocado.');
  process.exit(0);
}
const digest = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
const create = (prefix) => prefix + crypto.randomBytes(32).toString('base64url');
const owner = create('dxrk_admin_');
const admins = [1, 2, 3].map((number) => ({ name: 'Admin ' + number, token: create('dxrk_admin' + number + '_') }));
const hashes = { adminTokenHash: digest(owner), adminTokens: admins.map(({ name, token }) => ({ name, hash: digest(token) })) };
fs.mkdirSync(path.join(root, 'private'), { recursive: true });
fs.writeFileSync(path.join(root, 'private', 'chaves.txt'), `dxrkProxy — tokens privados. Não publique este arquivo.\n\nToken principal (só do dono, não é de uso único):\n${owner}\n\nTokens ADMIN (um por pessoa):\n${admins.map(({ name, token }) => name + ':\n' + token).join('\n')}\n`, { mode: 0o600, flag: 'wx' });
fs.writeFileSync(target, '// Somente hashes SHA-256.\nmodule.exports = ' + JSON.stringify(hashes, null, 2) + ';\n');
fs.writeFileSync(path.join(root, 'backend', 'Token.gs'), '// Somente hashes SHA-256; não servem para entrar no site.\nvar DEFAULT_OWNER_TOKEN_HASH = ' + JSON.stringify(hashes.adminTokenHash) + ';\nvar DEFAULT_ADMIN_TOKENS = ' + JSON.stringify(hashes.adminTokens, null, 2) + ';\n');
console.log('Tokens configurados. Os valores originais estão somente em private/chaves.txt.');
