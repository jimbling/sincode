(() => {
  'use strict';

  /* ---------------------------------------------------------------- */
  /* Helper                                                           */
  /* ---------------------------------------------------------------- */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const TOKEN = (document.querySelector('meta[name="api-token"]') || {}).content || '';

  const svgIcon = (name, cls = 'icon') =>
    `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

  const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

  /* ---------------------------------------------------------------- */
  /* Elemen                                                           */
  /* ---------------------------------------------------------------- */

  const fatalError = $('#fatalError');
  const configPath = $('#configPath');
  const refreshBtn = $('#refreshBtn');
  const addBtn = $('#addBtn');
  const emptyAddBtn = $('#emptyAddBtn');
  const providerList = $('#providerList');
  const emptyState = $('#emptyState');
  const emptyTitle = $('#emptyTitle');
  const emptyMessage = $('#emptyMessage');
  const resultInfo = $('#resultInfo');
  const searchInput = $('#searchInput');
  const statTotal = $('#statTotal');
  const statActive = $('#statActive');
  const statInactive = $('#statInactive');
  const statModels = $('#statModels');
  const statModelsSub = $('#statModelsSub');
  const countAll = $('#countAll');
  const countActive = $('#countActive');
  const countInactive = $('#countInactive');

  const defaultCurrent = $('#defaultCurrent');
  const defaultBadge = $('#defaultBadge');
  const defaultHint = $('#defaultHint');
  const defaultForm = $('#defaultForm');
  const defaultSelect = $('#defaultSelect');
  const saveDefaultBtn = $('#saveDefaultBtn');
  const warningList = $('#warningList');
  const syncWrap = $('#syncWrap');
  const syncAgents = $('#syncAgents');

  const providerDialog = $('#providerDialog');
  const providerForm = $('#providerForm');
  const providerDialogTitle = $('#providerDialogTitle');
  const providerDialogSub = $('#providerDialogSub');
  const closeProviderDialog = $('#closeProviderDialog');
  const cancelProviderBtn = $('#cancelProviderBtn');
  const saveProviderBtn = $('#saveProviderBtn');
  const formError = $('#formError');
  const fName = $('#fName');
  const fId = $('#fId');
  const fIdHint = $('#fIdHint');
  const fBaseUrl = $('#fBaseUrl');
  const fApiKey = $('#fApiKey');
  const toggleKeyBtn = $('#toggleKeyBtn');
  const apiKeyHint = $('#apiKeyHint');
  const fEnabled = $('#fEnabled');
  const fetchModelsBtn = $('#fetchModelsBtn');
  const fetchStatus = $('#fetchStatus');
  const modelRows = $('#modelRows');
  const addModelBtn = $('#addModelBtn');

  const fetchDialog = $('#fetchDialog');
  const fetchDialogSub = $('#fetchDialogSub');
  const closeFetchDialog = $('#closeFetchDialog');
  const cancelFetchBtn = $('#cancelFetchBtn');
  const confirmFetchBtn = $('#confirmFetchBtn');
  const fetchSearch = $('#fetchSearch');
  const fetchList = $('#fetchList');
  const fetchEmpty = $('#fetchEmpty');
  const fetchCount = $('#fetchCount');
  const fetchSelectAll = $('#fetchSelectAll');
  const fetchSelectNone = $('#fetchSelectNone');

  const confirmDialog = $('#confirmDialog');
  const confirmTitle = $('#confirmTitle');
  const confirmMessage = $('#confirmMessage');
  const closeConfirmDialog = $('#closeConfirmDialog');
  const cancelConfirmBtn = $('#cancelConfirmBtn');
  const confirmDeleteBtn = $('#confirmDeleteBtn');

  const testDialog = $('#testDialog');
  const testDialogSub = $('#testDialogSub');
  const testModelSelect = $('#testModelSelect');
  const testResult = $('#testResult');
  const testBadge = $('#testBadge');
  const testTime = $('#testTime');
  const testSummary = $('#testSummary');
  const testDetail = $('#testDetail');
  const closeTestDialog = $('#closeTestDialog');
  const closeTestBtn = $('#closeTestBtn');
  const retestBtn = $('#retestBtn');
  const copyTestBtn = $('#copyTestBtn');

  /* ---------------------------------------------------------------- */
  /* State                                                            */
  /* ---------------------------------------------------------------- */

  let state = null;
  let filter = 'all';
  let search = '';
  let editingId = null;
  let idTouched = false;
  let submitting = false;
  let modelRowSeq = 0;
  let pendingDeleteId = null;
  let fetchCandidates = [];
  let fetchFilter = '';
  let autoOpenAdd = new URLSearchParams(window.location.search).get('dialog') === 'add';
  let testProviderId = null;
  let testResultData = null;
  let testRequestSeq = 0;

  /* ---------------------------------------------------------------- */
  /* API                                                              */
  /* ---------------------------------------------------------------- */

  async function apiRequest(method, path, body) {
    const headers = { 'X-Api-Token': TOKEN, Accept: 'application/json' };
    const options = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, options);
    } catch {
      throw new Error('Tidak dapat terhubung ke tool. Pastikan jendela terminal masih berjalan.');
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* respons bukan JSON */
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `Permintaan gagal (HTTP ${res.status}).`);
    }
    return data;
  }

  const apiGet = (path) => apiRequest('GET', path);
  const apiPost = (path, body) => apiRequest('POST', path, body);

  /* ---------------------------------------------------------------- */
  /* Toast & busy                                                     */
  /* ---------------------------------------------------------------- */

  function toast(message, type = 'success') {
    const wrap = document.createElement('div');
    wrap.className = `toast toast-${type}`;
    wrap.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const iconName = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
    wrap.innerHTML =
      `${svgIcon(iconName)}<div class="toast-text"></div>` +
      `<button type="button" class="toast-close" aria-label="Tutup notifikasi">${svgIcon('x', 'icon icon-sm')}</button>`;
    $('.toast-text', wrap).textContent = message;
    const remove = () => {
      if (!wrap.isConnected) return;
      wrap.classList.add('is-leaving');
      setTimeout(() => wrap.remove(), 180);
    };
    $('.toast-close', wrap).addEventListener('click', remove);
    $('#toasts').appendChild(wrap);
    setTimeout(remove, type === 'error' ? 8000 : 4500);
  }

  function setBusy(btn, busy, busyText = 'Memproses…') {
    const span = btn.querySelector('span');
    const use = btn.querySelector('use');
    if (busy) {
      btn.dataset.idleLabel = span ? span.textContent : '';
      btn.dataset.idleIcon = use ? use.getAttribute('href') || '' : '';
      if (use) use.setAttribute('href', '#i-refresh');
      if (span) span.textContent = busyText;
    } else {
      if (span && btn.dataset.idleLabel !== undefined) span.textContent = btn.dataset.idleLabel;
      if (use && btn.dataset.idleIcon) use.setAttribute('href', btn.dataset.idleIcon);
    }
    btn.disabled = busy;
    btn.classList.toggle('is-busy', busy);
  }

  /* ---------------------------------------------------------------- */
  /* Load & render state                                              */
  /* ---------------------------------------------------------------- */

  async function loadState() {
    try {
      const data = await apiGet('/api/state');
      fatalError.hidden = true;
      applyState(data.state);
    } catch (err) {
      if (state) toast(err.message, 'error');
      else showFatal(err.message);
    }
  }

  function showFatal(message) {
    fatalError.hidden = false;
    fatalError.textContent = message;
    providerList.innerHTML = '';
    emptyState.hidden = true;
    resultInfo.textContent = '';
    warningList.hidden = true;
  }

  function applyState(nextState) {
    state = nextState;
    configPath.textContent = state.configPath;
    renderStats();
    renderDefaultPanel();
    renderProviders();
    if (autoOpenAdd) {
      autoOpenAdd = false;
      openProviderDialog(null);
    }
  }

  function renderStats() {
    const t = state.totals;
    statTotal.textContent = t.providers;
    statActive.textContent = t.active;
    statInactive.textContent = t.inactive;
    statModels.textContent = t.activeModels;
    statModelsSub.textContent = `dari ${t.models} model`;
    countAll.textContent = t.providers;
    countActive.textContent = t.active;
    countInactive.textContent = t.inactive;
  }

  function renderDefaultPanel() {
    const hasDefault = Boolean(state.defaultModel);
    defaultCurrent.textContent = hasDefault ? state.defaultModel : 'Belum diatur';

    defaultBadge.hidden = false;
    defaultBadge.className = 'badge';
    defaultHint.classList.remove('is-danger');
    if (!hasDefault) {
      defaultBadge.classList.add('badge-warn');
      defaultBadge.textContent = 'Belum diatur';
      defaultHint.textContent = 'Pilih salah satu model dari provider aktif di bawah, lalu klik Simpan.';
    } else if (state.defaultValid) {
      defaultBadge.classList.add('badge-ok');
      defaultBadge.textContent = 'Tersedia';
      defaultHint.textContent = 'Model ini dipakai OpenCode saat memulai sesi baru.';
    } else {
      defaultBadge.classList.add('badge-danger');
      defaultBadge.textContent = 'Tidak tersedia';
      defaultHint.textContent = `Tidak tersedia: ${state.defaultReason}`;
      defaultHint.classList.add('is-danger');
    }

    defaultSelect.innerHTML = '';
    defaultSelect.appendChild(new Option('— Pilih model —', ''));
    for (const provider of state.modelOptions) {
      if (!provider.models.length) continue;
      const group = document.createElement('optgroup');
      group.label = `${provider.name} (${provider.id})`;
      for (const model of provider.models) {
        const label = model.name && model.name !== model.id ? `${model.name} — ${model.id}` : model.id;
        group.appendChild(new Option(label, `${provider.id}/${model.id}`));
      }
      defaultSelect.appendChild(group);
    }

    const hasOptions = defaultSelect.options.length > 1;
    if (state.defaultValid && hasDefault) {
      defaultSelect.value = state.defaultModel;
      if (!defaultSelect.value) defaultSelect.value = '';
    } else {
      defaultSelect.value = '';
    }
    defaultSelect.disabled = !hasOptions;
    saveDefaultBtn.disabled = !hasOptions;

    const extraWarnings = state.warnings.filter((w) => w.kind !== 'default');
    syncWrap.hidden = !extraWarnings.some((w) => w.kind === 'agent');
    warningList.innerHTML = '';
    warningList.hidden = extraWarnings.length === 0;
    for (const warning of extraWarnings) {
      const li = document.createElement('li');
      li.innerHTML = `${svgIcon('alert')}<span></span>`;
      $('span', li).textContent = warning.message;
      warningList.appendChild(li);
    }
  }

  function formatTokens(n) {
    return `${Number(n).toLocaleString('id-ID')} token`;
  }

  function providerCardHtml(p) {
    const models = p.models.filter((m) => !m.disabled);
    const shown = models.slice(0, 5);
    const rest = models.slice(5);
    let chips = shown
      .map((m) => {
        const title = m.context ? `${m.id} • ${formatTokens(m.context)} context` : m.id;
        return `<span class="chip" title="${esc(title)}">${esc(m.name)}</span>`;
      })
      .join('');
    if (!models.length) {
      chips = `<span class="chip">${p.models.length ? 'Semua model dinonaktifkan' : 'Belum ada model'}</span>`;
    }
    const more = rest.length
      ? `<span class="chip chip-more" title="${esc(rest.map((m) => m.id).join(', '))}">+${rest.length} lainnya</span>`
      : '';
    const keyRow = p.hasApiKey
      ? `<div class="meta-row">${svgIcon('key')}<span class="meta-value" title="${esc(p.apiKeyHint)}">${esc(p.apiKeyHint)}</span></div>`
      : `<div class="meta-row">${svgIcon('key')}<span class="meta-value is-plain">Tanpa API key</span></div>`;

    const toggleLabel = p.enabled
      ? `Provider ${p.name} aktif, klik untuk menonaktifkan`
      : `Provider ${p.name} nonaktif, klik untuk mengaktifkan`;

    return `
      <article class="provider-card${p.enabled ? '' : ' is-off'}" data-provider-id="${esc(p.id)}">
        <div class="provider-head">
          <div class="provider-title">
            <h2 class="provider-name">${esc(p.name)}${p.enabled ? '' : ' <span class="badge badge-muted">Nonaktif</span>'}</h2>
            <span class="provider-id">${esc(p.id)}</span>
          </div>
          <div class="switch-wrap${p.enabled ? ' is-on' : ''}">
            <span class="switch-label" aria-hidden="true">${p.enabled ? 'Aktif' : 'Nonaktif'}</span>
            <button type="button" class="switch" role="switch" aria-checked="${p.enabled}" aria-label="${esc(toggleLabel)}" title="${p.enabled ? 'Klik untuk menonaktifkan' : 'Klik untuk mengaktifkan'}" data-action="toggle"></button>
          </div>
        </div>
        <div class="provider-meta">
          <div class="meta-row">${svgIcon('plug')}<span class="meta-value" title="${esc(p.baseURL)}">${esc(p.baseURL || 'Base URL belum diisi')}</span></div>
          ${keyRow}
        </div>
        <div class="provider-models" aria-label="Model: ${esc(p.name)}">${chips}${more}</div>
        <div class="provider-foot">
          <span class="hint">${models.length} model</span>
          <div class="provider-foot-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="test" title="Kirim satu prompt chat singkat ke model pertama provider">${svgIcon('plug', 'icon icon-sm')}<span>Tes koneksi</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="edit">${svgIcon('pencil', 'icon icon-sm')}<span>Edit</span></button>
            <button type="button" class="icon-btn is-danger" data-action="delete" aria-label="Hapus provider ${esc(p.name)}" title="Hapus provider">${svgIcon('trash')}</button>
          </div>
        </div>
      </article>`;
  }

  function renderProviders() {
    if (!state) return;
    const all = state.providers;
    const q = search.trim().toLowerCase();

    const visible = all.filter((p) => {
      if (filter === 'active' && !p.enabled) return false;
      if (filter === 'inactive' && p.enabled) return false;
      if (!q) return true;
      const haystack = [p.id, p.name, p.baseURL]
        .concat(p.models.map((m) => `${m.id} ${m.name}`))
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    resultInfo.textContent = all.length ? `Menampilkan ${visible.length} dari ${all.length} provider.` : '';

    if (all.length === 0) {
      providerList.innerHTML = '';
      emptyState.hidden = false;
      emptyTitle.textContent = 'Belum ada provider';
      emptyMessage.textContent =
        'Tambahkan provider pertama: isi Base URL, API key, dan model, lalu simpan. Perubahan langsung masuk ke opencode.json.';
      emptyAddBtn.hidden = false;
      return;
    }

    if (visible.length === 0) {
      providerList.innerHTML = '';
      emptyState.hidden = false;
      emptyTitle.textContent = 'Tidak ada provider yang cocok';
      emptyMessage.textContent = 'Coba ubah kata kunci pencarian atau filter status.';
      emptyAddBtn.hidden = true;
      return;
    }

    emptyState.hidden = true;
    providerList.innerHTML = visible.map(providerCardHtml).join('');
  }

  /* ---------------------------------------------------------------- */
  /* Aksi pada kartu provider                                         */
  /* ---------------------------------------------------------------- */

  providerList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    const card = event.target.closest('.provider-card');
    if (!btn || !card || !state) return;
    const provider = state.providers.find((p) => p.id === card.dataset.providerId);
    if (!provider) return;

    switch (btn.dataset.action) {
      case 'toggle':
        handleToggle(provider, btn);
        break;
      case 'edit':
        openProviderDialog(provider);
        break;
      case 'delete':
        openDeleteDialog(provider);
        break;
      case 'test':
        handleTest(provider, btn);
        break;
      default:
        break;
    }
  });

  async function handleToggle(provider, btn) {
    const next = !provider.enabled;
    btn.disabled = true;
    try {
      const data = await apiPost('/api/providers/toggle', { id: provider.id, enabled: next });
      applyState(data.state);
      const nowActive = data.state.providers.some((p) => p.id === provider.id && p.enabled);
      toast(`Provider "${provider.name}" ${nowActive ? 'diaktifkan' : 'dinonaktifkan'}.`, 'success');
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 'error');
    }
  }

  async function handleTest(provider, btn) {
    const firstModel = provider.models.find((m) => !m.disabled);
    if (!firstModel) {
      toast('Provider ini belum punya model untuk diuji.', 'error');
      return;
    }
    const model = firstModel.id;
    const original = btn.innerHTML;
    btn.classList.add('is-busy');
    btn.disabled = true;
    btn.innerHTML = `${svgIcon('refresh', 'icon icon-sm')}<span>Menguji…</span>`;

    const seq = ++testRequestSeq;
    testProviderId = provider.id;
    testResultData = null;
    fillTestDialog(provider, model);
    setTestLoading(model);
    if (!testDialog.open) testDialog.showModal();

    try {
      const data = await apiPost('/api/test-provider', { id: provider.id, model });
      if (seq !== testRequestSeq) return;
      renderTestResult(data.result);
    } catch (err) {
      if (seq !== testRequestSeq) return;
      renderTestResult({ ok: false, model, status: null, durationMs: 0, error: err.message });
    } finally {
      if (btn.isConnected) {
        btn.classList.remove('is-busy');
        btn.disabled = false;
        btn.innerHTML = original;
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Dialog hasil tes koneksi                                         */
  /* ---------------------------------------------------------------- */

  function fillTestDialog(provider, model) {
    testDialogSub.textContent = `${provider.name} (${provider.id})`;
    testModelSelect.innerHTML = '';
    for (const m of provider.models.filter((x) => !x.disabled)) {
      const label = m.name && m.name !== m.id ? `${m.name} — ${m.id}` : m.id;
      testModelSelect.appendChild(new Option(label, m.id));
    }
    if (model) testModelSelect.value = model;
    if (!testModelSelect.value && testModelSelect.options.length) testModelSelect.selectedIndex = 0;
  }

  function setTestLoading(model) {
    testResult.classList.remove('is-ok', 'is-fail');
    testBadge.className = 'badge badge-muted';
    testBadge.textContent = 'Menguji…';
    testTime.textContent = '';
    testSummary.textContent = `Mengirim prompt tes ke model "${model}"…`;
    testDetail.hidden = true;
    testDetail.textContent = '';
    copyTestBtn.disabled = true;
    testResultData = null;
  }

  function renderTestResult(result) {
    testResultData = result;
    const ok = result.ok === true;
    testResult.classList.toggle('is-ok', ok);
    testResult.classList.toggle('is-fail', !ok);
    testBadge.className = `badge ${ok ? 'badge-ok' : 'badge-danger'}`;
    testBadge.textContent = ok ? 'Berhasil' : 'Gagal';
    const seconds = result.durationMs ? `${(result.durationMs / 1000).toFixed(2)} dtk` : '-';
    testTime.textContent = result.durationMs ? seconds : '';
    if (result.model && Array.from(testModelSelect.options).some((o) => o.value === result.model)) {
      testModelSelect.value = result.model;
    }

    const lines = [
      `Provider : ${testDialogSub.textContent}`,
      `Model    : ${result.model || '-'}`,
      `HTTP     : ${result.status != null ? result.status : '-'}`,
      `Waktu    : ${seconds}`,
      '',
    ];
    if (ok) {
      testSummary.textContent = `Model "${result.model}" merespons dengan benar.`;
      lines.push('Balasan model:');
      lines.push(result.reply ? result.reply : '(kosong — biasanya karena jatah token jawaban habis untuk model reasoning)');
      if (result.reasoning) lines.push('', 'Reasoning:', result.reasoning);
      if (result.finishReason) lines.push('', `finish_reason: ${result.finishReason}`);
      if (result.usage) lines.push(`usage: ${JSON.stringify(result.usage)}`);
    } else {
      testSummary.textContent = result.error || 'Tes gagal tanpa pesan error.';
      lines.push('Pesan error:', result.error || '-');
    }
    testDetail.textContent = lines.join('\n');
    testDetail.hidden = false;
    copyTestBtn.disabled = false;
  }

  function buildTestReport() {
    if (!testResultData) return '';
    const ok = testResultData.ok === true;
    return [
      'OpenCode Provider Manager - Hasil Tes Koneksi',
      `Provider : ${testDialogSub.textContent}`,
      `Model    : ${testResultData.model || '-'}`,
      `Status   : ${ok ? 'BERHASIL' : 'GAGAL'}${testResultData.status != null ? ` (HTTP ${testResultData.status})` : ''}`,
      `Waktu    : ${testTime.textContent || '-'}`,
      '',
      testResultData.error ? `Error: ${testResultData.error}` : `Balasan: ${testResultData.reply || '(kosong)'}`,
    ].join('\n');
  }

  closeTestDialog.addEventListener('click', () => testDialog.close());
  closeTestBtn.addEventListener('click', () => testDialog.close());
  enableBackdropClose(testDialog);

  retestBtn.addEventListener('click', async () => {
    if (!testProviderId) return;
    const model = testModelSelect.value;
    if (!model) return;
    const seq = ++testRequestSeq;
    setTestLoading(model);
    setBusy(retestBtn, true, 'Menguji…');
    try {
      const data = await apiPost('/api/test-provider', { id: testProviderId, model });
      if (seq !== testRequestSeq) return;
      renderTestResult(data.result);
    } catch (err) {
      if (seq !== testRequestSeq) return;
      renderTestResult({ ok: false, model, status: null, durationMs: 0, error: err.message });
    } finally {
      setBusy(retestBtn, false);
    }
  });

  copyTestBtn.addEventListener('click', async () => {
    const text = buildTestReport();
    if (!text) return;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.className = 'sr-only';
      document.body.appendChild(area);
      area.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
      area.remove();
    }
    toast(copied ? 'Detail hasil tes disalin ke clipboard.' : 'Gagal menyalin otomatis. Salin manual dari kotak detail.', copied ? 'success' : 'error');
  });

  /* ---------------------------------------------------------------- */
  /* Dialog provider (tambah / edit)                                  */
  /* ---------------------------------------------------------------- */

  function slugifyId(text) {
    return String(text)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[-._]+|[-._]+$/g, '')
      .slice(0, 64);
  }

  function showFormError(message) {
    formError.textContent = message;
    formError.hidden = false;
    formError.focus();
    formError.scrollIntoView({ block: 'nearest' });
  }

  function hideFormError() {
    formError.hidden = true;
    formError.textContent = '';
  }

  function showFetchStatus(message, isError = false) {
    fetchStatus.textContent = message;
    fetchStatus.classList.toggle('is-error', isError);
    fetchStatus.hidden = false;
  }

  function hideFetchStatus() {
    fetchStatus.hidden = true;
    fetchStatus.textContent = '';
    fetchStatus.classList.remove('is-error');
  }

  function resetKeyVisibility() {
    fApiKey.type = 'password';
    toggleKeyBtn.setAttribute('aria-pressed', 'false');
    toggleKeyBtn.setAttribute('aria-label', 'Tampilkan API key');
    toggleKeyBtn.innerHTML = svgIcon('eye');
  }

  function openProviderDialog(provider) {
    editingId = provider ? provider.id : null;
    idTouched = Boolean(provider);
    hideFormError();
    hideFetchStatus();
    providerForm.reset();
    resetKeyVisibility();

    providerDialogTitle.textContent = provider ? 'Edit Provider' : 'Tambah Provider';
    providerDialogSub.textContent = provider
      ? `Mengubah provider "${provider.id}". Perubahan berlaku setelah disimpan.`
      : 'Provider OpenAI-compatible baru. Isi koneksi dan minimal satu model.';

    fName.value = provider ? provider.name : '';
    fId.value = provider ? provider.id : '';
    fId.disabled = Boolean(provider);
    fIdHint.innerHTML = provider
      ? 'ID provider tidak dapat diubah saat mengedit.'
      : 'Dipakai di referensi model: <code>id/model</code>. Huruf kecil, angka, titik, garis bawah, tanda hubung.';

    fBaseUrl.value = provider ? provider.baseURL : '';
    fApiKey.value = '';
    if (provider) {
      fApiKey.placeholder = provider.hasApiKey
        ? `Kosongkan untuk mempertahankan (${provider.apiKeyHint})`
        : 'Belum ada API key tersimpan';
      apiKeyHint.textContent = provider.hasApiKey
        ? `API key tersimpan: ${provider.apiKeyHint}. Kosongkan kolom untuk mempertahankannya, atau isi untuk mengganti.`
        : 'Provider ini belum punya API key. Biarkan kosong bila server tidak memerlukannya.';
    } else {
      fApiKey.placeholder = 'Tempel API key di sini';
      apiKeyHint.innerHTML =
        'Key disimpan di <code>opencode.json</code> dan tidak pernah ditampilkan penuh di halaman ini.';
    }
    fEnabled.checked = provider ? provider.enabled : true;

    modelRows.innerHTML = '';
    if (provider && provider.models.length) {
      for (const model of provider.models) modelRows.appendChild(createModelRow(model));
    } else {
      modelRows.appendChild(createModelRow());
    }

    providerDialog.showModal();
    setTimeout(() => {
      if (provider) fName.focus();
      else fName.focus();
    }, 0);
  }

  function createModelRow(model = {}) {
    const seq = ++modelRowSeq;
    const row = document.createElement('div');
    row.className = 'model-row';
    row.dataset.modelRow = '1';
    row.innerHTML = `
      <div class="model-row-main">
        <div class="model-field model-field-id">
          <label for="mId${seq}">ID model <span class="req" aria-hidden="true">*</span></label>
          <input id="mId${seq}" data-field="id" type="text" placeholder="mis. deepseek-v4.1-flash" autocomplete="off" spellcheck="false">
        </div>
        <div class="model-field model-field-name">
          <label for="mName${seq}">Nama tampilan</label>
          <input id="mName${seq}" data-field="name" type="text" placeholder="Opsional" autocomplete="off">
        </div>
        <div class="model-row-actions">
          <button type="button" class="icon-btn model-detail-toggle" data-role="toggle-detail" aria-expanded="false" aria-controls="mDetail${seq}" aria-label="Pengaturan lanjutan untuk model ini" title="Pengaturan lanjutan (context, output, reasoning)">${svgIcon('sliders')}</button>
          <button type="button" class="icon-btn is-danger" data-role="remove-model" aria-label="Hapus model ini dari daftar" title="Hapus model">${svgIcon('trash')}</button>
        </div>
      </div>
      <div class="model-detail" id="mDetail${seq}" hidden>
        <div class="model-field">
          <label for="mCtx${seq}">Context window (token)</label>
          <input id="mCtx${seq}" data-field="context" type="number" min="1" step="1" inputmode="numeric" placeholder="mis. 128000">
        </div>
        <div class="model-field">
          <label for="mOut${seq}">Max output (token)</label>
          <input id="mOut${seq}" data-field="output" type="number" min="1" step="1" inputmode="numeric" placeholder="mis. 16000">
        </div>
        <div class="cap-row">
          <label class="check"><input type="checkbox" data-field="reasoning"><span>Reasoning</span></label>
          <label class="check"><input type="checkbox" data-field="tools"><span>Tool calling</span></label>
          <label class="check"><input type="checkbox" data-field="image"><span>Input gambar</span></label>
        </div>
      </div>`;

    $('[data-field="id"]', row).value = model.id || '';
    $('[data-field="name"]', row).value = model.name && model.name !== model.id ? model.name : '';
    $('[data-field="context"]', row).value = model.context != null ? model.context : '';
    $('[data-field="output"]', row).value = model.output != null ? model.output : '';
    $('[data-field="reasoning"]', row).checked = Boolean(model.reasoning);
    $('[data-field="tools"]', row).checked = Boolean(model.tools);
    $('[data-field="image"]', row).checked = Boolean(model.image);

    const detailBtn = $('[data-role="toggle-detail"]', row);
    const detail = $('.model-detail', row);
    detailBtn.addEventListener('click', () => {
      const open = detail.hidden;
      detail.hidden = !open;
      detailBtn.setAttribute('aria-expanded', String(open));
      detailBtn.setAttribute('aria-label', open ? 'Sembunyikan pengaturan lanjutan model' : 'Tampilkan pengaturan lanjutan model');
    });
    $('[data-role="remove-model"]', row).addEventListener('click', () => {
      row.remove();
      if (modelRows.children.length) {
        const firstInput = $('[data-field="id"]', modelRows.lastElementChild);
        if (firstInput) firstInput.focus();
      } else {
        addModelBtn.focus();
      }
    });
    return row;
  }

  function collectModels() {
    return $$('[data-model-row]', modelRows).map((row) => {
      const id = $('[data-field="id"]', row).value.trim();
      const name = $('[data-field="name"]', row).value.trim();
      const ctxRaw = $('[data-field="context"]', row).value.trim();
      const outRaw = $('[data-field="output"]', row).value.trim();
      return {
        id,
        name: name || id,
        context: ctxRaw === '' ? null : Number(ctxRaw),
        output: outRaw === '' ? null : Number(outRaw),
        reasoning: $('[data-field="reasoning"]', row).checked,
        tools: $('[data-field="tools"]', row).checked,
        image: $('[data-field="image"]', row).checked,
      };
    });
  }

  function validateProviderForm(payload) {
    if (!editingId) {
      if (!payload.id) return 'ID provider wajib diisi.';
      if (!ID_RE.test(payload.id)) {
        return 'ID provider hanya boleh berisi huruf kecil, angka, titik (.), garis bawah (_), dan tanda hubung (-), maksimal 64 karakter, serta diawali huruf atau angka.';
      }
      if (state && state.providers.some((p) => p.id === payload.id)) {
        return `Provider dengan ID "${payload.id}" sudah ada. Gunakan ID lain atau edit provider tersebut.`;
      }
    }
    if (!payload.baseURL) return 'Base URL wajib diisi.';
    let parsed;
    try {
      parsed = new URL(payload.baseURL);
    } catch {
      return 'Base URL tidak valid. Contoh: https://api.contoh.com/v1';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'Base URL harus diawali http:// atau https://.';
    }
    if (!payload.models.length) return 'Tambahkan minimal satu model.';
    const seen = new Set();
    for (let i = 0; i < payload.models.length; i++) {
      const m = payload.models[i];
      if (!m.id) return `ID model pada baris ${i + 1} masih kosong.`;
      if (seen.has(m.id)) return `Model "${m.id}" muncul lebih dari sekali.`;
      seen.add(m.id);
      for (const [key, label] of [
        ['context', 'Context window'],
        ['output', 'Max output'],
      ]) {
        const value = m[key];
        if (value !== null && (!Number.isInteger(value) || value <= 0)) {
          return `${label} untuk model "${m.id}" harus berupa angka bulat lebih dari 0.`;
        }
      }
    }
    return null;
  }

  fName.addEventListener('input', () => {
    if (editingId || idTouched) return;
    fId.value = slugifyId(fName.value);
  });

  fId.addEventListener('input', () => {
    if (!editingId) idTouched = true;
  });

  fId.addEventListener('blur', () => {
    if (!editingId && fId.value) fId.value = slugifyId(fId.value);
  });

  toggleKeyBtn.addEventListener('click', () => {
    const show = fApiKey.type === 'password';
    fApiKey.type = show ? 'text' : 'password';
    toggleKeyBtn.setAttribute('aria-pressed', String(show));
    toggleKeyBtn.setAttribute('aria-label', show ? 'Sembunyikan API key' : 'Tampilkan API key');
    toggleKeyBtn.innerHTML = svgIcon(show ? 'eye-off' : 'eye');
    fApiKey.focus();
  });

  providerForm.addEventListener('input', () => {
    if (!formError.hidden) hideFormError();
  });

  addModelBtn.addEventListener('click', () => {
    const row = createModelRow();
    modelRows.appendChild(row);
    const input = $('[data-field="id"]', row);
    if (input) input.focus();
  });

  closeProviderDialog.addEventListener('click', () => providerDialog.close());
  cancelProviderBtn.addEventListener('click', () => providerDialog.close());
  providerDialog.addEventListener('close', () => {
    editingId = null;
    submitting = false;
  });
  enableBackdropClose(providerDialog);

  providerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    hideFormError();

    const wasEditing = Boolean(editingId);
    const payload = {
      originalId: editingId,
      id: fId.value.trim().toLowerCase(),
      name: fName.value.trim(),
      baseURL: fBaseUrl.value.trim(),
      apiKey: fApiKey.value,
      enabled: fEnabled.checked,
      models: collectModels(),
    };

    const invalid = validateProviderForm(payload);
    if (invalid) {
      showFormError(invalid);
      return;
    }

    submitting = true;
    setBusy(saveProviderBtn, true, 'Menyimpan…');
    try {
      const data = await apiPost('/api/providers/save', payload);
      applyState(data.state);
      providerDialog.close();
      toast(
        wasEditing
          ? `Provider "${data.result.id}" berhasil diperbarui.`
          : `Provider "${data.result.id}" berhasil ditambahkan.`,
        'success'
      );
    } catch (err) {
      showFormError(err.message);
    } finally {
      submitting = false;
      setBusy(saveProviderBtn, false);
    }
  });

  /* ---------------------------------------------------------------- */
  /* Ambil model dari server                                          */
  /* ---------------------------------------------------------------- */

  fetchModelsBtn.addEventListener('click', async () => {
    hideFetchStatus();
    hideFormError();
    const baseURL = fBaseUrl.value.trim();
    const apiKey = fApiKey.value;
    if (!baseURL) {
      showFetchStatus('Isi Base URL terlebih dahulu sebelum mengambil daftar model.', true);
      fBaseUrl.focus();
      return;
    }

    setBusy(fetchModelsBtn, true, 'Menghubungi server…');
    try {
      const body = { baseURL, apiKey };
      if (editingId) body.providerId = editingId;
      const data = await apiPost('/api/fetch-models', body);
      const models = (data.result && data.result.models) || [];
      if (!models.length) {
        showFetchStatus('Terhubung ke server, tetapi tidak ada model yang dikembalikan. Tambahkan model secara manual.', true);
        return;
      }
      openFetchDialog(models);
    } catch (err) {
      showFetchStatus(err.message, true);
    } finally {
      setBusy(fetchModelsBtn, false);
    }
  });

  function openFetchDialog(models) {
    const existing = new Set(collectModels().map((m) => m.id));
    fetchCandidates = models.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      existing: existing.has(m.id),
      checked: false,
    }));
    fetchFilter = '';
    fetchSearch.value = '';
    fetchDialogSub.textContent = `${models.length} model ditemukan di server. Centang yang ingin ditambahkan.`;
    renderFetchList();
    fetchDialog.showModal();
    setTimeout(() => fetchSearch.focus(), 0);
  }

  function visibleFetchCandidates() {
    const q = fetchFilter.trim().toLowerCase();
    if (!q) return fetchCandidates;
    return fetchCandidates.filter((c) => `${c.id} ${c.name}`.toLowerCase().includes(q));
  }

  function updateFetchCount() {
    const selected = fetchCandidates.filter((c) => c.checked && !c.existing).length;
    const existingCount = fetchCandidates.filter((c) => c.existing).length;
    confirmFetchBtn.disabled = selected === 0;
    const span = confirmFetchBtn.querySelector('span');
    if (span) span.textContent = selected ? `Tambahkan (${selected})` : 'Tambahkan';
    fetchCount.textContent = `${selected} dipilih · ${fetchCandidates.length} ditemukan${existingCount ? ` · ${existingCount} sudah terdaftar` : ''}`;
  }

  function renderFetchList() {
    const visible = visibleFetchCandidates();
    fetchEmpty.hidden = visible.length > 0;
    fetchList.innerHTML = visible
      .map((c) => {
        const nameLine =
          c.name && c.name !== c.id
            ? `<span class="fetch-item-name">${esc(c.name)}</span>`
            : c.existing
              ? '<span class="fetch-item-name">Sudah ada di daftar model</span>'
              : '';
        return `
          <label class="fetch-item${c.existing ? ' is-existing' : ''}">
            <input type="checkbox" data-fetch-id="${esc(c.id)}"${c.checked ? ' checked' : ''}${c.existing ? ' disabled' : ''}>
            <span class="fetch-item-text">
              <span class="fetch-item-id">${esc(c.id)}</span>
              ${nameLine}
            </span>
          </label>`;
      })
      .join('');
    updateFetchCount();
  }

  fetchList.addEventListener('change', (event) => {
    const input = event.target.closest('input[data-fetch-id]');
    if (!input) return;
    const candidate = fetchCandidates.find((c) => c.id === input.dataset.fetchId);
    if (candidate && !candidate.existing) candidate.checked = input.checked;
    updateFetchCount();
  });

  fetchSearch.addEventListener('input', () => {
    fetchFilter = fetchSearch.value;
    renderFetchList();
  });

  fetchSelectAll.addEventListener('click', () => {
    for (const c of visibleFetchCandidates()) {
      if (!c.existing) c.checked = true;
    }
    renderFetchList();
  });

  fetchSelectNone.addEventListener('click', () => {
    for (const c of fetchCandidates) c.checked = false;
    renderFetchList();
  });

  closeFetchDialog.addEventListener('click', () => fetchDialog.close());
  cancelFetchBtn.addEventListener('click', () => fetchDialog.close());
  enableBackdropClose(fetchDialog);

  confirmFetchBtn.addEventListener('click', () => {
    const chosen = fetchCandidates.filter((c) => c.checked && !c.existing);
    if (!chosen.length) return;
    // Buang baris placeholder yang masih kosong (mis. baris awal form tambah).
    for (const row of $$('[data-model-row]', modelRows)) {
      const idVal = $('[data-field="id"]', row).value.trim();
      const nameVal = $('[data-field="name"]', row).value.trim();
      if (!idVal && !nameVal) row.remove();
    }
    const existing = new Set(collectModels().map((m) => m.id));
    let added = 0;
    for (const c of chosen) {
      if (existing.has(c.id)) continue;
      existing.add(c.id);
      modelRows.appendChild(createModelRow({ id: c.id, name: c.name !== c.id ? c.name : '' }));
      added += 1;
    }
    fetchDialog.close();
    showFetchStatus(`${added} model ditambahkan ke daftar. Klik "Simpan Provider" untuk menyimpan perubahan.`);
    const lastRow = modelRows.lastElementChild;
    if (lastRow) lastRow.scrollIntoView({ block: 'nearest' });
  });

  /* ---------------------------------------------------------------- */
  /* Hapus provider                                                   */
  /* ---------------------------------------------------------------- */

  function openDeleteDialog(provider) {
    pendingDeleteId = provider.id;
    confirmTitle.textContent = 'Hapus Provider';
    confirmMessage.innerHTML =
      `Hapus provider <strong>${esc(provider.name)}</strong> (<code>${esc(provider.id)}</code>)? ` +
      `Definisi provider beserta ${provider.models.length} modelnya akan dihapus dari <code>opencode.json</code>. ` +
      `Backup otomatis tetap dibuat sebelum perubahan.`;
    confirmDialog.showModal();
    setTimeout(() => cancelConfirmBtn.focus(), 0);
  }

  closeConfirmDialog.addEventListener('click', () => confirmDialog.close());
  cancelConfirmBtn.addEventListener('click', () => confirmDialog.close());
  confirmDialog.addEventListener('close', () => {
    pendingDeleteId = null;
  });
  enableBackdropClose(confirmDialog);

  confirmDeleteBtn.addEventListener('click', async () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    const provider = state ? state.providers.find((p) => p.id === id) : null;
    setBusy(confirmDeleteBtn, true, 'Menghapus…');
    try {
      const data = await apiPost('/api/providers/delete', { id });
      applyState(data.state);
      confirmDialog.close();
      toast(`Provider "${provider ? provider.name : id}" dihapus.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(confirmDeleteBtn, false);
    }
  });

  /* ---------------------------------------------------------------- */
  /* Model default                                                    */
  /* ---------------------------------------------------------------- */

  defaultForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const model = defaultSelect.value;
    if (!model) {
      toast('Pilih salah satu model terlebih dahulu.', 'error');
      defaultSelect.focus();
      return;
    }
    setBusy(saveDefaultBtn, true, 'Menyimpan…');
    try {
      const syncInvalidAgents = !syncWrap.hidden && syncAgents.checked;
      const data = await apiPost('/api/default-model', { model, syncInvalidAgents });
      applyState(data.state);
      const updated = (data.result && data.result.updated) || [];
      const extra = updated.length
        ? ` ${updated.length} referensi agent/command yang tidak tersedia ikut diperbarui.`
        : '';
      toast(`Model default diatur ke "${model}".${extra}`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(saveDefaultBtn, false);
    }
  });

  /* ---------------------------------------------------------------- */
  /* Toolbar, dialog umum, init                                       */
  /* ---------------------------------------------------------------- */

  function enableBackdropClose(dialog) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  $$('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      filter = btn.dataset.filter;
      $$('.seg-btn').forEach((other) => {
        const active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-pressed', String(active));
      });
      renderProviders();
    });
  });

  searchInput.addEventListener('input', () => {
    search = searchInput.value;
    renderProviders();
  });

  refreshBtn.addEventListener('click', async () => {
    setBusy(refreshBtn, true, 'Memuat…');
    await loadState();
    setBusy(refreshBtn, false);
    if (state) toast('Data dimuat ulang dari file config.', 'info');
  });

  addBtn.addEventListener('click', () => openProviderDialog(null));
  emptyAddBtn.addEventListener('click', () => openProviderDialog(null));

  loadState();
})();
