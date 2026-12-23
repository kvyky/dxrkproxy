/* Página "Testar proxies": comanda o testador local e guarda os resultados no estoque. */
'use strict';
window.DxrkChecker = function ({ Core, $, api, escape, icon, setBusy, feedback, toast, getInventory, reloadInventory, isAdmin, download }) {
  const ENGINE = 'http://127.0.0.1:5000';
  const BATCH = 20, PARALLEL = 3, SAVE_EVERY = 25000, MAX_LINES = 1500;
  const PROTOCOLS = ['http', 'https', 'socks4', 'socks5'];
  const names = new Map();
  let regions; try { regions = new Intl.DisplayNames(['pt-BR'], { type: 'region' }); } catch { /* Usa o nome recebido. */ }
  let run = null;

  const engine = async (path, body, timeout = 120000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(ENGINE + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal } : { signal: controller.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    } finally { clearTimeout(timer); }
  };

  // Nome do país igual ao do estoque: BR e Brazil viram Brasil.
  function countryName(result) {
    const source = result.countryCode || (result.country && result.country !== '—' ? result.country : 'ZZ');
    if (!names.has(source)) {
      let name = 'Não identificado';
      const candidates = [source];
      if (/^[A-Z]{2}$/.test(source)) candidates.push((regions?.of(source) || '').replace(/[’]/g, "'"), result.country || '');
      for (const candidate of candidates) {
        try { const parsed = Core.parseImport('192.0.2.1:1:' + candidate)[0].country; if (parsed !== source || source.length > 2) { name = parsed; break; } } catch { /* Tenta o próximo nome. */ }
      }
      names.set(source, name);
    }
    return names.get(source);
  }

  function parseLines(text) {
    const items = new Map();
    let ignored = 0, repeated = 0;
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const value = line.trim().split(/\s+/)[0];
      if (!value || value[0] === '#' || /^proxy$/i.test(value)) continue;
      const match = value.match(/^(?:(https?|socks4|socks5h?):\/\/)?(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})(?::[^\d:@]+)?$/i);
      let address;
      try { address = match && Core.parseImport(`${match[2]}:${match[3]}:ZZ`)[0]; } catch { address = null; }
      if (!address) { ignored++; continue; }
      const scheme = match[1] ? match[1].toLowerCase().replace('socks5h', 'socks5') + '://' : '';
      const key = scheme + Core.key(address);
      if (items.has(key)) repeated++; else items.set(key, key);
    }
    return { items: [...items.keys()], ignored, repeated };
  }

  const number = (value) => value.toLocaleString('pt-BR');
  const isRunning = () => Boolean(run && !run.finished);

  async function checkEngine(announce = true) {
    try {
      const health = await engine('/health', null, 60000);
      if (health.service !== 'dxrk-checker') throw new Error('versão antiga');
      $('#engine-status').innerHTML = `<i class="status-dot ${health.internet ? 'on' : 'off'}"></i>` + (health.internet ? 'Testador ligado neste computador' : 'Testador ligado, mas este computador está sem internet');
      $('#engine-help').hidden = true;
      return health;
    } catch {
      $('#engine-status').innerHTML = '<i class="status-dot off"></i>Testador desligado';
      $('#engine-help').hidden = false;
      if (announce) feedback('#checker-message', 'Não encontrei o testador neste computador. Abra o iniciar.bat e tente de novo.', true);
      return null;
    }
  }

  function render() {
    const results = run?.online || [];
    const total = run?.total || 0, tested = run?.tested || 0;
    $('#check-tested').textContent = `${number(tested)} / ${number(total)}`;
    $('#check-online').textContent = number(results.length);
    $('#check-offline').textContent = number(tested - results.length);
    $('#check-saved').textContent = number(run?.saved.added || 0);
    $('#check-progress').max = Math.max(1, total); $('#check-progress').value = tested;
    $('#check-start').hidden = $('#check-stock').hidden = isRunning();
    $('#check-stop').hidden = !isRunning();
    $('#check-input').disabled = $('#check-file').disabled = $('#check-protocol').disabled = isRunning();
    $('#check-download').disabled = !results.length;
    $('#check-save').hidden = isRunning() || !run?.queue.length;
    const open = new Set([...document.querySelectorAll('#check-results details[open]')].map((element) => element.dataset.name));
    const countries = new Map();
    for (const result of results) {
      if (!countries.has(result.country)) countries.set(result.country, []);
      countries.get(result.country).push(result);
    }
    const last = 'Não identificado';
    $('#check-results').innerHTML = countries.size ? [...countries].sort(([a, x], [b, y]) => (a === last) - (b === last) || y.length - x.length || a.localeCompare(b, 'pt-BR')).map(([name, list]) => {
      const counts = PROTOCOLS.map((protocol) => [protocol, list.filter((item) => item.protocol === protocol)]).filter(([, items]) => items.length);
      return `<details class="check-country" data-name="${escape(name)}" ${open.has(name) ? 'open' : ''}><summary><span class="country-flag">${Core.flag(name)}</span><strong>${escape(name)}</strong><span class="check-tags">${counts.map(([protocol, items]) => `<span class="protocol-tag">${number(items.length)} ${protocol.toUpperCase()}</span>`).join('')}</span></summary>${counts.map(([protocol, items]) => `<h4>${protocol.toUpperCase()}</h4><ul>${[...items].sort((a, b) => a.ms - b.ms).map((item) => `<li><code>${escape(item.address)}</code><span>${escape(item.quality)} · ${number(item.ms)} ms${item.city && item.city !== '—' ? ' · ' + escape(item.city) : ''}</span></li>`).join('')}</ul>`).join('')}</details>`;
    }).join('') : `<div class="empty-state">${icon('globe')}<h3>${isRunning() ? 'Procurando proxies online…' : 'Nenhuma proxy online ainda'}</h3><p>As online aparecem aqui, separadas por país e protocolo.</p></div>`;
  }

  function saveMessage(current) {
    const saved = current.saved;
    const parts = [`${number(saved.added)} ${saved.added === 1 ? 'nova no estoque' : 'novas no estoque'}`, `${number(saved.known)} já ${saved.known === 1 ? 'estava' : 'estavam'} lá`];
    if (saved.fixed) parts.push(`${number(saved.fixed)} ${saved.fixed === 1 ? 'país corrigido' : 'países corrigidos'}`);
    if (saved.removed) parts.push(`${number(saved.removed)} offline ${saved.removed === 1 ? 'removida' : 'removidas'} do estoque`);
    if (saved.busy) parts.push(`${number(saved.busy)} em uso, sem alteração`);
    return parts.join(' · ');
  }

  // Uma gravação por vez. O que falhar continua na fila e vai na próxima.
  function flush(current) {
    current.saving = (current.saving || Promise.resolve()).then(async () => {
      while (current.queue.length) {
        const lines = current.queue.slice(0, MAX_LINES);
        const result = await api('sync', { text: lines.join('\n') });
        current.queue.splice(0, lines.length);
        for (const field of ['added', 'known', 'fixed', 'removed', 'busy']) current.saved[field] += result[field];
        if (run === current) render();
      }
      current.saveError = '';
    }).catch((error) => { current.saveError = error.message; });
    return current.saving;
  }

  async function testAll(current, items, protocol, onResult) {
    let next = 0;
    async function worker() {
      while (!current.stopped && next < items.length) {
        const batch = items.slice(next, next + BATCH); next += BATCH;
        const results = await engine('/check', { proxies: batch, protocol });
        for (const result of results) onResult(result);
        render();
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  }

  async function start(fromStock) {
    if (isRunning() || !isAdmin()) return;
    const button = fromStock ? $('#check-stock') : $('#check-start');
    feedback('#checker-message', '');
    setBusy(button, true);
    let current;
    try {
      const health = await checkEngine();
      if (!health) return;
      if (!health.internet) throw new Error('Este computador está sem internet. O teste marcaria tudo como offline.');
      const auto = $('#check-auto').checked;
      if (fromStock || auto) await reloadInventory();
      const stock = new Map(getInventory().map((proxy) => [Core.key(proxy), proxy]));
      const parsed = fromStock ? { items: getInventory().filter((proxy) => proxy.status === 'disponivel').map((proxy) => `${proxy.protocol || 'http'}://${Core.key(proxy)}`), ignored: 0, repeated: 0 } : parseLines($('#check-input').value);
      if (!parsed.items.length) throw new Error(fromStock ? 'Não há proxies disponíveis para testar.' : 'Cole pelo menos uma proxy no formato ip:porta.' + (parsed.ignored ? ' As linhas enviadas têm senha ou formato inválido.' : ''));
      const protocol = $('#check-protocol').value;
      current = run = { total: parsed.items.length, tested: 0, online: [], queue: [], saved: { added: 0, known: 0, fixed: 0, removed: 0, busy: 0 }, stopped: false, finished: false, auto: fromStock || auto };
      const suspects = [];
      const line = (result) => `${result.protocol}://${result.address}\tOnline\t${result.country}`;
      const accept = (result) => {
        const item = { address: result.proxy.replace(/^\w+:\/\//, ''), protocol: result.protocol.replace('socks5h', 'socks5'), country: countryName(result), city: result.city, ms: result.ms, quality: result.quality };
        current.online.push(item); current.queue.push(line(item));
      };
      const extra = [parsed.repeated && `${number(parsed.repeated)} repetidas ignoradas`, parsed.ignored && `${number(parsed.ignored)} linhas com senha ou formato inválido ignoradas`].filter(Boolean).join(' · ');
      feedback('#checker-message', `Testando ${number(parsed.items.length)} proxies. Pode usar outras páginas do site, mas não feche esta aba.${extra ? ' ' + extra + '.' : ''}`);
      render();
      const timer = setInterval(() => { if (current.auto && current.queue.length) flush(current); }, SAVE_EVERY);
      try {
        await testAll(current, parsed.items, protocol, (result) => {
          current.tested++;
          if (result.status === 'Online') { accept(result); return; }
          const address = result.proxy.replace(/^\w+:\/\//, ''), known = stock.get(address);
          const scheme = result.proxy.includes('://') ? result.proxy.split(':')[0] : protocol;
          // Só interessa a offline que está no estoque com o mesmo protocolo e sem dono.
          if (known && known.status === 'disponivel' && (scheme === 'auto' || scheme.replace('socks5h', 'socks5') === known.protocol)) suspects.push(`${known.protocol}://${address}`);
        });
        if (current.auto && !current.stopped && suspects.length) {
          feedback('#checker-message', `Conferindo de novo ${number(suspects.length)} que falharam e estão no estoque…`);
          const dead = [];
          await testAll(current, suspects, 'http', (result) => { if (result.status === 'Online') accept(result); else dead.push(`${result.proxy}\tOffline\t`); });
          const again = await engine('/health', null, 60000);
          if (!again.internet) throw new Error('A internet deste computador caiu durante o teste. Nada foi removido do estoque.');
          if (!current.stopped) current.queue.push(...dead);
        }
      } finally { clearInterval(timer); }
      if (current.auto) for (let attempt = 0; attempt < 3 && current.queue.length; attempt++) await flush(current);
    } catch (error) {
      const lost = current && !current.finished && (error.name === 'AbortError' || error instanceof TypeError);
      if (current) { current.stopped = true; current.failure = lost ? 'O testador parou de responder.' : error.message; if (current.auto) await flush(current); }
      else feedback('#checker-message', error.message, true);
    } finally {
      setBusy(button, false);
      if (current) {
        current.finished = true; render();
        const status = current.failure ? current.failure + ' Resultados parciais mantidos.' : current.stopped ? 'Teste parado.' : 'Teste concluído.';
        feedback('#checker-message', `${status} ${number(current.online.length)} online de ${number(current.tested)} testadas. ` + (current.auto ? saveMessage(current) + '.' : 'Nada foi enviado ao estoque ainda.') + (current.queue.length && current.auto ? ` Faltou enviar ${number(current.queue.length)}: ${current.saveError || 'tente de novo'}.` : ''), Boolean(current.failure || (current.auto && current.queue.length)));
        if (current.auto) { reloadInventory().catch(() => {}); if (!current.failure) toast('Teste concluído. ' + saveMessage(current) + '.'); }
      }
    }
  }

  async function saveNow() {
    const current = run; if (!current) return;
    setBusy($('#check-save'), true);
    await flush(current);
    setBusy($('#check-save'), false); render();
    feedback('#checker-message', current.queue.length ? current.saveError : saveMessage(current) + '.', Boolean(current.queue.length));
    reloadInventory().catch(() => {});
  }

  $('#check-start').addEventListener('click', () => start(false));
  $('#check-stock').addEventListener('click', () => start(true));
  $('#check-stop').addEventListener('click', () => { if (run) { run.stopped = true; feedback('#checker-message', 'Parando depois do lote atual…'); } });
  $('#check-save').addEventListener('click', saveNow);
  $('#engine-retry').addEventListener('click', () => checkEngine());
  $('#check-download').addEventListener('click', () => download(['Proxy\tStatus\tPaís', ...run.online.map((item) => `${item.protocol}://${item.address}\tOnline\t${item.country}`)].join('\n'), 'proxies-online.txt'));
  $('#check-file').addEventListener('change', async (event) => {
    const file = event.target.files[0]; if (!file) return;
    try { $('#check-input').value = await file.text(); const parsed = parseLines($('#check-input').value); feedback('#checker-message', `${number(parsed.items.length)} proxies carregadas.`); }
    catch { feedback('#checker-message', 'Não foi possível ler o arquivo.', true); }
    finally { event.target.value = ''; }
  });
  window.addEventListener('beforeunload', (event) => { if (isRunning()) event.preventDefault(); });
  render();
  return { open: () => { if (!isRunning()) checkEngine(false); }, reset: () => { if (run) run.stopped = true; run = null; $('#check-input').value = ''; feedback('#checker-message', ''); render(); } };
};
