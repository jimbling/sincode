# sincode — Sinau Json Opencode Manager API Keys

Dashboard lokal (web) untuk mengelola provider dan model di `~/.config/opencode/opencode.json` tanpa edit manual lewat Notepad — tambah/edit provider, atur API key & model, aktif/nonaktifkan, tes koneksi, dan jalan otomatis saat Windows logon.

> Repo: <https://github.com/jimbling/sincode> · singkatan **sincode** = *Sinau Json Opencode Manager API Keys*.

- Tambah / edit provider: isi **Base URL**, **API key**, dan **model** → langsung tersimpan.
- **Aktif / nonaktif** provider cukup lewat tombol switch di kartu provider.
- **Ambil dari server**: tombol untuk membaca `GET <baseURL>/models` lalu memilih model yang ingin ditambahkan.
- **Tes koneksi** per provider: mengirim satu prompt chat singkat ke model (bukan sekadar membaca daftar model), memakai API key tersimpan. Hasil tampil di dialog berisi status HTTP, durasi, balasan atau pesan error asli dari server, plus pilihan model, tombol **Uji ulang**, dan **Salin Detail**.
- Atur **model default** dari daftar model provider yang aktif, lengkap dengan peringatan bila model default / model agent tidak tersedia. Agent/command yang modelnya tidak tersedia (mis. `agent.explorer`) bisa ikut diperbaiki otomatis ke model default baru.
- Pencarian dan filter status (Semua / Aktif / Nonaktif).
- Backup otomatis sebelum setiap penyimpanan (20 file terakhir).
- **Autostart Windows**: berjalan otomatis di latar belakang setiap logon (tanpa jendela), plus shortcut **OpenCode Manager** di Desktop untuk membuka dashboard.
- Tanpa dependensi eksternal — hanya butuh Node.js 20+.

## Cara menjalankan

### Otomatis saat Windows start (autostart)

Pasang sekali dengan mengklik dua kali **`autostart-install.cmd`** (di folder ini). Yang terjadi:

- Terdaftar task Windows **"OpenCode Provider Manager"** yang berjalan saat user Windows logon, tanpa jendela terminal dan tanpa membuka browser.
- Task menjalankan `node server.js --no-open` lewat launcher tersembunyi `autostart\launch-hidden.vbs`; log startup/error ditulis ke `logs\server.log`.
- Shortcut **"OpenCode Manager"** dibuat di Desktop → klik untuk membuka `http://127.0.0.1:3847` di browser.
- Server langsung dijalankan di latar belakang saat pemasangan (instance lama dari `start.cmd` dihentikan otomatis dan digantikan).

Setelah terpasang:

| Kebutuhan | Caranya |
| --- | --- |
| Buka dashboard | Klik shortcut **OpenCode Manager** di Desktop, atau buka `http://127.0.0.1:3847` |
| Cek status autostart & server | Klik dua kali `autostart-status.cmd` |
| Menjalankan manual | `start.cmd` tetap bisa dipakai; kalau server latar belakang sudah jalan, ia hanya membuka browser lalu jendelanya menutup |
| Nonaktifkan autostart | Klik dua kali `autostart-uninstall.cmd` (server latar belakang dihentikan, task + launcher + shortcut desktop dihapus) |
| Lihat log | `logs\server.log` |
| Pasang ulang / ganti port | `autostart-install.cmd --port 3850` (atau `node autostart.js install --port 3850`); tambahkan `--no-desktop-shortcut` bila tidak ingin shortcut desktop |

Catatan:

- Autostart aktif saat Anda **logon ke Windows** (bukan sebelum login), karena server berjalan di sesi user Anda.
- Kalau folder `opencode-manager` dipindah, jalankan `autostart-install.cmd` lagi dari lokasi baru.
- Tanpa admin: task didaftarkan untuk user saat ini dengan hak akses terbatas (tidak perlu "Run as administrator").
- CLI: `node autostart.js install|uninstall|status` (`status --json` untuk output JSON).

### Manual (tanpa autostart)

1. Klik dua kali **`start.cmd`** (atau jalankan `node server.js` dari folder ini).
2. Browser akan terbuka di `http://127.0.0.1:3847`.
3. Biarkan jendela terminal tetap terbuka selama memakai tool. Tekan `Ctrl+C` untuk berhenti.

> Tool ini membaca dan menulis file config global OpenCode:
> `C:\Users\ASUS\.config\opencode\opencode.json`
> Perubahan berlaku langsung tanpa perlu restart OpenCode.

### Opsi baris perintah

```bat
node server.js --port 3847 --config "C:\path\ke\opencode.json" --backup-dir ".\backups" --no-open
```

| Opsi | Keterangan |
| --- | --- |
| `--port <angka>` | Port server lokal (default `3847`) |
| `--config <path>` | Lokasi file config (default `~/.config/opencode/opencode.json`) |
| `--backup-dir <path>` | Folder backup (default `./backups` di folder tool ini) |
| `--no-open` | Jangan buka browser otomatis |

## Cara pakai singkat

### Menambah provider
1. Klik **Tambah Provider**.
2. Isi **Nama provider** (opsional) dan **ID provider** (otomatis dari nama, boleh diubah; dipakai untuk referensi model `id/model`).
3. Isi **Base URL** (contoh `https://api.contoh.com/v1`) dan **API Key** (boleh kosong untuk server lokal yang tidak butuh key).
4. Isi model:
   - Klik **Ambil dari server** untuk membaca daftar model dari endpoint `/models`, centang yang diinginkan, lalu **Tambahkan**; atau
   - Klik **Tambah model manual** dan isi ID model.
   - Klik ikon pengaturan di baris model untuk mengisi **Context window**, **Max output**, **Reasoning**, **Tool calling**, dan **Input gambar**.
5. Klik **Simpan Provider**.

### Mengubah provider
Klik **Edit** di kartu provider. Saat mengedit:
- ID provider dikunci (tidak bisa diubah).
- Kolom API key dikosongkan secara sengaja: **biarkan kosong untuk mempertahankan key lama**, atau isi untuk mengganti.
- Menghapus model dari daftar akan menghapus model tersebut dari config saat disimpan.

### Aktif / nonaktif
Klik switch **Aktif / Nonaktif** di kanan atas kartu provider. Status langsung tersimpan.

### Tes koneksi
Klik **Tes koneksi** di kartu provider. Tool mengirim satu prompt chat singkat (*"Reply with exactly: OK"*) ke model pertama provider (atau model lain yang dipilih di dialog hasil) dan menampilkan hasilnya:

- **Berhasil** — model benar-benar membalas; detail menampilkan balasan, `finish_reason`, dan pemakaian token.
- **Gagal** — menampilkan status HTTP dan pesan error asli dari server, misalnya `429 insufficient_credits` (*"Your free-tier credit is used up"*), API key ditolak (`401`), model tidak tersedia, atau timeout.

Daftar `/models` kadang tetap membalas `200 OK` walaupun kredit/kuota habis atau model bermasalah, jadi tes ini sengaja melakukan chat sungguhan. Pemakaian token sangat kecil.

### Model default
Pilih model di panel **Model default** lalu klik **Simpan**. Daftar hanya berisi model dari provider yang aktif. Jika model default atau model yang dipakai agent/command tidak tersedia, akan muncul peringatan. Saat ada agent/command yang modelnya tidak tersedia, muncul checkbox **"Perbarui juga model agent/command yang tidak tersedia ke model ini"** (aktif secara default) — biarkan tercentang agar referensi yang rusak ikut diarahkan ke model default baru.

## Format config yang ditulis

Tool ini menulis format **OpenCode V2 native**:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "providers": {
    "contoh": {
      "name": "Contoh",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://api.contoh.com/v1",
        "apiKey": "sk-..."
      },
      "models": {
        "model-a": {
          "name": "Model A",
          "capabilities": { "tools": true, "reasoning": { "supported": true } },
          "limit": { "context": 128000, "output": 32000 }
        }
      }
    }
  },
  "policies": [
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "provider.use", "resource": "contoh", "effect": "allow" }
  ],
  "model": "contoh/model-a"
}
```

- Status aktif/nonaktif memakai `policies` dengan aksi `provider.use` (aturan yang cocok paling akhir yang menang).
- **Migrasi otomatis:** file lama yang masih memakai `provider`, `enabled_providers`, dan `disabled_providers` tetap bisa dibaca. Saat perubahan pertama disimpan, bagian provider otomatis dikonversi ke `providers` + `policies` di atas, dan file asli dibackup terlebih dahulu. Pengaturan lain (permission, mcp, model, agent, dll.) tidak diubah.
- Entri `#namaprovider` di `enabled_providers` (cara lama menonaktifkan) dikenali sebagai nonaktif dan dibersihkan saat migrasi.
- Field V1 model seperti `reasoning: true`, `tool_call: true`, dan `modalities` dikonversi ke `capabilities` V2.

## Backup & pemulihan

- Sebelum setiap penyimpanan, file lama disalin ke folder `backups/` dengan nama `opencode-YYYYMMDD-HHMMSS-mmm.json`.
- Hanya 20 backup terakhir yang disimpan.
- Untuk memulihkan: hentikan tool, salin file backup yang diinginkan menimpa `C:\Users\ASUS\.config\opencode\opencode.json`, lalu jalankan ulang tool / `opencode models`.

## Keamanan

- Server hanya mendengarkan di `127.0.0.1` (tidak bisa diakses dari jaringan lain).
- Setiap permintaan API memerlukan token sesi acak yang disematkan di halaman; halaman memakai Content-Security-Policy ketat.
- API key tidak pernah dikirim balik ke browser dalam bentuk penuh — hanya `••••••••` + 4 karakter terakhir. Key hanya keluar dari mesin saat tool memanggil endpoint `/models` milik provider yang bersangkutan (untuk tombol Ambil dari server / Tes koneksi).
- API key tetap tersimpan sebagai teks biasa di `opencode.json` (sama seperti format OpenCode). Jangan bagikan file config atau folder backup ke orang lain.

## Struktur folder

```text
opencode-manager/
├─ server.js                 # server HTTP lokal + API + penyajian UI
├─ lib/config-store.js       # baca/tulis/migrasi config, policy, backup, fetch /models
├─ public/
│  ├─ index.html
│  ├─ styles.css
│  └─ app.js
├─ autostart.js              # CLI autostart Windows (install / uninstall / status)
├─ autostart-install.cmd     # pasang autostart (klik dua kali)
├─ autostart-uninstall.cmd   # lepas autostart
├─ autostart-status.cmd      # cek status task & server
├─ autostart/launch-hidden.vbs  # launcher tersembunyi (dibuat otomatis saat install)
├─ logs/server.log           # log server latar belakang (dibuat otomatis)
├─ backups/                  # backup otomatis opencode.json (dibuat saat menyimpan)
├─ test/config-store.test.js # unit test (node --test)
├─ start.cmd                 # peluncur manual untuk Windows
├─ README.md
└─ package.json
```

## Menjalankan test

```bat
cd C:\Users\ASUS\opencode-manager
node --test test/
```

## Troubleshooting

| Masalah | Solusi |
| --- | --- |
| `Port 3847 sudah dipakai` | Kalau yang memakai adalah OpenCode Provider Manager, tool tidak menjalankan instance baru: `start.cmd` hanya membuka browser, sedangkan `--no-open` keluar dengan tenang. Kalau port dipakai aplikasi lain, hentikan aplikasi itu atau jalankan `node server.js --port 3848`. |
| Autostart tidak jalan setelah logon | Jalankan `autostart-status.cmd`; cek `logs\server.log`. Pastikan Node.js ada di path yang sama (`C:\Program Files\nodejs\node.exe`) — kalau Node dipindah/update, jalankan ulang `autostart-install.cmd`. Bisa juga cek Task Scheduler → task **"OpenCode Provider Manager"** → *Run*. |
| Ingin menghentikan server latar belakang | Klik dua kali `autostart-uninstall.cmd` (sekaligus melepas autostart), atau lewat Task Scheduler → *End* pada task **"OpenCode Provider Manager"**. |
| Dashboard terbuka tapi muncul "Token sesi tidak valid" | Server baru saja restart (mis. habis logon/install ulang) sehingga token sesi berganti. Muat ulang halaman (F5). |
| `File config bukan JSON yang valid` | Perbaiki dulu `opencode.json` (mungkin ada koma/komentar yang tidak valid). Tool tidak akan menimpa file yang rusak. |
| Tombol **Ambil dari server** gagal / timeout | Pastikan Base URL benar dan berakhiran `/v1` (atau endpoint `/models` yang sesuai), API key valid, dan server provider bisa diakses. |
| **Tes koneksi** gagal dengan pesan `insufficient_credits` / kuota habis | Kredensial dan URL benar, tetapi kredit/kuota akun provider habis. Isi ulang kredit di situs provider atau nonaktifkan provider tersebut. |
| **Tes koneksi** gagal `404` / *tidak dikenali sebagai hasil chat completion* | Base URL kemungkinan kurang `/v1` atau bukan endpoint OpenAI-compatible. |
| Perubahan tidak terlihat di OpenCode | Config dibaca ulang otomatis; coba `/reload` di OpenCode atau jalankan `opencode models` untuk memeriksa daftar model. |
