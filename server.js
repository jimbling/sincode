#!/usr/bin/env node
'use strict';

/**
 * Sincode - Json Opencode Manager - server lokal (127.0.0.1) tanpa dependensi eksternal.
 *
 * Pemakaian:
 *   node server.js [--port 3847] [--config <path>] [--backup-dir <path>] [--no-open]
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const store = require('./lib/config-store');

const DEFAULT_PORT = 3847;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 1024 * 1024;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--no-open') out.noOpen = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--port') out.port = argv[++i];
    else if (arg.startsWith('--port=')) out.port = arg.slice('--port='.length);
    else if (arg === '--config') out.config = argv[++i];
    else if (arg.startsWith('--config=')) out.config = arg.slice('--config='.length);
    else if (arg === '--backup-dir') out.backupDir = argv[++i];
    else if (arg.startsWith('--backup-dir=')) out.backupDir = arg.slice('--backup-dir='.length);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

if (args.help) {
  console.log(`Sincode - Json Opencode Manager

Pemakaian:
  node server.js [opsi]

Opsi:
  --port <angka>        Port server lokal (default: ${DEFAULT_PORT})
  --config <path>       Lokasi opencode.json (default: ~/.config/opencode/opencode.json)
  --backup-dir <path>   Folder backup otomatis (default: ./backups di folder tool ini)
  --no-open             Jangan buka browser otomatis
  -h, --help            Tampilkan bantuan ini`);
  process.exit(0);
}

const portArg = args.port !== undefined ? Number(args.port) : DEFAULT_PORT;
const PORT = Number.isInteger(portArg) && portArg > 0 && portArg < 65536 ? portArg : NaN;
if (Number.isNaN(PORT)) {
  console.error('Port tidak valid. Gunakan angka 1-65535, contoh: --port 3847');
  process.exit(1);
}

const defaultConfigPath = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');
const CONFIG_PATH = path.resolve(args.config || process.env.OPENCODE_CONFIG_FILE || defaultConfigPath);
const BACKUP_DIR = path.resolve(
  args.backupDir || process.env.OPENCODE_MANAGER_BACKUP_DIR || path.join(__dirname, 'backups')
);
const OPEN_BROWSER = !args.noOpen;

const API_TOKEN = crypto.randomBytes(24).toString('hex');

/* ------------------------------------------------------------------ */
/* Helper HTTP                                                         */
/* ------------------------------------------------------------------ */

function baseHeaders(contentType) {
  return {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { ...baseHeaders('application/json; charset=utf-8'), 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, { ...baseHeaders('text/plain; charset=utf-8'), 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function authorized(req) {
  const given = req.headers['x-api-token'];
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(API_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooBig = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return reject(new store.UserError('Body permintaan terlalu besar.'));
      if (!chunks.length) return resolve({});
      let value;
      try {
        value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reject(new store.UserError('Body permintaan bukan JSON yang valid.'));
      }
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return reject(new store.UserError('Body permintaan harus berupa objek JSON.'));
      }
      resolve(value);
    });
    req.on('error', (err) => reject(err));
  });
}

/* ------------------------------------------------------------------ */
/* Static files                                                        */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Metode tidak didukung.');
    return;
  }
  let rel;
  try {
    rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    sendText(res, 400, 'Alamat tidak valid.');
    return;
  }
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    sendText(res, 403, 'Akses ditolak.');
    return;
  }
  let content;
  try {
    content = fs.readFileSync(filePath);
  } catch {
    sendText(res, 404, 'Tidak ditemukan.');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  let body = content;
  if (rel === 'index.html') {
    body = Buffer.from(content.toString('utf8').replace(/__API_TOKEN__/g, API_TOKEN), 'utf8');
  }
  res.writeHead(200, {
    ...baseHeaders(MIME[ext] || 'application/octet-stream'),
    'Content-Length': body.length,
  });
  if (req.method === 'HEAD') res.end();
  else res.end(body);
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

let mutationQueue = Promise.resolve();

function withLock(task) {
  const run = mutationQueue.then(task, task);
  mutationQueue = run.catch(() => {});
  return run;
}

function currentState() {
  return store.buildState(CONFIG_PATH, { backupDir: BACKUP_DIR });
}

async function handleApi(req, res, pathname) {
  if (!authorized(req)) {
    sendJson(res, 403, { error: 'Token sesi tidak valid. Muat ulang halaman dari alamat yang benar.' });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/state') {
    sendJson(res, 200, { ok: true, state: currentState() });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Metode tidak didukung.' });
    return;
  }

  const body = await readJsonBody(req);
  let result;

  switch (pathname) {
    case '/api/providers/save':
      result = await withLock(() => store.saveProvider(CONFIG_PATH, BACKUP_DIR, body));
      break;
    case '/api/providers/toggle':
      result = await withLock(() => store.toggleProvider(CONFIG_PATH, BACKUP_DIR, body));
      break;
    case '/api/providers/delete':
      result = await withLock(() => store.deleteProvider(CONFIG_PATH, BACKUP_DIR, body));
      break;
    case '/api/default-model':
      result = await withLock(() => store.setDefaultModel(CONFIG_PATH, BACKUP_DIR, body));
      break;
    case '/api/fetch-models':
      result = await store.fetchModels(body, CONFIG_PATH);
      break;
    case '/api/test-provider':
      result = await store.testProvider(CONFIG_PATH, body);
      break;
    default:
      sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
      return;
  }

  sendJson(res, 200, { ok: true, result, state: currentState() });
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = new URL(req.url, `http://127.0.0.1:${PORT}`).pathname;
  } catch {
    sendText(res, 400, 'Permintaan tidak valid.');
    return;
  }

  if (!pathname.startsWith('/api/')) {
    serveStatic(req, res, pathname);
    return;
  }

  try {
    await handleApi(req, res, pathname);
  } catch (err) {
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        /* abaikan */
      }
      return;
    }
    if (err instanceof store.UserError) {
      sendJson(res, 400, { error: err.message });
    } else {
      console.error('[error]', (err && err.stack) || err);
      sendJson(res, 500, { error: 'Terjadi kesalahan internal pada tool. Cek jendela terminal untuk detailnya.' });
    }
  }
});

server.on('error', async (err) => {
  if (err && err.code === 'EADDRINUSE') {
    const url = await existingAppUrl(PORT);
    if (url) {
      console.log('');
      console.log(`  Sincode - Json Opencode Manager sudah berjalan di ${url}`);
      console.log('  Tidak menjalankan instance baru.');
      if (OPEN_BROWSER) {
        console.log('  Membuka dashboard di browser...');
        openBrowser(url);
        setTimeout(() => process.exit(0), 400);
      } else {
        console.log('');
        process.exit(0);
      }
      return;
    }
    console.error(`\nPort ${PORT} sudah dipakai aplikasi lain.`);
    console.error(`Hentikan aplikasi tersebut, atau jalankan dengan port lain: node server.js --port ${PORT + 1}\n`);
  } else {
    console.error('Gagal menjalankan server:', err && err.message ? err.message : err);
  }
  process.exit(1);
});

/** Jika port sudah melayani dashboard ini (mis. autostart), kembalikan URL-nya. */
async function existingAppUrl(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500), redirect: 'manual' });
    if (!res.ok) return null;
    const text = await res.text();
    return text.includes('<title>Sincode - Json Opencode Manager</title>') ? `http://127.0.0.1:${port}` : null;
  } catch {
    return null;
  }
}

function openBrowser(url) {
  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true, windowsHide: true });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], { stdio: 'ignore', detached: true });
    } else {
      child = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
    }
    if (child && typeof child.on === 'function') child.on('error', () => {});
    if (child && typeof child.unref === 'function') child.unref();
  } catch {
    /* browser gagal dibuka bukan error fatal */
  }
}

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log('');
  console.log('  Sincode - Json Opencode Manager');
  console.log('  -------------------------');
  console.log(`  URL        : ${url}`);
  console.log(`  Config     : ${CONFIG_PATH}`);
  console.log(`  Backup     : ${BACKUP_DIR}`);
  console.log('');
  console.log('  Biarkan jendela ini terbuka selama memakai tool. Tekan Ctrl+C untuk berhenti.');
  console.log('');
  if (OPEN_BROWSER) openBrowser(url);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 400).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
