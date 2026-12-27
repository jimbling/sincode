'use strict';

/**
 * Penyimpanan & logika konfigurasi OpenCode.
 *
 * - Mendukung format V1 lama (`provider`, `enabled_providers`, `disabled_providers`)
 *   dan format V2 native (`providers`, `policies`).
 * - Saat ada perubahan, bagian provider lama otomatis dimigrasikan ke format V2.
 * - Pengaturan lain di luar provider tidak disentuh.
 */

const fs = require('fs');
const path = require('path');

const OPENAI_COMPAT_PACKAGE = '@opencode/ai/providers/openai-compatible';
const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_BACKUPS = 20;
const BACKUP_FILE_RE = /^opencode-.*\.json$/;

class UserError extends Error {}

/* ------------------------------------------------------------------ */
/* Util                                                                */
/* ------------------------------------------------------------------ */

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function uniqueStrings(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string' || !item) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function toPositiveIntOrNull(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  return Math.trunc(v);
}

function optionalPositiveInt(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new UserError(`${label} harus berupa angka bulat lebih dari 0.`);
  }
  return n;
}

function readConfigFile(configPath) {
  if (!fs.existsSync(configPath)) {
    return { exists: false, rawText: '', config: {} };
  }
  const rawText = fs.readFileSync(configPath, 'utf8');
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) return { exists: true, rawText, config: {} };
  let config;
  try {
    config = JSON.parse(text);
  } catch (err) {
    throw new UserError(`File config bukan JSON yang valid: ${err.message}`);
  }
  if (!isPlainObject(config)) {
    throw new UserError('Isi file config harus berupa objek JSON.');
  }
  return { exists: true, rawText, config };
}

/* ------------------------------------------------------------------ */
/* Normalisasi model & provider                                        */
/* ------------------------------------------------------------------ */

function pickLimit(limit) {
  if (!isPlainObject(limit)) return undefined;
  const out = {};
  for (const key of ['context', 'input', 'output']) {
    const n = toPositiveIntOrNull(limit[key]);
    if (n !== null) out[key] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

function legacyCostToNative(cost) {
  if (!isPlainObject(cost)) return undefined;
  const out = {};
  if (typeof cost.input === 'number' && Number.isFinite(cost.input)) out.input = cost.input;
  if (typeof cost.output === 'number' && Number.isFinite(cost.output)) out.output = cost.output;
  if (out.input === undefined || out.output === undefined) return undefined;
  const cache = {};
  if (typeof cost.cache_read === 'number' && Number.isFinite(cost.cache_read)) cache.read = cost.cache_read;
  if (typeof cost.cache_write === 'number' && Number.isFinite(cost.cache_write)) cache.write = cost.cache_write;
  if (Object.keys(cache).length) out.cache = cache;
  return out;
}

/** Konversi satu model V1 (di dalam `provider`) ke bentuk model V2. */
function legacyModelToNative(m) {
  if (!isPlainObject(m)) return {};
  const caps = {};
  if (m.tool_call === true) caps.tools = true;
  if (m.reasoning === true) caps.reasoning = { supported: true };
  if (isPlainObject(m.modalities)) {
    if (Array.isArray(m.modalities.input)) caps.input = m.modalities.input.filter((x) => typeof x === 'string');
    if (Array.isArray(m.modalities.output)) caps.output = m.modalities.output.filter((x) => typeof x === 'string');
  }
  const out = {};
  if (typeof m.id === 'string' && m.id) out.modelID = m.id;
  if (typeof m.family === 'string' && m.family) out.family = m.family;
  if (typeof m.name === 'string' && m.name) out.name = m.name;
  if (typeof m.release_date === 'string' && m.release_date) out.releaseDate = m.release_date;
  if (typeof m.attachment === 'boolean') {
    if (!caps.input && m.attachment) caps.input = ['text', 'image'];
    if (!caps.output) caps.output = ['text'];
  }
  if (Object.keys(caps).length) out.capabilities = caps;
  if (isPlainObject(m.options)) out.settings = m.options;
  const cost = legacyCostToNative(m.cost);
  if (cost) out.cost = cost;
  if (m.status === 'deprecated') out.disabled = true;
  const limit = pickLimit(m.limit);
  if (limit) out.limit = limit;
  return out;
}

function legacyPackageName(npm) {
  if (typeof npm !== 'string' || !npm.trim()) return OPENAI_COMPAT_PACKAGE;
  const value = npm.trim();
  if (value === '@ai-sdk/openai-compatible') return OPENAI_COMPAT_PACKAGE;
  if (value.startsWith('aisdk:')) return value;
  return `aisdk:${value}`;
}

function orderSettings(settings) {
  const out = {};
  if (settings.baseURL !== undefined) out.baseURL = settings.baseURL;
  if (settings.apiKey !== undefined) out.apiKey = settings.apiKey;
  for (const [key, value] of Object.entries(settings)) {
    if (key === 'baseURL' || key === 'apiKey') continue;
    out[key] = value;
  }
  return out;
}

/** Konversi satu provider V1 (`provider`) ke bentuk V2 (`providers`). */
function legacyProviderToNative(p) {
  const src = isPlainObject(p) ? p : {};
  const out = {};
  if (typeof src.name === 'string' && src.name) out.name = src.name;
  out.package = legacyPackageName(src.npm);
  const settings = isPlainObject(src.options) ? { ...src.options } : {};
  if (typeof src.api === 'string' && src.api && !settings.baseURL) settings.baseURL = src.api;
  if (Object.keys(settings).length) out.settings = orderSettings(settings);
  const models = {};
  if (isPlainObject(src.models)) {
    for (const [modelId, model] of Object.entries(src.models)) {
      models[modelId] = legacyModelToNative(model);
    }
  }
  out.models = models;
  return out;
}

/**
 * Migrasi bagian provider dari format V1 ke V2 (in-place, idempotent):
 *  - `provider` -> `providers`
 *  - `enabled_providers` + `disabled_providers` -> `policies` (provider.use)
 */
function migrateLegacy(config) {
  if (isPlainObject(config.provider)) {
    if (!isPlainObject(config.providers)) config.providers = {};
    for (const [id, legacyProvider] of Object.entries(config.provider)) {
      if (!config.providers[id]) config.providers[id] = legacyProviderToNative(legacyProvider);
    }
    delete config.provider;
  }

  const hasEnabled = Array.isArray(config.enabled_providers);
  const hasDisabled = Array.isArray(config.disabled_providers);
  if (hasEnabled || hasDisabled) {
    const policies = Array.isArray(config.policies) ? config.policies.slice() : [];
    if (hasEnabled) {
      // Entri berawalan "#" adalah cara lama menandai provider nonaktif; abaikan.
      const enabled = uniqueStrings(
        config.enabled_providers.filter((x) => typeof x === 'string' && !x.startsWith('#'))
      );
      policies.push({ action: 'provider.use', resource: '*', effect: 'deny' });
      for (const id of enabled) {
        policies.push({ action: 'provider.use', resource: id, effect: 'allow' });
      }
    }
    if (hasDisabled) {
      const disabled = uniqueStrings(config.disabled_providers);
      for (const id of disabled) {
        policies.push({ action: 'provider.use', resource: id, effect: 'deny' });
      }
    }
    if (policies.length) config.policies = policies;
    delete config.enabled_providers;
    delete config.disabled_providers;
  }
  return config;
}

function orderNativeModel(id, input, prev) {
  const previous = isPlainObject(prev) ? prev : {};
  const out = {};
  if (previous.modelID !== undefined) out.modelID = previous.modelID;
  if (previous.type !== undefined) out.type = previous.type;
  if (previous.family !== undefined) out.family = previous.family;
  if (previous.releaseDate !== undefined) out.releaseDate = previous.releaseDate;
  out.name = input.name || previous.name || id;
  if (previous.compatibility !== undefined) out.compatibility = previous.compatibility;
  if (previous.package !== undefined) out.package = previous.package;
  if (previous.realtime !== undefined) out.realtime = previous.realtime;
  if (previous.settings !== undefined) out.settings = previous.settings;
  if (previous.headers !== undefined) out.headers = previous.headers;
  if (previous.body !== undefined) out.body = previous.body;

  const caps = {};
  if (input.tools === true) caps.tools = true;
  if (input.reasoning === true) caps.reasoning = { supported: true };
  if (input.image === true) {
    caps.input = ['text', 'image'];
    caps.output = ['text'];
  }
  if (Object.keys(caps).length) out.capabilities = caps;

  if (previous.variants !== undefined) out.variants = previous.variants;
  if (previous.cost !== undefined) out.cost = previous.cost;
  if (previous.disabled !== undefined) out.disabled = previous.disabled;

  const limit = {};
  if (input.context) limit.context = input.context;
  if (input.output) limit.output = input.output;
  if (Object.keys(limit).length) out.limit = limit;
  return out;
}

/* ------------------------------------------------------------------ */
/* Policy provider.use                                                 */
/* ------------------------------------------------------------------ */

function matchResource(pattern, value) {
  const source = String(pattern)
    .split('')
    .map((ch) => {
      if (ch === '*') return '.*';
      if (ch === '?') return '.';
      return ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}$`).test(value);
}

function policyStatements(config) {
  const list = [];
  if (isPlainObject(config.experimental) && Array.isArray(config.experimental.policies)) {
    list.push(...config.experimental.policies);
  }
  if (Array.isArray(config.policies)) list.push(...config.policies);
  return list.filter((s) => isPlainObject(s));
}

/** Urutan statement: yang terakhir cocok menang; default allow. */
function isProviderEnabled(config, id) {
  let allowed = true;
  for (const s of policyStatements(config)) {
    if (s.action !== 'provider.use' || typeof s.resource !== 'string') continue;
    if (matchResource(s.resource, id)) allowed = s.effect === 'allow';
  }
  return allowed;
}

function isExactProviderStatement(statement, id) {
  return (
    isPlainObject(statement) &&
    statement.action === 'provider.use' &&
    statement.resource === id
  );
}

/**
 * Pastikan status efektif provider = `enabled`.
 * Statement exact untuk id tersebut diganti lalu ditempatkan di akhir agar
 * menjadi keputusan terakhir (menang atas wildcard sebelumnya).
 */
function ensureProviderEnabled(config, id, enabled) {
  const policies = Array.isArray(config.policies) ? config.policies.slice() : [];
  const filtered = policies.filter((s) => !isExactProviderStatement(s, id));
  const probe = { ...config, policies: filtered };
  const currently = isProviderEnabled(probe, id);
  if (enabled && !currently) {
    filtered.push({ action: 'provider.use', resource: id, effect: 'allow' });
  } else if (!enabled && currently) {
    filtered.push({ action: 'provider.use', resource: id, effect: 'deny' });
  }
  // Hormati deny dari experimental.policies bila hanya itu yang menahan/ mengizinkan.
  if (policies.length !== filtered.length || enabled !== currently) {
    if (filtered.length) config.policies = filtered;
    else delete config.policies;
  }
  return config;
}

/* ------------------------------------------------------------------ */
/* View / state                                                        */
/* ------------------------------------------------------------------ */

function maskApiKey(key) {
  if (typeof key !== 'string') return '';
  const k = key.trim();
  if (!k) return '';
  if (/^\{(env|file):/.test(k)) return k;
  if (k.length <= 4) return '••••';
  return '••••••••' + k.slice(-4);
}

function providerParts(id, raw) {
  const src = isPlainObject(raw) ? raw : {};
  const settings = isPlainObject(src.settings) ? src.settings : {};
  const options = isPlainObject(src.options) ? src.options : {};
  const baseURL = settings.baseURL !== undefined ? settings.baseURL : options.baseURL !== undefined ? options.baseURL : src.api;
  const apiKey = settings.apiKey !== undefined ? settings.apiKey : options.apiKey;
  return {
    name: typeof src.name === 'string' && src.name.trim() ? src.name.trim() : id,
    baseURL: typeof baseURL === 'string' ? baseURL : '',
    apiKey: typeof apiKey === 'string' ? apiKey : '',
    package: typeof src.package === 'string' ? src.package : legacyPackageName(src.npm),
  };
}

function modelView(modelId, raw) {
  const src = isPlainObject(raw) ? raw : {};
  const caps = isPlainObject(src.capabilities) ? src.capabilities : {};
  const reasoning =
    caps.reasoning === true ||
    (isPlainObject(caps.reasoning) && caps.reasoning.supported === true) ||
    src.reasoning === true;
  const tools = caps.tools === true || src.tool_call === true;
  const input = Array.isArray(caps.input)
    ? caps.input
    : isPlainObject(src.modalities) && Array.isArray(src.modalities.input)
      ? src.modalities.input
      : [];
  const limit = isPlainObject(src.limit) ? src.limit : {};
  return {
    id: modelId,
    name: typeof src.name === 'string' && src.name.trim() ? src.name : modelId,
    context: toPositiveIntOrNull(limit.context),
    output: toPositiveIntOrNull(limit.output),
    reasoning,
    tools,
    image: input.includes('image'),
    disabled: src.disabled === true,
  };
}

function providerView(config, id, raw) {
  const parts = providerParts(id, raw);
  const modelsRaw = isPlainObject(raw) && isPlainObject(raw.models) ? raw.models : {};
  const models = Object.keys(modelsRaw).map((modelId) => modelView(modelId, modelsRaw[modelId]));
  return {
    id,
    name: parts.name,
    baseURL: parts.baseURL,
    hasApiKey: Boolean(parts.apiKey && parts.apiKey.trim()),
    apiKeyHint: maskApiKey(parts.apiKey),
    package: parts.package,
    enabled: isProviderEnabled(config, id),
    models,
    modelCount: models.length,
  };
}

function resolveModelRef(config, ref) {
  if (typeof ref !== 'string' || !ref.trim()) {
    return { valid: false, reason: 'Referensi model kosong.' };
  }
  const value = ref.trim();
  const base = value.split('#')[0];
  const slash = base.indexOf('/');
  if (slash <= 0 || slash === base.length - 1) {
    return { valid: false, reason: 'Referensi model harus berformat provider/model.' };
  }
  const providerId = base.slice(0, slash);
  const modelId = base.slice(slash + 1);
  const providers = isPlainObject(config.providers) ? config.providers : {};
  if (!Object.prototype.hasOwnProperty.call(providers, providerId)) {
    return { valid: false, providerId, modelId, reason: `Provider "${providerId}" tidak ditemukan di config.` };
  }
  if (!isProviderEnabled(config, providerId)) {
    return { valid: false, providerId, modelId, reason: `Provider "${providerId}" sedang nonaktif.` };
  }
  const raw = providers[providerId];
  const models = isPlainObject(raw) && isPlainObject(raw.models) ? raw.models : {};
  if (!Object.prototype.hasOwnProperty.call(models, modelId)) {
    return { valid: false, providerId, modelId, reason: `Model "${modelId}" tidak ada di provider "${providerId}".` };
  }
  if (isPlainObject(models[modelId]) && models[modelId].disabled === true) {
    return { valid: false, providerId, modelId, reason: `Model "${modelId}" sedang dinonaktifkan (disabled).` };
  }
  return { valid: true, providerId, modelId };
}

function normalizedConfig(rawConfig) {
  const cfg = clone(rawConfig);
  migrateLegacy(cfg);
  if (!isPlainObject(cfg.providers)) cfg.providers = {};
  return cfg;
}

function collectModelWarnings(cfg) {
  const warnings = [];
  if (typeof cfg.model === 'string' && cfg.model.trim()) {
    const r = resolveModelRef(cfg, cfg.model);
    if (!r.valid) {
      warnings.push({
        kind: 'default',
        ref: cfg.model,
        message: `Model default "${cfg.model}" tidak tersedia: ${r.reason}`,
      });
    }
  }
  for (const [key, label] of [['agents', 'Agent'], ['agent', 'Agent'], ['commands', 'Command'], ['command', 'Command']]) {
    const map = cfg[key];
    if (!isPlainObject(map)) continue;
    for (const [name, entry] of Object.entries(map)) {
      if (!isPlainObject(entry) || typeof entry.model !== 'string' || !entry.model.trim()) continue;
      const r = resolveModelRef(cfg, entry.model);
      if (!r.valid) {
        warnings.push({
          kind: 'agent',
          owner: name,
          ref: entry.model,
          message: `${label} "${name}" memakai model "${entry.model}" yang tidak tersedia: ${r.reason}`,
        });
      }
    }
  }
  return warnings;
}

function buildState(configPath, options = {}) {
  const loaded = readConfigFile(configPath);
  const legacy = Boolean(
    isPlainObject(loaded.config.provider) ||
      Array.isArray(loaded.config.enabled_providers) ||
      Array.isArray(loaded.config.disabled_providers)
  );
  const cfg = normalizedConfig(loaded.config);
  const providers = Object.keys(cfg.providers).map((id) => providerView(cfg, id, cfg.providers[id]));

  const activeProviders = providers.filter((p) => p.enabled);
  const activeModels = activeProviders.reduce((sum, p) => sum + p.models.filter((m) => !m.disabled).length, 0);
  const totalModels = providers.reduce((sum, p) => sum + p.models.length, 0);
  const defaultModel = typeof cfg.model === 'string' && cfg.model.trim() ? cfg.model : null;
  const defaultCheck = defaultModel
    ? resolveModelRef(cfg, defaultModel)
    : { valid: false, reason: 'Belum ada model default yang diatur.' };

  return {
    configPath,
    exists: loaded.exists,
    legacy,
    defaultModel,
    defaultValid: defaultCheck.valid,
    defaultReason: defaultCheck.valid ? null : defaultCheck.reason,
    providers,
    modelOptions: activeProviders.map((p) => ({
      id: p.id,
      name: p.name,
      models: p.models.filter((m) => !m.disabled).map((m) => ({ id: m.id, name: m.name })),
    })),
    warnings: collectModelWarnings(cfg),
    totals: {
      providers: providers.length,
      active: activeProviders.length,
      inactive: providers.length - activeProviders.length,
      models: totalModels,
      activeModels,
    },
    backupDir: options.backupDir || null,
  };
}

/* ------------------------------------------------------------------ */
/* Backup & simpan file                                                */
/* ------------------------------------------------------------------ */

function pruneBackups(backupDir, keep) {
  let files;
  try {
    files = fs.readdirSync(backupDir).filter((f) => BACKUP_FILE_RE.test(f));
  } catch {
    return;
  }
  files.sort().reverse();
  for (const name of files.slice(keep)) {
    try {
      fs.unlinkSync(path.join(backupDir, name));
    } catch {
      /* abaikan */
    }
  }
}

function formatBackupStamp(date) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}` +
    `-${pad(date.getMilliseconds(), 3)}`
  );
}

function saveConfigFile(configPath, config, backupDir) {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  if (fs.existsSync(configPath)) {
    let backupName = `opencode-${formatBackupStamp(new Date())}.json`;
    let counter = 1;
    while (fs.existsSync(path.join(backupDir, backupName))) {
      backupName = `opencode-${formatBackupStamp(new Date())}-${counter++}.json`;
    }
    fs.copyFileSync(configPath, path.join(backupDir, backupName));
    pruneBackups(backupDir, MAX_BACKUPS);
  }

  let toWrite = config;
  if (toWrite.$schema === undefined) {
    toWrite = { $schema: 'https://opencode.ai/config.json', ...toWrite };
  }
  const json = `${JSON.stringify(toWrite, null, 2)}\n`;
  JSON.parse(json); // sanity check

  const dirName = path.basename(configPath);
  const tmpPath = path.join(dir, `.${dirName}.tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmpPath, json, 'utf8');
  try {
    fs.renameSync(tmpPath, configPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      /* abaikan */
    }
    throw err;
  }
}

function mutateConfig(configPath, backupDir, mutator) {
  const loaded = readConfigFile(configPath);
  const cfg = normalizedConfig(loaded.config);
  const result = mutator(cfg);
  saveConfigFile(configPath, cfg, backupDir);
  return result;
}

/* ------------------------------------------------------------------ */
/* Operasi provider                                                    */
/* ------------------------------------------------------------------ */

function validateBaseURL(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new UserError('Base URL wajib diisi.');
  }
  const trimmed = value.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UserError('Base URL tidak valid. Contoh: https://api.contoh.com/v1');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UserError('Base URL harus diawali http:// atau https://.');
  }
  return trimmed;
}

function sanitizeModels(models) {
  if (!Array.isArray(models) || models.length === 0) {
    throw new UserError('Tambahkan minimal satu model.');
  }
  const seen = new Set();
  const out = [];
  for (const m of models) {
    if (!isPlainObject(m)) throw new UserError('Format model tidak valid.');
    const id = typeof m.id === 'string' ? m.id.trim() : '';
    if (!id) throw new UserError('ID model tidak boleh kosong.');
    if (seen.has(id)) throw new UserError(`Model "${id}" muncul lebih dari sekali.`);
    seen.add(id);
    const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id;
    out.push({
      id,
      name,
      context: optionalPositiveInt(m.context, `Context window untuk model "${id}"`),
      output: optionalPositiveInt(m.output, `Max output untuk model "${id}"`),
      reasoning: m.reasoning === true,
      tools: m.tools === true,
      image: m.image === true,
    });
  }
  return out;
}

const EXTRA_PROVIDER_KEYS = ['canonical', 'env', 'compatibility', 'headers', 'body', 'identity', 'discovery'];

function saveProvider(configPath, backupDir, input) {
  if (!isPlainObject(input)) throw new UserError('Data provider tidak valid.');
  return mutateConfig(configPath, backupDir, (cfg) => {
    const originalId =
      typeof input.originalId === 'string' && input.originalId.trim() ? input.originalId.trim() : null;
    let id;
    if (originalId) {
      if (!Object.prototype.hasOwnProperty.call(cfg.providers, originalId)) {
        throw new UserError(`Provider "${originalId}" tidak ditemukan.`);
      }
      if (input.id !== undefined && String(input.id).trim().toLowerCase() !== originalId.toLowerCase()) {
        throw new UserError('ID provider tidak dapat diubah saat mengedit. Hapus lalu buat ulang bila perlu.');
      }
      id = originalId;
    } else {
      id = typeof input.id === 'string' ? input.id.trim().toLowerCase() : '';
      if (!PROVIDER_ID_RE.test(id)) {
        throw new UserError(
          'ID provider hanya boleh berisi huruf kecil, angka, titik (.), garis bawah (_), dan tanda hubung (-), maksimal 64 karakter, serta diawali huruf atau angka.'
        );
      }
      if (Object.prototype.hasOwnProperty.call(cfg.providers, id)) {
        throw new UserError(`Provider dengan ID "${id}" sudah ada. Gunakan ID lain atau edit provider tersebut.`);
      }
    }

    const baseURL = validateBaseURL(input.baseURL);
    const models = sanitizeModels(input.models);
    const existing = isPlainObject(cfg.providers[id]) ? cfg.providers[id] : {};
    const existingSettings = isPlainObject(existing.settings) ? existing.settings : {};
    const existingModels = isPlainObject(existing.models) ? existing.models : {};

    const newSettings = { ...existingSettings };
    newSettings.baseURL = baseURL;
    if (typeof input.apiKey === 'string' && input.apiKey.trim() !== '') {
      newSettings.apiKey = input.apiKey.trim();
    }

    const newModels = {};
    for (const model of models) {
      const prev = isPlainObject(existingModels[model.id]) ? existingModels[model.id] : {};
      newModels[model.id] = orderNativeModel(model.id, model, prev);
    }

    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : existing.name || id;
    const pkg =
      typeof existing.package === 'string' && existing.package.trim()
        ? existing.package
        : OPENAI_COMPAT_PACKAGE;

    const native = { name, package: pkg, settings: orderSettings(newSettings), models: newModels };
    for (const key of EXTRA_PROVIDER_KEYS) {
      if (existing[key] !== undefined) native[key] = existing[key];
    }
    cfg.providers[id] = native;

    if (input.enabled === true || input.enabled === false) {
      ensureProviderEnabled(cfg, id, input.enabled);
    }
    return { id };
  });
}

function toggleProvider(configPath, backupDir, input) {
  if (!isPlainObject(input)) throw new UserError('Data tidak valid.');
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (typeof input.enabled !== 'boolean') throw new UserError('Nilai "enabled" harus boolean.');
  return mutateConfig(configPath, backupDir, (cfg) => {
    if (!Object.prototype.hasOwnProperty.call(cfg.providers, id)) {
      throw new UserError(`Provider "${id}" tidak ditemukan.`);
    }
    ensureProviderEnabled(cfg, id, input.enabled);
    return { id, enabled: input.enabled };
  });
}

function deleteProvider(configPath, backupDir, input) {
  if (!isPlainObject(input)) throw new UserError('Data tidak valid.');
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  return mutateConfig(configPath, backupDir, (cfg) => {
    if (!Object.prototype.hasOwnProperty.call(cfg.providers, id)) {
      throw new UserError(`Provider "${id}" tidak ditemukan.`);
    }
    delete cfg.providers[id];
    if (Array.isArray(cfg.policies)) {
      const remaining = cfg.policies.filter((s) => !isExactProviderStatement(s, id));
      if (remaining.length) cfg.policies = remaining;
      else delete cfg.policies;
    }
    return { id };
  });
}

function setDefaultModel(configPath, backupDir, input) {
  if (!isPlainObject(input)) throw new UserError('Data tidak valid.');
  const ref = typeof input.model === 'string' ? input.model.trim() : '';
  const syncInvalid = input.syncInvalidAgents === true;
  return mutateConfig(configPath, backupDir, (cfg) => {
    if (!ref) throw new UserError('Pilih model default terlebih dahulu.');
    const check = resolveModelRef(cfg, ref);
    if (!check.valid) throw new UserError(check.reason);
    cfg.model = ref;

    // Opsional: arahkan agent/command yang modelnya tidak tersedia ke model default baru.
    const updated = [];
    if (syncInvalid) {
      for (const key of ['agents', 'agent', 'commands', 'command']) {
        const map = cfg[key];
        if (!isPlainObject(map)) continue;
        for (const [name, entry] of Object.entries(map)) {
          if (!isPlainObject(entry) || typeof entry.model !== 'string' || !entry.model.trim()) continue;
          const current = resolveModelRef(cfg, entry.model);
          if (current.valid) continue;
          entry.model = ref;
          updated.push({ kind: key.startsWith('command') ? 'command' : 'agent', key, name });
        }
      }
    }
    return { model: ref, updated };
  });
}

/* ------------------------------------------------------------------ */
/* Tes koneksi nyata (chat completion)                                 */
/* ------------------------------------------------------------------ */

function chatCompletionsUrl(baseURL) {
  let parsed;
  try {
    parsed = new URL(String(baseURL || '').trim());
  } catch {
    throw new UserError('Base URL tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UserError('Base URL harus diawali http:// atau https://.');
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(pathname)) {
    // sudah endpoint lengkap
  } else if (/\/models$/i.test(pathname)) {
    pathname = pathname.replace(/\/models$/i, '') + '/chat/completions';
  } else {
    pathname += '/chat/completions';
  }
  parsed.pathname = pathname;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function extractApiError(json, text) {
  if (isPlainObject(json)) {
    const parts = [];
    if (typeof json.error === 'string') {
      parts.push(json.error);
    } else if (isPlainObject(json.error)) {
      for (const key of ['message', 'msg', 'detail', 'error', 'code', 'type']) {
        if (typeof json.error[key] === 'string' && json.error[key].trim()) parts.push(json.error[key].trim());
      }
    }
    for (const key of ['message', 'detail', 'msg', 'error_description']) {
      if (typeof json[key] === 'string' && json[key].trim()) parts.push(json[key].trim());
    }
    const unique = [...new Set(parts)];
    if (unique.length) return unique.join(' — ').slice(0, 2000);
  }
  const snippet = String(text || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  return snippet;
}

function chatReplyText(json) {
  if (!isPlainObject(json) || !Array.isArray(json.choices) || !json.choices.length) return null;
  const choice = isPlainObject(json.choices[0]) ? json.choices[0] : {};
  const message = isPlainObject(choice.message) ? choice.message : {};
  let reply = '';
  if (typeof message.content === 'string') {
    reply = message.content;
  } else if (Array.isArray(message.content)) {
    reply = message.content
      .map((part) => (typeof part === 'string' ? part : isPlainObject(part) && typeof part.text === 'string' ? part.text : ''))
      .join('');
  }
  if (!reply && typeof choice.text === 'string') reply = choice.text;
  const reasoning =
    typeof message.reasoning_content === 'string'
      ? message.reasoning_content
      : typeof message.reasoning === 'string'
        ? message.reasoning
        : '';
  return {
    reply: reply.trim().slice(0, 1000),
    reasoning: reasoning ? reasoning.trim().slice(0, 500) : '',
    finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    usage: isPlainObject(json.usage) ? json.usage : null,
  };
}

async function performChatTest({ baseURL, apiKey, model, timeoutMs = 45000 }) {
  const url = chatCompletionsUrl(baseURL);
  const started = Date.now();
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const basePayload = {
    model,
    messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
    stream: false,
  };

  async function attempt(payload) {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'follow',
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* bukan JSON */
    }
    return { res, text, json };
  }

  let outcome;
  try {
    outcome = await attempt({ ...basePayload, max_tokens: 32 });
    // Sebagian gateway menolak parameter max_tokens; coba ulang sekali tanpa parameter itu.
    if (outcome.res.status === 400 && /max_tokens|max_completion_tokens|unsupported|unknown (field|parameter)|invalid.*param/i.test(outcome.text)) {
      try {
        outcome = await attempt(basePayload);
      } catch {
        /* pakai hasil percobaan pertama */
      }
    }
  } catch (err) {
    const durationMs = Date.now() - started;
    const name = err && err.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return {
        ok: false,
        model,
        status: null,
        durationMs,
        error: `Tes chat timeout setelah ${Math.round(timeoutMs / 1000)} detik. Model mungkin sedang sibuk atau tidak merespons.`,
      };
    }
    const code = err && err.cause && (err.cause.code || err.cause.message);
    return {
      ok: false,
      model,
      status: null,
      durationMs,
      error: `Tidak dapat terhubung ke server${code ? ` (${code})` : ''}: ${err && err.message ? err.message : 'unknown error'}`,
    };
  }

  const durationMs = Date.now() - started;
  const { res, text, json } = outcome;

  if (!res.ok) {
    const message = extractApiError(json, text);
    return {
      ok: false,
      model,
      status: res.status,
      durationMs,
      error: message || `Server membalas HTTP ${res.status}.`,
    };
  }
  if (isPlainObject(json) && json.error) {
    const message = extractApiError(json, text);
    return {
      ok: false,
      model,
      status: res.status,
      durationMs,
      error: message || 'Server mengembalikan error.',
    };
  }
  const parsed = chatReplyText(json);
  if (!parsed) {
    return {
      ok: false,
      model,
      status: res.status,
      durationMs,
      error: 'Respons server tidak dikenali sebagai hasil chat completion (tidak ada "choices"). Pastikan Base URL mengarah ke endpoint OpenAI-compatible (biasanya berakhiran /v1).',
    };
  }
  return {
    ok: true,
    model,
    status: res.status,
    durationMs,
    reply: parsed.reply,
    reasoning: parsed.reasoning || undefined,
    finishReason: parsed.finishReason,
    usage: parsed.usage || undefined,
  };
}

async function testProvider(configPath, input) {
  if (!isPlainObject(input)) throw new UserError('Data tidak valid.');
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  const loaded = readConfigFile(configPath);
  const cfg = normalizedConfig(loaded.config);
  const raw = Object.prototype.hasOwnProperty.call(cfg.providers, id) ? cfg.providers[id] : null;
  if (!raw) throw new UserError(`Provider "${id}" tidak ditemukan.`);
  const parts = providerParts(id, raw);
  if (!parts.baseURL) throw new UserError(`Provider "${id}" belum punya Base URL.`);

  const models = isPlainObject(raw.models) ? raw.models : {};
  const available = Object.keys(models).filter(
    (modelId) => !(isPlainObject(models[modelId]) && models[modelId].disabled === true)
  );
  if (!available.length) throw new UserError(`Provider "${id}" belum punya model untuk diuji.`);

  const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : available[0];
  if (!Object.prototype.hasOwnProperty.call(models, model)) {
    throw new UserError(`Model "${model}" bukan bagian dari provider "${id}".`);
  }

  let timeoutMs = Number(input.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = 45000;
  timeoutMs = Math.min(Math.max(timeoutMs, 3000), 120000);

  const result = await performChatTest({ baseURL: parts.baseURL, apiKey: parts.apiKey, model, timeoutMs });
  return { providerId: id, providerName: parts.name, ...result };
}

/* ------------------------------------------------------------------ */
/* Ambil daftar model dari server (/models)                            */
/* ------------------------------------------------------------------ */

function buildModelsUrl(baseURL) {
  let parsed;
  try {
    parsed = new URL(String(baseURL || '').trim());
  } catch {
    throw new UserError('Base URL tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UserError('Base URL harus diawali http:// atau https://.');
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(pathname)) {
    pathname = pathname.replace(/\/chat\/completions$/i, '');
  }
  if (!/\/models$/i.test(pathname)) pathname += '/models';
  parsed.pathname = pathname;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function extractModels(json) {
  let arr = null;
  if (Array.isArray(json)) arr = json;
  else if (isPlainObject(json)) {
    for (const key of ['data', 'models', 'result']) {
      if (Array.isArray(json[key])) {
        arr = json[key];
        break;
      }
    }
  }
  if (!arr) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    let id = null;
    let label = null;
    if (typeof item === 'string') {
      id = item;
    } else if (isPlainObject(item)) {
      id = item.id || item.model || item.name || item.slug;
      label = item.display_name || item.displayName || item.name || null;
    }
    if (typeof id !== 'string') continue;
    id = id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof label === 'string' && label.trim() ? label.trim() : id;
    out.push({ id, name });
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

function storedProviderCredentials(configPath, providerId) {
  try {
    const loaded = readConfigFile(configPath);
    const cfg = normalizedConfig(loaded.config);
    const raw = cfg.providers[providerId];
    if (!raw) return null;
    return providerParts(providerId, raw);
  } catch {
    return null;
  }
}

async function fetchModels(input, configPath) {
  if (!isPlainObject(input)) throw new UserError('Data tidak valid.');
  let baseURL = typeof input.baseURL === 'string' ? input.baseURL.trim() : '';
  let apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';

  if (typeof input.providerId === 'string' && input.providerId && configPath) {
    const stored = storedProviderCredentials(configPath, input.providerId);
    if (stored) {
      if (!baseURL) baseURL = stored.baseURL;
      // Kolom API key kosong saat mengedit = pakai key yang sudah tersimpan.
      if (!apiKey) apiKey = stored.apiKey;
    }
  }
  if (!baseURL) throw new UserError('Base URL wajib diisi untuk mengambil daftar model.');

  let timeoutMs = Number(input.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = 15000;
  timeoutMs = Math.min(Math.max(timeoutMs, 1000), 60000);

  const url = buildModelsUrl(baseURL);
  const headers = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let res;
  try {
    res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  } catch (err) {
    const name = err && err.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new UserError(`Koneksi ke server timeout setelah ${Math.round(timeoutMs / 1000)} detik.`);
    }
    const code = err && err.cause && (err.cause.code || err.cause.message);
    throw new UserError(`Tidak dapat terhubung ke server${code ? ` (${code})` : ''}: ${err && err.message ? err.message : 'unknown error'}`);
  }

  let text = '';
  try {
    text = await res.text();
  } catch {
    throw new UserError('Gagal membaca respons dari server.');
  }
  if (!res.ok) {
    const snippet = text
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    throw new UserError(`Server membalas HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new UserError('Respons server bukan JSON. Pastikan Base URL mengarah ke endpoint OpenAI-compatible (mis. berakhiran /v1).');
  }
  const models = extractModels(json);
  return { ok: true, url, models };
}

module.exports = {
  OPENAI_COMPAT_PACKAGE,
  MAX_BACKUPS,
  UserError,
  migrateLegacy,
  legacyProviderToNative,
  legacyModelToNative,
  isProviderEnabled,
  ensureProviderEnabled,
  matchResource,
  resolveModelRef,
  maskApiKey,
  readConfigFile,
  saveConfigFile,
  buildState,
  saveProvider,
  toggleProvider,
  deleteProvider,
  setDefaultModel,
  fetchModels,
  buildModelsUrl,
  extractModels,
  testProvider,
  performChatTest,
  chatCompletionsUrl,
  extractApiError,
};
