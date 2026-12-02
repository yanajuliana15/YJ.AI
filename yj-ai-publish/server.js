'use strict';
/* ==================================================================
   YJ AI — Server (versi tanpa login, gaya ChatGPT)
   ------------------------------------------------------------------
   Satu file, TANPA dependensi eksternal (cukup Node.js >= 18).

   Pengalaman:
   - Klien/pengunjung: buka URL -> LANGSUNG pakai (chat, video, gambar).
     Tidak ada login, tidak ada akun, tidak ada password di aplikasi.
   - Kamu (pemilik): mengatur kunci API lewat ENVIRONMENT VARIABLE di
     hosting (Render/Railway dashboard) atau file .env / data/config.json
     di server sendiri. Kunci TIDAK PERNAH dikirim ke browser klien.

   Environment variables (semua opsional):
     YJ_API_KEY        kunci API (wajib diisi agar fitur AI aktif)
     YJ_API_BASE       default https://api.z.ai/api/paas/v4
     YJ_CHAT_MODEL     default glm-4.6
     YJ_VIDEO_MODEL    default cogvideox-3
     YJ_IMAGE_MODEL    default glm-image
     YJ_VIDEO_QUALITY  speed (default) | quality
     YJ_SYSTEM_PROMPT  kepribadian/karakter asisten chat
     YJ_FEATURES       daftar fitur aktif, contoh: chat,video,image
     YJ_LIMIT_CHAT     kuota chat/hari per pengunjung (0 = tanpa batas)
     YJ_LIMIT_VIDEO    kuota video/hari per pengunjung
     YJ_LIMIT_IMAGE    kuota gambar/hari per pengunjung
     PORT              port server (di Render/Railway diatur otomatis)

   Jalankan:  node server.js   (atau: npm start)
   ================================================================== */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

/* ---------- Konstanta & lingkungan ---------- */
const SCRIPT_DIR = __dirname;
const PUBLIC_DIR = path.join(SCRIPT_DIR, 'public');
const DATA_DIR = process.env.YJ_DATA_DIR || path.join(SCRIPT_DIR, 'data');
const PORT = parseInt(process.env.PORT || '3000', 10);
const BODY_LIMIT = 2 * 1024 * 1024; // 2 MB

/* Muat file .env sederhana (KEY=VALUE) bila ada — tanpa menimpa env asli */
(function loadDotenv() {
  const p = path.join(SCRIPT_DIR, '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
  }
})();

/* ---------- Konfigurasi: default < data/config.json (opsional) < environment ---------- */
const DEFAULT_SYSTEM_PROMPT =
  'Kamu adalah YJ AI, asisten AI berbahasa Indonesia yang ramah, cerdas, dan membantu. ' +
  'Bantu pengguna mengobrol, membuat kode program, menulis, dan bertukar ide. ' +
  'Jawab ringkas dan jelas, gunakan markdown bila perlu.';

function defaults() {
  return {
    apiKey: '',
    apiBase: 'https://api.z.ai/api/paas/v4',
    chatModel: 'glm-4.6',
    videoModel: 'cogvideox-3',
    imageModel: 'glm-image',
    videoQuality: 'speed',
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    features: { chat: true, video: true, image: true },
    limits: { chatPerDay: 300, videoPerDay: 20, imagePerDay: 60 }
  };
}

let config = defaults();
let keySource = 'belum diatur';

/* 1) data/config.json (opsional — untuk VPS/komputer sendiri) */
(function loadConfigFile() {
  try {
    const p = path.join(DATA_DIR, 'config.json');
    if (!fs.existsSync(p)) return;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    Object.assign(config, raw);
    config.features = Object.assign(defaults().features, raw.features || {});
    config.limits = Object.assign(defaults().limits, raw.limits || {});
    if (config.apiKey) keySource = 'data/config.json';
  } catch (e) {
    console.error('[config] Gagal membaca data/config.json:', e.message);
  }
})();

/* 2) Environment variable menimpa (prioritas tertinggi) */
(function applyEnv() {
  const env = process.env;
  if (env.YJ_API_KEY && env.YJ_API_KEY.trim()) { config.apiKey = env.YJ_API_KEY.trim(); keySource = 'environment (.env / dashboard hosting)'; }
  if (env.YJ_API_BASE && env.YJ_API_BASE.trim()) config.apiBase = env.YJ_API_BASE.trim().replace(/\/+$/, '');
  if (env.YJ_CHAT_MODEL && env.YJ_CHAT_MODEL.trim()) config.chatModel = env.YJ_CHAT_MODEL.trim();
  if (env.YJ_VIDEO_MODEL && env.YJ_VIDEO_MODEL.trim()) config.videoModel = env.YJ_VIDEO_MODEL.trim();
  if (env.YJ_IMAGE_MODEL && env.YJ_IMAGE_MODEL.trim()) config.imageModel = env.YJ_IMAGE_MODEL.trim();
  if (env.YJ_VIDEO_QUALITY === 'speed' || env.YJ_VIDEO_QUALITY === 'quality') config.videoQuality = env.YJ_VIDEO_QUALITY;
  if (env.YJ_SYSTEM_PROMPT && env.YJ_SYSTEM_PROMPT.trim()) config.systemPrompt = env.YJ_SYSTEM_PROMPT.trim().slice(0, 4000);
  if (env.YJ_FEATURES && env.YJ_FEATURES.trim()) {
    const list = env.YJ_FEATURES.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
    config.features = { chat: list.includes('chat'), video: list.includes('video'), image: list.includes('image') };
  }
  for (const [name, field] of [['YJ_LIMIT_CHAT', 'chatPerDay'], ['YJ_LIMIT_VIDEO', 'videoPerDay'], ['YJ_LIMIT_IMAGE', 'imagePerDay']]) {
    const v = parseInt(env[name], 10);
    if (Number.isFinite(v) && v >= 0) config.limits[field] = Math.min(100000, v);
  }
})();

/* ---------- Kuota harian per pengunjung (di memori) ---------- */
const usage = new Map(); // ip -> { day, chat, video, image }
function usageFor(ip) {
  const day = new Date().toISOString().slice(0, 10);
  let u = usage.get(ip);
  if (!u || u.day !== day) { u = { day, chat: 0, video: 0, image: 0 }; usage.set(ip, u); }
  return u;
}
function quotaOk(kind, ip) {
  const u = usageFor(ip);
  const lim = config.limits[kind + 'PerDay'];
  if (!lim || lim <= 0) return { ok: true, remaining: Infinity }; // 0 = tanpa batas
  if (u[kind] >= lim) return { ok: false, remaining: 0 };
  return { ok: true, remaining: lim - u[kind] };
}
function bumpQuota(kind, ip) { usageFor(ip)[kind]++; }

/* ---------- Util HTTP ---------- */
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_LIMIT) { reject(new Error('Body terlalu besar')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch (e) { const err = new Error('JSON tidak valid'); err.status = 400; throw err; }
}

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    const first = xff.split(',')[0].trim();
    if (first) return first.slice(0, 64);
  }
  return (req.socket.remoteAddress || 'unknown').slice(0, 64);
}

/* ---------- Proxy ke upstream AI ---------- */
function upstreamHeaders() {
  return {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + config.apiKey,
    'Accept-Language': 'en-US,en',
    'User-Agent': 'YJ-AI-Server/1.1'
  };
}

function upstreamError(status, text) {
  let msg = 'Upstream error (HTTP ' + status + ')';
  try {
    const j = JSON.parse(text);
    if (j && (j.message || j.error)) msg = String(j.message || (typeof j.error === 'string' ? j.error : j.error.message || msg));
  } catch (e) { if (text) msg += ': ' + text.slice(0, 200); }
  return msg;
}

const VID_SIZES = ['1280x720', '720x1280', '1024x1024', '1080x1920', '1920x1080'];
const IMG_SIZE_RE = /^(\d{3,4})x(\d{3,4})$/;

function sanitizeChatMessages(msgs) {
  if (!Array.isArray(msgs)) return null;
  const out = [];
  for (const m of msgs.slice(-40)) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'user' || m.role === 'assistant' ? m.role : null;
    const content = typeof m.content === 'string' ? m.content.slice(0, 16000) : null;
    if (role && content) out.push({ role, content });
  }
  return out.length ? out : null;
}

/* ---------- Handler API publik ---------- */
async function handleHealth(req, res, ip) {
  const u = usageFor(ip);
  const rem = (lim, used) => (!lim || lim <= 0) ? null : Math.max(0, lim - used);
  sendJSON(res, 200, {
    ok: true,
    app: 'YJ AI',
    models: { chat: config.chatModel, video: config.videoModel, image: config.imageModel },
    configured: {
      chat: !!config.apiKey && !!config.features.chat,
      video: !!config.apiKey && !!config.features.video,
      image: !!config.apiKey && !!config.features.image
    },
    features: { chat: !!config.features.chat, video: !!config.features.video, image: !!config.features.image },
    remaining: {
      chat: rem(config.limits.chatPerDay, u.chat),
      video: rem(config.limits.videoPerDay, u.video),
      image: rem(config.limits.imagePerDay, u.image)
    }
  });
}

async function handleChat(req, res, ip) {
  if (!config.features.chat) return sendJSON(res, 403, { ok: false, error: 'Fitur chat sedang dimatikan pemilik aplikasi.' });
  if (!config.apiKey) return sendJSON(res, 503, { ok: false, error: 'AI Server belum diaktifkan — pakai Mode Demo atau hubungi pemilik aplikasi.' });
  const q = quotaOk('chat', ip);
  if (!q.ok) return sendJSON(res, 429, { ok: false, error: 'Kuota harian chat tercapai (' + config.limits.chatPerDay + '/hari). Coba lagi besok.' });

  let body;
  try { body = await readJson(req); } catch (e) { return sendJSON(res, e.status || 400, { ok: false, error: e.message }); }
  const msgs = sanitizeChatMessages(body.messages);
  if (!msgs) return sendJSON(res, 400, { ok: false, error: 'Format pesan tidak valid.' });

  const wantStream = body.stream !== false;
  const payload = {
    model: config.chatModel,
    messages: [{ role: 'system', content: config.systemPrompt }].concat(msgs),
    stream: wantStream,
    temperature: typeof body.temperature === 'number' ? Math.min(1.5, Math.max(0, body.temperature)) : 0.7
  };
  if (!wantStream && typeof body.max_tokens === 'number') payload.max_tokens = Math.min(2000, Math.max(1, body.max_tokens));

  let upstream;
  try {
    upstream = await fetch(config.apiBase.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: upstreamHeaders(),
      body: JSON.stringify(payload)
    });
  } catch (e) {
    return sendJSON(res, 502, { ok: false, error: 'Tidak bisa menghubungi server AI: ' + e.message });
  }

  bumpQuota('chat', ip);

  if (!upstream.ok) {
    const t = await upstream.text().catch(() => '');
    return sendJSON(res, upstream.status === 401 || upstream.status === 403 ? 502 : upstream.status,
      { ok: false, error: upstreamError(upstream.status, t) });
  }

  if (wantStream && upstream.body) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    const stream = Readable.fromWeb(upstream.body);
    stream.pipe(res);
    stream.on('error', () => { try { res.end(); } catch (e) {} });
    req.on('close', () => { try { stream.destroy(); } catch (e) {} });
  } else {
    const t = await upstream.text().catch(() => '');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(t);
  }
}

async function handleImage(req, res, ip) {
  if (!config.features.image) return sendJSON(res, 403, { ok: false, error: 'Fitur gambar sedang dimatikan pemilik aplikasi.' });
  if (!config.apiKey) return sendJSON(res, 503, { ok: false, error: 'AI Server belum diaktifkan — hubungi pemilik aplikasi.' });
  const q = quotaOk('image', ip);
  if (!q.ok) return sendJSON(res, 429, { ok: false, error: 'Kuota harian gambar tercapai (' + config.limits.imagePerDay + '/hari). Coba lagi besok.' });

  let body;
  try { body = await readJson(req); } catch (e) { return sendJSON(res, e.status || 400, { ok: false, error: e.message }); }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1000) : '';
  if (!prompt) return sendJSON(res, 400, { ok: false, error: 'Deskripsi gambar kosong.' });
  const size = typeof body.size === 'string' && IMG_SIZE_RE.test(body.size) ? body.size : '1024x1024';
  const m = size.match(IMG_SIZE_RE);
  const w = parseInt(m[1], 10), h = parseInt(m[2], 10);
  const dimOk = (n) => n >= 512 && n <= 2048 && n % 32 === 0;
  const finalSize = dimOk(w) && dimOk(h) ? size : '1024x1024';

  let upstream;
  try {
    upstream = await fetch(config.apiBase.replace(/\/+$/, '') + '/images/generations', {
      method: 'POST',
      headers: upstreamHeaders(),
      body: JSON.stringify({ model: config.imageModel, prompt, size: finalSize })
    });
  } catch (e) {
    return sendJSON(res, 502, { ok: false, error: 'Tidak bisa menghubungi server AI: ' + e.message });
  }
  bumpQuota('image', ip);

  const t = await upstream.text().catch(() => '');
  if (!upstream.ok) return sendJSON(res, upstream.status === 401 || upstream.status === 403 ? 502 : upstream.status,
    { ok: false, error: upstreamError(upstream.status, t) });
  try {
    const j = JSON.parse(t);
    const url = j && j.data && j.data[0] && j.data[0].url;
    if (!url) return sendJSON(res, 502, { ok: false, error: 'Respons gambar dari AI tidak berisi URL.' });
    sendJSON(res, 200, { ok: true, url, created: j.created || Math.floor(Date.now() / 1000) });
  } catch (e) {
    sendJSON(res, 502, { ok: false, error: 'Respons tidak valid dari server AI.' });
  }
}

async function handleVideoSubmit(req, res, ip) {
  if (!config.features.video) return sendJSON(res, 403, { ok: false, error: 'Fitur video sedang dimatikan pemilik aplikasi.' });
  if (!config.apiKey) return sendJSON(res, 503, { ok: false, error: 'AI Server belum diaktifkan — hubungi pemilik aplikasi.' });
  const q = quotaOk('video', ip);
  if (!q.ok) return sendJSON(res, 429, { ok: false, error: 'Kuota harian video tercapai (' + config.limits.videoPerDay + '/hari). Coba lagi besok.' });

  let body;
  try { body = await readJson(req); } catch (e) { return sendJSON(res, e.status || 400, { ok: false, error: e.message }); }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 512) : '';
  if (!prompt) return sendJSON(res, 400, { ok: false, error: 'Deskripsi video kosong.' });
  const size = VID_SIZES.includes(body.size) ? body.size : '1280x720';
  const duration = body.duration === 10 ? 10 : 5;
  const withAudio = !!body.with_audio;

  const payload = {
    model: config.videoModel,
    prompt,
    quality: config.videoQuality === 'quality' ? 'quality' : 'speed',
    with_audio: withAudio,
    size,
    duration,
    fps: 30
  };

  let upstream;
  try {
    upstream = await fetch(config.apiBase.replace(/\/+$/, '') + '/videos/generations', {
      method: 'POST',
      headers: upstreamHeaders(),
      body: JSON.stringify(payload)
    });
  } catch (e) {
    return sendJSON(res, 502, { ok: false, error: 'Tidak bisa menghubungi server AI: ' + e.message });
  }
  bumpQuota('video', ip);

  const t = await upstream.text().catch(() => '');
  if (!upstream.ok) return sendJSON(res, upstream.status === 401 || upstream.status === 403 ? 502 : upstream.status,
    { ok: false, error: upstreamError(upstream.status, t) });
  try {
    const j = JSON.parse(t);
    if (!j || !j.id) return sendJSON(res, 502, { ok: false, error: 'Respons video dari AI tidak berisi id tugas.' });
    sendJSON(res, 200, { ok: true, id: j.id, task_status: j.task_status || 'PROCESSING' });
  } catch (e) {
    sendJSON(res, 502, { ok: false, error: 'Respons tidak valid dari server AI.' });
  }
}

async function handleVideoStatus(req, res, ip, query) {
  if (!config.apiKey) return sendJSON(res, 503, { ok: false, error: 'AI Server belum diaktifkan — hubungi pemilik aplikasi.' });
  const id = String(query.get('id') || '').trim();
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return sendJSON(res, 400, { ok: false, error: 'id tugas tidak valid.' });

  let upstream;
  try {
    upstream = await fetch(config.apiBase.replace(/\/+$/, '') + '/async-result/' + encodeURIComponent(id), {
      method: 'GET',
      headers: upstreamHeaders()
    });
  } catch (e) {
    return sendJSON(res, 502, { ok: false, error: 'Tidak bisa menghubungi server AI: ' + e.message });
  }
  const t = await upstream.text().catch(() => '');
  if (!upstream.ok) return sendJSON(res, upstream.status === 401 || upstream.status === 403 ? 502 : upstream.status,
    { ok: false, error: upstreamError(upstream.status, t) });
  try {
    const j = JSON.parse(t);
    const vr = j && Array.isArray(j.video_result) && j.video_result[0];
    sendJSON(res, 200, {
      ok: true,
      task_status: (j.task_status || 'PROCESSING').toUpperCase(),
      video_url: vr && vr.url ? vr.url : null,
      cover_url: vr && vr.cover_image_url ? vr.cover_image_url : null
    });
  } catch (e) {
    sendJSON(res, 502, { ok: false, error: 'Respons tidak valid dari server AI.' });
  }
}

/* ---------- Static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function serveStatic(res, filePath) {
  const full = path.normalize(filePath);
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404 Not Found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(data);
  });
}

/* ---------- Router ---------- */
const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const ip = clientIp(req);
  const u = new URL(req.url, 'http://x');
  const pathname = u.pathname;

  try {
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/health' && req.method === 'GET') return await handleHealth(req, res, ip);
      if (pathname === '/api/chat' && req.method === 'POST') return await handleChat(req, res, ip);
      if (pathname === '/api/image' && req.method === 'POST') return await handleImage(req, res, ip);
      if (pathname === '/api/video' && req.method === 'POST') return await handleVideoSubmit(req, res, ip);
      if (pathname === '/api/video/status' && req.method === 'GET') return await handleVideoStatus(req, res, ip, u.searchParams);
      return sendJSON(res, 404, { ok: false, error: 'Endpoint tidak ditemukan.' });
    }

    /* Static */
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Method Not Allowed'); return; }
    if (pathname === '/' || pathname === '/index.html') return serveStatic(res, path.join(PUBLIC_DIR, 'index.html'));
    if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    return serveStatic(res, path.join(PUBLIC_DIR, pathname));
  } catch (e) {
    console.error('[error]', pathname, e.message);
    if (!res.headersSent) sendJSON(res, 500, { ok: false, error: 'Kesalahan server internal.' });
    else try { res.end(); } catch (e2) {}
  } finally {
    if (pathname.startsWith('/api/')) console.log('[' + new Date().toISOString().slice(11, 19) + ']', req.method, pathname, ip, (Date.now() - started) + 'ms');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('==================================================');
  console.log('  YJ AI siap dipakai — tanpa login, gaya ChatGPT');
  console.log('  Alamat aplikasi : http://localhost:' + PORT + '/');
  console.log('  Kunci API       : ' + (config.apiKey ? 'terpasang ✓ (dari ' + keySource + ')' : 'BELUM diatur — isi YJ_API_KEY di .env atau dashboard hosting'));
  console.log('  Fitur aktif     : ' + Object.entries(config.features).filter(([, v]) => v).map(([k]) => k).join(', '));
  console.log('  Kuota/hari      : chat ' + config.limits.chatPerDay + ' · video ' + config.limits.videoPerDay + ' · gambar ' + config.limits.imagePerDay + ' (0 = tanpa batas)');
  console.log('==================================================');
});
