# dxrkProxy

Distribuidor de proxies para o grupo. Cada amigo entra com o **próprio token** e um **nick**, escolhe o país e retira pacotes de **5, 10, 15… até 100**. Os proxies retirados saem do estoque e ficam marcados como **em uso por NICK**.

- **Site:** GitHub Pages (somente a interface).
- **Estoque, tokens e reservas:** planilha privada do Google, acessada por um Apps Script.

## Como funciona

1. O administrador cria tokens em **Administração → Tokens de acesso** e manda um para cada amigo.
2. No primeiro acesso, o amigo informa o nick e o token. O token fica preso àquele nick e àquele navegador. Outra pessoa não consegue usá-lo, e dois tokens não podem ter o mesmo nick.
3. Ele escolhe país, protocolo e quantidade. A lista mostra apenas o que há disponível.
4. Os proxies ficam reservados para ele e somem da lista dos outros. Em **Meu painel**, ele copia, baixa ou devolve.

O nick usado nas reservas vem sempre do token, nunca do que o navegador envia. Se a internet cair no meio de um pedido, repetir recupera o mesmo pacote.

**Sair** libera o token para entrar em outro navegador, sempre com o mesmo nick. Se a pessoa limpou o navegador ou trocou de aparelho sem sair, o administrador usa **Liberar novo login**.

## Cargos

| Cargo | Pode |
| --- | --- |
| Amigo | Retirar e devolver os próprios proxies |
| ADMIN | Tudo do amigo; importar proxies, ver o painel de cada pessoa, deixar proxies disponíveis, criar e cancelar tokens de amigos |
| Admin principal | Tudo do ADMIN; criar e cancelar outros ADMIN. Não é de uso único; guarde só para o dono |

Cancelar um token encerra o acesso na hora. Os proxies da pessoa continuam reservados até um ADMIN liberar.

## Adicionar proxies

Um por linha, no formato `ip:porta:país`. O país pode ser nome ou sigla. Sem prefixo, o proxy é HTTP:

```text
203.0.113.10:8080:Brasil
socks5://198.51.100.20:1080:US
socks4://192.0.2.30:1080:Portugal
```

Endereços repetidos (mesmo IP e porta) são ignorados. Uma linha inválida rejeita o lote inteiro. Limites: 2.000 linhas ou 200 KB por vez e 10.000 proxies no total.

## Testar proxies

A página **Testar proxies** (só para ADMIN) manda as online para o estoque, no país e protocolo certos, e descarta as offline. O teste roda no computador do administrador, porque um site não consegue abrir conexões por proxy.

1. Dê dois cliques em `checker/iniciar.bat` e deixe a janela aberta (precisa do Python 3).
2. No site, abra **Testar proxies**. Se o navegador pedir acesso a este computador, permita.
3. Cole a lista ou abra um TXT e clique em **Testar lista**. **Testar o estoque atual** confere o que já está disponível.

Uma proxy do estoque só é removida se falhar duas vezes e a internet do computador estiver funcionando. Proxies em uso não mudam. Linhas com usuário e senha são ignoradas. O programa atende só este computador e só aceita pedidos deste site; se o endereço do site mudar, ajuste `SITE_ORIGINS` em `checker/app.py`.

## Atualizar com uma lista testada

Em **Administração → Atualizar com lista testada**, envie o TXT do testador, com colunas separadas por tabulação:

```text
Proxy	Status	País
socks5://203.0.113.10:1080	Online	Brazil
http://198.51.100.20:8080	Offline	País não identificado
```

O site mostra uma prévia e só muda o estoque depois de **Aplicar mudanças**: adiciona os online que faltam, remove os offline do mesmo protocolo e corrige os países. Proxies em uso não são alterados. Para um proxy só, use **Editar** na lista do estoque.

## A planilha

- **Proxies:** a coluna `etiqueta` mostra `disponível` ou `em uso por NICK`.
- **Acessos:** a coluna `situacao` mostra `livre`, `usado por NICK` ou `cancelado`. Só os hashes dos tokens são gravados.

Prefira o painel do site para fazer mudanças. Não altere os cabeçalhos e não compartilhe a planilha.

## Instalar do zero

1. Crie uma planilha no Google Sheets e abra **Extensões → Apps Script**.
2. Crie os arquivos de script **Code** ([backend/Code.gs](backend/Code.gs)), **Core** ([core.js](core.js)) e **Token** ([backend/Token.gs](backend/Token.gs)).
3. Execute a função **setup** e autorize o acesso à planilha.
4. Em **Implantar → Nova implantação → App da Web**, use **Executar como: Eu** e **Quem pode acessar: Qualquer pessoa**.
5. Coloque a URL terminada em `/exec` no [config.js](config.js).

Ao mudar o código do Apps Script, use **Gerenciar implantações → Editar → Nova versão**, para manter a mesma URL.

Para gerar tokens próprios, apague `backend/token-config.cjs` e execute `node tools/setup_access.cjs`. Os originais ficam somente em `private/chaves.txt`. **Nunca publique a pasta `private/`.**

## Rodar no computador

`node server.cjs` abre uma versão local em http://127.0.0.1:4173, com dados em `private/`, separada da planilha.

## Testes

```text
npm test
npm run test:browser
```
