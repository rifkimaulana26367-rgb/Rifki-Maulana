'use strict';
// Jalankan: node --test test/
// Menyalakan server di port acak dengan data sementara, lalu menguji peran dan alur pesanan.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3200 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esteh-'));
let proc;

async function call(method, url, body, cookie) {
  const headers = { 'X-Requested-With': 'fetch' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* bukan JSON */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(username, password) {
  const r = await call('POST', '/api/login', { username, password });
  assert.equal(r.status, 200, 'login ' + username);
  return r.cookie;
}

before(async () => {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'rahasia-admin-1', ORDER_RATE_PER_MIN: '1000', GROQ_API_KEY: '', OPENAI_API_KEY: '', LLM_BASE_URL: '' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { if (String(d).includes('berjalan di')) resolve(); });
    proc.on('exit', (c) => reject(new Error('server berhenti, kode ' + c)));
    setTimeout(() => reject(new Error('server tidak menyala')), 8000);
  });
});
after(() => { proc.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

let code, adminCookie, waiterCookie;

test('pelanggan: menu publik dan pesanan dengan harga dihitung server', async () => {
  const menu = await call('GET', '/api/menu');
  assert.equal(menu.status, 200);
  assert.equal(menu.json.menu.length, 6);

  const r = await call('POST', '/api/orders', {
    name: '=HYPERLINK("x")', pickup: 'Ambil di tempat', note: 'meja 4',
    items: [{ id: 'manis', size: 'M', qty: 2, sugar: 1, ice: 0, tops: ['boba'], price: 1 }], total: 1
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.total, 16000); // (5000 + 3000) x 2, harga kiriman klien diabaikan
  code = r.json.code;
  assert.match(code, /^\d{3}-[A-Z0-9]{3}$/);

  const t = await call('GET', '/api/track?code=' + code.toLowerCase());
  assert.equal(t.json.status, 'baru');
  assert.equal(t.json.ahead, 0);
});

test('pesanan ditolak jika tidak valid', async () => {
  const noHeader = await fetch(BASE + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noHeader.status, 403);
  const base = { name: 'Budi', pickup: 'Antar' };
  assert.equal((await call('POST', '/api/orders', { ...base, items: [] })).status, 400);
  assert.equal((await call('POST', '/api/orders', { ...base, items: [{ id: 'xx', size: 'M', qty: 1 }] })).status, 400);
  assert.equal((await call('POST', '/api/orders', { ...base, items: [{ id: 'manis', size: 'XL', qty: 1 }] })).status, 400);
  assert.equal((await call('POST', '/api/orders', { ...base, items: [{ id: 'manis', size: 'M', qty: 999 }] })).status, 400);
  assert.equal((await call('POST', '/api/orders', { ...base, pickup: 'Teleport', items: [{ id: 'manis', size: 'M', qty: 1 }] })).status, 400);
  assert.equal((await call('GET', '/api/track?code=000-AAA')).status, 404);
});

test('akses staf dan admin dijaga', async () => {
  assert.equal((await call('GET', '/api/staff/orders')).status, 401);
  assert.equal((await call('GET', '/api/admin/users')).status, 401);
  assert.equal((await call('POST', '/api/login', { username: 'admin', password: 'salah' })).status, 401);
  adminCookie = await login('admin', 'rahasia-admin-1');
  const me = await call('GET', '/api/me', undefined, adminCookie);
  assert.equal(me.json.user.role, 'admin');
});

test('admin membuat akun pelayan; pelayan tidak boleh masuk fitur admin', async () => {
  const bad = await call('POST', '/api/admin/users', { username: 'siti', name: 'Siti', role: 'pelayan', password: 'pendek' }, adminCookie);
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/api/admin/users', { username: 'siti', name: 'Siti', role: 'pelayan', password: 'password-siti-1' }, adminCookie);
  assert.equal(ok.status, 201);
  assert.equal((await call('POST', '/api/admin/users', { username: 'siti', name: 'Dobel', role: 'pelayan', password: 'password-siti-1' }, adminCookie)).status, 409);

  waiterCookie = await login('siti', 'password-siti-1');
  assert.equal((await call('GET', '/api/admin/users', undefined, waiterCookie)).status, 403);
  assert.equal((await call('GET', '/api/admin/report', undefined, waiterCookie)).status, 403);
  assert.equal((await call('POST', '/api/admin/menu', { name: 'X', p: { M: 1000, L: 2000 } }, waiterCookie)).status, 403);
  assert.equal((await call('GET', '/api/staff/orders', undefined, waiterCookie)).status, 200);
});

test('pelayan memproses pesanan sesuai urutan status', async () => {
  const list = await call('GET', '/api/staff/orders', undefined, waiterCookie);
  assert.ok(list.json.orders.some((o) => o.code === code));
  const skip = await call('POST', `/api/staff/orders/${code}/status`, { status: 'selesai' }, waiterCookie);
  assert.equal(skip.status, 409); // tidak boleh loncat dari baru ke selesai
  for (const s of ['diproses', 'siap']) {
    assert.equal((await call('POST', `/api/staff/orders/${code}/status`, { status: s }, waiterCookie)).status, 200);
  }
  assert.equal((await call('GET', '/api/track?code=' + code)).json.status, 'siap');
  assert.equal((await call('POST', `/api/staff/orders/${code}/status`, { status: 'selesai' }, waiterCookie)).status, 200);
  assert.equal((await call('POST', `/api/staff/orders/${code}/status`, { status: 'baru' }, waiterCookie)).status, 409);
});

test('stok habis: pelayan menonaktifkan menu dan pelanggan tidak bisa memesannya', async () => {
  assert.equal((await call('POST', '/api/staff/menu/lemon/available', { available: false }, waiterCookie)).status, 200);
  const r = await call('POST', '/api/orders', { name: 'Ani', pickup: 'Makan di sini', items: [{ id: 'lemon', size: 'M', qty: 1 }] });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /habis/);
  await call('POST', '/api/staff/menu/lemon/available', { available: true }, waiterCookie);
});

test('admin: ubah harga menu, laporan, dan CSV aman', async () => {
  const put = await call('PUT', '/api/admin/menu/manis', { name: 'Es Teh Manis', desc: 'x', p: { M: 6000, L: 8000 }, color: '#c2570c', best: true }, adminCookie);
  assert.equal(put.status, 200);
  const o = await call('POST', '/api/orders', { name: 'Dewi', pickup: 'Ambil di tempat', items: [{ id: 'manis', size: 'L', qty: 1 }] });
  assert.equal(o.json.total, 8000);

  const rep = await call('GET', '/api/admin/report?days=7', undefined, adminCookie);
  assert.equal(rep.status, 200);
  assert.equal(rep.json.done, 1);
  assert.equal(rep.json.revenue, 16000);
  assert.equal(rep.json.byItem[0].name, 'Es Teh Manis');
  assert.equal(rep.json.byDay.length, 7);

  const csv = await call('GET', '/api/admin/export.csv?days=7', undefined, adminCookie);
  assert.equal(csv.status, 200);
  assert.ok(csv.text.includes(`"'=HYPERLINK`), 'sel berawalan = harus dinetralkan');
  assert.equal((await call('GET', '/api/admin/report?days=500', undefined, adminCookie)).status, 400);
});

test('admin tidak bisa menonaktifkan diri sendiri dan harus ada admin aktif', async () => {
  const users = (await call('GET', '/api/admin/users', undefined, adminCookie)).json.users;
  const admin = users.find((u) => u.username === 'admin');
  assert.equal((await call('PUT', `/api/admin/users/${admin.id}`, { active: false }, adminCookie)).status, 409);
  assert.equal((await call('PUT', `/api/admin/users/${admin.id}`, { role: 'pelayan' }, adminCookie)).status, 409);
});

test('menonaktifkan pelayan langsung memutus sesinya; logout menghapus sesi', async () => {
  const users = (await call('GET', '/api/admin/users', undefined, adminCookie)).json.users;
  const siti = users.find((u) => u.username === 'siti');
  assert.equal((await call('PUT', `/api/admin/users/${siti.id}`, { active: false }, adminCookie)).status, 200);
  assert.equal((await call('GET', '/api/staff/orders', undefined, waiterCookie)).status, 401);
  assert.equal((await call('POST', '/api/login', { username: 'siti', password: 'password-siti-1' })).status, 401);

  await call('POST', '/api/logout', {}, adminCookie);
  assert.equal((await call('GET', '/api/admin/users', undefined, adminCookie)).status, 401);
});

test('ganti password sendiri', async () => {
  const c = await login('admin', 'rahasia-admin-1');
  assert.equal((await call('POST', '/api/me/password', { old: 'salah', new: 'password-baru-1' }, c)).status, 403);
  assert.equal((await call('POST', '/api/me/password', { old: 'rahasia-admin-1', new: 'password-baru-1' }, c)).status, 200);
  assert.equal((await call('POST', '/api/login', { username: 'admin', password: 'rahasia-admin-1' })).status, 401);
  await login('admin', 'password-baru-1');
});

test('pembayaran blockchain nonaktif jika dompet kedai belum diisi', async () => {
  const c = await call('GET', '/api/chain/config');
  assert.equal(c.json.enabled, false);
  assert.equal(c.json.merchant, null);
  assert.equal((await call('GET', '/api/chain/blockhash')).status, 503);
  assert.equal((await call('POST', '/api/orders/000-AAA/pay-intent', {})).status, 503);
});

test('chat AI memberi pesan jelas jika belum ada penyedia', async () => {
  const r = await call('POST', '/api/chat', { messages: [{ role: 'user', content: 'halo' }] });
  assert.equal(r.status, 503);
});

test('file statis aman dari path traversal', async () => {
  const r = await fetch(BASE + '/..%2fserver.js');
  assert.ok([400, 403, 404].includes(r.status));
  const rr = await fetch(BASE + '/..%2fdata%2fdb.json');
  assert.ok([400, 403, 404].includes(rr.status));
});
