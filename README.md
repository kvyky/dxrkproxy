# dxrkProxy

Distribuidor de proxies por **nick, país e protocolo**, com pacotes de **5, 10, 15… até 100**, reservas exclusivas e autenticação por token. A interface pode ser publicada no **GitHub Pages**; o estoque fica no servidor local ou em uma planilha Google com Apps Script.

## Executar com os proxies reais

Na pasta do projeto:

```powershell
node server.cjs
```

Ou use `npm start`. Não é necessário instalar dependências para executar o servidor; ele usa os módulos nativos do Node.js. Acesse **http://127.0.0.1:4173** e informe o token enviado no chat. O token administrativo está em [private/chaves.txt](private/chaves.txt).

**Use este comando no lugar de `python -m http.server`.** O novo servidor valida o token, salva as reservas e serve somente os arquivos públicos da interface. O servidor local atende apenas neste computador. Para compartilhar pela internet, use o Apps Script e o Pages conforme abaixo.

Se a porta estiver ocupada, encerre o servidor anterior com `Ctrl+C`. Para escolher outra porta:

```powershell
$env:PORT = '4175'
node server.cjs
```

## Proxies importados

- **548 proxies únicos**, sem IP:porta duplicado.
- **268 HTTP**, **79 SOCKS4** e **201 SOCKS5** (lista em `private/importar-socks5.txt`, do mais rápido para o mais lento).
- Os números de países abaixo são da primeira importação (HTTP e SOCKS4). O país dos SOCKS5 é o informado na lista enviada.
- **53 países identificados** e **1 proxy no grupo Não identificado**.

Os TXT originais tinham somente protocolo, IP e porta. Os países foram classificados pela base pública [IPtoASN](https://iptoasn.com/), baixada na preparação. A contagem é exata para os arquivos enviados; o país é a classificação da faixa de IP e não comprova a localização física do servidor. Não foram feitos testes de conectividade nos proxies; o nome “online” vem dos arquivos recebidos.

O relatório completo está em [private/RESUMO.md](private/RESUMO.md) e [private/resumo-por-pais.csv](private/resumo-por-pais.csv). A pasta `private/por-pais/` contém um TXT por país. Os arquivos preparados para importar pelo painel são `private/importar-http.txt` e `private/importar-socks4.txt`.

O site mostra o saldo disponível de cada país e o detalhamento por protocolo. O filtro **Protocolo** atualiza as quantidades e os pacotes possíveis. Saldos menores que 5 continuam visíveis, mas não permitem retirada. O grupo Não identificado não é contado como país no cartão de estatísticas.

## Proteção por token

O token de acesso tem 256 bits de aleatoriedade, gerados com `crypto.randomBytes`. A configuração guarda seu **hash SHA-256** em `backend/token-config.cjs` e `backend/Token.gs`. O servidor verifica o token em cada consulta, histórico e retirada. O token de administrador é separado.

A validação ocorre no backend. Criptografar um segredo no JavaScript público exigiria disponibilizar ao navegador uma chave para descriptografá-lo. Por isso, os arquivos públicos guardam somente o hash, sem uma cópia reversível do token. O HTML, `app.js` e `config.js` não contêm o segredo.

Os tokens originais ficam em `private/chaves.txt` para o proprietário. **Não publique a pasta private/**: ela contém os tokens, proxies reais e reservas. O `.gitignore` já a exclui dos envios com Git; a exclusão não se aplica a uploads manuais.

O token digitado fica no `sessionStorage` da aba. O token de administrador fica apenas em memória até bloquear o painel ou recarregar a página. O login pessoal usa o **nick registrado + token atual do grupo**. Como o token é compartilhado, quem o possui pode entrar em um nick conhecido; o cadastro serve à organização do grupo, sem um segredo individual por usuário.

## Meu painel e cadastros TXT

Na primeira retirada bem-sucedida, o nick é cadastrado automaticamente. Depois, abra **Meu painel** ou acesse `http://127.0.0.1:4173/#pacotes`, informe o mesmo nick e o token atual do grupo. A tela mostra os proxies em uso, pacotes ativos e países, além de permitir copiar ou baixar os endereços.

O cadastro local fica em **`private/usuarios/<nick>--<identificador>.txt`**. Cada TXT contém o nick, o tipo de acesso, o hash do token, a data de cadastro, o último login e a última retirada. O token original não é gravado nesses arquivos. Variações de caixa e acento usam o mesmo cadastro. O nome do arquivo é normalizado para não permitir caminhos fora da pasta de usuários.

Nicks que já possuíam reservas antes desta atualização ganham o TXT no primeiro login ou na próxima retirada. O cadastro continua existindo mesmo depois de devolver todos os proxies. Um nick que nunca retirou nada recebe uma orientação para fazer a primeira retirada. Os TXT ficam privados e não são servidos por URL.

No Apps Script, o cadastro também é TXT: os arquivos ficam na pasta privada **dxrkProxy — usuários** no Google Drive do proprietário. O ID da pasta é salvo automaticamente na propriedade `USERS_FOLDER_ID`. Execute `setup` novamente para autorizar o acesso ao Drive antes de publicar esta atualização. A criação e leitura desses arquivos usam [DriveApp/Folder](https://developers.google.com/apps-script/reference/drive/folder).

### Tirar de “em uso”

No painel, clique em **Tirar de em uso** ao lado de um proxy ou em **Devolver pacote** para devolver todos os proxies ainda ativos daquele pacote. Confirme a ação: o responsável é limpo e o saldo do país/protocolo aumenta imediatamente. A partir daí, outra pessoa pode retirar o endereço.

A API exige o token e confere se o proxy está no nick informado e no pedido original. O lote inteiro é recusado se contiver um proxy de outro nick ou pedido. É possível devolver quantidades unitárias; novas retiradas continuam sendo de 5 em 5.

O histórico de devolução fica no próprio registro do proxy. Repetir uma devolução não libera uma reserva posterior de outro usuário. Um pedido de retirada que já teve proxies devolvidos não pode ser reaproveitado para consumir outro pacote. Se a resposta da devolução se perder, use **Confirmar devolução**, inclusive após recarregar a mesma aba, para recuperar o resultado.

Após atualizar o código local, pare a instância anterior com `Ctrl+C` no terminal e execute `node server.cjs` novamente para carregar as novas operações.

## Retiradas e histórico

1. Entre com seu token.
2. Preencha o nick, selecione protocolo, país e quantidade.
3. Clique em **Retirar meus proxies**.
4. Os endereços ficam **Em uso por NICK** e saem do estoque disponível.
5. Copie ou baixe os proxies como `protocolo://ip:porta`.

**Todos os protocolos** pode produzir um pacote misto. Selecione HTTP ou SOCKS4 para um pacote de um único tipo. O prefixo de cada endereço é preservado nas cópias e downloads.

O nick aceita de 2 a 32 caracteres: letras, números, espaços, ponto, hífen e sublinhado. A consulta ignora caixa e acentos: `João` e `joao` ficam juntos. Consulte e devolva os proxies em **Meu painel**. As devoluções são manuais e as reservas não expiram automaticamente.

Cada pedido recebe um ID salvo na sessão da aba antes do envio. Se a conexão cair, os campos ficam bloqueados e aparece **Recuperar meu pedido**. Repetir o pedido, inclusive após recarregar a mesma aba, recupera a reserva anterior sem consumir outro pacote. Se encerrar a sessão, consulte o histórico pelo nick antes de fazer outra retirada.

## Administradores

Há 3 tokens com cargo ADMIN em `private/chaves.txt`, além do token principal. Quem entra com um deles, na tela inicial ou em **Administração**, abre o site inteiro e continua logado naquele navegador até clicar em **Sair do admin**. Não use em computador compartilhado.

- **Pessoas:** lista todos os nicks e abre o painel de cada um.
- **Deixar disponível / Liberar todos:** tira proxies de "em uso" de qualquer nick. O histórico guarda qual admin liberou.
- **Revogar:** apague o item em `adminTokens`, no arquivo `backend/token-config.cjs`, e reinicie o servidor. No Apps Script, apague em `Token` e publique uma nova versão.

## Administração e importação

Abra **Administração** com o token administrativo de `private/chaves.txt`. O painel permite importar TXT/texto, buscar por IP, país, protocolo ou nick, filtrar por status e exportar o estoque em TXT ou CSV compatível com Excel.

Formatos aceitos:

```text
203.0.113.10:8080:Brasil
http://198.51.100.20:3128:US
socks4://192.0.2.30:1080:Portugal
```

Esses exemplos usam IPs de documentação. Endereços sem prefixo são HTTP. São aceitos IPv4, portas entre 1 e 65535, nomes de país ou siglas conhecidas, e protocolos `http`, `https`, `socks4` e `socks5`. Linhas vazias e comentários iniciados com `#` são ignorados.

O painel exige país informado. Para os TXT enviados, ele já foi preenchido. Para preparar outras listas sem país, pare o servidor e execute:

```powershell
python tools/prepare_inventory.py --http 'C:\caminho\HTTP.txt' --socks4 'C:\caminho\socks4.txt'
```

O script preserva reservas existentes e adiciona somente endereços novos. Seu relatório descreve os dois arquivos de entrada. A base de países fica em cache em `private/`.

Limites: **2.000 linhas e 200 KB por importação**, **10.000 proxies no estoque**. Uma linha inválida rejeita todo o lote. Duplicados são ignorados pelo **IP:porta**, incluindo os já reservados. Trocar país ou protocolo não cria uma nova entrada para o mesmo endereço.

## GitHub Pages com estoque compartilhado

O [Pages serve arquivos estáticos](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) e não executa o servidor Node. Para compartilhar reservas entre os amigos, hospede a interface no Pages e o backend no Google Apps Script.

### Configurar Google Sheets e Apps Script

1. Crie uma planilha no [Google Sheets](https://sheets.google.com) e mantenha o acesso direto privado.
2. Copie o ID da URL, entre `/d/` e `/edit`.
3. Abra **Extensões → Apps Script**.
4. Cole [backend/Code.gs](backend/Code.gs) no arquivo de script **Código**.
5. Crie um arquivo de script **Core** e cole todo o conteúdo de [core.js](core.js).
6. Crie um arquivo de script **Token** e cole [backend/Token.gs](backend/Token.gs), que contém somente o hash do token.
7. Abra **Configurações do projeto → Propriedades do script** e configure:

| Propriedade | Valor |
| --- | --- |
| `SPREADSHEET_ID` | ID da planilha |
| `ADMIN_KEY` | Token administrativo de `private/chaves.txt` |
| `ACCESS_TOKEN_HASH` | Opcional: outro hash SHA-256 para substituir o arquivo Token |

O token administrativo deve ter pelo menos 16 caracteres e ser diferente do token do grupo. A antiga propriedade `ACCESS_KEY` é aceita para compatibilidade quando nenhum hash foi configurado.

8. Salve o projeto, ative o runtime **V8** se necessário e execute **setup** pelo editor. Autorize o acesso à planilha e ao Google Drive. A função cria a aba Proxies sem apagar os dados, acrescenta as colunas de protocolo e devolução em planilhas anteriores e cria a pasta privada dos cadastros TXT.
9. Use **Implantar → Nova implantação → Aplicativo da Web**, com **Executar como: Eu** e **Quem pode acessar: Qualquer pessoa**. A API valida o token em cada operação. Se a conta corporativa não permitir esse acesso, use uma conta que permita.
10. Copie a URL publicada, terminada em **/exec**.

Referências: [aplicativos da Web](https://developers.google.com/apps-script/guides/web) e [propriedades do script](https://developers.google.com/apps-script/guides/properties).

### Conectar e importar

Edite somente a URL pública em [config.js](config.js):

```js
window.DXRK_PROXY_CONFIG = {
  apiUrl: 'https://script.google.com/macros/s/SEU_ID_DA_IMPLANTACAO/exec',
  groupName: 'dxrkProxy'
};
```

No site publicado, entre com o mesmo token, abra **Administração**, informe o token administrativo e importe `private/importar-http.txt` e `private/importar-socks4.txt`. O estoque local e a planilha são bancos independentes, sem sincronização automática.

O frontend envia JSON por POST com `Content-Type: text/plain` e acompanha os redirecionamentos do [Content Service](https://developers.google.com/apps-script/guides/content). Não use `no-cors`, pois ele impede a leitura da confirmação da reserva.

### Publicar o Pages

1. Envie os arquivos para um repositório no GitHub, **excluindo private/**.
2. Abra **Settings → Pages → Build and deployment → Deploy from a branch**.
3. Selecione **main** e **/(root)** e salve.
4. Aguarde o endereço `https://SEU_USUARIO.github.io/NOME_DO_REPOSITORIO/`.

Os caminhos relativos e o `.nojekyll` já estão preparados. Não há build de frontend. Veja o [guia do GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site).

## Persistência e exclusividade

**Servidor local:** cada operação abre um bloqueio exclusivo, lê e valida o estoque e grava um arquivo temporário com `fsync` seguido de renomeação. O bloqueio é removido ao final. Requisições simultâneas não recebem os mesmos endereços.

**Apps Script:** cada operação usa `LockService.getScriptLock()`, confere novamente o saldo e grava a tabela em uma chamada `setValues`, com `SpreadsheetApp.flush()` antes de liberar o bloqueio, conforme a [documentação do Lock Service](https://developers.google.com/apps-script/reference/lock/lock).

O ID do pedido fica nas linhas dos proxies. Um saldo insuficiente não produz retirada parcial. A interface atualiza o estoque após retirar, ao clicar em Atualizar e a cada 30 segundos nas outras telas. O backend sempre confere o saldo dentro do bloqueio.

Use o painel para importar e evite editar JSON/planilha durante o uso. Use um único projeto Apps Script por planilha; o bloqueio não cobre outros projetos ou edições manuais. Se uma interrupção forçada deixar `private/inventory.lock` no disco, encerre todos os servidores antes de remover somente esse arquivo e reiniciar.

Cabeçalhos da planilha:

```text
ip | porta | pais | status | nick | retirado_em | pedido_id | pedido_quantidade | protocolo | pais_codigo | pedido_protocolo | historico_devolucoes
```

O Apps Script tem [cotas próprias](https://developers.google.com/apps-script/guides/services/quotas). Ao alterar Code, Core ou Token, publique uma nova versão em **Implantar → Gerenciar implantações → Editar → Nova versão**.

## Demonstração e testes

Abrir `index.html` sem backend permite explorar a demonstração, com proxies fictícios e chave administrativa **demo-admin**. Para entrar no painel da demonstração, use o token **demo-token** e um nick com retirada, como marina, felipe ou lucas. A demonstração não distribui os 347 proxies reais.

```powershell
npm install
npm test
npm run test:browser
```

Os testes cobrem regras, protocolos, deduplicação, saldo, histórico, hashes, autenticação, cadastros TXT, arquivos privados, requisições HTTP simultâneas, devoluções, recuperação de respostas perdidas e Apps Script simulado. Os testes de navegador usam Chrome instalado, em desktop e celular, com estoques descartáveis; não consomem o estoque real nem acessam sua conta Google.

## Arquivos principais

| Arquivo | Função |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | Interface responsiva |
| `core.js` | Regras compartilhadas pelo servidor, demonstração e Apps Script |
| `config.js` | URL pública do Apps Script na versão do Pages |
| `server.cjs` | Servidor local com autenticação |
| `backend/token-config.cjs` | Hashes do servidor local |
| `backend/Code.gs`, `backend/Token.gs` | API e hash para o Apps Script |
| `private/inventory.json` | Estoque real e reservas |
| `private/chaves.txt` | Tokens originais, para o proprietário |
| `private/usuarios/*.txt` | Um cadastro privado por nick |
| `private/RESUMO.md`, `private/resumo-por-pais.csv` | Contagem por país e protocolo |
| `tools/prepare_inventory.py` | Classificação dos TXT pela base IPtoASN |
| `tests/` | Testes de regras, backend, servidor e navegador |
