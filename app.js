(function () {
  'use strict';
  const Core = window.ProxyPoolCore;
  const $ = (selector) => document.querySelector(selector);
  const config = window.DXRK_PROXY_CONFIG || {};
  const storage = {
    read(key, fallback = '') { try { return localStorage.getItem('pc.' + key) ?? fallback; } catch { return fallback; } },
    write(key, value) { try { localStorage.setItem('pc.' + key, value); } catch { throw new Error('O armazenamento do navegador está indisponível. Permita o armazenamento para continuar.'); } },
    remove(key) { try { localStorage.removeItem('pc.' + key); } catch { /* A interface ainda pode exibir o pedido recuperado. */ } },
    session(key, value) { try { if (value === undefined) return sessionStorage.getItem('pc.' + key) || ''; sessionStorage.setItem('pc.' + key, value); } catch { if (value !== undefined) throw new Error('Permita o armazenamento de sessão no navegador para continuar.'); return ''; } }
  };
  function readJSON(key, fallback) { try { return JSON.parse(storage.read(key)) || fallback; } catch { return fallback; } }
  const initialUrl = config.apiUrl || storage.read('apiUrl');
  let pending = null;
  try { pending = JSON.parse(storage.session('pending')) || null; } catch { /* Nenhum pedido pendente nesta aba. */ }
  const state = {
    mode: pending?.mode || (config.backendType === 'local' ? 'remote' : storage.read('mode', initialUrl ? 'remote' : 'demo')),
    apiUrl: pending?.apiUrl || initialUrl,
    accessKey: storage.session('accessKey'), adminKey: '', summary: null, history: [], inventory: [], people: [], person: '', adminDraft: null, adminName: '',
    pending, allocation: null, page: 'retirar', inventoryPage: 0, loading: false,
    sequence: 0, applied: 0, epoch: 0
  };
  // O login de ADMIN fica salvo neste navegador até usar “Sair”. O token do grupo dura só a sessão da aba.
  const savedAdmin = readJSON('adminSession', null);
  if (savedAdmin?.token && state.mode === 'remote' && savedAdmin.apiUrl === state.apiUrl) {
    state.adminKey = savedAdmin.token; state.adminName = savedAdmin.name;
    state.accessKey ||= savedAdmin.token;
  }
  const storedUser = (() => { try { return JSON.parse(storage.session('panelUser')); } catch { return null; } })();
  state.user = storedUser && storedUser.mode === state.mode && storedUser.apiUrl === state.apiUrl ? storedUser.user : null;
  state.releasePending = (() => { try { return JSON.parse(storage.session('releasePending')); } catch { return null; } })();
  state.releasing = false;
  let toastTimer, nickTimer;
  const icon = (name) => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const formatDate = (value) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
  const proxyText = (proxies) => proxies.map((proxy) => (proxy.protocol || 'http') + '://' + Core.key(proxy)).join('\n');
  const isConnected = () => state.mode === 'demo' || Boolean(state.apiUrl && state.accessKey);
  const isLocal = () => state.apiUrl === location.origin + '/api';
  const countryProtocols = (country) => country.protocols || { http: { available: country.available, inUse: country.inUse } };
  const visibleCountries = () => {
    const selectedProtocol = $('#protocol').value;
    return (state.summary?.countries || []).filter((country) => selectedProtocol === 'all' || countryProtocols(country)[selectedProtocol]).map((country) => {
      const counts = selectedProtocol === 'all' ? country : countryProtocols(country)[selectedProtocol];
      return { ...country, available: counts.available, inUse: counts.inUse };
    }).sort((a, b) => (a.name === 'Não identificado' ? 1 : b.name === 'Não identificado' ? -1 : b.available - a.available || a.name.localeCompare(b.name, 'pt-BR')));
  };
  const protocolDescription = (country) => Object.entries(countryProtocols(country)).sort(([a], [b]) => a.localeCompare(b)).filter(([protocol]) => $('#protocol').value === 'all' || $('#protocol').value === protocol).map(([protocol, counts]) => `${counts.available} ${protocol.toUpperCase()}`).join(' · ');

  function toast(message, error = false) {
    clearTimeout(toastTimer);
    $('#toast').textContent = message;
    $('#toast').classList.toggle('error', error);
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, error ? 8000 : 4000);
  }

  function feedback(selector, message, error = false) {
    const element = $(selector);
    element.textContent = message;
    element.classList.toggle('error', error);
    element.hidden = !message;
  }

  function setBusy(button, busy) { button.disabled = busy; button.classList.toggle('busy', busy); }

  function demoSeed() {
    const countries = [['Brasil', 48], ['Estados Unidos', 35], ['Portugal', 25], ['Alemanha', 20], ['França', 15], ['Países Baixos', 10]];
    let index = 0;
    let proxies = Core.parseImport(countries.flatMap(([country, count]) => Array.from({ length: count }, () => `203.0.113.${++index}:8080:${country}`)).join('\n'));
    [['Brasil', 'marina'], ['Estados Unidos', 'felipe'], ['Portugal', 'lucas']].forEach(([country, nick], i) => {
      proxies = Core.allocate(proxies, { country, nick, quantity: 5, requestId: 'demonstracao_pedido_000' + i }, new Date(Date.now() - (i + 1) * 3600000).toISOString()).proxies;
    });
    return proxies;
  }

  function demoOperation(payload) {
    let proxies = readJSON('demoInventory', null);
    if (!proxies) { proxies = demoSeed(); storage.write('demoInventory', JSON.stringify(proxies)); }
    Core.validateInventory(proxies);
    const users = Object.assign(Object.create(null), readJSON('demoUsers', {}));
    if (payload.action === 'login') {
      if (payload.accessKey !== 'demo-token') { const error = new Error('Na demonstração, o token é demo-token.'); error.code = 'AUTH'; throw error; }
      const nick = Core.nickname(payload.nick);
      const normalized = Core.normalize(nick);
      const known = users[normalized] || proxies.some((proxy) => Core.normalize(proxy.nick) === normalized);
      if (!known) { const error = new Error('Esse nick ainda não está registrado. Faça sua primeira retirada.'); error.code = 'NOT_REGISTERED'; throw error; }
      const user = users[normalized] || { nick, createdAt: new Date().toISOString() };
      user.lastLoginAt = new Date().toISOString(); users[normalized] = user;
      storage.write('demoUsers', JSON.stringify(users));
      return { user, summary: Core.summary(proxies), history: Core.history(proxies, nick) };
    }
    if (payload.action === 'release') {
      const result = Core.release(proxies, payload, new Date().toISOString());
      storage.write('demoInventory', JSON.stringify(result.proxies));
      return { released: result.released, alreadyReleased: result.alreadyReleased, summary: Core.summary(result.proxies), history: Core.history(result.proxies, payload.nick) };
    }
    if (['inventory', 'import', 'admin-release'].includes(payload.action) && payload.adminKey !== 'demo-admin') {
      const error = new Error('Chave de administrador incorreta. Na demonstração, use demo-admin.');
      error.code = 'AUTH';
      throw error;
    }
    if (payload.action === 'inventory') return { proxies, summary: Core.summary(proxies), people: Core.people(proxies, Object.values(users)) };
    if (payload.action === 'admin-release') {
      const result = Core.adminRelease(proxies, payload, new Date().toISOString(), 'demo-admin');
      storage.write('demoInventory', JSON.stringify(result.proxies));
      return { released: result.released, skipped: result.skipped, summary: Core.summary(result.proxies) };
    }
    if (payload.action === 'import') {
      const result = Core.importProxies(proxies, payload.text);
      storage.write('demoInventory', JSON.stringify(result.proxies));
      return { added: result.added, duplicates: result.duplicates, summary: Core.summary(result.proxies) };
    }
    if (payload.action === 'allocate') {
      const result = Core.allocate(proxies, payload, new Date().toISOString());
      const normalized = Core.normalize(payload.nick);
      const user = users[normalized] || { nick: Core.nickname(payload.nick), createdAt: new Date().toISOString(), lastLoginAt: '' };
      users[normalized] = user;
      storage.write('demoUsers', JSON.stringify(users));
      storage.write('demoInventory', JSON.stringify(result.proxies));
      return { user, allocation: result.allocation, repeated: result.repeated, summary: Core.summary(result.proxies), history: Core.history(result.proxies, payload.nick) };
    }
    return { summary: Core.summary(proxies), history: Core.history(proxies, payload.nick) };
  }

  async function api(action, values = {}, override = null) {
    const connection = override || state;
    const payload = { ...values, action, accessKey: connection.accessKey, adminKey: state.adminKey };
    if (connection.mode === 'demo') {
      if (navigator.locks) return navigator.locks.request('proxy-club-demo', () => demoOperation(payload));
      return demoOperation(payload);
    }
    if (!connection.apiUrl || !connection.accessKey) {
      const error = new Error('Informe o token de acesso para continuar.');
      error.code = 'AUTH';
      throw error;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch(connection.apiUrl, {
        method: 'POST', credentials: 'omit', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload), signal: controller.signal
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      let result;
      try { result = await response.json(); } catch { throw new Error('Resposta inválida. Confira se a implantação permite acesso a qualquer pessoa.'); }
      if (!result || typeof result.ok !== 'boolean') throw new Error('A URL não retornou a API do dxrkProxy. Confira a implantação.');
      if (!result.ok) { const error = new Error(result.message || 'Não foi possível concluir.'); error.code = result.code || 'SERVER'; throw error; }
      return result.data;
    } catch (error) {
      if (error.code) throw error;
      const networkError = new Error('Não foi possível confirmar a resposta do servidor. Confira a conexão. Se havia uma retirada, tente novamente para recuperar o mesmo pedido.');
      networkError.code = 'NETWORK';
      throw networkError;
    } finally { clearTimeout(timeout); }
  }

  function renderMode() {
    const demo = state.mode === 'demo';
    const connected = !demo && isConnected();
    $('#mode-banner').classList.toggle('connected', connected);
    const local = isLocal();
    $('#mode-banner').innerHTML = icon(demo ? 'info' : 'lock') + `<span><strong>${demo ? 'Demonstração local.' : connected ? local ? 'Estoque local protegido.' : 'Planilha compartilhada conectada.' : 'Acesso por token.'}</strong> ${demo ? 'Proxies fictícios, salvos apenas neste navegador.' : connected ? local ? 'Reservas salvas no servidor deste computador.' : 'As retiradas de todos usam o mesmo estoque.' : 'Informe seu token para consultar e retirar proxies.'}</span><button id="connect-banner" type="button">${local ? connected ? 'Configurar acesso' : 'Informar token' : connected ? 'Configurar conexão' : 'Conectar planilha'} <span>↗</span></button>`;
    $('#connect-banner').addEventListener('click', openConnection);
    $('#connection-status').innerHTML = '<i class="status-dot"></i>' + (demo ? 'Demonstração' : connected ? state.adminKey ? escape(state.adminName || 'Administrador') : 'Token autorizado' : 'Token necessário');
    $('#connection-status .status-dot').style.background = connected ? '#75be94' : '#d8a854';
    $('#demo-admin-hint').hidden = !demo;
    $('#api-url').value = state.apiUrl;
    $('#access-key').value = state.accessKey;
    $('#api-url-field').hidden = local;
    updateAllocationButton();
  }

  function renderSummary(summary) {
    state.summary = summary;
    $('#stat-available').textContent = summary ? summary.available.toLocaleString('pt-BR') : '—';
    $('#stat-in-use').textContent = summary ? summary.inUse.toLocaleString('pt-BR') : '—';
    $('#stat-countries').textContent = summary ? summary.countries.filter((country) => country.name !== 'Não identificado').length : '—';
    $('#stat-protocols').textContent = summary ? Object.entries(summary.protocols || {}).sort(([a], [b]) => a.localeCompare(b)).map(([protocol, counts]) => `${counts.available} ${protocol.toUpperCase()}`).join(' · ') : 'Aguardando acesso';
    const previous = state.pending?.country || $('#country').value;
    const countries = visibleCountries();
    $('#country').innerHTML = '<option value="">Selecione um país</option>' + countries.map((country) => `<option value="${escape(country.name)}" ${country.available < 5 ? 'disabled' : ''}>${Core.flag(country.name)} ${escape(country.name)} · ${country.available} disponíveis</option>`).join('');
    if (state.pending && !countries.some((country) => country.name === previous)) $('#country').add(new Option(previous, previous));
    if (previous && [...$('#country').options].some((option) => option.value === previous && (!option.disabled || state.pending))) $('#country').value = previous;
    updateQuantities();
    const maximum = Math.max(1, ...countries.map((country) => country.available));
    $('#countries-list').innerHTML = countries.length ? countries.map((country) => `<button type="button" class="country-row" data-country="${escape(country.name)}" ${country.available < 5 || state.pending ? 'disabled' : ''} aria-label="Selecionar ${escape(country.name)}, ${country.available} disponíveis"><span class="country-flag">${Core.flag(country.name)}</span><span class="country-description">${escape(country.name)}<small>${escape(protocolDescription(country))}${country.available < 5 ? ' · mínimo 5 para retirar' : ''}</small></span><span class="country-count">${country.available}</span><span class="country-meter"><span style="width:${Math.round(country.available / maximum * 100)}%"></span></span><span class="country-chevron">›</span></button>`).join('') : `<div class="empty-state">${icon('globe')}<h3>${!isConnected() ? 'Aguardando seu token' : summary?.total ? 'Sem estoque deste protocolo' : 'Seu estoque começa aqui'}</h3><p>${!isConnected() ? 'Informe o token para consultar os países disponíveis.' : summary?.total ? 'Escolha outro protocolo para ver os países disponíveis.' : 'Adicione proxies na administração para liberar o primeiro pacote.'}</p></div>`;
    if (summary) $('#stock-updated').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  function updateQuantities() {
    const previous = state.pending?.quantity || Number($('#quantity').value) || 5;
    const selected = visibleCountries().find((country) => country.name === $('#country').value);
    const maximum = Math.min(Core.maxBatch, selected ? Math.floor(selected.available / 5) * 5 : 0);
    const quantities = Array.from({ length: maximum / 5 }, (_, i) => (i + 1) * 5);
    if (state.pending && !quantities.includes(state.pending.quantity)) quantities.push(state.pending.quantity);
    $('#quantity').innerHTML = quantities.length ? quantities.sort((a, b) => a - b).map((quantity) => `<option value="${quantity}">${quantity} proxies · ${quantity / 5} ${quantity === 5 ? 'pacote' : 'pacotes'}</option>`).join('') : '<option value="">Sem pacote disponível</option>';
    if (quantities.includes(previous)) $('#quantity').value = String(previous);
    $('#country').disabled = Boolean(state.pending) || state.loading;
    $('#quantity').disabled = Boolean(state.pending) || !quantities.length || state.loading;
    $('#nick').disabled = Boolean(state.pending) || state.loading || Boolean(state.user);
    $('#protocol').disabled = Boolean(state.pending) || state.loading;
    updateAllocationButton();
  }

  function updateAllocationButton() {
    const button = $('#allocate-button');
    button.querySelector('span').textContent = state.pending ? 'Recuperar meu pedido' : 'Retirar meus proxies';
    button.disabled = state.loading || state.releasing || Boolean(state.releasePending) || !isConnected() || (!state.pending && !$('#quantity').value);
    button.classList.toggle('busy', state.loading);
  }

  function setNickname(nick) {
    storage.write('nick', nick);
    $('#topbar-nick').textContent = nick || 'Seu espaço';
    $('#user-avatar').textContent = nick ? nick.slice(0, 1).toUpperCase() : '?';
  }

  function applyResponse(result, sequence, epoch) {
    if (epoch !== state.epoch || sequence < state.applied) return false;
    state.applied = sequence;
    if (result.user) setPanelUser(result.user);
    if (result.summary) renderSummary(result.summary);
    if (result.history) { state.history = result.history; renderHistory(); }
    return true;
  }

  async function refresh(showToast = false) {
    if (!isConnected() || state.loading || state.releasing) return;
    const sequence = ++state.sequence, epoch = state.epoch;
    const nick = state.user?.nick || '';
    if (nick) Core.nickname(nick);
    const result = await api('state', { nick });
    applyResponse(result, sequence, epoch);
    if (showToast) toast('Estoque atualizado.');
  }

  function renderResult(proxies, repeated) {
    if (!proxies?.length) return;
    state.allocation = proxies;
    const first = proxies[0];
    $('#allocation-result').hidden = false;
    $('#allocation-result').innerHTML = `<div class="result-heading"><span class="success-icon">${icon('check')}</span><div><h2>${repeated ? 'Seu pedido foi recuperado.' : 'Pronto! Seu pacote está reservado.'}</h2><p>${proxies.length} proxies de ${escape(first.country)} · ${formatDate(first.assignedAt)}</p></div></div><span class="assignment-tag">${icon('user')} Em uso por ${escape(first.nick)}</span><div class="result-toolbar"><span>Formato IP:porta · um por linha</span><div><button type="button" class="button button-secondary button-small" data-result-copy>${icon('copy')}Copiar lista</button><button type="button" class="button button-secondary button-small" data-result-download>${icon('download')}Baixar TXT</button></div></div><textarea class="proxy-output" rows="${Math.min(8, proxies.length)}" readonly aria-label="Seus proxies reservados">${escape(proxyText(proxies))}</textarea>`;
  }

  function renderHistory() {
    const loggedIn = Boolean(state.user);
    $('#panel-login').hidden = loggedIn;
    $('#panel-content').hidden = !loggedIn;
    $('#panel-logout').hidden = !loggedIn;
    $('#pending-release-banner').hidden = !state.releasePending;
    $('#retry-release').disabled = state.releasing;
    $('#panel-login-hint').innerHTML = state.mode === 'demo' ? 'Demonstração: use o token <code>demo-token</code>. Os nicks marina, felipe e lucas já possuem pacotes fictícios.' : 'O login é criado automaticamente na primeira retirada. Ainda não retirou? <a href="#retirar">Retire seu primeiro pacote.</a>';
    if (!loggedIn) { $('#panel-title').textContent = 'Seus proxies, no seu painel.'; $('#history-list').innerHTML = ''; return; }
    const active = state.history.flatMap((batch) => batch.proxies);
    $('#panel-title').textContent = 'Seu painel, ' + state.user.nick + '.';
    $('#panel-greeting').textContent = state.user.nick;
    $('#panel-avatar').textContent = state.user.nick.slice(0, 1).toUpperCase();
    $('#panel-since').textContent = 'Cadastro em ' + formatDate(state.user.createdAt);
    $('#panel-proxy-count').textContent = active.length;
    $('#panel-batch-count').textContent = state.history.length;
    $('#panel-country-count').textContent = new Set(active.map((proxy) => proxy.country)).size;
    $('#panel-download').disabled = !active.length;
    if (!state.history.length) {
      $('#history-list').innerHTML = `<div class="empty-state">${icon('box')}<h3>Nenhum proxy em uso no seu nick</h3><p>Quando retirar outro pacote, ele vai aparecer aqui. Os proxies devolvidos já voltaram ao estoque.</p></div>`;
      return;
    }
    $('#history-list').innerHTML = state.history.map((batch) => `<article class="card history-card"><div class="card-heading"><div><h2>${Core.flag(batch.country)} ${escape(batch.country)} <span class="count-badge">${batch.proxies.length} proxies</span></h2><p>${formatDate(batch.assignedAt)} · Pedido ${escape(batch.requestId.slice(-8))}</p></div><span class="assignment-tag">Em uso por ${escape(batch.nick)}</span></div><div class="result-toolbar"><span>Reservados para seu nick</span><div><button class="button button-secondary button-small" type="button" data-history-copy="${escape(batch.requestId)}">${icon('copy')}Copiar</button><button class="button button-secondary button-small" type="button" data-history-download="${escape(batch.requestId)}">${icon('download')}TXT</button><button class="button button-release button-small" type="button" data-release-batch="${escape(batch.requestId)}" ${state.releasing || state.releasePending ? 'disabled' : ''}>${icon('refresh')}Devolver pacote</button></div></div><div class="table-scroll"><table class="panel-proxy-table"><thead><tr><th>PROXY</th><th>PROTOCOLO</th><th>AÇÃO</th></tr></thead><tbody>${batch.proxies.map((proxy) => `<tr><td>${escape(Core.key(proxy))}</td><td><span class="protocol-tag">${escape((proxy.protocol || 'http').toUpperCase())}</span></td><td><button type="button" class="text-button release-one" data-release-proxy="${escape(Core.key(proxy))}" data-release-request="${escape(proxy.requestId)}" ${state.releasing || state.releasePending ? 'disabled' : ''}>Tirar de em uso</button></td></tr>`).join('')}</tbody></table></div><details class="history-proxies"><summary class="text-button">Mostrar lista para copiar</summary><textarea class="proxy-output" readonly rows="${Math.min(6, batch.proxies.length)}" aria-label="Proxies de ${escape(batch.nick)}">${escape(proxyText(batch.proxies))}</textarea></details></article>`).join('');
  }

  function setPanelUser(user) {
    storage.session('panelUser', user ? JSON.stringify({ user, mode: state.mode, apiUrl: state.apiUrl }) : '');
    state.user = user;
    if (user) { $('#nick').value = user.nick; $('#history-nick').value = user.nick; setNickname(user.nick); }
    updateQuantities();
  }

  async function loginPanel(event) {
    event.preventDefault();
    const button = $('#history-form button');
    feedback('#panel-error', '');
    try {
      const nick = Core.nickname($('#history-nick').value);
      if (state.loading || state.pending || state.releasing || (state.releasePending && Core.normalize(state.releasePending.nick) !== Core.normalize(nick))) throw new Error('Confirme a operação pendente antes de trocar de usuário.');
      const accessKey = $('#history-token').value.trim();
      setBusy(button, true);
      const result = await api('login', { nick }, { ...state, accessKey });
      state.accessKey = accessKey; storage.session('accessKey', accessKey);
      state.epoch++; state.applied = 0;
      if (result.session?.role === 'ADMIN') rememberAdmin(accessKey, result.session.name);
      setPanelUser(result.user); state.history = result.history;
      $('#history-token').value = '';
      feedback('#release-feedback', '');
      renderMode(); renderSummary(result.summary); renderHistory();
      toast('Bem-vindo ao seu painel, ' + result.user.nick + '.');
    } catch (error) { feedback('#panel-error', error.message, true); }
    finally { setBusy(button, false); }
  }

  function logoutPanel() {
    if (state.pending || state.releasePending || state.loading || state.releasing) { toast('Confirme suas operações pendentes antes de sair.', true); return; }
    setPanelUser(null); state.history = []; state.allocation = null;
    // Sair do painel de um nick não derruba o login de ADMIN deste navegador.
    const keepAdmin = state.mode === 'remote' && Boolean(state.adminKey);
    state.accessKey = keepAdmin ? state.adminKey : ''; storage.session('accessKey', state.accessKey);
    state.epoch++; state.applied = 0;
    $('#allocation-result').hidden = true;
    $('#panel-title').textContent = 'Seus proxies, no seu painel.';
    feedback('#release-feedback', '');
    if (!keepAdmin) clearAdmin();
    renderMode(); renderHistory();
  }

  function requestRelease(items) {
    if (!state.user || !items.length) return;
    if (state.pending || state.loading || state.releasePending || state.releasing) { toast('Confirme sua operação pendente antes de devolver outro proxy.', true); return; }
    state.adminDraft = null;
    $('#release-effect').textContent = 'Os proxies sairão de “em uso” no seu nick e ficarão disponíveis para o grupo.';
    state.releaseDraft = items.map(({ ip, port, requestId }) => ({ ip, port, requestId }));
    $('#release-description').textContent = `${items.length} ${items.length === 1 ? 'proxy será devolvido' : 'proxies serão devolvidos'} por ${state.user.nick}.`;
    $('#release-dialog').showModal();
  }

  async function releaseProxies() {
    if (state.releasing || !state.user) return;
    feedback('#release-feedback', '');
    try {
      if (!state.releasePending) {
        const pendingRelease = { nick: state.user.nick, items: state.releaseDraft, mode: state.mode, apiUrl: state.apiUrl };
        storage.session('releasePending', JSON.stringify(pendingRelease)); state.releasePending = pendingRelease;
      }
      if (state.releasePending.mode !== state.mode || state.releasePending.apiUrl !== state.apiUrl || Core.normalize(state.releasePending.nick) !== Core.normalize(state.user.nick)) throw new Error('Entre no nick e na conexão da devolução pendente para confirmar o resultado.');
      state.releasing = true; renderHistory(); updateAllocationButton();
      const sequence = ++state.sequence, epoch = state.epoch;
      const result = await api('release', { nick: state.user.nick, items: state.releasePending.items });
      storage.session('releasePending', ''); state.releasePending = null;
      applyResponse(result, sequence, epoch);
      state.allocation = null; $('#allocation-result').hidden = true;
      feedback('#release-feedback', `${result.released} ${result.released === 1 ? 'proxy devolvido' : 'proxies devolvidos'} ao estoque.${result.alreadyReleased ? ' ' + result.alreadyReleased + ' já estavam devolvidos; nenhuma reserva nova foi alterada.' : ''}`);
    } catch (error) {
      if (['VALIDATION', 'FORBIDDEN', 'NOT_FOUND', 'NOT_REGISTERED'].includes(error.code)) { storage.session('releasePending', ''); state.releasePending = null; }
      feedback('#release-feedback', error.message + (state.releasePending ? ' Use “Confirmar devolução” para recuperar o resultado.' : ''), true);
    } finally { state.releasing = false; renderHistory(); updateAllocationButton(); }
  }

  async function submitAllocation(event) {
    event.preventDefault();
    if (state.loading) return;
    feedback('#allocation-error', '');
    try {
      if (!state.pending) {
        const nick = Core.nickname($('#nick').value);
        const quantity = Number($('#quantity').value);
        const country = $('#country').value;
        if (!country) throw new Error('Selecione um país com pelo menos 5 proxies disponíveis.');
        if (!quantity) throw new Error('Selecione um pacote disponível.');
        // Persiste o ID antes de enviar. Uma resposta perdida nunca cria um segundo pacote.
        const requestId = crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const request = { nick, quantity, country, protocol: $('#protocol').value, requestId, mode: state.mode, apiUrl: state.apiUrl };
        storage.session('pending', JSON.stringify(request));
        state.pending = request;
        $('#nick').value = nick;
        setNickname(nick);
      }
      state.loading = true;
      updateQuantities();
      const sequence = ++state.sequence, epoch = state.epoch;
      const { nick, country, quantity, protocol, requestId } = state.pending;
      const result = await api('allocate', { nick, country, quantity, protocol: protocol || 'all', requestId });
      storage.session('pending', '');
      state.pending = null;
      $('#history-nick').value = nick;
      applyResponse(result, sequence, epoch);
      renderResult(result.allocation, result.repeated);
      $('#allocation-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      toast(result.repeated ? 'Pedido recuperado. Nenhum pacote adicional foi retirado.' : `${quantity} proxies reservados para ${nick}.`);
    } catch (error) {
      if (['VALIDATION', 'INSUFFICIENT', 'CONFLICT', 'RELEASED'].includes(error.code)) {
        storage.session('pending', '');
        state.pending = null;
      }
      feedback('#allocation-error', error.message + (state.pending ? ' Seu pedido está salvo. Use “Recuperar meu pedido” para confirmar o resultado sem retirar outro pacote.' : ''), true);
      if (error.code === 'AUTH') openConnection();
    } finally {
      state.loading = false;
      updateQuantities();
    }
  }

  async function copy(text) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const field = document.createElement('textarea');
        field.value = text; field.style.position = 'fixed'; field.style.opacity = '0';
        document.body.append(field); field.select();
        const copied = document.execCommand('copy'); field.remove();
        if (!copied) throw new Error('clipboard');
      }
      toast('Lista copiada para a área de transferência.');
    } catch { toast('Selecione a lista e copie manualmente. O navegador não liberou a área de transferência.', true); }
  }

  function download(text, filename, type = 'text/plain;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openConnection() {
    $('#api-url').value = state.apiUrl;
    $('#access-key').value = state.accessKey;
    $('#api-url-field').hidden = isLocal();
    feedback('#connection-error', '');
    if (!$('#connection-dialog').open) $('#connection-dialog').showModal();
  }

  function rememberAdmin(token, name) {
    state.adminKey = token; state.adminName = name || 'Administrador';
    if (state.mode === 'remote') storage.write('adminSession', JSON.stringify({ token, name: state.adminName, apiUrl: state.apiUrl }));
  }

  function logoutAdmin() {
    if (state.pending || state.releasePending || state.loading || state.releasing) { toast('Confirme suas operações pendentes antes de sair.', true); return; }
    const sameToken = state.accessKey === state.adminKey;
    clearAdmin();
    if (sameToken) {
      state.accessKey = ''; storage.session('accessKey', '');
      state.epoch++; state.applied = 0; state.history = []; state.allocation = null;
      $('#allocation-result').hidden = true;
      setPanelUser(null); renderSummary(null); renderHistory();
    }
    renderMode();
  }

  function clearAdmin() {
    storage.remove('adminSession');
    state.adminKey = ''; state.adminName = ''; state.inventory = []; state.people = []; state.person = ''; state.adminDraft = null;
    $('#people-body').innerHTML = ''; $('#person-detail').hidden = true; $('#person-body').innerHTML = '';
    feedback('#admin-feedback', '');
    $('#admin-key').value = '';
    $('#admin-content').hidden = true; $('#admin-gate').hidden = false; $('#admin-logout').hidden = true;
    $('#inventory-body').innerHTML = '';
  }

  async function connect(event) {
    event.preventDefault();
    feedback('#connection-error', '');
    const button = $('#connect-button');
    try {
      if (state.loading || state.releasing) throw new Error('Aguarde sua operação antes de alterar a conexão.');
      const url = $('#api-url').value.trim();
      const localUrl = config.backendType === 'local' && url === location.origin + '/api';
      if (!localUrl && !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) throw new Error('Use a URL pública do Apps Script: https://script.google.com/macros/s/SEU_ID/exec');
      if (state.pending && (state.pending.mode !== 'remote' || state.pending.apiUrl !== url)) throw new Error('Recupere o pedido pendente na conexão atual antes de trocar de estoque.');
      if (state.releasePending && (state.releasePending.mode !== 'remote' || state.releasePending.apiUrl !== url)) throw new Error('Confirme a devolução pendente na conexão atual antes de trocar de estoque.');
      const accessKey = $('#access-key').value.trim();
      const connection = { mode: 'remote', apiUrl: url, accessKey };
      setBusy(button, true);
      const result = await api('state', { nick: $('#nick').value.trim() }, connection);
      storage.write('apiUrl', url); storage.write('mode', 'remote'); storage.session('accessKey', accessKey);
      state.epoch++; state.applied = 0;
      state.mode = 'remote'; state.apiUrl = url; state.accessKey = accessKey;
      state.allocation = null; $('#allocation-result').hidden = true;
      if (!state.releasePending) { setPanelUser(null); state.history = []; }
      clearAdmin();
      const isAdmin = result.session?.role === 'ADMIN';
      if (isAdmin) rememberAdmin(accessKey, result.session.name);
      renderMode(); renderSummary(result.summary); renderHistory();
      $('#connection-dialog').close();
      toast(isAdmin ? `Bem-vindo, ${state.adminName}. Seu login fica salvo neste navegador.` : 'Token autorizado. Você já pode retirar seus proxies.');
      if (isAdmin) { if (state.page === 'admin') navigate(); else location.hash = 'admin'; }
    } catch (error) { feedback('#connection-error', error.message, true); }
    finally { setBusy(button, false); }
  }

  async function switchDemo() {
    if (state.loading || state.pending || state.releasing || state.releasePending) { feedback('#connection-error', 'Confirme a operação pendente na conexão atual antes de trocar de estoque.', true); return; }
    try {
      storage.write('mode', 'demo'); state.mode = 'demo'; state.epoch++; state.applied = 0;
      state.allocation = null; $('#allocation-result').hidden = true;
      setPanelUser(null); state.history = [];
      clearAdmin(); renderMode(); renderHistory(); await refresh(); $('#connection-dialog').close();
      toast('Demonstração local ativada. Os endereços são fictícios.');
    } catch (error) { feedback('#connection-error', error.message, true); }
  }

  async function loadInventory(keepPage = false) {
    const epoch = state.epoch;
    const sequence = ++state.sequence;
    const result = await api('inventory');
    if (epoch !== state.epoch || !state.adminKey) return;
    state.inventory = result.proxies; state.people = result.people || Core.people(result.proxies, []);
    if (!keepPage) state.inventoryPage = 0;
    applyResponse(result, sequence, epoch); renderInventory(); renderPeople();
    $('#admin-content').hidden = false; $('#admin-gate').hidden = true; $('#admin-logout').hidden = false;
    return result;
  }

  const personProxies = () => state.inventory.filter((proxy) => proxy.status === 'em_uso' && Core.normalize(proxy.nick) === Core.normalize(state.person));
  const releaseButton = (proxy) => `<button type="button" class="text-button release-one" data-admin-release="${escape(Core.key(proxy))}" aria-label="Deixar ${escape(Core.key(proxy))} disponível">Deixar disponível</button>`;

  function renderPeople() {
    const query = Core.normalize($('#people-search').value);
    const visible = state.people.filter((person) => Core.normalize(person.nick).includes(query));
    $('#people-count').textContent = state.people.length;
    $('#people-body').innerHTML = visible.length ? visible.map((person) => `<tr><td><strong>${escape(person.nick)}</strong></td><td>${person.inUse}</td><td>${person.returned}</td><td>${person.lastWithdrawalAt ? formatDate(person.lastWithdrawalAt) : '—'}</td><td>${person.lastLoginAt ? formatDate(person.lastLoginAt) : '—'}</td><td><button type="button" class="text-button" data-person="${escape(person.nick)}" aria-label="Ver painel de ${escape(person.nick)}">Ver painel</button></td></tr>`).join('') : `<tr><td colspan="6" class="empty-cell">${state.people.length ? 'Nenhuma pessoa encontrada.' : 'Ninguém retirou proxies ainda.'}</td></tr>`;
    const selected = personProxies();
    $('#person-detail').hidden = !state.person;
    $('#person-title').textContent = `Painel de ${state.person} · ${selected.length} em uso`;
    $('#person-release-all').disabled = !selected.length;
    $('#person-body').innerHTML = selected.length ? selected.map((proxy) => `<tr><td>${escape(Core.key(proxy))}</td><td><span class="protocol-tag">${escape((proxy.protocol || 'http').toUpperCase())}</span></td><td>${escape(proxy.country)}</td><td>${formatDate(proxy.assignedAt)}</td><td>${releaseButton(proxy)}</td></tr>`).join('') : '<tr><td colspan="5" class="empty-cell">Nenhum proxy em uso.</td></tr>';
  }

  function requestAdminRelease(proxies) {
    if (!proxies.length) return;
    state.adminDraft = proxies.map(({ ip, port, requestId }) => ({ ip, port, requestId }));
    const nicks = [...new Set(proxies.map((proxy) => proxy.nick))].join(', ');
    $('#release-description').textContent = `${proxies.length} ${proxies.length === 1 ? 'proxy em uso' : 'proxies em uso'} por ${nicks}.`;
    $('#release-effect').textContent = 'A reserva será encerrada e o estoque ficará disponível para o grupo. A pessoa deixa de ver esses proxies no painel dela.';
    $('#release-dialog').showModal();
  }

  async function adminRelease() {
    const items = state.adminDraft; state.adminDraft = null;
    feedback('#admin-feedback', '');
    let released = 0, skipped = 0;
    try {
      for (let start = 0; start < items.length; start += 1000) {
        const result = await api('admin-release', { items: items.slice(start, start + 1000) });
        released += result.released; skipped += result.skipped;
      }
      feedback('#admin-feedback', `${released} ${released === 1 ? 'proxy está disponível' : 'proxies estão disponíveis'} novamente.${skipped ? ` ${skipped} já não ${skipped === 1 ? 'estava' : 'estavam'} nessa reserva e não ${skipped === 1 ? 'foi alterado' : 'foram alterados'}.` : ''}`);
      await loadInventory(true);
    } catch (error) { feedback('#admin-feedback', error.message, true); loadInventory(true).catch(() => {}); }
  }

  function adminLoadFailed(error) {
    toast(error.message, true);
    if (error.code === 'AUTH') logoutAdmin(); // Token revogado: não mantém o login salvo.
  }

  function renderInventory() {
    const query = Core.normalize($('#inventory-search').value);
    const status = $('#inventory-status').value;
    const filtered = state.inventory.filter((proxy) => (status === 'all' || proxy.status === status) && Core.normalize(`${Core.key(proxy)} ${proxy.protocol || 'http'} ${proxy.country} ${proxy.nick}`).includes(query));
    const pageSize = 25;
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    state.inventoryPage = Math.min(Math.max(0, state.inventoryPage), pageCount - 1);
    const start = state.inventoryPage * pageSize;
    const visible = filtered.slice(start, start + pageSize);
    $('#inventory-count').textContent = state.inventory.length;
    $('#inventory-body').innerHTML = visible.length ? visible.map((proxy) => `<tr><td>${escape(Core.key(proxy))}</td><td><span class="protocol-tag">${escape((proxy.protocol || 'http').toUpperCase())}</span></td><td><span class="country-flag">${Core.flag(proxy.country)}</span>${escape(proxy.country)}</td><td><span class="assignment-tag ${proxy.status === 'disponivel' ? 'available' : ''}">${proxy.status === 'disponivel' ? 'Disponível' : 'Em uso por ' + escape(proxy.nick)}</span></td><td>${proxy.assignedAt ? formatDate(proxy.assignedAt) : '—'}</td><td>${proxy.status === 'em_uso' ? releaseButton(proxy) : '—'}</td></tr>`).join('') : '<tr><td colspan="6" class="empty-cell">Nenhum proxy encontrado.</td></tr>';
    $('#inventory-visible').textContent = filtered.length ? `${start + 1}–${Math.min(start + pageSize, filtered.length)} de ${filtered.length} proxies` : '0 proxies';
    $('#inventory-prev').disabled = state.inventoryPage === 0;
    $('#inventory-next').disabled = state.inventoryPage >= pageCount - 1;
  }

  async function loginAdmin(event) {
    event.preventDefault();
    const button = $('#admin-login-form button');
    state.adminKey = $('#admin-key').value.trim();
    try {
      setBusy(button, true); const result = await loadInventory();
      if (state.mode === 'remote' && result) {
        rememberAdmin(state.adminKey, result.session?.name);
        if (!state.accessKey) { state.accessKey = state.adminKey; storage.session('accessKey', state.accessKey); }
        renderMode();
      }
      $('#admin-key').value = '';
    } catch (error) { state.adminKey = ''; toast(error.message, true); }
    finally { setBusy(button, false); }
  }

  async function importProxies(event) {
    event.preventDefault();
    feedback('#import-feedback', '');
    const button = $('#import-button');
    try {
      const text = $('#import-text').value;
      Core.parseImport(text);
      setBusy(button, true);
      const sequence = ++state.sequence, epoch = state.epoch;
      const result = await api('import', { text });
      applyResponse(result, sequence, epoch);
      $('#import-text').value = '';
      feedback('#import-feedback', `${result.added} ${result.added === 1 ? 'proxy adicionado' : 'proxies adicionados'}. ${result.duplicates} ${result.duplicates === 1 ? 'duplicado ignorado' : 'duplicados ignorados'} (mesmo IP:porta, mesmo que o país seja diferente).`);
      await loadInventory();
    } catch (error) { feedback('#import-feedback', error.message, true); }
    finally { setBusy(button, false); }
  }

  function exportInventory(csv) {
    if (!state.adminKey) return;
    if (!csv) {
      const text = state.inventory.map((proxy) => `${proxy.protocol || 'http'}://${Core.key(proxy)}:${proxy.country} — ${proxy.status === 'disponivel' ? 'disponível' : 'em uso por ' + proxy.nick} ${proxy.assignedAt ? '| ' + formatDate(proxy.assignedAt) : ''}`.trim()).join('\n');
      download(text, 'estoque-proxies.txt');
      return;
    }
    // Evita que Excel/Sheets interpretem os campos exportados como fórmulas.
    const cell = (value) => { let text = String(value); if (/^[=+@\-\t\r]/.test(text)) text = "'" + text; return '"' + text.replace(/"/g, '""') + '"'; };
    const rows = [['IP', 'Porta', 'Protocolo', 'País', 'Status', 'Responsável', 'Retirado em', 'Pedido'], ...state.inventory.map((proxy) => [proxy.ip, proxy.port, (proxy.protocol || 'http').toUpperCase(), proxy.country, proxy.status === 'disponivel' ? 'Disponível' : 'Em uso', proxy.nick, proxy.assignedAt, proxy.requestId])];
    download('\uFEFF' + rows.map((row) => row.map(cell).join(';')).join('\r\n'), 'estoque-proxies.csv', 'text/csv;charset=utf-8');
  }

  function navigate() {
    const page = location.hash.slice(1);
    state.page = ['retirar', 'pacotes', 'admin'].includes(page) ? page : 'retirar';
    document.querySelectorAll('.page').forEach((element) => { element.hidden = element.id !== 'page-' + state.page; });
    document.querySelectorAll('[data-page]').forEach((element) => {
      const active = element.dataset.page === state.page;
      element.classList.toggle('active', active);
      if (active) element.setAttribute('aria-current', 'page'); else element.removeAttribute('aria-current');
    });
    const names = { retirar: 'Retirar proxies', pacotes: 'Meu painel', admin: 'Administração' };
    $('#breadcrumb-page').textContent = names[state.page];
    document.title = names[state.page] + ' · ' + (config.groupName || 'dxrkProxy');
    if (state.page === 'pacotes') refresh().catch((error) => toast(error.message, true));
    if (state.page === 'admin' && state.adminKey) loadInventory().catch(adminLoadFailed);
  }

  $('#allocation-form').addEventListener('submit', submitAllocation);
  $('#country').addEventListener('change', () => { updateQuantities(); feedback('#allocation-error', ''); });
  $('#protocol').addEventListener('change', () => { renderSummary(state.summary); feedback('#allocation-error', ''); });
  $('#nick').addEventListener('input', () => {
    clearTimeout(nickTimer);
    try { setNickname($('#nick').value.trim()); } catch (error) { toast(error.message, true); }
    $('#history-nick').value = $('#nick').value.trim();
    nickTimer = setTimeout(() => { const nick = $('#nick').value.trim(); if (!nick || nick.length >= 2) refresh().catch(() => {}); }, 600);
  });
  $('#countries-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-country]');
    if (!button || button.disabled || state.pending) return;
    $('#country').value = button.dataset.country; updateQuantities(); $('#nick').focus();
  });
  $('#refresh-main').addEventListener('click', async () => {
    const button = $('#refresh-main'); setBusy(button, true);
    try { if (!isConnected()) openConnection(); else await refresh(true); } catch (error) { toast(error.message, true); } finally { setBusy(button, false); }
  });
  $('#history-form').addEventListener('submit', loginPanel);
  $('#panel-logout').addEventListener('click', logoutPanel);
  $('#panel-download').addEventListener('click', () => download(proxyText(state.history.flatMap((batch) => batch.proxies)), 'meus-proxies.txt'));
  $('#close-release').addEventListener('click', () => $('#release-dialog').close());
  $('#cancel-release').addEventListener('click', () => $('#release-dialog').close());
  $('#confirm-release').addEventListener('click', () => { $('#release-dialog').close(); if (state.adminDraft) adminRelease(); else releaseProxies(); });
  $('#retry-release').addEventListener('click', releaseProxies);
  $('#people-search').addEventListener('input', renderPeople);
  $('#person-close').addEventListener('click', () => { state.person = ''; renderPeople(); });
  $('#person-release-all').addEventListener('click', () => requestAdminRelease(personProxies()));
  document.addEventListener('click', (event) => {
    const personButton = event.target.closest('[data-person]');
    if (personButton) { state.person = personButton.dataset.person; renderPeople(); $('#person-detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    const adminButton = event.target.closest('[data-admin-release]');
    if (adminButton) requestAdminRelease(state.inventory.filter((proxy) => proxy.status === 'em_uso' && Core.key(proxy) === adminButton.dataset.adminRelease));
    if (event.target.closest('[data-result-copy]')) copy(proxyText(state.allocation));
    if (event.target.closest('[data-result-download]')) download(proxyText(state.allocation), 'meus-proxies.txt');
    const copyButton = event.target.closest('[data-history-copy]');
    const downloadButton = event.target.closest('[data-history-download]');
    const id = copyButton?.dataset.historyCopy || downloadButton?.dataset.historyDownload;
    const batch = id && state.history.find((entry) => entry.requestId === id);
    if (batch && copyButton) copy(proxyText(batch.proxies));
    if (batch && downloadButton) download(proxyText(batch.proxies), 'proxies-' + batch.requestId.slice(-8) + '.txt');
    const releaseBatch = event.target.closest('[data-release-batch]');
    if (releaseBatch) { const selected = state.history.find((entry) => entry.requestId === releaseBatch.dataset.releaseBatch); if (selected) requestRelease(selected.proxies); }
    const releaseProxy = event.target.closest('[data-release-proxy]');
    if (releaseProxy) { const selected = state.history.flatMap((entry) => entry.proxies).find((proxy) => Core.key(proxy) === releaseProxy.dataset.releaseProxy && proxy.requestId === releaseProxy.dataset.releaseRequest); if (selected) requestRelease([selected]); }
  });
  $('#connection-sidebar').addEventListener('click', openConnection);
  $('#close-connection').addEventListener('click', () => $('#connection-dialog').close());
  $('#connection-form').addEventListener('submit', connect);
  $('#use-demo').addEventListener('click', switchDemo);
  $('#admin-login-form').addEventListener('submit', loginAdmin);
  $('#admin-logout').addEventListener('click', logoutAdmin);
  $('#import-form').addEventListener('submit', importProxies);
  $('#import-file').addEventListener('change', async (event) => {
    const file = event.target.files[0]; if (!file) return;
    try { if (file.size > 200000) throw new Error('Envie um arquivo de até 200 KB.'); $('#import-text').value = await file.text(); toast('Arquivo carregado. Confira a lista e adicione ao estoque.'); }
    catch (error) { feedback('#import-feedback', error.message, true); }
    finally { event.target.value = ''; }
  });
  $('#inventory-search').addEventListener('input', () => { state.inventoryPage = 0; renderInventory(); });
  $('#inventory-status').addEventListener('change', () => { state.inventoryPage = 0; renderInventory(); });
  $('#inventory-prev').addEventListener('click', () => { state.inventoryPage--; renderInventory(); });
  $('#inventory-next').addEventListener('click', () => { state.inventoryPage++; renderInventory(); });
  $('#refresh-admin').addEventListener('click', () => loadInventory(true).then(() => toast('Estoque atualizado.')).catch((error) => toast(error.message, true)));
  $('#export-txt').addEventListener('click', () => exportInventory(false));
  $('#export-csv').addEventListener('click', () => exportInventory(true));
  window.addEventListener('hashchange', navigate);
  window.addEventListener('storage', (event) => { if (event.key === 'pc.adminSession' && !event.newValue && state.adminKey && state.mode === 'remote') logoutAdmin(); });
  window.addEventListener('storage', (event) => { if (event.key === 'pc.demoInventory' && state.mode === 'demo') refresh().catch(() => {}); });
  setInterval(() => { if (!document.hidden && isConnected() && !state.loading && !$('#connection-dialog').open) refresh().catch(() => {}); }, 30000);

  $('#nick').value = state.pending?.nick || state.user?.nick || storage.read('nick');
  $('#history-nick').value = $('#nick').value;
  $('#protocol').value = state.pending?.protocol || 'all';
  try { setNickname($('#nick').value); } catch { /* O erro de armazenamento será informado ao retirar. */ }
  renderMode(); renderSummary(null); renderHistory(); navigate();
  if (state.pending) feedback('#allocation-error', 'Existe um pedido aguardando confirmação. Use “Recuperar meu pedido” para consultar a mesma reserva.', true);
  if (isConnected()) refresh().catch((error) => { toast(error.message, true); if (error.code === 'AUTH') { if (state.adminKey && state.accessKey === state.adminKey) logoutAdmin(); openConnection(); } });
  else if (state.page !== 'pacotes') openConnection();
})();
