// Cole em um arquivo de script chamado Token no Apps Script.
// O token original não deve ser publicado.
var DEFAULT_ACCESS_TOKEN_HASH = "dfe6ef05fea7268834aa15e686c98d14f73ba38461577de2a73888625121f557";
// Administradores extras (somente hashes). Apague um item para revogar o acesso.
var DEFAULT_ADMIN_TOKENS = [
  {
    "name": "Admin 1",
    "hash": "ed19df26b415f00076470b8370e3b4089ec24ce64eacab82d4596ff5cea811ee"
  },
  {
    "name": "Admin 2",
    "hash": "45f75565f953d6b4aa5251d972b51f4f0245fde71c8c875d62c695abb5fb185a"
  },
  {
    "name": "Admin 3",
    "hash": "eb562064dabbe7f2ffa1948284c4bfb9af50b2d147f001cb21ba3a5d4e6a585d"
  }
];
