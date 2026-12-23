/* Compartilhado pelo navegador e pelo Google Apps Script (arquivo Core). */
var ProxyPoolCore = (function () {
  'use strict';

  var MAX_INVENTORY = 10000;
  var MAX_IMPORT = 2000;
  var MAX_BATCH = 100;
  var COUNTRIES = {
    BR: 'Brasil', US: 'Estados Unidos', PT: 'Portugal', DE: 'Alemanha',
    AR: 'Argentina', CA: 'Canadá', CL: 'Chile', ES: 'Espanha', FR: 'França',
    GB: 'Reino Unido', IT: 'Itália', JP: 'Japão', NL: 'Países Baixos',
    AU: 'Austrália', MX: 'México', IN: 'Índia', RU: 'Rússia', KR: 'Coreia do Sul',
    ID: 'Indonésia', PH: 'Filipinas', TH: 'Tailândia', BD: 'Bangladesh', PA: 'Panamá',
    SY: 'Síria', VN: 'Vietnã', CN: 'China', CO: 'Colômbia', KH: 'Camboja', PE: 'Peru',
    KE: 'Quênia', TR: 'Turquia', UA: 'Ucrânia', VE: 'Venezuela', HK: 'Hong Kong',
    RS: 'Sérvia', ZA: 'África do Sul', AL: 'Albânia', CM: 'Camarões', EC: 'Equador',
    GE: 'Geórgia', GT: 'Guatemala', HN: 'Honduras', NG: 'Nigéria', PK: 'Paquistão',
    PL: 'Polônia', DO: 'República Dominicana', AF: 'Afeganistão', AM: 'Armênia',
    BW: 'Botsuana', IQ: 'Iraque', IR: 'Irã', LT: 'Lituânia', LY: 'Líbia', MY: 'Malásia',
    MD: 'Moldávia', MN: 'Mongólia', RO: 'Romênia', WS: 'Samoa', TW: 'Taiwan',
    CZ: 'Tchéquia', PS: 'Territórios palestinos', AT: 'Áustria', AZ: 'Azerbaijão', BA: 'Bósnia e Herzegovina',
    BG: 'Bulgária', KM: 'Comores', KG: 'Quirguistão', LV: 'Letônia', ME: 'Montenegro', NE: 'Níger',
    SG: 'Singapura', SE: 'Suécia', CH: 'Suíça', HU: 'Hungria', CY: 'Chipre', MT: 'Malta',
    QA: 'Catar', SA: 'Arábia Saudita', UY: 'Uruguai', UG: 'Uganda', NP: 'Nepal', SB: 'Ilhas Salomão', ZZ: 'Não identificado'
  };

  // Nomes em inglês usados pelas listas de testadores de proxy.
  var ENGLISH = {
    'albania': 'AL', 'afghanistan': 'AF', 'argentina': 'AR', 'armenia': 'AM', 'australia': 'AU', 'austria': 'AT', 'azerbaijan': 'AZ', 'bangladesh': 'BD',
    'bosnia and herzegovina': 'BA', 'botswana': 'BW', 'brazil': 'BR', 'bulgaria': 'BG', 'cambodia': 'KH', 'cameroon': 'CM', 'canada': 'CA', 'chile': 'CL',
    'china': 'CN', 'colombia': 'CO', 'comoros': 'KM', 'cyprus': 'CY', 'czechia': 'CZ', 'czech republic': 'CZ', 'dominican republic': 'DO', 'ecuador':
    'EC', 'france': 'FR', 'georgia': 'GE', 'germany': 'DE', 'guatemala': 'GT', 'honduras': 'HN', 'hong kong': 'HK', 'hungary': 'HU', 'india': 'IN',
    'indonesia': 'ID', 'iran': 'IR', 'iraq': 'IQ', 'italy': 'IT', 'japan': 'JP', 'kenya': 'KE', 'kyrgyzstan': 'KG', 'latvia': 'LV', 'libya': 'LY',
    'lithuania': 'LT', 'malaysia': 'MY', 'malta': 'MT', 'mexico': 'MX', 'moldova': 'MD', 'mongolia': 'MN', 'montenegro': 'ME', 'nepal': 'NP',
    'netherlands': 'NL', 'niger': 'NE', 'nigeria': 'NG', 'pakistan': 'PK', 'palestine': 'PS', 'panama': 'PA', 'peru': 'PE', 'philippines': 'PH', 'poland':
    'PL', 'portugal': 'PT', 'qatar': 'QA', 'romania': 'RO', 'russian federation': 'RU', 'russia': 'RU', 'samoa': 'WS', 'saudi arabia': 'SA', 'serbia':
    'RS', 'singapore': 'SG', 'solomon islands': 'SB', 'south africa': 'ZA', 'south korea': 'KR', 'spain': 'ES', 'sweden': 'SE', 'switzerland': 'CH',
    'syrian arab republic': 'SY', 'syria': 'SY', 'taiwan': 'TW', 'thailand': 'TH', 'turkey': 'TR', 'uganda': 'UG', 'ukraine': 'UA', 'united kingdom':
    'GB', 'united states': 'US', 'uruguay': 'UY', 'venezuela': 'VE', 'vietnam': 'VN', 'pais nao identificado': 'ZZ'
  };

  function fail(code, message) {
    var error = new Error(message);
    error.code = code;
    throw error;
  }

  function normalize(value) {
    return String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
  }

  function country(value) {
    var clean = String(value || '').trim().replace(/\s+/g, ' ');
    var aliases = { eua: 'Estados Unidos', usa: 'Estados Unidos', uk: 'Reino Unido', holanda: 'Países Baixos' };
    if (COUNTRIES[clean.toUpperCase()]) return COUNTRIES[clean.toUpperCase()];
    if (aliases[normalize(clean)]) return aliases[normalize(clean)];
    if (ENGLISH[normalize(clean)]) return COUNTRIES[ENGLISH[normalize(clean)]];
    var known = Object.keys(COUNTRIES).map(function (key) { return COUNTRIES[key]; });
    for (var i = 0; i < known.length; i++) {
      if (normalize(known[i]) === normalize(clean)) return known[i];
    }
    if (!/^[\p{L}][\p{L} .,()'-]{1,59}$/u.test(clean)) fail('VALIDATION', 'Informe um país válido, por nome ou sigla (ex.: Brasil ou BR).');
    return clean;
  }

  function nickname(value) {
    var nick = String(value || '').trim().replace(/\s+/g, ' ');
    if (!/^[\p{L}\p{N}_. -]{2,32}$/u.test(nick)) fail('VALIDATION', 'O nick deve ter de 2 a 32 caracteres: letras, números, espaços, ponto, hífen ou _.');
    return nick;
  }

  function endpoint(ip, port) {
    var parts = String(ip).trim().split('.');
    if (parts.length !== 4 || parts.some(function (part) { return !/^\d{1,3}$/.test(part) || Number(part) > 255; })) {
      fail('VALIDATION', 'IP inválido. Use um endereço IPv4, como 203.0.113.10.');
    }
    if (!/^\d{1,5}$/.test(String(port).trim()) || Number(port) < 1 || Number(port) > 65535) fail('VALIDATION', 'A porta deve estar entre 1 e 65535.');
    return { ip: parts.map(Number).join('.'), port: Number(port) };
  }

  function protocol(value, allowAll) {
    var selected = String(value || (allowAll ? 'all' : 'http')).toLowerCase();
    if (!['http', 'https', 'socks4', 'socks5'].includes(selected) && !(allowAll && selected === 'all')) fail('VALIDATION', 'Selecione um protocolo válido: HTTP, HTTPS, SOCKS4 ou SOCKS5.');
    return selected;
  }

  function parseImport(text) {
    if (typeof text !== 'string' || text.length > 200000) fail('VALIDATION', 'Envie um texto de até 200 KB.');
    var lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(function (line, index) { return { text: line.trim(), number: index + 1 }; }).filter(function (line) { return line.text && line.text[0] !== '#'; });
    if (!lines.length) fail('VALIDATION', 'Cole pelo menos um proxy no formato ip:porta:país.');
    if (lines.length > MAX_IMPORT) fail('VALIDATION', 'Importe no máximo ' + MAX_IMPORT + ' linhas por vez.');
    return lines.map(function (line) {
      try {
        var scheme = line.text.match(/^([a-zA-Z0-9]+):\/\//);
        var selectedProtocol = protocol(scheme ? scheme[1] : 'http');
        var parts = (scheme ? line.text.slice(scheme[0].length) : line.text).split(':');
        if (parts.length !== 3) fail('VALIDATION', 'Use o formato ip:porta:país.');
        var address = endpoint(parts[0], parts[1]);
        return { ip: address.ip, port: address.port, country: country(parts[2]), protocol: selectedProtocol, status: 'disponivel', nick: '', assignedAt: '', requestId: '', requestQuantity: 0 };
      } catch (error) {
        fail('VALIDATION', 'Linha ' + line.number + ': ' + error.message);
      }
    });
  }

  function key(proxy) { return proxy.ip + ':' + proxy.port; }

  function validateInventory(proxies) {
    if (proxies.length > MAX_INVENTORY) fail('INVENTORY', 'O limite é de ' + MAX_INVENTORY + ' proxies.');
    var seen = Object.create(null);
    proxies.forEach(function (proxy) {
      var address = endpoint(proxy.ip, proxy.port);
      if (address.ip !== proxy.ip || address.port !== proxy.port) fail('INVENTORY', 'Há um endereço fora do padrão na planilha. Use a importação do painel.');
      if (seen[key(proxy)]) fail('INVENTORY', 'Há IP:porta duplicado na planilha. Corrija o estoque antes de retirar proxies.');
      seen[key(proxy)] = true;
      if (country(proxy.country) !== proxy.country) fail('INVENTORY', 'Há um país fora do padrão na planilha. Use a importação do painel.');
      protocol(proxy.protocol);
      if (proxy.requestProtocol) protocol(proxy.requestProtocol, true);
      if (proxy.status !== 'disponivel' && proxy.status !== 'em_uso') fail('INVENTORY', 'Há um status inválido na planilha.');
      if (proxy.status === 'em_uso' && (!proxy.nick || !proxy.requestId || !proxy.assignedAt || !Number.isInteger(proxy.requestQuantity) || proxy.requestQuantity < 5 || proxy.requestQuantity > MAX_BATCH || proxy.requestQuantity % 5)) fail('INVENTORY', 'Há uma reserva incompleta na planilha.');
      if (proxy.status === 'disponivel' && (proxy.nick || proxy.requestId || proxy.assignedAt || proxy.requestQuantity || proxy.requestProtocol)) fail('INVENTORY', 'Há um proxy disponível com dados de uma reserva anterior.');
      if (proxy.releases !== undefined && (!Array.isArray(proxy.releases) || proxy.releases.some(function (entry) { return !entry || !/^[a-zA-Z0-9_-]{16,80}$/.test(entry.requestId) || !entry.nick || !entry.releasedAt; }))) fail('INVENTORY', 'Há um histórico de devolução inválido no estoque.');
    });
  }

  function importProxies(proxies, text) {
    validateInventory(proxies);
    var incoming = parseImport(text);
    var seen = Object.create(null);
    proxies.forEach(function (proxy) { seen[key(proxy)] = true; });
    var added = [];
    incoming.forEach(function (proxy) {
      if (!seen[key(proxy)]) { seen[key(proxy)] = true; added.push(proxy); }
    });
    if (proxies.length + added.length > MAX_INVENTORY) fail('VALIDATION', 'O estoque pode ter no máximo ' + MAX_INVENTORY + ' proxies.');
    return { proxies: proxies.concat(added), added: added.length, duplicates: incoming.length - added.length };
  }

  function allocate(proxies, input, now) {
    validateInventory(proxies);
    var nick = nickname(input.nick);
    var selectedCountry = country(input.country);
    var selectedProtocol = protocol(input.protocol, true);
    var quantity = input.quantity;
    var requestId = String(input.requestId || '');
    if (!Number.isInteger(quantity) || quantity < 5 || quantity > MAX_BATCH || quantity % 5 !== 0) fail('VALIDATION', 'Escolha um pacote de 5 em 5, entre 5 e ' + MAX_BATCH + ' proxies.');
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) fail('VALIDATION', 'O identificador do pedido é inválido.');
    if (proxies.some(function (proxy) { return (proxy.releases || []).some(function (entry) { return entry.requestId === requestId; }); })) fail('RELEASED', 'Este pedido já teve proxies devolvidos. Consulte seu painel e faça um novo pedido se precisar de outro pacote.');
    var existing = proxies.filter(function (proxy) { return proxy.requestId === requestId; });
    if (existing.length) {
      if (existing.length !== quantity || existing.some(function (proxy) { return normalize(proxy.nick) !== normalize(nick) || normalize(proxy.country) !== normalize(selectedCountry) || proxy.requestQuantity !== quantity || (proxy.requestProtocol || 'all') !== selectedProtocol; })) fail('CONFLICT', 'Este identificador já pertence a outro pedido.');
      return { proxies: proxies, allocation: existing, repeated: true };
    }
    var available = proxies.filter(function (proxy) { return proxy.status === 'disponivel' && normalize(proxy.country) === normalize(selectedCountry) && (selectedProtocol === 'all' || protocol(proxy.protocol) === selectedProtocol); });
    if (available.length < quantity) fail('INSUFFICIENT', 'Restam ' + available.length + ' proxies de ' + selectedCountry + '. Atualize o estoque e escolha outro pacote.');
    var selected = Object.create(null);
    available.slice(0, quantity).forEach(function (proxy) { selected[key(proxy)] = true; });
    var updated = proxies.map(function (proxy) {
      if (!selected[key(proxy)]) return proxy;
      return Object.assign({}, proxy, { status: 'em_uso', nick: nick, assignedAt: now, requestId: requestId, requestQuantity: quantity, requestProtocol: selectedProtocol });
    });
    return { proxies: updated, allocation: updated.filter(function (proxy) { return proxy.requestId === requestId; }), repeated: false };
  }

  function summary(proxies) {
    var countries = Object.create(null);
    var protocols = {};
    proxies.forEach(function (proxy) {
      var normalizedCountry = normalize(proxy.country);
      if (!countries[normalizedCountry]) countries[normalizedCountry] = { name: proxy.country, available: 0, inUse: 0, protocols: {} };
      var bucket = proxy.status === 'disponivel' ? 'available' : 'inUse';
      var selectedProtocol = protocol(proxy.protocol);
      countries[normalizedCountry][bucket]++;
      if (!countries[normalizedCountry].protocols[selectedProtocol]) countries[normalizedCountry].protocols[selectedProtocol] = { available: 0, inUse: 0 };
      if (!protocols[selectedProtocol]) protocols[selectedProtocol] = { available: 0, inUse: 0 };
      countries[normalizedCountry].protocols[selectedProtocol][bucket]++;
      protocols[selectedProtocol][bucket]++;
    });
    var available = proxies.filter(function (proxy) { return proxy.status === 'disponivel'; }).length;
    return { total: proxies.length, available: available, inUse: proxies.length - available, protocols: protocols, countries: Object.keys(countries).map(function (key) { return countries[key]; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'pt-BR'); }) };
  }

  function release(proxies, input, now) {
    validateInventory(proxies);
    var nick = nickname(input.nick);
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 1000) fail('VALIDATION', 'Selecione de 1 a 1000 proxies para devolver.');
    var selected = Object.create(null);
    var alreadyReleased = 0;
    input.items.forEach(function (item) {
      if (!item || typeof item !== 'object' || !/^[a-zA-Z0-9_-]{16,80}$/.test(String(item.requestId || ''))) fail('VALIDATION', 'Informe o identificador da reserva ao devolver.');
      var address = endpoint(item.ip, item.port);
      var addressKey = key(address);
      if (selected[addressKey]) fail('VALIDATION', 'A seleção contém o mesmo proxy mais de uma vez.');
      var proxy = proxies.filter(function (candidate) { return key(candidate) === addressKey; })[0];
      if (!proxy) fail('NOT_FOUND', 'Um dos proxies selecionados não existe no estoque.');
      var previousRelease = (proxy.releases || []).some(function (entry) { return entry.requestId === item.requestId && normalize(entry.nick) === normalize(nick); });
      if (previousRelease) { alreadyReleased++; selected[addressKey] = 'already'; return; }
      if (proxy.status !== 'em_uso' || proxy.requestId !== item.requestId || normalize(proxy.nick) !== normalize(nick)) fail('FORBIDDEN', 'Você só pode devolver proxies que estão em uso no seu próprio nick.');
      selected[addressKey] = 'release';
    });
    var released = 0;
    var updated = proxies.map(function (proxy) {
      if (selected[key(proxy)] !== 'release') return proxy;
      released++;
      return Object.assign({}, proxy, {
        status: 'disponivel', nick: '', assignedAt: '', requestId: '', requestQuantity: 0, requestProtocol: '',
        releases: (proxy.releases || []).slice(-99).concat([{ requestId: proxy.requestId, nick: proxy.nick, releasedAt: now }])
      });
    });
    return { proxies: updated, released: released, alreadyReleased: alreadyReleased };
  }

  // Liberação feita pelo administrador: vale para qualquer nick. O requestId garante que
  // uma tela desatualizada nunca derrube a reserva de quem pegou o proxy depois.
  function adminRelease(proxies, input, now, adminName) {
    validateInventory(proxies);
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 1000) fail('VALIDATION', 'Selecione de 1 a 1000 proxies para liberar.');
    var selected = Object.create(null);
    input.items.forEach(function (item) {
      if (!item || typeof item !== 'object' || !/^[a-zA-Z0-9_-]{16,80}$/.test(String(item.requestId || ''))) fail('VALIDATION', 'Informe o identificador da reserva ao liberar.');
      var addressKey = key(endpoint(item.ip, item.port));
      if (selected[addressKey]) fail('VALIDATION', 'A seleção contém o mesmo proxy mais de uma vez.');
      selected[addressKey] = item.requestId;
    });
    var released = 0;
    var updated = proxies.map(function (proxy) {
      if (proxy.status !== 'em_uso' || selected[key(proxy)] !== proxy.requestId) return proxy;
      released++;
      return Object.assign({}, proxy, {
        status: 'disponivel', nick: '', assignedAt: '', requestId: '', requestQuantity: 0, requestProtocol: '',
        releases: (proxy.releases || []).slice(-99).concat([{ requestId: proxy.requestId, nick: proxy.nick, releasedAt: now, releasedBy: adminName }])
      });
    });
    return { proxies: updated, released: released, skipped: input.items.length - released };
  }

  // Lista de testador: protocolo://ip:porta, Online/Offline e país, separados por tabulação.
  // Adiciona os online, remove os offline do mesmo protocolo e corrige países. Nunca mexe em proxy em uso.
  function syncList(proxies, text) {
    validateInventory(proxies);
    if (typeof text !== 'string' || text.length > 200000) fail('VALIDATION', 'Envie uma lista de até 200 KB.');
    var online = Object.create(null), offline = Object.create(null), order = [];
    text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach(function (line, index) {
      if (!line.trim()) return;
      var cells = line.split('\t').map(function (cell) { return cell.trim(); });
      if (index === 0 && !/\d/.test(cells[0])) return; // cabeçalho
      try {
        var match = cells[0].match(/^([a-zA-Z0-9]+):\/\/([\d.]+):(\d+)$/);
        var status = normalize(cells[1]);
        if (!match || (status !== 'online' && status !== 'offline')) fail('VALIDATION', 'use protocolo://ip:porta, Online ou Offline e o país, separados por tabulação.');
        var address = endpoint(match[2], match[3]);
        var type = protocol(match[1]);
        var id = type + '://' + key(address);
        if (status === 'offline') { offline[id] = true; return; }
        if (!online[id]) order.push(id);
        online[id] = { ip: address.ip, port: address.port, protocol: type, country: country(cells[2] || 'ZZ') };
      } catch (error) { fail('VALIDATION', 'Linha ' + (index + 1) + ': ' + error.message); }
    });
    if (!order.length && !Object.keys(offline).length) fail('VALIDATION', 'A lista está vazia.');
    var result = { added: 0, removed: 0, fixed: 0, busy: 0, known: 0 }, seen = Object.create(null), updated = [];
    proxies.forEach(function (proxy) {
      var id = protocol(proxy.protocol) + '://' + key(proxy), tested = online[id];
      var remove = !tested && offline[id], fix = tested && tested.country !== COUNTRIES.ZZ && tested.country !== proxy.country;
      seen[key(proxy)] = true;
      if ((remove || fix) && proxy.status === 'em_uso') { result.busy++; updated.push(proxy); return; }
      if (remove) { result.removed++; return; }
      if (fix) { result.fixed++; updated.push(Object.assign({}, proxy, { country: tested.country, countryCode: '' })); return; }
      updated.push(proxy);
    });
    order.forEach(function (id) {
      var proxy = online[id];
      if (seen[key(proxy)]) { result.known++; return; }
      seen[key(proxy)] = true;
      result.added++;
      updated.push(Object.assign(proxy, { status: 'disponivel', nick: '', assignedAt: '', requestId: '', requestQuantity: 0 }));
    });
    if (updated.length > MAX_INVENTORY) fail('VALIDATION', 'O estoque pode ter no máximo ' + MAX_INVENTORY + ' proxies.');
    result.proxies = updated;
    return result;
  }

  // Remove um proxy ou corrige o país dele. Se estiver em uso, precisa ser liberado antes.
  function editProxy(proxies, input) {
    validateInventory(proxies);
    var id = key(endpoint(input.ip, input.port));
    var target = proxies.filter(function (proxy) { return key(proxy) === id; })[0];
    if (!target) fail('NOT_FOUND', 'Esse proxy não está mais no estoque.');
    if (target.status === 'em_uso') fail('CONFLICT', 'Esse proxy está em uso por ' + target.nick + '. Deixe disponível antes de alterar.');
    if (input.operation === 'remove') return proxies.filter(function (proxy) { return proxy !== target; });
    if (input.operation !== 'country') fail('VALIDATION', 'Operação de proxy inválida.');
    var selected = country(input.country);
    return proxies.map(function (proxy) { return proxy === target ? Object.assign({}, proxy, { country: selected, countryCode: '' }) : proxy; });
  }

  // Todas as pessoas conhecidas: cadastros, reservas atuais e devoluções antigas.
  function people(proxies, users) {
    var found = Object.create(null);
    function person(nick) {
      var id = normalize(nick);
      if (!found[id]) found[id] = { nick: nick, inUse: 0, returned: 0, createdAt: '', lastLoginAt: '', lastWithdrawalAt: '' };
      return found[id];
    }
    (users || []).forEach(function (user) {
      var entry = person(user.nick);
      ['createdAt', 'lastLoginAt', 'lastWithdrawalAt'].forEach(function (field) { entry[field] = user[field] || ''; });
    });
    proxies.forEach(function (proxy) {
      if (proxy.status === 'em_uso') {
        var entry = person(proxy.nick);
        entry.inUse++;
        if (proxy.assignedAt > entry.lastWithdrawalAt) entry.lastWithdrawalAt = proxy.assignedAt;
      }
      (proxy.releases || []).forEach(function (item) { person(item.nick).returned++; });
    });
    return Object.keys(found).map(function (id) { return found[id]; }).sort(function (a, b) { return b.inUse - a.inUse || a.nick.localeCompare(b.nick, 'pt-BR'); });
  }

  function history(proxies, nick) {
    if (!String(nick || '').trim()) return [];
    var normalizedNick = normalize(nickname(nick));
    var groups = Object.create(null);
    proxies.filter(function (proxy) { return proxy.status === 'em_uso' && normalize(proxy.nick) === normalizedNick; }).forEach(function (proxy) {
      if (!groups[proxy.requestId]) groups[proxy.requestId] = { requestId: proxy.requestId, nick: proxy.nick, country: proxy.country, assignedAt: proxy.assignedAt, proxies: [] };
      groups[proxy.requestId].proxies.push(proxy);
    });
    return Object.keys(groups).map(function (id) { return groups[id]; }).sort(function (a, b) { return b.assignedAt.localeCompare(a.assignedAt); });
  }

  /* ---------- Acessos: cada token pertence a uma única pessoa ---------- */
  var OWNER = 'Admin principal';
  var ACTIONS = ['activate', 'logout', 'state', 'allocate', 'release', 'inventory', 'import', 'admin-release', 'tokens-create', 'token-update', 'sync', 'proxy-edit'];
  var ADMIN_ACTIONS = ['inventory', 'import', 'admin-release', 'tokens-create', 'token-update', 'sync', 'proxy-edit'];

  function newAccess(id, hint, role, tokenHash, now) {
    return { id: id, hint: hint, role: role, tokenHash: tokenHash, sessionHash: '', nick: '', createdAt: now, usedAt: '', lastWithdrawalAt: '', revoked: false };
  }

  function seedAdmins(admins, now) {
    return (admins || []).map(function (admin, index) { return newAccess('admin-' + (index + 1), admin.name, 'ADMIN', admin.hash, now); });
  }

  function accessLabel(entry) {
    if (entry.revoked) return 'cancelado' + (entry.nick ? ' (era de ' + entry.nick + ')' : '');
    if (entry.sessionHash) return 'usado por ' + entry.nick;
    return entry.nick ? 'aguardando novo login de ' + entry.nick : 'livre';
  }

  function proxyLabel(proxy) { return proxy.status === 'em_uso' ? 'em uso por ' + proxy.nick : 'disponível'; }

  function publicAccess(entry) {
    return { id: entry.id, hint: entry.hint, role: entry.role, nick: entry.nick, usedAt: entry.usedAt, createdAt: entry.createdAt, label: accessLabel(entry), status: entry.revoked ? 'cancelado' : entry.sessionHash ? 'usado' : entry.nick ? 'aguardando' : 'livre' };
  }

  function sessionOf(entry) { return { role: entry.role, nick: entry.nick, owner: Boolean(entry.owner), since: entry.usedAt || '' }; }
  var owner = { role: 'ADMIN', nick: OWNER, owner: true };

  function secret(value) { return typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : fail('AUTH', 'Entre com seu token para continuar.'); }

  function activate(access, input, env) {
    var tokenHash = env.hash(secret(input.token));
    if (tokenHash === env.ownerHash) return owner;
    var entry = access.filter(function (item) { return item.tokenHash === tokenHash; })[0];
    if (!entry || entry.revoked) fail('AUTH', 'Token inválido ou cancelado. Peça outro ao administrador.');
    if (!/^[A-Za-z0-9_-]{32,100}$/.test(String(input.sessionKey || ''))) fail('VALIDATION', 'Atualize a página e tente entrar novamente.');
    var nick = nickname(input.nick);
    var sessionHash = env.hash(input.sessionKey);
    if (entry.sessionHash) {
      // Mesma tentativa repetida depois de uma resposta perdida: confirma sem gastar nada.
      if (entry.sessionHash === sessionHash && normalize(entry.nick) === normalize(nick)) return entry;
      fail('TOKEN_USED', 'Este token já foi usado. Cada token vale para uma pessoa, em um navegador. Se ele é seu, peça ao administrador para liberar um novo login.');
    }
    if (entry.nick && normalize(entry.nick) !== normalize(nick)) fail('TOKEN_USED', 'Este token já pertence a outro nick. Use o mesmo nick do primeiro acesso.');
    var taken = normalize(nick) === normalize(OWNER) || access.some(function (item) { return item !== entry && normalize(item.nick) === normalize(nick); });
    if (taken) fail('NICK_TAKEN', 'Esse nick já é de outra pessoa. Escolha outro; seu token continua livre.');
    entry.nick = entry.nick || nick;
    entry.sessionHash = sessionHash;
    entry.usedAt = env.now;
    return entry;
  }

  /* Regras de todas as operações, iguais no servidor local e no Apps Script.
     db = { proxies, access }; env = { hash, random, now, ownerHash }. O nick vem sempre do token, nunca do pedido. */
  function operate(db, input, env) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || ACTIONS.indexOf(input.action) < 0) fail('VALIDATION', 'Operação inválida.');
    var proxies = db.proxies, access = db.access, me;
    var out = { proxies: proxies, access: access, proxiesChanged: false, accessChanged: false, data: null };
    function reply(data) { data.session = sessionOf(me); data.summary = summary(out.proxies); out.data = data; return out; }
    function save(updated) { out.proxies = updated; out.proxiesChanged = true; }

    if (input.action === 'activate') {
      me = activate(access, input, env);
      out.accessChanged = !me.owner;
      return reply({ history: history(proxies, me.nick) });
    }
    var keyHash = env.hash(secret(input.accessKey));
    me = keyHash === env.ownerHash ? owner : access.filter(function (item) { return item.sessionHash && item.sessionHash === keyHash && !item.revoked; })[0];
    if (!me) fail('AUTH', 'Seu acesso foi encerrado. Entre novamente com seu token.');
    if (ADMIN_ACTIONS.indexOf(input.action) >= 0 && me.role !== 'ADMIN') fail('FORBIDDEN', 'Somente administradores podem fazer isso.');

    if (input.action === 'state') return reply({ history: history(proxies, me.nick) });
    if (input.action === 'logout') {
      if (!me.owner) { me.sessionHash = ''; out.accessChanged = true; }
      out.data = { done: true };
      return out;
    }
    if (input.action === 'allocate') {
      var allocated = allocate(proxies, { nick: me.nick, country: input.country, protocol: input.protocol, quantity: input.quantity, requestId: input.requestId }, env.now);
      if (!allocated.repeated) {
        save(allocated.proxies);
        if (!me.owner) { me.lastWithdrawalAt = env.now; out.accessChanged = true; }
      }
      return reply({ allocation: allocated.allocation, repeated: allocated.repeated, history: history(allocated.proxies, me.nick) });
    }
    if (input.action === 'release') {
      var returned = release(proxies, { nick: me.nick, items: input.items }, env.now);
      if (returned.released) save(returned.proxies);
      return reply({ released: returned.released, alreadyReleased: returned.alreadyReleased, history: history(returned.proxies, me.nick) });
    }
    if (input.action === 'inventory') {
      var users = access.filter(function (item) { return item.nick; }).map(function (item) { return { nick: item.nick, createdAt: item.createdAt, lastLoginAt: item.usedAt, lastWithdrawalAt: item.lastWithdrawalAt }; });
      return reply({ proxies: proxies, people: people(proxies, users), tokens: access.map(publicAccess) });
    }
    if (input.action === 'import') {
      var imported = importProxies(proxies, input.text);
      if (imported.added) save(imported.proxies);
      return reply({ added: imported.added, duplicates: imported.duplicates });
    }
    if (input.action === 'sync') {
      var synced = syncList(proxies, input.text);
      if (!input.preview && (synced.added || synced.removed || synced.fixed)) save(synced.proxies);
      return reply({ added: synced.added, removed: synced.removed, fixed: synced.fixed, busy: synced.busy, known: synced.known, total: synced.proxies.length });
    }
    if (input.action === 'proxy-edit') { save(editProxy(proxies, input)); return reply({}); }
    if (input.action === 'admin-release') {
      var freed = adminRelease(proxies, input, env.now, me.nick);
      if (freed.released) save(freed.proxies);
      return reply({ released: freed.released, skipped: freed.skipped });
    }
    if (input.action === 'tokens-create') {
      var role = input.role === 'ADMIN' ? 'ADMIN' : 'USER';
      if (role === 'ADMIN' && !me.owner) fail('FORBIDDEN', 'Só o administrador principal cria outros administradores.');
      if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 50) fail('VALIDATION', 'Crie de 1 a 50 tokens por vez.');
      if (access.length + input.quantity > 2000) fail('VALIDATION', 'O limite é de 2000 tokens.');
      var created = [];
      for (var i = 0; i < input.quantity; i++) {
        var token = (role === 'ADMIN' ? 'dxrk_admin_' : 'dxrk_') + env.random();
        access.push(newAccess(env.random().slice(0, 20), '…' + token.slice(-6), role, env.hash(token), env.now));
        created.push(token);
      }
      out.accessChanged = true;
      return reply({ created: created, tokens: access.map(publicAccess) });
    }
    var target = access.filter(function (item) { return item.id === input.id; })[0];
    if (!target) fail('NOT_FOUND', 'Token não encontrado.');
    if (target.role === 'ADMIN' && !me.owner) fail('FORBIDDEN', 'Só o administrador principal altera o acesso de outro administrador.');
    if (input.operation === 'reset') { target.sessionHash = ''; target.revoked = false; }
    else if (input.operation === 'revoke') { target.sessionHash = ''; target.revoked = true; }
    else fail('VALIDATION', 'Operação de token inválida.');
    out.accessChanged = true;
    return reply({ tokens: access.map(publicAccess) });
  }

  function countryNames() { return Object.keys(COUNTRIES).map(function (code) { return COUNTRIES[code]; }).sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); }); }

  function flag(name) {
    var normalized = normalize(name);
    var code = Object.keys(COUNTRIES).filter(function (key) { return normalize(COUNTRIES[key]) === normalized; })[0];
    return code && code !== 'ZZ' ? String.fromCodePoint.apply(String, code.split('').map(function (char) { return 127397 + char.charCodeAt(0); })) : '🌐';
  }

  return { parseImport: parseImport, importProxies: importProxies, allocate: allocate, release: release, adminRelease: adminRelease, people: people, operate: operate, syncList: syncList, countryNames: countryNames, seedAdmins: seedAdmins, accessLabel: accessLabel, proxyLabel: proxyLabel, validateInventory: validateInventory, summary: summary, history: history, nickname: nickname, normalize: normalize, flag: flag, key: key, protocol: protocol, maxBatch: MAX_BATCH };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ProxyPoolCore;
