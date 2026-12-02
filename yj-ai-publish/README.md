# 🚀 YJ AI — Aplikasi AI Tanpa Login (gaya ChatGPT)

Pengunjung **buka link → langsung pakai**: chat AI, generate video AI, gambar AI, bikin program. **Tidak ada login, akun, atau password di aplikasi** — seperti ChatGPT.

Kunci API hanya Anda yang pegang: diatur sekali lewat **Environment Variables di dashboard hosting** (Render/Railway) atau file `.env` — dan **tidak pernah dikirim ke browser pengunjung**.

---

## 1. Isi Paket

| File | Fungsi |
|---|---|
| `server.js` | Server aplikasi + proxy AI (**tanpa dependensi** — cukup Node.js ≥ 18, tidak perlu `npm install`) |
| `public/index.html` | Aplikasi YJ AI yang dipakai pengunjung |
| `.env.example` | Daftar pengaturan — salin jadi `.env` lalu isi |
| `package.json` | Metadata + perintah `npm start` |
| `.gitignore` | Mencegah `.env` (berisi kunci) ikut ter-upload ke GitHub |

---

## 2. Cara Kerja (kenapa aman tanpa login)

```
[Browser pengunjung]              [Server Anda]                    [Z.ai]
 index.html ── POST /api/chat ──▶  server.js ── Bearer KUNCI ──▶  api.z.ai
 (tanpa kunci!)                    kunci dibaca dari .env /
                                   Environment Variables
```

- Kunci API **hanya ada di server**. Browser pengunjung hanya melihat status "Siap/Belum aktif" — tidak pernah menerima kunci.
- Yang mengatur kunci = Anda lewat dashboard hosting (dashboard itu sendiri dilindungi akun hosting Anda).
- **Kuota harian otomatis** per pengunjung (default: 300 chat, 20 video, 60 gambar per hari) melindungi saldo API Anda.
- Fitur bisa dimatikan lewat `YJ_FEATURES` tanpa menyentuh kode.

---

## 3. Uji di Komputer (2 menit)

Butuh [Node.js](https://nodejs.org) ≥ 18:

```bash
cd yj-ai-publish
cp .env.example .env      # Windows: copy .env.example .env
# edit file .env -> isi YJ_API_KEY=kunci-anda
node server.js
```

Buka **http://localhost:3000** → langsung chat, tanpa login. Selesai.

---

## 4. Publish ke Internet

### Cara A — Render.com (paling mudah, ada gratis)

1. Buat akun di **https://render.com** (paling gampang: klik *Sign up with GitHub* — sekaligus menghubungkan repo Anda)
2. Upload folder ini ke **GitHub**: buat repo baru (mis. `yj-ai`) → klik *uploading an existing file* → seret **semua isi folder ini** (termasuk folder `public` dan file `render.yaml`) → *Commit changes*
3. Di Render: **New + → Blueprint** → pilih repo `yj-ai` → Render membaca `render.yaml` sehingga **semua setting sudah terisi otomatis** (start command, kuota, health check)
4. Yang Anda isi cuma satu: tempel **`YJ_API_KEY`** (kunci API) di kolom yang muncul → **Apply / Deploy**
5. Tunggu 1–2 menit → live di `https://yj-ai-xxxx.onrender.com`
6. **Bagikan link itu ke teman/klien** — mereka langsung pakai, tanpa daftar apa pun

> Cara manual juga bisa: **New + → Web Service** → Runtime `Node`, Start Command `node server.js`, Environment Variable `YJ_API_KEY` = kunci Anda.

Ganti kunci/model nanti? Buka dashboard Render → Environment → ubah → otomatis deploy ulang.

### Cara B — Railway.app

1. **https://railway.com** → *New Project → Deploy from GitHub repo*
2. Tab **Variables** → tambah `YJ_API_KEY`
3. Tab **Settings → Networking → Generate Domain** → dapat URL publik

### Cara C — VPS / komputer sendiri (Ubuntu)

```bash
# isi kunci lewat .env (paling mudah)
cp .env.example .env && nano .env    # isi YJ_API_KEY

node server.js                       # jalan di port 3000
```

Agar jalan permanen (systemd):
```bash
sudo tee /etc/systemd/system/yjai.service <<'EOF'
[Unit]
Description=YJ AI
After=network.target

[Service]
WorkingDirectory=/opt/yj-ai-publish
ExecStart=/usr/bin/node server.js
Restart=always

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl enable --now yjai
```
Arahkan domain/subdomain ke VPS (Nginx reverse proxy ke port 3000) — langsung live.

---

## 5. Mendapatkan Kunci API (sekali saja)

1. Masuk **https://z.ai** → **API Platform** → menu **API Keys** (https://z.ai/manage-apikey/apikey-list)
2. **Create API Key** → salin
3. Tempel ke `YJ_API_KEY` (di `.env` atau dashboard hosting)

> Kompatibel juga dengan penyedia OpenAI-compatible lain (OpenAI, DeepSeek, Groq): tambah variabel `YJ_API_BASE` + nama model yang sesuai.

### Model bawaan (sudah benar untuk Z.ai)

| Fitur | Model | Catatan |
|---|---|---|
| 💬 Chat | `glm-4.6` | streaming, jawaban muncul kata per kata |
| 🎬 Video | `cogvideox-3` | render 5–10 detik video, butuh ±1–5 menit |
| 🎨 Gambar | `glm-image` | hasil fotorealistis |

---

## 6. Daftar Pengaturan Lengkap (semua opsional kecuali kunci)

| Variabel | Default | Arti |
|---|---|---|
| `YJ_API_KEY` | — | **WAJIB** agar fitur AI aktif |
| `YJ_API_BASE` | `https://api.z.ai/api/paas/v4` | endpoint penyedia API |
| `YJ_CHAT_MODEL` | `glm-4.6` | model chat |
| `YJ_VIDEO_MODEL` | `cogvideox-3` | model video |
| `YJ_IMAGE_MODEL` | `glm-image` | model gambar |
| `YJ_VIDEO_QUALITY` | `speed` | `speed` (murah/cepat) atau `quality` (bagus/lambat) |
| `YJ_SYSTEM_PROMPT` | asisten ramah ID | kepribadian asisten |
| `YJ_FEATURES` | `chat,video,image` | fitur aktif untuk pengunjung |
| `YJ_LIMIT_CHAT` | `300` | kuota chat/pengunjung/hari (`0` = tanpa batas) |
| `YJ_LIMIT_VIDEO` | `20` | kuota video/pengunjung/hari |
| `YJ_LIMIT_IMAGE` | `60` | kuota gambar/pengunjung/hari |
| `PORT` | `3000` | port server (di hosting: biarkan host yang atur) |

Alternatif VPS: pengaturan juga bisa ditaruh di `data/config.json` (format JSON dengan nama kolom sama, mis. `"apiKey": "..."`).

---

## 7. Biaya & Kuota

- Chat & gambar sangat murah; **video (CogVideoX) paling mahal** — dikenakan biaya per render.
- Saran: biarkan `YJ_VIDEO_QUALITY=speed` dan batasi `YJ_LIMIT_VIDEO` (default 20/hari/pengunjung).
- Pantau pemakaian di dashboard Z.ai (Usage/Billing).

---

## 8. Masalah Umum

| Gejala | Penyebab & solusi |
|---|---|
| Badge aplikasi "Mode Demo" | Kunci belum terbaca — cek `YJ_API_KEY` di `.env`/dashboard, lalu restart/deploy ulang |
| Chat "AI Server belum diaktifkan" | Sama di atas — aplikasi otomatis fallback ke Mode Demo tanpa kunci |
| `Kuota harian tercapai` | Naikkan `YJ_LIMIT_*` atau tunggu besok (reset otomatis tengah malam UTC) |
| Jawaban error `HTTP 401` saat tes | Kunci API salah — periksa kembali |
| Video lama muncul "render 1–5 menit" | Normal — progres tampil di panel kanan |
| Tautan hasil gambar/video mati | Link dari AI sementara (±30 hari) — ajak pengunjung mengunduh hasilnya |

---

## 9. Update Aplikasi

Semua tampilan klien ada di `public/index.html` (satu file, aset sudah ter-embed). Ubah → push ulang ke GitHub (Render/Railway deploy otomatis) atau restart `node server.js` di VPS.
