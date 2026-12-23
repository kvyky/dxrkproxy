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
  const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
  const apiUrl = config.apiUrl || '';
  // Cada token vale para uma pessoa em um navegador; por isso o login fica salvo aqui até “Sair”.
  const saved = parse(storage.read('session'));
  const active = saved?.key && saved.user && saved.apiUrl === apiUrl ? saved : null;
  const state = {
    key: active?.key || '', user: active?.user || null, summary: null, history: [], inventory: [], people: [], tokens: [], person: '', adminDraft: null,
    pending: active ? parse(storage.session('pending')) : null, releasePending: active ? parse(storage.session('releasePending')) : null,
    allocation: null, page: 'retirar', inventoryPage: 0, loading: false, releasing: false,
    sequence: 0, applied: 0, epoch: 0
  };
  let toastTimer;
  const icon = (name) => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const formatDate = (value) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
  const proxyText = (proxies) => proxies.map((proxy) => (proxy.protocol || 'http') + '://' + Core.key(proxy)).join('\n');
  const isConnected = () => Boolean(apiUrl && state.key);
  const isAdmin = () => state.user?.role === 'ADMIN';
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

  async function api(action, values = {}) {
    const key = state.key;
    if (!apiUrl) throw Object.assign(new Error('O site ainda não foi ligado ao estoque. Avise o administrador.'), { code: 'CONFIG' });
    if (action !== 'activate' && !key) throw Object.assign(new Error('Entre com seu token para continuar.'), { code: 'AUTH' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch(apiUrl, {
        method: 'POST', credentials: 'omit', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...values, action, accessKey: key }), signal: controller.signal
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const result = await response.json();
      if (!result || typeof result.ok !== 'boolean') throw new Error('Resposta inválida.');
      if (!result.ok) throw Object.assign(new Error(result.message || 'Não foi possível concluir.'), { code: result.code || 'SERVER' });
      return result.data;
    } catch (error) {
      if (error.code === 'AUTH' && action !== 'activate' && key === state.key) { endSession(); openLogin(error.message); }
      if (typeof error.code === 'string') throw error;
      throw Object.assign(new Error('Não foi possível confirmar a resposta do servidor. Confira a conexão e tente novamente; o mesmo pedido não é cobrado duas vezes.'), { code: 'NETWORK' });
    } finally { clearTimeout(timeout); }
  }

  /* ---------- Login ---------- */
  function keepSession(key, session) {
    const user = { nick: session.nick, role: session.role, owner: session.owner, since: session.since };
    storage.write('session', JSON.stringify({ key, user, apiUrl }));
    state.key = key; state.user = user;
    renderUser();
  }

  function endSession() {
    storage.remove('session'); storage.session('pending', ''); storage.session('releasePending', '');
    Object.assign(state, { key: '', user: null, history: [], inventory: [], people: [], tokens: [], person: '', adminDraft: null, pending: null, releasePending: null, allocation: null, loading: false, releasing: false, applied: 0 });
    state.epoch++;
    $('#allocation-result').hidden = true; $('#new-tokens').hidden = true; $('#new-tokens-list').value = '';
    ['#people-body', '#person-body', '#inventory-body', '#tokens-body'].forEach((selector) => { $(selector).innerHTML = ''; });
    ['#release-feedback', '#admin-feedback', '#allocation-error', '#import-feedback', '#sync-feedback'].forEach((selector) => feedback(selector, ''));
    clearSync(); checker.reset();
    renderUser(); renderSummary(null); renderHistory(); navigate();
  }

  function openLogin(message = '') {
    feedback('#login-error', message, true);
    if (!$('#login-dialog').open) $('#login-dialog').showModal();
  }

  async function login(event) {
    event.preventDefault();
    const button = $('#login-button');
    feedback('#login-error', '');
    try {
      const token = $('#login-token').value.trim();
      const nick = Core.nickname($('#login-nick').value);
      // A chave deste navegador é salva antes do envio: se a resposta se perder, tentar de novo não perde o token.
      let sessionKey = storage.read('newKey');
      if (!sessionKey) {
        sessionKey = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
        storage.write('newKey', sessionKey);
      }
      setBusy(button, true);
      const result = await api('activate', { token, nick, sessionKey });
      keepSession(result.session.owner ? token : sessionKey, result.session);
      storage.remove('newKey');
      state.epoch++; state.applied = 0;
      state.history = result.history;
      $('#login-token').value = '';
      $('#login-dialog').close();
      renderSummary(result.summary); renderHistory();
      toast(`Bem-vindo, ${state.user.nick}. Seu login fica salvo neste navegador.`);
      if (isAdmin()) { if (['#admin', '#testar'].includes(location.hash)) navigate(); else location.hash = 'admin'; }
    } catch (error) { feedback('#login-error', error.message, true); }
    finally { setBusy(button, false); }
  }

  async function logout() {
    if (state.pending || state.releasePending || state.loading || state.releasing) { toast('Confirme suas operações pendentes antes de sair.', true); return; }
    try {
      await api('logout');
      endSession(); openLogin();
      toast('Você saiu. Para voltar, use o mesmo token e o mesmo nick.');
    } catch (error) { if (error.code !== 'AUTH') toast(error.message, true); }
  }

  function renderUser() {
    const user = state.user, connected = isConnected();
    $('#mode-banner').classList.toggle('connected', connected);
    $('#mode-banner').innerHTML = icon('lock') + `<span><strong>${connected ? 'Acesso liberado.' : apiUrl ? 'Entre com seu token.' : 'Site em configuração.'}</strong> ${connected ? 'As retiradas de todos usam o mesmo estoque.' : apiUrl ? 'Cada token vale para uma única pessoa.' : 'O estoque ainda não foi conectado.'}</span><button id="session-button" type="button">${connected ? 'Sair' : 'Entrar'} <span>↗</span></button>`;
    $('#session-button').addEventListener('click', () => connected ? logout() : openLogin());
    $('#connection-status').innerHTML = '<i class="status-dot"></i>' + (connected ? isAdmin() ? 'Administrador' : 'Conectado' : 'Token necessário');
    $('#connection-status .status-dot').style.background = connected ? '#75be94' : '#d8a854';
    $('#topbar-nick').textContent = user?.nick || 'Seu espaço';
    $('#user-avatar').textContent = user ? user.nick.slice(0, 1).toUpperCase() : '?';
    $('#nick').value = user?.nick || '';
    document.querySelectorAll('.nav-item[data-admin]').forEach((element) => { element.hidden = !isAdmin(); });
    $('#token-role-field').hidden = !user?.owner;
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
    
    $('#protocol').disabled = Boolean(state.pending) || state.loading;
    updateAllocationButton();
  }

  function updateAllocationButton() {
    const button = $('#allocate-button');
    button.querySelector('span').textContent = state.pending ? 'Recuperar meu pedido' : 'Retirar meus proxies';
    button.disabled = state.loading || state.releasing || Boolean(state.releasePending) || !isConnected() || (!state.pending && !$('#quantity').value);
    button.classList.toggle('busy', state.loading);
  }

  function applyResponse(result, sequence, epoch) {
    if (epoch !== state.epoch || sequence < state.applied) return false;
    state.applied = sequence;
    if (result.session) keepSession(state.key, result.session);
    if (result.summary) renderSummary(result.summary);
    if (result.history) { state.history = result.history; renderHistory(); }
    return true;
  }

  async function refresh(showToast = false) {
    if (!isConnected() || state.loading || state.releasing) return;
    const sequence = ++state.sequence, epoch = state.epoch;
    const result = await api('state');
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
    $('#pending-release-banner').hidden = !state.releasePending;
    $('#retry-release').disabled = state.releasing;
    if (!loggedIn) { $('#panel-title').textContent = 'Seus proxies, no seu painel.'; $('#history-list').innerHTML = ''; return; }
    const active = state.history.flatMap((batch) => batch.proxies);
    $('#panel-title').textContent = 'Seu painel, ' + state.user.nick + '.';
    $('#panel-greeting').textContent = state.user.nick;
    $('#panel-avatar').textContent = state.user.nick.slice(0, 1).toUpperCase();
    $('#panel-since').textContent = state.user.since ? 'Acesso ativado em ' + formatDate(state.user.since) : 'Administrador principal';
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
        const pendingRelease = { items: state.releaseDraft };
        storage.session('releasePending', JSON.stringify(pendingRelease)); state.releasePending = pendingRelease;
      }
      state.releasing = true; renderHistory(); updateAllocationButton();
      const sequence = ++state.sequence, epoch = state.epoch;
      const result = await api('release', { items: state.releasePending.items });
      storage.session('releasePending', ''); state.releasePending = null;
      applyResponse(result, sequence, epoch);
      state.allocation = null; $('#allocation-result').hidden = true;
      feedback('#release-feedback', `${result.released} ${result.released === 1 ? 'proxy devolvido' : 'proxies devolvidos'} ao estoque.${result.alreadyReleased ? ' ' + result.alreadyReleased + ' já estavam devolvidos; nenhuma reserva nova foi alterada.' : ''}`);
    } catch (error) {
      if (['VALIDATION', 'FORBIDDEN', 'NOT_FOUND'].includes(error.code)) { storage.session('releasePending', ''); state.releasePending = null; }
      feedback('#release-feedback', error.message + (state.releasePending ? ' Use “Confirmar devolução” para recuperar o resultado.' : ''), true);
    } finally { state.releasing = false; renderHistory(); updateAllocationButton(); }
  }

  async function submitAllocation(event) {
    event.preventDefault();
    if (state.loading) return;
    feedback('#allocation-error', '');
    try {
      if (!state.pending) {
        if (!isConnected()) { openLogin(); return; }
        const quantity = Number($('#quantity').value);
        const country = $('#country').value;
        if (!country) throw new Error('Selecione um país com pelo menos 5 proxies disponíveis.');
        if (!quantity) throw new Error('Selecione um pacote disponível.');
        // Persiste o ID antes de enviar. Uma resposta perdida nunca cria um segundo pacote.
        const requestId = crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const request = { quantity, country, protocol: $('#protocol').value, requestId };
        storage.session('pending', JSON.stringify(request));
        state.pending = request;
      }
      state.loading = true;
      updateQuantities();
      const sequence = ++state.sequence, epoch = state.epoch;
      const { country, quantity, protocol, requestId } = state.pending;
      const result = await api('allocate', { country, quantity, protocol: protocol || 'all', requestId });
      storage.session('pending', '');
      state.pending = null;
      applyResponse(result, sequence, epoch);
      renderResult(result.allocation, result.repeated);
      $('#allocation-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      toast(result.repeated ? 'Pedido recuperado. Nenhum pacote adicional foi retirado.' : `${quantity} proxies reservados para ${state.user.nick}.`);
    } catch (error) {
      if (['VALIDATION', 'INSUFFICIENT', 'CONFLICT', 'RELEASED'].includes(error.code)) {
        storage.session('pending', '');
        state.pending = null;
      }
      feedback('#allocation-error', error.message + (state.pending ? ' Seu pedido está salvo. Use “Recuperar meu pedido” para confirmar o resultado sem retirar outro pacote.' : ''), true);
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

  async function loadInventory(keepPage = false) {
    const epoch = state.epoch;
    const sequence = ++state.sequence;
    const result = await api('inventory');
    if (epoch !== state.epoch || !isAdmin()) return;
    state.inventory = result.proxies; state.people = result.people; state.tokens = result.tokens;
    if (!keepPage) state.inventoryPage = 0;
    applyResponse(result, sequence, epoch); renderInventory(); renderPeople(); renderTokens();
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

  function renderTokens() {
    const free = state.tokens.filter((token) => token.status === 'livre').length;
    $('#tokens-count').textContent = `${free} ${free === 1 ? 'livre' : 'livres'} de ${state.tokens.length}`;
    $('#tokens-body').innerHTML = state.tokens.length ? [...state.tokens].reverse().map((token) => {
      const allowed = token.role !== 'ADMIN' || state.user?.owner;
      const actions = !allowed ? '—' : (token.status === 'usado' ? `<button type="button" class="text-button" data-token-reset="${escape(token.id)}">Liberar novo login</button>` : token.status === 'cancelado' ? `<button type="button" class="text-button" data-token-reset="${escape(token.id)}">Reativar</button>` : '') + (token.status === 'cancelado' ? '' : ` <button type="button" class="text-button release-one" data-token-revoke="${escape(token.id)}">Cancelar</button>`);
      return `<tr><td>${escape(token.hint)}</td><td><span class="protocol-tag">${token.role === 'ADMIN' ? 'ADMIN' : 'AMIGO'}</span></td><td><span class="assignment-tag ${token.status === 'livre' ? 'available' : ''}">${escape(token.label)}</span></td><td>${token.usedAt ? formatDate(token.usedAt) : '—'}</td><td>${actions}</td></tr>`;
    }).join('') : '<tr><td colspan="5" class="empty-cell">Nenhum token criado.</td></tr>';
  }

  async function createTokens(event) {
    event.preventDefault();
    const button = $('#create-tokens');
    feedback('#admin-feedback', '');
    try {
      setBusy(button, true);
      const result = await api('tokens-create', { quantity: Number($('#token-quantity').value), role: state.user.owner ? $('#token-role').value : 'USER' });
      state.tokens = result.tokens; renderTokens();
      $('#new-tokens-list').value = result.created.join('\n'); $('#new-tokens').hidden = false;
    } catch (error) { feedback('#admin-feedback', error.message, true); }
    finally { setBusy(button, false); }
  }

  async function updateToken(id, operation) {
    try {
      const result = await api('token-update', { id, operation });
      state.tokens = result.tokens; renderTokens();
      toast(operation === 'revoke' ? 'Token cancelado. Os proxies dessa pessoa continuam reservados até você liberar.' : 'A pessoa pode entrar de novo com o mesmo token e o mesmo nick.');
    } catch (error) { toast(error.message, true); }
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
    $('#inventory-body').innerHTML = visible.length ? visible.map((proxy) => `<tr><td>${escape(Core.key(proxy))}</td><td><span class="protocol-tag">${escape((proxy.protocol || 'http').toUpperCase())}</span></td><td><span class="country-flag">${Core.flag(proxy.country)}</span>${escape(proxy.country)}</td><td><span class="assignment-tag ${proxy.status === 'disponivel' ? 'available' : ''}">${proxy.status === 'disponivel' ? 'Disponível' : 'Em uso por ' + escape(proxy.nick)}</span></td><td>${proxy.assignedAt ? formatDate(proxy.assignedAt) : '—'}</td><td>${proxy.status === 'em_uso' ? releaseButton(proxy) : `<button type="button" class="text-button" data-edit-proxy="${escape(Core.key(proxy))}" aria-label="Editar ${escape(Core.key(proxy))}">Editar</button>`}</td></tr>`).join('') : '<tr><td colspan="6" class="empty-cell">Nenhum proxy encontrado.</td></tr>';
    $('#inventory-visible').textContent = filtered.length ? `${start + 1}–${Math.min(start + pageSize, filtered.length)} de ${filtered.length} proxies` : '0 proxies';
    $('#inventory-prev').disabled = state.inventoryPage === 0;
    $('#inventory-next').disabled = state.inventoryPage >= pageCount - 1;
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

  const plural = (count, one, many) => `${count.toLocaleString('pt-BR')} ${count === 1 ? one : many}`;
  function syncReport(result, done) {
    return [
      plural(result.added, done ? 'novo adicionado' : 'novo para adicionar', done ? 'novos adicionados' : 'novos para adicionar'),
      plural(result.removed, done ? 'offline removido' : 'offline para remover', done ? 'offline removidos' : 'offline para remover'),
      plural(result.fixed, done ? 'país corrigido' : 'país para corrigir', done ? 'países corrigidos' : 'países para corrigir')
    ].join(', ') + `. ${plural(result.known, 'já estava', 'já estavam')} no estoque.` + (result.busy ? ` ${plural(result.busy, 'está em uso e não será alterado', 'estão em uso e não serão alterados')}.` : '') + ` Total: ${result.total.toLocaleString('pt-BR')}.`;
  }

  function clearSync() { state.syncText = ''; $('#sync-apply').hidden = true; $('#sync-cancel').hidden = true; }

  async function previewSync(event) {
    const file = event.target.files[0]; if (!file) return;
    clearSync(); feedback('#sync-feedback', 'Conferindo a lista…');
    try {
      if (file.size > 200000) throw new Error('Envie um arquivo de até 200 KB.');
      const text = await file.text();
      const result = await api('sync', { text, preview: true });
      const changes = result.added + result.removed + result.fixed;
      feedback('#sync-feedback', (changes ? 'Prévia: ' : 'Nada para mudar. ') + syncReport(result, false));
      if (changes) { state.syncText = text; $('#sync-apply').hidden = false; $('#sync-cancel').hidden = false; }
    } catch (error) { feedback('#sync-feedback', error.message, true); }
    finally { event.target.value = ''; }
  }

  async function applySync() {
    const button = $('#sync-apply');
    try {
      setBusy(button, true);
      const result = await api('sync', { text: state.syncText });
      clearSync(); feedback('#sync-feedback', 'Pronto: ' + syncReport(result, true));
      await loadInventory();
    } catch (error) { feedback('#sync-feedback', error.message, true); }
    finally { setBusy(button, false); }
  }

  function openEdit(address) {
    const proxy = state.inventory.find((item) => Core.key(item) === address); if (!proxy) return;
    state.editing = proxy;
    $('#edit-title').textContent = `${proxy.protocol || 'http'}://${address}`;
    $('#edit-country').value = proxy.country;
    $('#country-names').innerHTML = Core.countryNames().map((name) => `<option value="${escape(name)}"></option>`).join('');
    $('#edit-remove').textContent = 'Remover do estoque'; state.confirmRemove = false;
    feedback('#edit-error', ''); $('#edit-dialog').showModal();
  }

  async function editProxy(operation) {
    const button = operation === 'remove' ? $('#edit-remove') : $('#edit-save');
    if (operation === 'remove' && !state.confirmRemove) { state.confirmRemove = true; button.textContent = 'Confirmar remoção'; return; }
    try {
      setBusy(button, true);
      const { ip, port } = state.editing;
      await api('proxy-edit', { operation, ip, port, country: $('#edit-country').value });
      $('#edit-dialog').close();
      toast(operation === 'remove' ? 'Proxy removido do estoque.' : 'País corrigido.');
      await loadInventory(true);
    } catch (error) { feedback('#edit-error', error.message, true); }
    finally { setBusy(button, false); }
  }

  function exportInventory(csv) {
    if (!isAdmin()) return;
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
    state.page = page === 'pacotes' || (['admin', 'testar'].includes(page) && isAdmin()) ? page : 'retirar';
    document.querySelectorAll('.page').forEach((element) => { element.hidden = element.id !== 'page-' + state.page; });
    document.querySelectorAll('[data-page]').forEach((element) => {
      const active = element.dataset.page === state.page;
      element.classList.toggle('active', active);
      if (active) element.setAttribute('aria-current', 'page'); else element.removeAttribute('aria-current');
    });
    const names = { retirar: 'Retirar proxies', pacotes: 'Meu painel', admin: 'Administração', testar: 'Testar proxies' };
    $('#breadcrumb-page').textContent = names[state.page];
    document.title = names[state.page] + ' · ' + (config.groupName || 'dxrkProxy');
    if (state.page === 'pacotes') refresh().catch((error) => toast(error.message, true));
    if (state.page === 'testar') checker.open();
    if (state.page === 'admin') loadInventory().catch((error) => toast(error.message, true));
  }

  $('#allocation-form').addEventListener('submit', submitAllocation);
  $('#country').addEventListener('change', () => { updateQuantities(); feedback('#allocation-error', ''); });
  $('#protocol').addEventListener('change', () => { renderSummary(state.summary); feedback('#allocation-error', ''); });
  $('#countries-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-country]');
    if (!button || button.disabled || state.pending) return;
    $('#country').value = button.dataset.country; updateQuantities(); $('#quantity').focus();
  });
  $('#refresh-main').addEventListener('click', async () => {
    const button = $('#refresh-main'); setBusy(button, true);
    try { if (!isConnected()) openLogin(); else await refresh(true); } catch (error) { toast(error.message, true); } finally { setBusy(button, false); }
  });
  $('#panel-enter').addEventListener('click', () => openLogin());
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
  $('#login-form').addEventListener('submit', login);
  $('#close-login').addEventListener('click', () => $('#login-dialog').close());
  $('#token-form').addEventListener('submit', createTokens);
  $('#copy-tokens').addEventListener('click', () => copy($('#new-tokens-list').value));
  $('#close-tokens').addEventListener('click', () => { $('#new-tokens').hidden = true; $('#new-tokens-list').value = ''; });
  $('#tokens-body').addEventListener('click', (event) => {
    const reset = event.target.closest('[data-token-reset]'), revoke = event.target.closest('[data-token-revoke]');
    if (reset) updateToken(reset.dataset.tokenReset, 'reset');
    if (revoke) updateToken(revoke.dataset.tokenRevoke, 'revoke');
  });
  $('#import-form').addEventListener('submit', importProxies);
  $('#import-file').addEventListener('change', async (event) => {
    const file = event.target.files[0]; if (!file) return;
    try { if (file.size > 200000) throw new Error('Envie um arquivo de até 200 KB.'); $('#import-text').value = await file.text(); toast('Arquivo carregado. Confira a lista e adicione ao estoque.'); }
    catch (error) { feedback('#import-feedback', error.message, true); }
    finally { event.target.value = ''; }
  });
  $('#sync-file').addEventListener('change', previewSync);
  $('#sync-apply').addEventListener('click', applySync);
  $('#sync-cancel').addEventListener('click', () => { clearSync(); feedback('#sync-feedback', ''); });
  $('#edit-form').addEventListener('submit', (event) => { event.preventDefault(); editProxy('country'); });
  $('#edit-remove').addEventListener('click', () => editProxy('remove'));
  $('#close-edit').addEventListener('click', () => $('#edit-dialog').close());
  $('#inventory-body').addEventListener('click', (event) => { const button = event.target.closest('[data-edit-proxy]'); if (button) openEdit(button.dataset.editProxy); });
  $('#inventory-search').addEventListener('input', () => { state.inventoryPage = 0; renderInventory(); });
  $('#inventory-status').addEventListener('change', () => { state.inventoryPage = 0; renderInventory(); });
  $('#inventory-prev').addEventListener('click', () => { state.inventoryPage--; renderInventory(); });
  $('#inventory-next').addEventListener('click', () => { state.inventoryPage++; renderInventory(); });
  $('#refresh-admin').addEventListener('click', () => loadInventory(true).then(() => toast('Estoque atualizado.')).catch((error) => toast(error.message, true)));
  $('#export-txt').addEventListener('click', () => exportInventory(false));
  $('#export-csv').addEventListener('click', () => exportInventory(true));
  window.addEventListener('hashchange', navigate);
  // Outra aba entrou ou saiu: recarrega com o login atual.
  window.addEventListener('storage', (event) => { if (event.key === 'pc.session' && (parse(event.newValue)?.key || '') !== state.key) location.reload(); });
  setInterval(() => { if (!document.hidden && isConnected() && !state.loading) refresh().catch(() => {}); }, 60000);

  const checker = window.DxrkChecker({ Core, $, api, escape, icon, setBusy, feedback, toast, download, isAdmin, getInventory: () => state.inventory, reloadInventory: () => loadInventory(true) });
  $('#protocol').value = state.pending?.protocol || 'all';
  renderUser(); renderSummary(null); renderHistory(); navigate();
  if (state.pending) feedback('#allocation-error', 'Existe um pedido aguardando confirmação. Use “Recuperar meu pedido” para consultar a mesma reserva.', true);
  if (isConnected()) { if (state.page !== 'pacotes') refresh().catch((error) => toast(error.message, true)); }
  else openLogin();
})();
