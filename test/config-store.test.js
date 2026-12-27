'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const store = require('../lib/config-store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ocm-test-'));
}

function makeWorkspace(rawConfig) {
  const dir = tmpDir();
  const configPath = path.join(dir, 'opencode.json');
  const backupDir = path.join(dir, 'backups');
  if (rawConfig !== undefined) {
    fs.writeFileSync(configPath, JSON.stringify(rawConfig, null, 2) + '\n', 'utf8');
  }
  return { dir, configPath, backupDir };
}

function legacySample() {
  return {
    $schema: 'https://opencode.ai/config.json',
    provider: {
      alpha: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Alpha',
        options: { baseURL: 'https://alpha.example/v1', apiKey: 'dummy-alpha-1234' },
        models: {
          'deepseek/deepseek-v4.1-flash-1214': {
            name: 'DeepSeek Flash',
            reasoning: true,
            limit: { context: 262144, output: 65536 },
          },
        },
      },
      beta: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Beta',
        options: { baseURL: 'https://beta.example/v1', apiKey: 'dummy-beta-9999' },
        models: {
          auto: { name: 'Auto' },
          fast: { name: 'Fast', tool_call: true, modalities: { input: ['text', 'image'], output: ['text'] } },
        },
      },
      gamma: {
        npm: '@ai-sdk/openai-compatible',
        options: { baseURL: 'https://gamma.example/v1', apiKey: 'dummy-gamma-01' },
        models: { m1: { name: 'M1' } },
      },
    },
    enabled_providers: ['alpha', '#gamma', 'beta'],
    disabled_providers: ['openrouter'],
    model: 'alpha/deepseek/deepseek-v4.1-flash-1214',
    mcp: { graphify: { type: 'remote', url: 'https://api.graphify.com/mcp', enabled: true } },
  };
}

test('migrateLegacy: provider V1 -> providers V2 dan filter -> policies', () => {
  const cfg = JSON.parse(JSON.stringify(legacySample()));
  store.migrateLegacy(cfg);

  assert.equal(cfg.provider, undefined);
  assert.equal(cfg.enabled_providers, undefined);
  assert.equal(cfg.disabled_providers, undefined);
  assert.deepEqual(cfg.policies, [
    { action: 'provider.use', resource: '*', effect: 'deny' },
    { action: 'provider.use', resource: 'alpha', effect: 'allow' },
    { action: 'provider.use', resource: 'beta', effect: 'allow' },
    { action: 'provider.use', resource: 'openrouter', effect: 'deny' },
  ]);
  assert.equal(cfg.mcp.graphify.url, 'https://api.graphify.com/mcp');

  const alpha = cfg.providers.alpha;
  assert.equal(alpha.package, '@opencode/ai/providers/openai-compatible');
  assert.equal(alpha.name, 'Alpha');
  assert.deepEqual(alpha.settings, { baseURL: 'https://alpha.example/v1', apiKey: 'dummy-alpha-1234' });
  assert.deepEqual(alpha.models['deepseek/deepseek-v4.1-flash-1214'], {
    name: 'DeepSeek Flash',
    capabilities: { reasoning: { supported: true } },
    limit: { context: 262144, output: 65536 },
  });
  const betaFast = cfg.providers.beta.models.fast;
  assert.deepEqual(betaFast.capabilities, { tools: true, input: ['text', 'image'], output: ['text'] });

  assert.equal(store.isProviderEnabled(cfg, 'alpha'), true);
  assert.equal(store.isProviderEnabled(cfg, 'beta'), true);
  assert.equal(store.isProviderEnabled(cfg, 'gamma'), false, '#gamma dianggap nonaktif');
  assert.equal(store.isProviderEnabled(cfg, 'openrouter'), false);
  assert.equal(store.isProviderEnabled(cfg, 'other-builtin'), false, 'allowlist menolak provider lain');
});

test('migrateLegacy idempotent dan tidak menimpa providers native', () => {
  const cfg = {
    provider: { a: { npm: '@ai-sdk/openai-compatible', options: { baseURL: 'https://legacy/v1' } } },
    providers: { a: { name: 'Native A', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: 'https://native/v1' }, models: { m: { name: 'M' } } } },
  };
  store.migrateLegacy(cfg);
  assert.equal(cfg.provider, undefined);
  assert.equal(cfg.providers.a.name, 'Native A');
  assert.equal(cfg.providers.a.settings.baseURL, 'https://native/v1');
  const copy = JSON.parse(JSON.stringify(cfg));
  store.migrateLegacy(cfg);
  assert.deepEqual(cfg, copy);
});

test('matchResource dan policy last-one-wins', () => {
  assert.equal(store.matchResource('*', 'apa-saja'), true);
  assert.equal(store.matchResource('company-*', 'company-us'), true);
  assert.equal(store.matchResource('company-*', 'other'), false);
  assert.equal(store.matchResource('a?c', 'abc'), true);
  assert.equal(store.matchResource('a.c', 'abc'), false, 'titik harus literal');
  const cfg = {
    policies: [
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'a', effect: 'allow' },
      { action: 'provider.use', resource: 'a', effect: 'deny' },
    ],
  };
  assert.equal(store.isProviderEnabled(cfg, 'a'), false);
});

test('ensureProviderEnabled menyisipkan allow/deny exact di akhir tanpa duplikat', () => {
  const cfg = {
    policies: [
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'a', effect: 'allow' },
      { action: 'tool.use', resource: 'shell:*', effect: 'deny' },
    ],
  };
  store.ensureProviderEnabled(cfg, 'b', true);
  assert.equal(store.isProviderEnabled(cfg, 'b'), true);
  store.ensureProviderEnabled(cfg, 'a', false);
  assert.equal(store.isProviderEnabled(cfg, 'a'), false);
  store.ensureProviderEnabled(cfg, 'a', false);
  assert.equal(store.isProviderEnabled(cfg, 'a'), false);
  assert.ok(cfg.policies.filter((s) => s.resource === 'a').length <= 1, 'tidak ada duplikat');
  assert.equal(cfg.policies.some((s) => s.action === 'tool.use'), true, 'policy lain dipertahankan');
  store.ensureProviderEnabled(cfg, 'a', true);
  assert.equal(store.isProviderEnabled(cfg, 'a'), true);
  assert.equal(cfg.policies.filter((s) => s.resource === 'a').length, 1);
});

test('buildState: status, masking API key, modelOptions, warnings', () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  const state = store.buildState(configPath, { backupDir });

  assert.equal(state.legacy, true);
  assert.equal(state.totals.providers, 3);
  assert.equal(state.totals.active, 2);
  assert.equal(state.totals.inactive, 1);
  assert.equal(state.totals.models, 4);
  assert.equal(state.totals.activeModels, 3);

  const alpha = state.providers.find((p) => p.id === 'alpha');
  assert.equal(alpha.enabled, true);
  assert.equal(alpha.apiKeyHint.endsWith('1234'), true);
  assert.equal(alpha.apiKeyHint.includes('dummy-alpha'), false);
  assert.equal(JSON.stringify(state).includes('dummy-alpha-1234'), false, 'API key penuh tidak boleh ikut state');
  assert.equal(JSON.stringify(state).includes('dummy-beta-9999'), false);
  assert.equal(alpha.models[0].reasoning, true);
  assert.equal(alpha.models[0].context, 262144);

  const beta = state.providers.find((p) => p.id === 'beta');
  assert.equal(beta.models.find((m) => m.id === 'fast').tools, true);
  assert.equal(beta.models.find((m) => m.id === 'fast').image, true);

  assert.deepEqual(state.modelOptions.map((p) => p.id), ['alpha', 'beta']);
  assert.equal(state.defaultValid, true);
  assert.equal(state.warnings.length, 0);

  // Resource yang tidak ada di config ditolak, tapi state tidak error.
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      providers: {
        p1: { settings: { baseURL: 'https://p1/v1', apiKey: 'k' }, models: { m1: { name: 'M1' } } },
      },
      policies: [{ action: 'provider.use', resource: 'p1', effect: 'allow' }],
      model: 'p1/missing',
      agent: { explorer: { model: 'p1/m1' } },
    })
  );
  const s2 = store.buildState(configPath, { backupDir });
  assert.equal(s2.defaultValid, false);
  assert.match(s2.defaultReason, /tidak ada/);
  assert.equal(s2.warnings.some((w) => w.kind === 'default'), true);

  fs.writeFileSync(
    configPath,
    JSON.stringify({
      providers: { p1: { settings: { baseURL: 'https://p1/v1' }, models: { m1: { name: 'M1' } } } },
      policies: [{ action: 'provider.use', resource: 'p1', effect: 'deny' }],
      model: 'p1/m1',
      agent: { explorer: { model: 'p1/m1' } },
    })
  );
  const s3 = store.buildState(configPath, { backupDir });
  assert.equal(s3.defaultValid, false);
  assert.match(s3.defaultReason, /nonaktif/);
  assert.equal(s3.warnings.filter((w) => w.kind === 'agent').length, 1);
});

test('saveProvider: tambah provider baru ke config legacy -> migrasi + native + backup', () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  const original = fs.readFileSync(configPath, 'utf8');

  const res = store.saveProvider(configPath, backupDir, {
    id: 'New-Gateway',
    name: 'New Gateway',
    baseURL: 'https://new.example/v1',
    apiKey: 'dummy-new-7777',
    enabled: true,
    models: [
      { id: 'model-a', name: 'Model A', context: 128000, output: 32000, reasoning: true, tools: true, image: true },
      { id: 'model-b', name: '', context: null, output: null, reasoning: false, tools: false, image: false },
    ],
  });
  assert.equal(res.id, 'new-gateway');

  const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.$schema, 'https://opencode.ai/config.json');
  assert.equal(written.provider, undefined);
  assert.equal(written.enabled_providers, undefined);
  assert.equal(written.mcp.graphify.enabled, true);
  assert.equal(written.model, 'alpha/deepseek/deepseek-v4.1-flash-1214');

  const np = written.providers['new-gateway'];
  assert.equal(np.name, 'New Gateway');
  assert.equal(np.package, '@opencode/ai/providers/openai-compatible');
  assert.deepEqual(np.settings, { baseURL: 'https://new.example/v1', apiKey: 'dummy-new-7777' });
  assert.deepEqual(np.models['model-a'], {
    name: 'Model A',
    capabilities: { tools: true, reasoning: { supported: true }, input: ['text', 'image'], output: ['text'] },
    limit: { context: 128000, output: 32000 },
  });
  assert.deepEqual(np.models['model-b'], { name: 'model-b' });
  assert.equal(written.policies[written.policies.length - 1].resource, 'new-gateway');
  assert.equal(written.policies[written.policies.length - 1].effect, 'allow');

  // backup berisi file asli
  const backups = fs.readdirSync(backupDir);
  assert.equal(backups.length, 1);
  assert.equal(fs.readFileSync(path.join(backupDir, backups[0]), 'utf8'), original);

  const state = store.buildState(configPath, { backupDir });
  assert.equal(state.legacy, false);
  assert.equal(state.totals.providers, 4);
  assert.equal(state.providers.find((p) => p.id === 'new-gateway').enabled, true);
});

test('saveProvider: edit mempertahankan key bila kosong, mengganti bila diisi, ID terkunci', () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  // migrasi dulu lewat toggle
  store.toggleProvider(configPath, backupDir, { id: 'gamma', enabled: true });

  store.saveProvider(configPath, backupDir, {
    originalId: 'alpha',
    id: 'alpha',
    name: 'Alpha Baru',
    baseURL: 'https://alpha2.example/v1',
    apiKey: '',
    enabled: true,
    models: [{ id: 'm-new', name: 'M New', context: 1000, output: 100, reasoning: false, tools: false, image: false }],
  });
  let written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.providers.alpha.name, 'Alpha Baru');
  assert.equal(written.providers.alpha.settings.baseURL, 'https://alpha2.example/v1');
  assert.equal(written.providers.alpha.settings.apiKey, 'dummy-alpha-1234');
  assert.deepEqual(Object.keys(written.providers.alpha.models), ['m-new']);

  store.saveProvider(configPath, backupDir, {
    originalId: 'alpha',
    id: 'alpha',
    name: 'Alpha Baru',
    baseURL: 'https://alpha2.example/v1',
    apiKey: 'dummy-replaced-0000',
    enabled: false,
    models: [{ id: 'm-new', name: 'M New', context: 1000, output: 100, reasoning: false, tools: false, image: false }],
  });
  written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.providers.alpha.settings.apiKey, 'dummy-replaced-0000');
  assert.equal(store.isProviderEnabled(written, 'alpha'), false);

  assert.throws(
    () =>
      store.saveProvider(configPath, backupDir, {
        originalId: 'alpha',
        id: 'renamed',
        baseURL: 'https://x/v1',
        models: [{ id: 'm' }],
      }),
    store.UserError
  );
});

test('saveProvider: validasi input', () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  const base = { id: 'valid-id', baseURL: 'https://x.example/v1', models: [{ id: 'm' }] };
  assert.throws(() => store.saveProvider(configPath, backupDir, { ...base, id: 'alpha' }), /sudah ada/);
  assert.throws(() => store.saveProvider(configPath, backupDir, { ...base, id: 'Bad ID!' }), /ID provider hanya boleh/);
  assert.throws(() => store.saveProvider(configPath, backupDir, { ...base, baseURL: 'ftp://x' }), /http/);
  assert.throws(() => store.saveProvider(configPath, backupDir, { ...base, baseURL: 'not a url' }), /tidak valid/);
  assert.throws(() => store.saveProvider(configPath, backupDir, { ...base, models: [] }), /minimal satu model/);
  assert.throws(
    () => store.saveProvider(configPath, backupDir, { ...base, models: [{ id: 'm' }, { id: 'm' }] }),
    /lebih dari sekali/
  );
  assert.throws(
    () => store.saveProvider(configPath, backupDir, { ...base, models: [{ id: 'm', context: -5 }] }),
    /angka bulat/
  );
  assert.throws(
    () => store.saveProvider(configPath, backupDir, { ...base, models: [{ id: '  ' }] }),
    /tidak boleh kosong/
  );
  assert.throws(
    () => store.saveProvider(configPath, backupDir, { originalId: 'nope', id: 'nope', baseURL: 'https://x/v1', models: [{ id: 'm' }] }),
    /tidak ditemukan/
  );
});

test('toggleProvider & deleteProvider memperbarui policies dengan benar', () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  store.toggleProvider(configPath, backupDir, { id: 'gamma', enabled: true });
  let written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(store.isProviderEnabled(written, 'gamma'), true);

  store.toggleProvider(configPath, backupDir, { id: 'alpha', enabled: false });
  written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(store.isProviderEnabled(written, 'alpha'), false);
  assert.equal(store.isProviderEnabled(written, 'beta'), true);

  store.deleteProvider(configPath, backupDir, { id: 'beta' });
  written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.providers.beta, undefined);
  assert.equal(written.policies.some((s) => s.resource === 'beta'), false);
  assert.equal(written.policies.some((s) => s.resource === 'openrouter' && s.effect === 'deny'), true, 'policy provider lain dipertahankan');
  assert.equal(store.isProviderEnabled(written, 'alpha'), false);

  assert.throws(() => store.toggleProvider(configPath, backupDir, { id: 'nope', enabled: true }), /tidak ditemukan/);
  assert.throws(() => store.toggleProvider(configPath, backupDir, { id: 'alpha', enabled: 'yes' }), /boolean/);
  assert.throws(() => store.deleteProvider(configPath, backupDir, { id: 'nope' }), /tidak ditemukan/);
});

test('setDefaultModel: validasi referensi terhadap provider aktif & model', () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  store.setDefaultModel(configPath, backupDir, { model: 'beta/auto' });
  let written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.model, 'beta/auto');

  assert.throws(() => store.setDefaultModel(configPath, backupDir, { model: 'gamma/m1' }), /nonaktif/);
  assert.throws(() => store.setDefaultModel(configPath, backupDir, { model: 'beta/tidak-ada' }), /tidak ada/);
  assert.throws(() => store.setDefaultModel(configPath, backupDir, { model: 'tidak-ada/auto' }), /tidak ditemukan/);
  assert.throws(() => store.setDefaultModel(configPath, backupDir, { model: 'tanpa-slash' }), /provider\/model/);
  assert.throws(() => store.setDefaultModel(configPath, backupDir, { model: '' }), /Pilih model/);
  written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.model, 'beta/auto');
});

test('setDefaultModel: syncInvalidAgents memperbaiki agent/command yang tidak tersedia saja', () => {
  const { configPath, backupDir } = makeWorkspace({
    providers: {
      p1: { settings: { baseURL: 'https://p1/v1' }, models: { m1: { name: 'M1' }, m2: { name: 'M2' } } },
    },
    policies: [
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'p1', effect: 'allow' },
    ],
    model: 'p1/hilang',
    agent: { explorer: { model: 'p1/hilang' }, builder: { model: 'p1/m2' } },
    agents: { native: { model: 'p1/m2' } },
    command: { cek: { template: 'x', model: 'p1/tidak-ada' } },
    commands: { rapikan: { template: 'y', model: 'p1/m2' } },
  });

  // Tanpa flag: hanya model default yang berubah
  store.setDefaultModel(configPath, backupDir, { model: 'p1/m1' });
  let written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.model, 'p1/m1');
  assert.equal(written.agent.explorer.model, 'p1/hilang');
  assert.equal(written.command.cek.model, 'p1/tidak-ada');

  const res = store.setDefaultModel(configPath, backupDir, { model: 'p1/m2', syncInvalidAgents: true });
  written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.model, 'p1/m2');
  assert.equal(written.agent.explorer.model, 'p1/m2', 'agent invalid ikut diperbarui');
  assert.equal(written.agent.builder.model, 'p1/m2', 'agent valid tidak diubah');
  assert.equal(written.agents.native.model, 'p1/m2');
  assert.equal(written.command.cek.model, 'p1/m2', 'command invalid ikut diperbarui');
  assert.equal(written.commands.rapikan.model, 'p1/m2');
  assert.deepEqual(res.updated.map((u) => `${u.kind}:${u.name}`).sort(), ['agent:explorer', 'command:cek']);
});

test('config baru: file belum ada, backup tidak dibuat, $schema ditambahkan', () => {
  const { configPath, backupDir } = makeWorkspace(undefined);
  store.saveProvider(configPath, backupDir, {
    id: 'first',
    baseURL: 'http://127.0.0.1:9999/v1',
    models: [{ id: 'm1', name: 'M1' }],
  });
  const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(written.$schema, 'https://opencode.ai/config.json');
  assert.equal(written.providers.first.settings.baseURL, 'http://127.0.0.1:9999/v1');
  assert.equal(written.providers.first.settings.apiKey, undefined);
  assert.equal(written.policies, undefined, 'tanpa wildcard deny, tidak perlu statement');

  const state = store.buildState(configPath, { backupDir });
  assert.equal(state.exists, true);
  assert.equal(state.providers[0].enabled, true, 'default allow');
  assert.equal(state.providers[0].hasApiKey, false);
});

test('backup dibatasi 20 file terakhir', () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  store.toggleProvider(configPath, backupDir, { id: 'alpha', enabled: false });
  for (let i = 0; i < 24; i++) {
    store.toggleProvider(configPath, backupDir, { id: 'alpha', enabled: i % 2 === 0 });
  }
  const backups = fs.readdirSync(backupDir).filter((f) => f.startsWith('opencode-'));
  assert.equal(backups.length, 20);
});

test('buildModelsUrl & extractModels', () => {
  assert.equal(store.buildModelsUrl('https://api.x/v1'), 'https://api.x/v1/models');
  assert.equal(store.buildModelsUrl('https://api.x/v1/'), 'https://api.x/v1/models');
  assert.equal(store.buildModelsUrl('https://api.x/v1/chat/completions'), 'https://api.x/v1/models');
  assert.equal(store.buildModelsUrl('https://api.x/v1/models'), 'https://api.x/v1/models');
  assert.throws(() => store.buildModelsUrl('file:///etc/passwd'), /http/);

  assert.deepEqual(store.extractModels({ data: [{ id: 'b', name: 'Bee' }, { id: 'a' }, 'c', { id: 'a' }] }), [
    { id: 'a', name: 'a' },
    { id: 'b', name: 'Bee' },
    { id: 'c', name: 'c' },
  ]);
  assert.deepEqual(store.extractModels({ models: [{ name: 'x/y', displayName: 'XY' }] }), [{ id: 'x/y', name: 'XY' }]);
  assert.deepEqual(store.extractModels({ data: [] }), []);
  assert.deepEqual(store.extractModels({ nope: true }), []);
});

test('fetchModels: request benar, API key tersimpan dipakai saat kosong, error ramah', async () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  store.saveProvider(configPath, backupDir, {
    id: 'local',
    baseURL: 'http://127.0.0.1:1/v1', // akan ditimpa di bawah
    apiKey: 'dummy-stored-4242',
    models: [{ id: 'm1' }],
  });
  // Perbaiki URL ke server mock
  let seenAuth = null;
  let seenPath = null;
  let mode = 'ok';
  const mock = http.createServer((req, res) => {
    seenAuth = req.headers.authorization || null;
    seenPath = req.url;
    if (mode === 'unauthorized') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'model-x', name: 'Model X' }, { id: 'model-y' }] }));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const port = mock.address().port;
  const baseURL = `http://127.0.0.1:${port}/v1`;

  // Set URL provider 'local' ke mock, key tetap.
  const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  written.providers.local.settings.baseURL = baseURL;
  fs.writeFileSync(configPath, JSON.stringify(written, null, 2));

  try {
    const result = await store.fetchModels({ providerId: 'local' }, configPath);
    assert.equal(result.ok, true);
    assert.deepEqual(result.models, [
      { id: 'model-x', name: 'Model X' },
      { id: 'model-y', name: 'model-y' },
    ]);
    assert.equal(seenPath, '/v1/models');
    assert.equal(seenAuth, 'Bearer dummy-stored-4242');

    // apiKey eksplisit menimpa key tersimpan
    await store.fetchModels({ baseURL, apiKey: 'dummy-typed-01' }, configPath);
    assert.equal(seenAuth, 'Bearer dummy-typed-01');

    // tanpa apiKey & tanpa providerId -> tanpa header Authorization
    await store.fetchModels({ baseURL }, configPath);
    assert.equal(seenAuth, null);

    // error HTTP
    mode = 'unauthorized';
    await assert.rejects(() => store.fetchModels({ baseURL }, configPath), /HTTP 401.*invalid api key/);

    // koneksi gagal
    await assert.rejects(() => store.fetchModels({ baseURL: 'http://127.0.0.1:1/v1' }, configPath), /Tidak dapat terhubung/);
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
});

test('chatCompletionsUrl & extractApiError', () => {
  assert.equal(store.chatCompletionsUrl('https://api.x/v1'), 'https://api.x/v1/chat/completions');
  assert.equal(store.chatCompletionsUrl('https://api.x/v1/'), 'https://api.x/v1/chat/completions');
  assert.equal(store.chatCompletionsUrl('https://api.x/v1/models'), 'https://api.x/v1/chat/completions');
  assert.equal(store.chatCompletionsUrl('https://api.x/v1/chat/completions'), 'https://api.x/v1/chat/completions');
  assert.equal(store.chatCompletionsUrl('https://api.x'), 'https://api.x/chat/completions');
  assert.throws(() => store.chatCompletionsUrl('ftp://api.x/v1'), /http/);

  assert.equal(
    store.extractApiError(
      { error: { code: 'insufficient_credits', type: 'quota_exceeded_error', message: 'Your free-tier credit is used up.' } },
      ''
    ),
    'Your free-tier credit is used up. — insufficient_credits — quota_exceeded_error'
  );
  assert.equal(store.extractApiError({ error: 'bad key' }, ''), 'bad key');
  assert.equal(store.extractApiError(null, '<html><body><h1>502 Bad Gateway</h1></body></html>'), '502 Bad Gateway');
  assert.equal(store.extractApiError(null, ''), '');
});

test('testProvider: tes chat nyata mendeteksi kredit habis (429), sukses, retry max_tokens, dan error lain', async () => {
  const { configPath, backupDir } = makeWorkspace(legacySample());
  store.saveProvider(configPath, backupDir, {
    id: 'local',
    baseURL: 'http://127.0.0.1:1/v1',
    apiKey: 'dummy-stored-4242',
    models: [{ id: 'm1' }, { id: 'm2' }],
  });

  let seen = null;
  let mode = 'ok';
  const mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        /* abaikan */
      }
      seen = { method: req.method, url: req.url, auth: req.headers.authorization || null, body };
      const json = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (mode === 'credits') {
        json(429, {
          error: {
            code: 'insufficient_credits',
            type: 'quota_exceeded_error',
            message: 'Your free-tier credit is used up. Add credits or purchase a token pack to continue.',
          },
        });
      } else if (mode === 'reject-max-tokens' && 'max_tokens' in body) {
        json(400, { error: { message: 'Unsupported parameter: max_tokens' } });
      } else if (mode === 'no-choices') {
        json(200, { object: 'chat.completion' });
      } else {
        json(200, {
          id: 'chatcmpl-1',
          choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 },
        });
      }
    });
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const port = mock.address().port;
  const baseURL = `http://127.0.0.1:${port}/v1`;

  const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  written.providers.local.settings.baseURL = baseURL;
  fs.writeFileSync(configPath, JSON.stringify(written, null, 2));

  try {
    // Sukses: model default = model pertama yang tersedia
    const ok = await store.testProvider(configPath, { id: 'local' });
    assert.equal(ok.ok, true);
    assert.equal(ok.providerId, 'local');
    assert.equal(ok.model, 'm1');
    assert.equal(ok.reply, 'OK');
    assert.equal(ok.status, 200);
    assert.equal(seen.method, 'POST');
    assert.equal(seen.url, '/v1/chat/completions');
    assert.equal(seen.auth, 'Bearer dummy-stored-4242');
    assert.equal(seen.body.model, 'm1');
    assert.ok(Array.isArray(seen.body.messages) && seen.body.messages.length === 1);

    // Pilih model tertentu
    const ok2 = await store.testProvider(configPath, { id: 'local', model: 'm2' });
    assert.equal(ok2.ok, true);
    assert.equal(seen.body.model, 'm2');

    // Kredit habis (kasus orvex): GET /models 200 tapi chat 429 -> harus GAGAL
    mode = 'credits';
    const credits = await store.testProvider(configPath, { id: 'local' });
    assert.equal(credits.ok, false);
    assert.equal(credits.status, 429);
    assert.match(credits.error, /free-tier credit is used up/);
    assert.match(credits.error, /insufficient_credits/);
    assert.equal(credits.reply, undefined);

    // Sebagian gateway menolak max_tokens -> otomatis coba ulang tanpa max_tokens
    mode = 'reject-max-tokens';
    const retried = await store.testProvider(configPath, { id: 'local' });
    assert.equal(retried.ok, true);
    assert.equal(retried.reply, 'OK');
    assert.equal('max_tokens' in seen.body, false);

    // 200 tapi bukan format chat completion
    mode = 'no-choices';
    const weird = await store.testProvider(configPath, { id: 'local' });
    assert.equal(weird.ok, false);
    assert.match(weird.error, /tidak dikenali sebagai hasil chat completion/);

    // Validasi input
    await assert.rejects(() => store.testProvider(configPath, { id: 'tidak-ada' }), /tidak ditemukan/);
    await assert.rejects(() => store.testProvider(configPath, { id: 'local', model: 'bukan-model' }), /bukan bagian dari provider/);

    // Tidak dapat terhubung
    written.providers.local.settings.baseURL = 'http://127.0.0.1:1/v1';
    fs.writeFileSync(configPath, JSON.stringify(written, null, 2));
    const refused = await store.testProvider(configPath, { id: 'local' });
    assert.equal(refused.ok, false);
    assert.equal(refused.status, null);
    assert.match(refused.error, /Tidak dapat terhubung/);

    // Timeout (performChatTest langsung dengan timeout pendek)
    const slow = http.createServer(() => {
      /* sengaja tidak membalas */
    });
    await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
    try {
      const timedOut = await store.performChatTest({
        baseURL: `http://127.0.0.1:${slow.address().port}/v1`,
        apiKey: 'x',
        model: 'm1',
        timeoutMs: 250,
      });
      assert.equal(timedOut.ok, false);
      assert.match(timedOut.error, /timeout/i);
    } finally {
      slow.closeAllConnections();
      await new Promise((resolve) => slow.close(resolve));
    }
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
});
