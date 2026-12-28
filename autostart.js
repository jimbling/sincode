#!/usr/bin/env node
'use strict';

/**
 * Autostart Windows untuk Sincode - Json Opencode Manager.
 *
 * Pemakaian:
 *   node autostart.js install [--port 3847] [--no-desktop-shortcut]
 *   node autostart.js uninstall
 *   node autostart.js status [--json]
 *
 * Cara kerja:
 *  - Mendaftarkan Task Scheduler task "Sincode - Json Opencode Manager" yang berjalan
 *    saat user logon, tanpa jendela dan tanpa membuka browser.
 *  - Task menjalankan autostart\launch-hidden.vbs -> cmd tersembunyi ->
 *    node server.js --no-open (output ke logs\server.log).
 *  - Shortcut "OpenCode Manager.url" dibuat di Desktop untuk membuka dashboard.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = __dirname;
const DEFAULT_PORT = 3847;
const TASK_NAME = 'Sincode - Json Opencode Manager';
const APP_MARKER = 'Sincode - Json Opencode Manager';
const SERVER_JS = path.join(ROOT, 'server.js');
const AUTOSTART_DIR = path.join(ROOT, 'autostart');
const LAUNCHER_PATH = path.join(AUTOSTART_DIR, 'launch-hidden.vbs');
const LOG_DIR = path.join(ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'server.log');
const LOG_MAX_BYTES = 256 * 1024;
const SHORTCUT_NAME = 'OpenCode Manager.url';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--port') out.port = argv[++i];
    else if (arg.startsWith('--port=')) out.port = arg.slice('--port='.length);
    else if (arg === '--no-desktop-shortcut') out.noDesktopShortcut = true;
    else if (arg === '--json') out.json = true;
    else out._.push(arg);
  }
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fail(message) {
  console.error(`\n[!] ${message}\n`);
  process.exitCode = 1;
}

function ensureWindows() {
  if (process.platform !== 'win32') {
    fail('Fitur autostart ini hanya tersedia di Windows.');
    return false;
  }
  return true;
}

/** Cek apakah Sincode - Json Opencode Manager sedang melayani di port tsb. */
async function probeServer(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) });
    const text = await res.text();
    return { listening: true, ours: res.ok && text.includes(APP_MARKER) };
  } catch {
    return { listening: false, ours: false };
  }
}

async function waitForOurs(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await probeServer(port)).ours) return true;
    await sleep(250);
  }
  return false;
}

async function waitUntilFree(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await probeServer(port)).listening) return true;
    await sleep(200);
  }
  return !(await probeServer(port)).listening;
}

/* ------------------------------------------------------------------ */
/* Helper PowerShell & VBScript                                        */
/* ------------------------------------------------------------------ */

function psLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function vbsLiteral(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function runPowerShell(script, timeoutMs = 60000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { encoding: 'utf8', windowsHide: true, timeout: timeoutMs }
  );
  return {
    ok: res.status === 0 && !res.error,
    status: res.status,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
    error: res.error || null,
  };
}

function firstLine(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)[0] || '';
}

function parseJsonLine(stdout) {
  const line = String(stdout || '')
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith('{'))
    .pop();
  if (!line) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Launcher tersembunyi (VBS)                                          */
/* ------------------------------------------------------------------ */

function launcherArgs(port) {
  return `${port === DEFAULT_PORT ? '' : `--port ${port} `}--no-open`;
}

function buildLauncher(nodeExe, port) {
  const lines = [
    "' Dibuat otomatis oleh autostart.js. Jalankan ulang autostart-install.cmd bila folder tool dipindah.",
    'Option Explicit',
    'Dim sh, q, cmd, rc',
    'Set sh = CreateObject("WScript.Shell")',
    'q = Chr(34)',
    `sh.CurrentDirectory = ${vbsLiteral(ROOT)}`,
    `cmd = "cmd.exe /d /c " & q & q & ${vbsLiteral(nodeExe)} & q & " " & q & ${vbsLiteral(SERVER_JS)} & q & ${vbsLiteral(' ' + launcherArgs(port))} & " >> " & q & ${vbsLiteral(LOG_FILE)} & q & " 2>&1" & q`,
    'On Error Resume Next',
    'rc = sh.Run(cmd, 0, True)',
    'If Err.Number <> 0 Then WScript.Quit 1',
    'WScript.Quit rc',
    '',
  ];
  return lines.join('\r\n');
}

/** Baca port yang tertanam di launcher (default 3847 bila belum ada). */
function detectLauncherPort() {
  try {
    const raw = fs.readFileSync(LAUNCHER_PATH).toString('utf16le').replace(/^\uFEFF/, '');
    const m = /--port\s+(\d+)/.exec(raw);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0 && n < 65536) return n;
    }
  } catch {
    /* launcher belum ada */
  }
  return DEFAULT_PORT;
}

/** Tulis file .vbs sebagai UTF-16LE + BOM agar aman untuk path non-ASCII. */
function writeUtf16File(filePath, content) {
  const bom = Buffer.from([0xff, 0xfe]);
  fs.writeFileSync(filePath, Buffer.concat([bom, Buffer.from(content, 'utf16le')]));
}

function rotateLogIfNeeded() {
  try {
    const stat = fs.statSync(LOG_FILE);
    if (stat.size > LOG_MAX_BYTES) {
      const prev = `${LOG_FILE}.prev`;
      fs.rmSync(prev, { force: true });
      fs.renameSync(LOG_FILE, prev);
    }
  } catch {
    /* log belum ada */
  }
}

function writeLauncher(port) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(AUTOSTART_DIR, { recursive: true });
  rotateLogIfNeeded();
  const nodeExe = process.execPath;
  writeUtf16File(LAUNCHER_PATH, buildLauncher(nodeExe, port));
  return { nodeExe, launcher: LAUNCHER_PATH, logFile: LOG_FILE };
}

function tailLog(lineCount = 10) {
  try {
    const rows = fs
      .readFileSync(LOG_FILE, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '');
    return rows.slice(-lineCount);
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Shortcut desktop                                                    */
/* ------------------------------------------------------------------ */

function getDesktopPath() {
  const r = runPowerShell(
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::GetFolderPath('Desktop')",
    20000
  );
  const dir = r.ok
    ? String(r.stdout)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .pop()
    : '';
  if (dir && fs.existsSync(dir)) return dir;
  return path.join(os.homedir(), 'Desktop');
}

function createDesktopShortcut(port) {
  const desktop = getDesktopPath();
  fs.mkdirSync(desktop, { recursive: true });
  const file = path.join(desktop, SHORTCUT_NAME);
  const content = ['[InternetShortcut]', `URL=http://127.0.0.1:${port}/`, ''].join('\r\n');
  fs.writeFileSync(file, content, 'ascii');
  return file;
}

function removeDesktopShortcut() {
  const files = new Set();
  try {
    files.add(path.join(getDesktopPath(), SHORTCUT_NAME));
  } catch {
    /* abaikan */
  }
  files.add(path.join(os.homedir(), 'Desktop', SHORTCUT_NAME));
  let removed = false;
  for (const file of files) {
    if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
      removed = true;
    }
  }
  return removed;
}

/* ------------------------------------------------------------------ */
/* Task Scheduler                                                      */
/* ------------------------------------------------------------------ */

function getTaskInfo() {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$t = Get-ScheduledTask -TaskName ${psLiteral(TASK_NAME)}
if (-not $t) { Write-Output '{"registered":false}'; exit 0 }
$i = Get-ScheduledTaskInfo -TaskName ${psLiteral(TASK_NAME)}
$action = $t.Actions[0]
$o = [pscustomobject]@{
  registered = $true
  state = [string]$t.State
  lastRunTime = if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('yyyy-MM-dd HH:mm:ss') } else { $null }
  lastTaskResult = $i.LastTaskResult
  nextRunTime = if ($i.NextRunTime -and $i.NextRunTime.Year -gt 2000) { $i.NextRunTime.ToString('yyyy-MM-dd HH:mm:ss') } else { $null }
  triggerUser = [string]$t.Triggers[0].UserId
  execute = [string]$action.Execute
  arguments = [string]$action.Arguments
  workingDirectory = [string]$action.WorkingDirectory
  executionTimeLimit = [string]$t.Settings.ExecutionTimeLimit
}
$o | ConvertTo-Json -Compress
`;
  const r = runPowerShell(script, 30000);
  const info = r.ok || r.stdout ? parseJsonLine(r.stdout) : null;
  if (!info) {
    return {
      registered: false,
      error: firstLine(r.stderr) || firstLine(r.stdout) || (r.error && r.error.message) || 'Gagal membaca status task.',
    };
  }
  return info;
}

function registerScheduledTask(port) {
  const user = os.userInfo().username;
  const description = `Dashboard lokal Sincode - Json Opencode Manager (http://127.0.0.1:${port}/)`;
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$user = ${psLiteral(user)}
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ${psLiteral(`"${LAUNCHER_PATH}"`)} -WorkingDirectory ${psLiteral(ROOT)}
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName ${psLiteral(TASK_NAME)} -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description ${psLiteral(description)} -Force | Out-Null
Write-Output 'OK'
`;
  const r = runPowerShell(script, 60000);
  if (r.ok && r.stdout.includes('OK')) return { ok: true };
  return { ok: false, error: firstLine(r.stderr) || firstLine(r.stdout) || (r.error && r.error.message) || 'Gagal mendaftarkan task.' };
}

function unregisterScheduledTask() {
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$t = Get-ScheduledTask -TaskName ${psLiteral(TASK_NAME)} -ErrorAction SilentlyContinue
if ($t) { Unregister-ScheduledTask -TaskName ${psLiteral(TASK_NAME)} -Confirm:$false }
Write-Output 'OK'
`;
  const r = runPowerShell(script, 60000);
  if (r.ok && r.stdout.includes('OK')) return { ok: true };
  return { ok: false, error: firstLine(r.stderr) || firstLine(r.stdout) || (r.error && r.error.message) || 'Gagal menghapus task.' };
}

function startScheduledTask() {
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Start-ScheduledTask -TaskName ${psLiteral(TASK_NAME)}
Write-Output 'OK'
`;
  const r = runPowerShell(script, 30000);
  if (r.ok && r.stdout.includes('OK')) return { ok: true };
  return { ok: false, error: firstLine(r.stderr) || firstLine(r.stdout) || (r.error && r.error.message) || 'Gagal menjalankan task.' };
}

function stopScheduledTask() {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$t = Get-ScheduledTask -TaskName ${psLiteral(TASK_NAME)}
if ($t -and [string]$t.State -eq 'Running') {
  Stop-ScheduledTask -TaskName ${psLiteral(TASK_NAME)}
  Write-Output 'STOPPED'
} else {
  Write-Output 'NOT_RUNNING'
}
`;
  const r = runPowerShell(script, 30000);
  return { ok: r.ok, stopped: r.stdout.includes('STOPPED'), error: firstLine(r.stderr) || '' };
}

/* ------------------------------------------------------------------ */
/* Deteksi & hentikan instance yang masih memakai port                 */
/* ------------------------------------------------------------------ */

function findPortOwner(port) {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($c) {
  $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $c.OwningProcess)
  if ($p) {
    [pscustomobject]@{ pid = [int]$p.ProcessId; name = [string]$p.Name; commandLine = [string]$p.CommandLine } | ConvertTo-Json -Compress
  }
}
`;
  const r = runPowerShell(script, 20000);
  return r.stdout ? parseJsonLine(r.stdout) : null;
}

function isOurServerProcess(owner) {
  if (!owner) return false;
  const name = String(owner.name || '');
  const cmdLine = String(owner.commandLine || '');
  return /^node(\.exe)?$/i.test(name) && /server\.js/i.test(cmdLine);
}

/** Hentikan instance node server.js yang sedang memakai port (hasil cek HTTP adalah app kita). */
async function stopRunningInstance(port) {
  const before = await probeServer(port);
  if (!before.ours) return { stopped: false, reason: before.listening ? 'not-ours' : 'not-running' };

  // 1. Jika dijalankan oleh task autostart, hentikan task dulu (mematikan wscript).
  const task = getTaskInfo();
  if (task.registered && task.state === 'Running') {
    stopScheduledTask();
    await sleep(600);
  }

  // 2. Stop-ScheduledTask tidak selalu ikut mematikan child process (cmd -> node),
  //    jadi pastikan pemilik port (node server.js) dihentikan juga.
  if ((await probeServer(port)).ours) {
    const owner = findPortOwner(port);
    if (!owner || !owner.pid || !isOurServerProcess(owner)) {
      return { stopped: false, reason: 'unknown-owner', owner };
    }
    spawnSync('taskkill', ['/PID', String(owner.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
  }

  const freed = await waitUntilFree(port, 5000);
  return { stopped: freed, via: 'task' };
}

/* ------------------------------------------------------------------ */
/* Perintah                                                            */
/* ------------------------------------------------------------------ */

function parsePort(raw) {
  const port = raw === undefined ? DEFAULT_PORT : Number(raw);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

async function install(opts) {
  const port = parsePort(opts.port);
  if (port === null) {
    fail('Port tidak valid. Gunakan angka 1-65535, contoh: --port 3847');
    return 1;
  }
  if (!fs.existsSync(SERVER_JS)) {
    fail(`server.js tidak ditemukan di ${ROOT}. Jalankan perintah ini dari folder tool.`);
    return 1;
  }

  console.log('');
  console.log('  Sincode - Json Opencode Manager - pasang autostart Windows');
  console.log('  ---------------------------------------------------');

  // Tolak lebih awal kalau port dipakai aplikasi lain.
  const existing = await probeServer(port);
  if (existing.listening && !existing.ours) {
    fail(`Port ${port} sudah dipakai aplikasi lain. Hentikan aplikasi tersebut atau pasang dengan --port <port lain>.`);
    return 1;
  }

  // 1. Tulis launcher tersembunyi (VBS)
  let launcher;
  try {
    launcher = writeLauncher(port);
  } catch (err) {
    fail(`Gagal menulis launcher: ${err.message}`);
    return 1;
  }
  console.log(`  [1/4] Launcher tersembunyi : ${launcher.launcher}`);

  // 2. Kalau task lama sedang berjalan, hentikan dulu sebelum didaftarkan ulang.
  const oldTask = getTaskInfo();
  if (oldTask.registered && oldTask.state === 'Running') {
    console.log(`  [i]   Menghentikan instance autostart lama di port ${port}...`);
    const stop = await stopRunningInstance(port);
    if (!stop.stopped) {
      fail(`Instance autostart lama di port ${port} tidak bisa dihentikan otomatis. Cek Task Manager lalu coba lagi.`);
      return 1;
    }
  }

  // 3. Daftarkan task autostart
  const reg = registerScheduledTask(port);
  if (!reg.ok) {
    fail(`Gagal mendaftarkan task autostart: ${reg.error}`);
    return 1;
  }
  console.log(`  [2/4] Task autostart       : "${TASK_NAME}" (aktif saat logon, tanpa jendela)`);

  // 4. Hentikan instance manual (mis. dari start.cmd) supaya digantikan instance latar belakang.
  const still = await probeServer(port);
  if (still.ours) {
    console.log(`  [i]   Menghentikan instance manual (start.cmd) di port ${port}...`);
    const stop = await stopRunningInstance(port);
    if (!stop.stopped) {
      fail(
        `Instance Sincode - Json Opencode Manager di port ${port} tidak bisa dihentikan otomatis. ` +
          'Tutup dulu jendela start.cmd (Ctrl+C), lalu jalankan ulang.'
      );
      return 1;
    }
  }

  // 5. Shortcut desktop
  if (opts.noDesktopShortcut) {
    console.log('  [3/4] Shortcut desktop     : dilewati (--no-desktop-shortcut)');
  } else {
    try {
      const shortcut = createDesktopShortcut(port);
      console.log(`  [3/4] Shortcut desktop     : ${shortcut}`);
    } catch (err) {
      console.log(`  [3/4] Shortcut desktop     : gagal dibuat (${err.message}) - tidak fatal`);
    }
  }

  // 6. Jalankan sekarang lewat Task Scheduler
  const start = startScheduledTask();
  if (!start.ok) {
    fail(`Task terdaftar, tetapi gagal dijalankan sekarang: ${start.error}`);
    return 1;
  }
  const up = await waitForOurs(port, 15000);
  if (!up) {
    const log = tailLog(12);
    fail(
      `Server tidak merespons di http://127.0.0.1:${port} setelah 15 detik.\n` +
        `    Cek log: ${LOG_FILE}` +
        (log.length ? `\n\n    ${log.join('\n    ')}` : '')
    );
    return 1;
  }
  console.log(`  [4/4] Server di latar belakang: OK (http://127.0.0.1:${port})`);
  console.log('');
  console.log(`  Selesai. Web app berjalan otomatis setiap Windows logon (user ${os.userInfo().username}).`);
  console.log('  - Buka dashboard lewat shortcut "OpenCode Manager" di Desktop atau buka URL di atas.');
  console.log('  - start.cmd tetap bisa dipakai: kalau server sudah berjalan, ia hanya membuka browser.');
  console.log(`  - Log server : ${LOG_FILE}`);
  console.log('  - Nonaktifkan: klik dua kali autostart-uninstall.cmd');
  console.log('');
  return 0;
}

async function uninstall() {
  console.log('');
  console.log('  Sincode - Json Opencode Manager - lepas autostart Windows');
  console.log('  --------------------------------------------------');

  // 1. Hentikan instance latar belakang (hanya jika dijalankan oleh task ini)
  const task = getTaskInfo();
  const port = detectLauncherPort();
  if (task.registered) {
    const hadOurServer = (await probeServer(port)).ours;
    if (task.state === 'Running' || hadOurServer) {
      const stop = await stopRunningInstance(port);
      if (stop.stopped) console.log('  [1/3] Instance latar belakang dihentikan.');
      else if (stop.reason === 'unknown-owner' || stop.reason === 'not-ours') {
        console.log('  [1/3] Tidak ada instance latar belakang yang dihentikan (server mungkin dijalankan manual).');
      } else if (stop.reason === 'not-running') {
        console.log('  [1/3] Tidak ada server yang berjalan.');
      } else {
        console.log(`  [1/3] Gagal menghentikan instance di port ${port}; cek manual bila perlu.`);
      }
    } else {
      console.log('  [1/3] Tidak ada server yang berjalan.');
    }

    // 2. Hapus task
    const un = unregisterScheduledTask();
    if (!un.ok) {
      fail(`Gagal menghapus task autostart: ${un.error}`);
      return 1;
    }
    console.log(`  [2/3] Task "${TASK_NAME}" dihapus.`);
  } else {
    console.log('  [1/3] Task autostart belum terdaftar.');
    console.log('  [2/3] Tidak ada task yang perlu dihapus.');
  }

  // 3. Hapus launcher & shortcut
  const removed = [];
  if (fs.existsSync(LAUNCHER_PATH)) {
    fs.rmSync(LAUNCHER_PATH, { force: true });
    removed.push('launcher');
  }
  try {
    if (fs.existsSync(AUTOSTART_DIR) && fs.readdirSync(AUTOSTART_DIR).length === 0) fs.rmdirSync(AUTOSTART_DIR);
  } catch {
    /* abaikan */
  }
  if (removeDesktopShortcut()) removed.push('shortcut desktop');
  console.log(`  [3/3] Dibersihkan: ${removed.length ? removed.join(', ') : 'tidak ada file tersisa'}.`);
  console.log('');
  console.log('  Autostart dinonaktifkan. Web app tidak akan berjalan otomatis saat Windows start.');
  console.log('  Untuk menjalankan manual: klik dua kali start.cmd.');
  console.log('');
  return 0;
}

async function status(opts) {
  const task = getTaskInfo();
  const port = opts.port !== undefined ? parsePort(opts.port) : detectLauncherPort();
  if (port === null) {
    fail('Port tidak valid. Gunakan angka 1-65535, contoh: --port 3847');
    return 1;
  }
  const probe = await probeServer(port);
  const owner = probe.listening ? findPortOwner(port) : null;
  const shortcutFile = path.join(getDesktopPath(), SHORTCUT_NAME);

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          task,
          server: { port, running: probe.ours, listening: probe.listening, owner },
          launcherExists: fs.existsSync(LAUNCHER_PATH),
          shortcutExists: fs.existsSync(shortcutFile),
          logFile: LOG_FILE,
        },
        null,
        2
      )
    );
    return 0;
  }

  console.log('');
  console.log('  Status Autostart - Sincode - Json Opencode Manager');
  console.log('  --------------------------------------------');
  if (task.registered) {
    console.log(`  Task autostart : terdaftar ("${TASK_NAME}")`);
    console.log(`  State          : ${task.state}`);
    console.log(`  Trigger        : ${task.triggerUser || '-'} (saat logon)`);
    console.log(`  Aksi           : ${task.execute} ${task.arguments}`);
    console.log(`  Batas waktu    : ${task.executionTimeLimit === 'PT0S' ? 'tidak terbatas' : task.executionTimeLimit || '-'}`);
    console.log(`  Terakhir jalan : ${task.lastRunTime || '-'}`);
  } else {
    console.log(`  Task autostart : BELUM terdaftar${task.error ? ` (${task.error})` : ''}`);
  }
  if (probe.ours) {
    console.log(`  Server         : berjalan di http://127.0.0.1:${port}${owner ? ` (PID ${owner.pid})` : ''}`);
  } else if (probe.listening) {
    console.log(`  Server         : port ${port} dipakai aplikasi lain`);
  } else {
    console.log(`  Server         : tidak berjalan di port ${port}`);
  }
  console.log(`  Shortcut       : ${fs.existsSync(shortcutFile) ? shortcutFile : 'tidak ada'}`);
  console.log(`  Log server     : ${fs.existsSync(LOG_FILE) ? LOG_FILE : 'belum ada'}`);
  console.log('');
  return 0;
}

function printHelp() {
  console.log(`Sincode - Json Opencode Manager - autostart Windows

Pemakaian:
  node autostart.js install [--port 3847] [--no-desktop-shortcut]
  node autostart.js uninstall
  node autostart.js status [--json] [--port 3847]

Perintah:
  install     Daftarkan task autostart saat logon, buat shortcut desktop,
              lalu jalankan server di latar belakang sekarang juga.
  uninstall   Hentikan server latar belakang, hapus task, launcher, dan shortcut desktop.
  status      Tampilkan status task autostart dan server.

Tanpa argumen, Anda bisa memakai file .cmd di folder ini:
  autostart-install.cmd    autostart-uninstall.cmd    autostart-status.cmd`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const command = (opts._[0] || '').toLowerCase();
  if (opts.help || !command) {
    printHelp();
    return command ? 0 : 1;
  }
  if (!ensureWindows()) return 1;

  switch (command) {
    case 'install':
      return install(opts);
    case 'uninstall':
      return uninstall(opts);
    case 'status':
      return status(opts);
    default:
      console.error(`Perintah tidak dikenal: ${command}`);
      printHelp();
      return 1;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    fail(err && err.message ? err.message : String(err));
  });
