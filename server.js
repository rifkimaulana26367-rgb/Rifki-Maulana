'use strict';
/*
 * Es Teh Pojok - server Node.js tanpa dependensi (butuh Node 18+).
 *
 * Peran:
 *   pelanggan : tanpa login. Melihat menu, mengirim pesanan, melacak status lewat kode.
 *   pelayan   : login. Melihat antrean, mengubah status pesanan, menandai stok habis.
 *   admin     : login. Semua hak pelayan + ubah menu & harga, kelola akun, laporan, ekspor CSV.
 */
require('./lib/env');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('./lib/db');
const auth = require('./lib/auth');
const ai = require('./lib/ai');
const chain = require('./lib/chain');

const env = process.env;
const PORT = Number(env.PORT || 3000);
const HOST = env.HOST || '127.0.0.1';
const TRUST_PROXY = env.TRUST_PROXY === '1';
const SECURE_COOKIE = env.COOKIE_SECURE === '1';
const TZ_OFFSET = Number(env.REPORT_TZ_OFFSET_MIN || 420); // 420 menit = WIB (UTC+7)
const PUBLIC_DIR = path.join(__dirname, 'public');

const db = store.load();

let RULES = 'Kamu asisten kedai Es Teh Pojok. Jawab singkat dalam bahasa Indonesia.';
try { RULES = fs.readFileSync(path.join(__dirname, 'system.txt'), 'utf8').trim(); } catch { /* pakai bawaan */ }

const SUGAR = ['Normal', 'Kurang manis', 'Tanpa gula'];
const ICE = ['Normal', 'Sedikit es', 'Tanpa es'];
const PICKUPS = ['Makan di sini', 'Ambil di tempat', 'Antar'];
const NEXT = { baru: ['diproses', 'batal'], diproses: ['siap', 'batal'], siap: ['selesai', 'batal'], selesai: [], batal: [] };
const ACTIVE = ['baru', 'diproses', 'siap'];
const ROLES = ['pelayan', 'admin'];

/* ---------- utilitas ---------- */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m) => new HttpError(400, m);

function str(v, max, label, required = true) {
  if (v == null || v === '') { if (required) throw bad(`${label} wajib diisi.`); return ''; }
  if (typeof v !== 'string') throw bad(`${label} tidak valid.`);
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!s && required) throw bad(`${label} wajib diisi.`);
  if (s.length > max) throw bad(`${label} maksimal ${max} karakter.`);
  return s;
}
function int(v, min, max, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} harus bilangan bulat ${min} sampai ${max}.`);
  return n;
}

const buckets = new Map();
function limited(key, limit, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 10000) for (const [k, v] of buckets) if (now - v[v.length - 1] > 3600000) buckets.delete(k);
  return arr.length > limit;
}
const tooMany = (msg) => new HttpError(429, msg || 'Terlalu banyak permintaan. Coba lagi sebentar lagi.');

const clientIp = (req) => (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';
const dayKey = (ts) => new Date(ts + TZ_OFFSET * 60000).toISOString().slice(0, 10);

const CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rnd = (n) => Array.from({ length: n }, () => CODE_ALPHA[crypto.randomInt(CODE_ALPHA.length)]).join('');

const pubUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, active: u.active, createdAt: u.createdAt });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const findOrder = (code) => db.orders.find((x) => x.code === String(code || '').toUpperCase());
function pubPayment(o) {
  const p = o.payment;
  if (!p) return null;
  if (p.method !== 'solana') return { method: p.method, paidAt: p.paidAt };
  return {
    method: 'solana', signature: p.signature, explorer: chain.explorerUrl(p.signature), lamports: p.lamports, sol: p.lamports / 1e9,
    payer: p.payer, cluster: p.cluster, memo: p.memo, slot: p.slot, blockTime: p.blockTime, paidAt: p.paidAt
  };
}

/* ---------- router ---------- */
const routes = [];
function route(method, pattern, role, fn) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, role, fn });
}

/* ===== PUBLIK (pelanggan) ===== */
route('GET', '/api/health', null, () => ({ ok: true, ai: ai.list().map((p) => p.id) }));

route('GET', '/api/menu', null, () => ({ shop: db.shop, menu: db.menu, toppings: db.toppings, ai: ai.enabled() }));

route('POST', '/api/orders', null, (ctx) => {
  if (limited('order:' + ctx.ip, Number(env.ORDER_RATE_PER_MIN || 5), 60000)) throw tooMany('Terlalu banyak pesanan dalam satu menit. Tunggu sebentar.');
  const b = ctx.body;
  const name = str(b.name, 40, 'Nama pemesan');
  const pickup = PICKUPS.includes(b.pickup) ? b.pickup : null;
  if (!pickup) throw bad('Pilih cara pengambilan.');
  const note = str(b.note, 120, 'Catatan', false);
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 20) throw bad('Keranjang kosong atau terlalu banyak item.');

  let total = 0, cups = 0;
  const items = b.items.map((it) => {
    if (!it || typeof it !== 'object') throw bad('Item pesanan tidak valid.');
    const m = db.menu.find((x) => x.id === it.id);
    if (!m) throw bad('Ada menu yang sudah tidak tersedia. Muat ulang halaman.');
    if (!m.available) throw bad(`${m.name} sedang habis.`);
    if (it.size !== 'M' && it.size !== 'L') throw bad('Ukuran tidak valid.');
    const qty = int(it.qty, 1, 20, 'Jumlah');
    const sugar = int(it.sugar == null ? 0 : it.sugar, 0, 2, 'Gula');
    const ice = int(it.ice == null ? 0 : it.ice, 0, 2, 'Es');
    const tops = [...new Set(Array.isArray(it.tops) ? it.tops : [])].map((id) => {
      const t = db.toppings.find((x) => x.id === id);
      if (!t) throw bad('Topping tidak dikenal.');
      return t;
    });
    const unit = m.p[it.size] + tops.reduce((s, t) => s + t.p, 0); // harga SELALU dihitung server
    total += unit * qty;
    cups += qty;
    return { menuId: m.id, name: m.name, size: it.size, qty, sugar: SUGAR[sugar], ice: ICE[ice], tops: tops.map((t) => t.n), unit, subtotal: unit * qty };
  });
  if (cups > 50) throw bad('Maksimal 50 gelas per pesanan.');

  db.seq += 1;
  const now = Date.now();
  const code = String(db.seq % 1000).padStart(3, '0') + '-' + rnd(3);
  const order = { id: code, code, name, pickup, note, items, total, status: 'baru', createdAt: now, updatedAt: now, history: [{ status: 'baru', by: 'pelanggan', at: now }] };
  db.orders.push(order);
  store.save();
  ctx.status = 201;
  return { code, total, status: order.status };
});

route('GET', '/api/track', null, (ctx) => {
  if (limited('track:' + ctx.ip, 60, 60000)) throw tooMany();
  const code = String(ctx.query.code || '').toUpperCase();
  const o = db.orders.find((x) => x.code === code);
  if (!o) throw new HttpError(404, 'Kode pesanan tidak ditemukan.');
  const waiting = (x) => x.status === 'baru' || x.status === 'diproses';
  const ahead = waiting(o) ? db.orders.filter((x) => waiting(x) && x.createdAt < o.createdAt).length : 0;
  return { code: o.code, status: o.status, total: o.total, ahead, pickup: o.pickup, items: o.items.map((i) => `${i.qty}x ${i.name} (${i.size})`), payment: pubPayment(o) };
});

/* ----- blockchain: pembayaran SOL lewat Phantom + struk on-chain ----- */
route('GET', '/api/chain/config', null, () => chain.config());

route('GET', '/api/chain/blockhash', null, async (ctx) => {
  if (!chain.enabled()) throw new HttpError(503, 'Pembayaran blockchain belum diaktifkan di server.');
  if (limited('bh:' + ctx.ip, 30, 60000)) throw tooMany();
  return chain.latestBlockhash();
});

route('POST', '/api/orders/:code/pay-intent', null, (ctx) => {
  if (!chain.enabled()) throw new HttpError(503, 'Pembayaran blockchain belum diaktifkan di server.');
  if (limited('intent:' + ctx.ip, Number(env.PAY_RATE_PER_MIN || 12) * 2, 60000)) throw tooMany();
  const o = findOrder(ctx.params.code);
  if (!o) throw new HttpError(404, 'Kode pesanan tidak ditemukan.');
  if (o.payment) throw new HttpError(409, 'Pesanan ini sudah dibayar.');
  if (o.status === 'batal') throw new HttpError(409, 'Pesanan ini sudah dibatalkan.');
  const lamports = chain.lamportsFor(o.total);
  return { merchant: chain.MERCHANT, lamports, sol: lamports / 1e9, memo: chain.memoFor(o), cluster: chain.CLUSTER, total: o.total };
});

route('POST', '/api/orders/:code/pay', null, async (ctx) => {
  if (!chain.enabled()) throw new HttpError(503, 'Pembayaran blockchain belum diaktifkan di server.');
  if (limited('pay:' + ctx.ip, Number(env.PAY_RATE_PER_MIN || 12), 60000)) throw tooMany();
  const o = findOrder(ctx.params.code);
  if (!o) throw new HttpError(404, 'Kode pesanan tidak ditemukan.');
  const sig = typeof ctx.body.signature === 'string' ? ctx.body.signature.trim() : '';
  if (o.payment) {
    if (o.payment.signature === sig) return { payment: pubPayment(o) }; // permintaan ulang yang sama
    throw new HttpError(409, 'Pesanan ini sudah dibayar.');
  }
  if (o.status === 'batal') throw new HttpError(409, 'Pesanan ini sudah dibatalkan.');
  const used = () => db.orders.some((x) => x !== o && x.payment && x.payment.signature === sig);
  if (used()) throw new HttpError(409, 'Transaksi ini sudah dipakai untuk pesanan lain.');

  const until = Date.now() + Number(env.PAY_WAIT_MS || 20000); // transaksi baru dikirim bisa butuh beberapa detik untuk terlihat di jaringan
  let r;
  for (;;) {
    r = await chain.verify(o, sig);
    if (!r.pending) break;
    if (Date.now() > until) { ctx.status = 202; return { pending: true, message: 'Transaksi belum terkonfirmasi di jaringan. Coba cek lagi sebentar.' }; }
    await sleep(1500);
  }
  if (o.payment || used()) throw new HttpError(409, 'Pesanan atau transaksi ini sudah tercatat.'); // cek ulang setelah menunggu
  o.payment = { method: 'solana', signature: sig, lamports: r.lamports, payer: r.payer, cluster: chain.CLUSTER, memo: r.memo, slot: r.slot, blockTime: r.blockTime, paidAt: Date.now() };
  o.updatedAt = Date.now();
  o.history.push({ status: 'lunas-solana', by: 'blockchain', at: o.updatedAt });
  store.save();
  return { payment: pubPayment(o) };
});

// Struk publik. Dengan ?verify=1 server memeriksa ulang transaksinya langsung ke blockchain.
route('GET', '/api/receipt/:code', null, async (ctx) => {
  if (limited('rcpt:' + ctx.ip, 30, 60000)) throw tooMany();
  const o = findOrder(ctx.params.code);
  if (!o) throw new HttpError(404, 'Kode pesanan tidak ditemukan.');
  const out = {
    code: o.code, total: o.total, status: o.status, createdAt: o.createdAt, hash: chain.receiptHash(o), memo: chain.memoFor(o),
    items: o.items.map((i) => ({ name: i.name, size: i.size, qty: i.qty, tops: i.tops, subtotal: i.subtotal })),
    payment: pubPayment(o), chain: { enabled: chain.enabled(), cluster: chain.CLUSTER, merchant: chain.enabled() ? chain.MERCHANT : null }
  };
  if (ctx.query.verify === '1' && o.payment && o.payment.method === 'solana') {
    try {
      const r = await chain.verify(o, o.payment.signature);
      out.verified = r.pending ? null : true;
    } catch (e) { out.verified = false; out.verifyError = e.message; }
    out.verifiedAt = Date.now();
  }
  return out;
});

route('GET', '/api/providers', null, () => ({ providers: ai.list() }));

route('POST', '/api/chat', null, async (ctx) => {
  if (limited('chat:' + ctx.ip, Number(env.RATE_PER_MIN || 10), 60000)) throw tooMany('Terlalu banyak pertanyaan. Coba lagi sebentar lagi.');
  const m = ctx.body.messages;
  const ok = Array.isArray(m) && m.length >= 1 && m.length <= 12 && m[m.length - 1].role === 'user' &&
    m.every((x) => x && (x.role === 'user' || x.role === 'assistant') && typeof x.content === 'string' && x.content.length > 0 && x.content.length <= 500);
  if (!ok) throw bad('Format pesan tidak valid.');
  const rp = (n) => 'Rp' + n.toLocaleString('id-ID');
  const menuText = db.menu.map((x) => `- ${x.name}${x.available ? '' : ' (HABIS)'}: ${x.desc} Ukuran M ${rp(x.p.M)}, L ${rp(x.p.L)}.`).join('\n');
  const topText = db.toppings.map((t) => `- ${t.n} +${rp(t.p)}`).join('\n');
  const system = `${RULES}\n\nMENU TERBARU:\n${menuText}\n\nTOPPING:\n${topText}`;
  return ai.chat(ctx.body.provider, system, m.map((x) => ({ role: x.role, content: x.content })));
});

/* ===== LOGIN ===== */
const loginFails = new Map();
const DUMMY_HASH = auth.hashPassword('tidak-dipakai');

route('GET', '/api/me', null, (ctx) => ({ user: ctx.user ? pubUser(ctx.user) : null }));

route('POST', '/api/login', null, (ctx) => {
  const f = loginFails.get(ctx.ip);
  if (f && f.until > Date.now()) throw tooMany('Terlalu banyak percobaan masuk. Coba lagi 10 menit lagi.');
  const username = String(ctx.body.username || '').toLowerCase().trim();
  const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';
  const u = db.users.find((x) => x.username === username && x.active);
  const okPw = auth.verifyPassword(password, u ? u.pass : DUMMY_HASH); // selalu hitung hash agar waktu respons sama
  if (!u || !okPw) {
    const n = ((f && f.count) || 0) + 1;
    loginFails.set(ctx.ip, { count: n, until: n >= 5 ? Date.now() + 600000 : 0 });
    throw new HttpError(401, 'Username atau password salah.');
  }
  loginFails.delete(ctx.ip);
  ctx.headers['Set-Cookie'] = auth.sessionCookie(auth.createSession(u.id), SECURE_COOKIE);
  return { user: pubUser(u) };
});

route('POST', '/api/logout', null, (ctx) => {
  auth.destroySession(auth.parseCookies(ctx.req.headers.cookie).sid);
  ctx.headers['Set-Cookie'] = auth.clearCookie(SECURE_COOKIE);
  return { ok: true };
});

route('POST', '/api/me/password', 'staff', (ctx) => {
  const oldPw = typeof ctx.body.old === 'string' ? ctx.body.old : '';
  const newPw = str(ctx.body.new, 100, 'Password baru');
  if (newPw.length < 8) throw bad('Password baru minimal 8 karakter.');
  if (!auth.verifyPassword(oldPw, ctx.user.pass)) throw new HttpError(403, 'Password lama salah.');
  ctx.user.pass = auth.hashPassword(newPw);
  store.save();
  return { ok: true };
});

/* ===== STAF (pelayan + admin) ===== */
route('GET', '/api/staff/orders', 'staff', (ctx) => {
  let list;
  if (ctx.query.scope === 'today') {
    const today = dayKey(Date.now());
    list = db.orders.filter((o) => !ACTIVE.includes(o.status) && dayKey(o.createdAt) === today).reverse();
  } else {
    list = db.orders.filter((o) => ACTIVE.includes(o.status));
  }
  return { orders: list.slice(0, 200).map((o) => ({ ...o, payment: pubPayment(o) })), now: Date.now() };
});

route('POST', '/api/staff/orders/:id/pay-cash', 'staff', (ctx) => {
  const o = db.orders.find((x) => x.id === ctx.params.id);
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  if (o.payment) throw new HttpError(409, 'Pesanan ini sudah dibayar.');
  if (o.status === 'batal') throw new HttpError(409, 'Pesanan ini sudah dibatalkan.');
  o.payment = { method: 'tunai', by: ctx.user.username, paidAt: Date.now() };
  o.updatedAt = Date.now();
  o.history.push({ status: 'lunas-tunai', by: ctx.user.username, at: o.updatedAt });
  store.save();
  return { order: { ...o, payment: pubPayment(o) } };
});

route('POST', '/api/staff/orders/:id/status', 'staff', (ctx) => {
  const o = db.orders.find((x) => x.id === ctx.params.id);
  if (!o) throw new HttpError(404, 'Pesanan tidak ditemukan.');
  const to = ctx.body.status;
  if (!NEXT[o.status].includes(to)) throw new HttpError(409, `Pesanan berstatus ${o.status} tidak bisa diubah ke ${to}.`);
  o.status = to;
  o.updatedAt = Date.now();
  o.history.push({ status: to, by: ctx.user.username, at: o.updatedAt });
  store.save();
  return { order: o };
});

route('POST', '/api/staff/menu/:id/available', 'staff', (ctx) => {
  const m = db.menu.find((x) => x.id === ctx.params.id);
  if (!m) throw new HttpError(404, 'Menu tidak ditemukan.');
  if (typeof ctx.body.available !== 'boolean') throw bad('Nilai tersedia harus true atau false.');
  m.available = ctx.body.available;
  store.save();
  return { menu: m };
});

/* ===== ADMIN ===== */
function menuInput(b) {
  return {
    name: str(b.name, 60, 'Nama menu'),
    desc: str(b.desc, 140, 'Deskripsi', false),
    p: { M: int(b.p && b.p.M, 500, 200000, 'Harga M'), L: int(b.p && b.p.L, 500, 200000, 'Harga L') },
    color: /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#c2570c',
    best: Boolean(b.best)
  };
}

route('POST', '/api/admin/menu', 'admin', (ctx) => {
  const m = { id: 'm' + crypto.randomBytes(3).toString('hex'), ...menuInput(ctx.body), available: true };
  db.menu.push(m);
  store.save();
  ctx.status = 201;
  return { menu: m };
});

route('PUT', '/api/admin/menu/:id', 'admin', (ctx) => {
  const m = db.menu.find((x) => x.id === ctx.params.id);
  if (!m) throw new HttpError(404, 'Menu tidak ditemukan.');
  Object.assign(m, menuInput(ctx.body));
  store.save();
  return { menu: m };
});

route('DELETE', '/api/admin/menu/:id', 'admin', (ctx) => {
  const i = db.menu.findIndex((x) => x.id === ctx.params.id);
  if (i < 0) throw new HttpError(404, 'Menu tidak ditemukan.');
  db.menu.splice(i, 1); // pesanan lama tetap menyimpan nama dan harga saat dipesan
  store.save();
  return { ok: true };
});

route('PUT', '/api/admin/shop', 'admin', (ctx) => {
  db.shop = { name: str(ctx.body.name, 40, 'Nama kedai'), wa: str(ctx.body.wa, 30, 'Nomor WhatsApp') };
  store.save();
  return { shop: db.shop };
});

route('GET', '/api/admin/users', 'admin', () => ({ users: db.users.map(pubUser) }));

route('POST', '/api/admin/users', 'admin', (ctx) => {
  const username = str(ctx.body.username, 24, 'Username').toLowerCase();
  if (!/^[a-z0-9_.-]{3,24}$/.test(username)) throw bad('Username 3-24 karakter: huruf kecil, angka, titik, strip, atau garis bawah.');
  if (db.users.some((u) => u.username === username)) throw new HttpError(409, 'Username sudah dipakai.');
  const role = ctx.body.role;
  if (!ROLES.includes(role)) throw bad('Peran harus pelayan atau admin.');
  const pw = str(ctx.body.password, 100, 'Password');
  if (pw.length < 8) throw bad('Password minimal 8 karakter.');
  const u = { id: crypto.randomUUID(), username, name: str(ctx.body.name, 40, 'Nama'), role, active: true, pass: auth.hashPassword(pw), createdAt: Date.now() };
  db.users.push(u);
  store.save();
  ctx.status = 201;
  return { user: pubUser(u) };
});

route('PUT', '/api/admin/users/:id', 'admin', (ctx) => {
  const u = db.users.find((x) => x.id === ctx.params.id);
  if (!u) throw new HttpError(404, 'Pengguna tidak ditemukan.');
  const b = ctx.body;
  const role = 'role' in b ? b.role : u.role;
  const active = 'active' in b ? b.active : u.active;
  if (!ROLES.includes(role)) throw bad('Peran harus pelayan atau admin.');
  if (typeof active !== 'boolean') throw bad('Nilai aktif harus true atau false.');
  if (u.id === ctx.user.id && (role !== u.role || !active)) throw new HttpError(409, 'Peran dan status akun sendiri tidak bisa diubah.');
  if (u.role === 'admin' && u.active && !(role === 'admin' && active) && !db.users.some((x) => x.id !== u.id && x.role === 'admin' && x.active)) {
    throw new HttpError(409, 'Harus ada minimal satu admin aktif.');
  }
  if ('name' in b) u.name = str(b.name, 40, 'Nama');
  let kick = role !== u.role || active !== u.active;
  u.role = role;
  u.active = active;
  if ('password' in b) {
    const pw = str(b.password, 100, 'Password');
    if (pw.length < 8) throw bad('Password minimal 8 karakter.');
    u.pass = auth.hashPassword(pw);
    kick = true;
  }
  if (kick) auth.destroyUserSessions(u.id);
  store.save();
  return { user: pubUser(u) };
});

function reportRange(days) {
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(dayKey(Date.now() - i * 86400000));
  const set = new Set(keys);
  return { keys, orders: db.orders.filter((o) => set.has(dayKey(o.createdAt))) };
}

route('GET', '/api/admin/report', 'admin', (ctx) => {
  const days = int(ctx.query.days || 7, 1, 90, 'Rentang hari');
  const { keys, orders } = reportRange(days);
  const done = orders.filter((o) => o.status === 'selesai');
  const revenue = done.reduce((s, o) => s + o.total, 0);
  const byDay = Object.fromEntries(keys.map((k) => [k, { day: k, orders: 0, revenue: 0 }]));
  const byItem = new Map();
  for (const o of done) {
    const d = byDay[dayKey(o.createdAt)];
    d.orders += 1; d.revenue += o.total;
    for (const i of o.items) {
      const r = byItem.get(i.name) || { name: i.name, qty: 0, revenue: 0 };
      r.qty += i.qty; r.revenue += i.subtotal;
      byItem.set(i.name, r);
    }
  }
  const count = (s) => orders.filter((o) => o.status === s).length;
  const paySol = done.filter((o) => o.payment && o.payment.method === 'solana');
  return {
    paidSolana: paySol.length, paidCash: done.filter((o) => o.payment && o.payment.method === 'tunai').length,
    unpaidDone: done.filter((o) => !o.payment).length, paidLamports: paySol.reduce((s, o) => s + o.payment.lamports, 0),
    chain: { enabled: chain.enabled(), cluster: chain.CLUSTER, merchant: chain.enabled() ? chain.MERCHANT : null, idrPerSol: Number(env.IDR_PER_SOL || 3000000) },
    days, revenue, done: done.length, cancelled: count('batal'), active: orders.filter((o) => ACTIVE.includes(o.status)).length,
    average: done.length ? Math.round(revenue / done.length) : 0,
    byDay: keys.map((k) => byDay[k]),
    byItem: [...byItem.values()].sort((a, b) => b.qty - a.qty)
  };
});

const csvCell = (v) => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // cegah rumus berbahaya saat dibuka di Excel
  return '"' + s.replace(/"/g, '""') + '"';
};
route('GET', '/api/admin/export.csv', 'admin', (ctx) => {
  const days = int(ctx.query.days || 30, 1, 90, 'Rentang hari');
  const rows = [['kode', 'waktu', 'nama', 'pengambilan', 'status', 'item', 'total', 'pembayaran', 'tx_solana']];
  for (const o of reportRange(days).orders) {
    rows.push([o.code, new Date(o.createdAt + TZ_OFFSET * 60000).toISOString().replace('T', ' ').slice(0, 16), o.name, o.pickup, o.status,
      o.items.map((i) => `${i.qty}x ${i.name} (${i.size})`).join('; '), o.total, o.payment ? o.payment.method : 'belum', o.payment && o.payment.signature ? o.payment.signature : '']);
  }
  return { __raw: true, type: 'text/csv; charset=utf-8', filename: `pesanan-${dayKey(Date.now())}.csv`, body: '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') };
});

/* ---------- penanganan HTTP ---------- */
function send(res, code, obj, headers) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(obj));
}

function readBody(req, max = 20000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new HttpError(413, 'Permintaan terlalu besar.')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const hit = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
  if (!hit) {
    const known = routes.some((r) => r.re.test(url.pathname));
    throw new HttpError(known ? 405 : 404, known ? 'Metode tidak didukung.' : 'Endpoint tidak ditemukan.');
  }
  // Permintaan yang mengubah data wajib membawa header ini. Situs lain tidak bisa mengirimnya tanpa izin CORS (kita tidak memberikannya).
  if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'fetch') throw new HttpError(403, 'Permintaan ditolak.');

  const sess = auth.getSession(auth.parseCookies(req.headers.cookie).sid);
  const user = (sess && db.users.find((u) => u.id === sess.uid && u.active)) || null;
  if ((hit.role === 'staff' || hit.role === 'admin') && !user) throw new HttpError(401, 'Silakan masuk dulu.');
  if (hit.role === 'admin' && user.role !== 'admin') throw new HttpError(403, 'Fitur ini khusus admin.');

  const m = hit.re.exec(url.pathname);
  const params = {};
  hit.keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m[i + 1]); } catch { throw bad('Alamat tidak valid.'); } });

  let body = {};
  if (req.method !== 'GET') {
    const raw = await readBody(req);
    if (raw) { try { body = JSON.parse(raw); } catch { throw bad('JSON tidak valid.'); } }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) body = {};
  }

  const ctx = { req, ip: clientIp(req), user, params, query: Object.fromEntries(url.searchParams), body, status: 200, headers: {} };
  const out = await hit.fn(ctx);
  if (out && out.__raw) {
    res.writeHead(200, { 'Content-Type': out.type, 'Content-Disposition': `attachment; filename="${out.filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(out.body);
  }
  return send(res, ctx.status, out === undefined ? { ok: true } : out, ctx.headers);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const CSP = "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

function serveStatic(res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400); return res.end(); }
  if (rel === '/') rel = '/index.html';
  if (rel === '/staff') rel = '/staff.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Tidak ditemukan'); }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin'
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(res, url.pathname);
  } catch (e) {
    const known = typeof e.status === 'number';
    if (!known) console.error('[server]', e);
    if (!res.headersSent) send(res, known ? e.status : 500, { error: known ? e.message : 'Terjadi kesalahan di server.' });
  }
});

/* ---------- akun admin pertama ---------- */
if (!db.users.length) {
  const username = (env.ADMIN_USERNAME || 'admin').toLowerCase();
  let pw = env.ADMIN_PASSWORD;
  const generated = !pw || pw.length < 8;
  if (generated) pw = crypto.randomBytes(9).toString('base64url');
  db.users.push({ id: crypto.randomUUID(), username, name: 'Admin', role: 'admin', active: true, pass: auth.hashPassword(pw), createdAt: Date.now() });
  store.save();
  console.log('Akun admin pertama dibuat.');
  console.log(`  username: ${username}`);
  console.log(generated ? `  password: ${pw}   (catat sekarang, tidak ditampilkan lagi)` : '  password: sesuai ADMIN_PASSWORD di .env (hapus baris itu setelah masuk)');
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Es Teh Pojok berjalan di http://${HOST}:${PORT}`);
    console.log('Panel staf: /staff.html');
    console.log('Penyedia AI aktif:', ai.list().map((p) => p.id).join(' > ') || '(belum ada, isi .env)');
    if (chain.misconfigured()) console.log('PERINGATAN: MERCHANT_WALLET bukan alamat Solana yang valid. Pembayaran blockchain nonaktif.');
    else console.log('Pembayaran Solana:', chain.enabled() ? `aktif di ${chain.CLUSTER}, dompet kedai ${chain.MERCHANT}` : 'nonaktif (isi MERCHANT_WALLET di .env)');
  });
}
module.exports = { server };
