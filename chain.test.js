'use strict';
// Menguji pembayaran dan struk on-chain dengan jaringan Solana TIRUAN (tanpa internet).
// Yang diuji adalah logika verifikasi di server: tujuan, jumlah, memo, status, saldo, pemakaian ulang.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(buf) {
  let n = BigInt('0x' + (buf.toString('hex') || '0'));
  let s = '';
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (const b of buf) { if (b === 0) s = '1' + s; else break; }
  return s;
}
const addr = () => b58(crypto.randomBytes(32));
const sig = () => b58(crypto.randomBytes(64));

const PORT = 3800 + Math.floor(Math.random() * 300);
const RPC_PORT = 4100 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const MERCHANT = addr();
const SYSTEM = '11111111111111111111111111111111';
const MEMO_PROG = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esteh-chain-'));
const chainTx = new Map(); // signature -> respons getTransaction
let rpcServer, proc, adminCookie;

function tx({ memo, lamports, to = MERCHANT, payer = addr(), err = null, pre, post, blockTime = Math.floor(Date.now() / 1000) }) {
  return {
    slot: 4242, blockTime,
    meta: { err, preBalances: [5e9, pre == null ? 1000 : pre, 1], postBalances: [5e9 - lamports - 5000, post == null ? 1000 + lamports : post, 1] },
    transaction: { message: {
      accountKeys: [{ pubkey: payer, signer: true, writable: true }, { pubkey: to, signer: false, writable: true }, { pubkey: SYSTEM }, { pubkey: MEMO_PROG }],
      instructions: [
        { program: 'system', programId: SYSTEM, parsed: { type: 'transfer', info: { source: payer, destination: to, lamports } } },
        { program: 'spl-memo', programId: MEMO_PROG, parsed: memo }
      ] } }
  };
}

async function call(method, url, body, cookie) {
  const headers = { 'X-Requested-With': 'fetch' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await res.json(); } catch { /* bukan JSON */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function newOrder(name = 'Budi') {
  const r = await call('POST', '/api/orders', { name, pickup: 'Ambil di tempat', items: [{ id: 'manis', size: 'M', qty: 2, sugar: 0, ice: 0, tops: [] }] });
  assert.equal(r.status, 201);
  return r.json.code; // total 10.000
}
async function intent(code) { const r = await call('POST', `/api/orders/${code}/pay-intent`, {}); assert.equal(r.status, 200); return r.json; }

before(async () => {
  rpcServer = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => {
      const q = JSON.parse(b);
      let result = null;
      if (q.method === 'getLatestBlockhash') result = { value: { blockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N', lastValidBlockHeight: 123456 } };
      if (q.method === 'getTransaction') result = chainTx.get(q.params[0]) || null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: q.id, result }));
    });
  }).listen(RPC_PORT, '127.0.0.1');

  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_PASSWORD: 'rahasia-admin-1', ORDER_RATE_PER_MIN: '1000', PAY_RATE_PER_MIN: '1000',
      MERCHANT_WALLET: MERCHANT, SOLANA_CLUSTER: 'devnet', SOLANA_RPC_URL: `http://127.0.0.1:${RPC_PORT}`, IDR_PER_SOL: '2000000', PAY_WAIT_MS: '1200',
      GROQ_API_KEY: '', OPENAI_API_KEY: '', LLM_BASE_URL: '' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { if (String(d).includes('Pembayaran Solana')) resolve(); });
    proc.on('exit', (c) => reject(new Error('server berhenti ' + c)));
    setTimeout(() => reject(new Error('server tidak menyala')), 8000);
  });
  const l = await call('POST', '/api/login', { username: 'admin', password: 'rahasia-admin-1' });
  adminCookie = l.cookie;
});
after(() => { proc.kill(); rpcServer.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('konfigurasi chain tampil dan blockhash diteruskan dari jaringan', async () => {
  const c = await call('GET', '/api/chain/config');
  assert.equal(c.json.enabled, true);
  assert.equal(c.json.cluster, 'devnet');
  assert.equal(c.json.merchant, MERCHANT);
  const b = await call('GET', '/api/chain/blockhash');
  assert.equal(b.status, 200);
  assert.equal(b.json.lastValidBlockHeight, 123456);
});

test('tagihan: jumlah lamports dihitung server dan memo mengikat kode pesanan', async () => {
  const code = await newOrder();
  const i = await intent(code);
  assert.equal(i.lamports, 5000000); // Rp10.000 / 2.000.000 per SOL = 0,005 SOL
  assert.equal(i.merchant, MERCHANT);
  assert.match(i.memo, new RegExp(`^ESTEH\\|${code}\\|[0-9a-f]{16}$`));
});

test('pembayaran sah: pesanan lunas, struk terverifikasi ulang, staf melihat tautan explorer', async () => {
  const code = await newOrder();
  const i = await intent(code);
  const s = sig();
  chainTx.set(s, tx({ memo: i.memo, lamports: i.lamports }));
  const r = await call('POST', `/api/orders/${code}/pay`, { signature: s });
  assert.equal(r.status, 200);
  assert.equal(r.json.payment.method, 'solana');
  assert.match(r.json.payment.explorer, /explorer\.solana\.com\/tx\/.+\?cluster=devnet/);

  assert.equal((await call('GET', '/api/track?code=' + code)).json.payment.method, 'solana');
  const again = await call('POST', `/api/orders/${code}/pay`, { signature: s });
  assert.equal(again.status, 200); // permintaan ulang yang sama tidak error
  assert.equal((await call('POST', `/api/orders/${code}/pay-intent`, {})).status, 409);

  const rc = await call('GET', `/api/receipt/${code}?verify=1`);
  assert.equal(rc.json.verified, true);
  assert.equal(rc.json.payment.signature, s);
  assert.equal(rc.json.memo, i.memo);
  assert.equal(rc.json.items.length, 1);
  assert.equal(rc.json.name, undefined, 'nama pelanggan tidak boleh ada di struk publik');

  chainTx.delete(s); // jika transaksi hilang dari jaringan, verifikasi ulang tidak lagi "true"
  assert.notEqual((await call('GET', `/api/receipt/${code}?verify=1`)).json.verified, true);

  const staff = await call('GET', '/api/staff/orders', undefined, adminCookie);
  const o = staff.json.orders.find((x) => x.code === code);
  assert.equal(o.payment.method, 'solana');
});

test('transaksi dipakai ulang untuk pesanan lain ditolak', async () => {
  const a = await newOrder(), b = await newOrder();
  const ia = await intent(a);
  const s = sig();
  chainTx.set(s, tx({ memo: ia.memo, lamports: ia.lamports }));
  assert.equal((await call('POST', `/api/orders/${a}/pay`, { signature: s })).status, 200);
  const r = await call('POST', `/api/orders/${b}/pay`, { signature: s });
  assert.equal(r.status, 409);
});

test('transaksi curang ditolak: jumlah kurang, memo pesanan lain, tujuan salah, gagal, bayar ke diri sendiri', async () => {
  const code = await newOrder();
  const other = await newOrder();
  const i = await intent(code);
  const io = await intent(other);
  const cases = [
    ['jumlah kurang', tx({ memo: i.memo, lamports: i.lamports - 1 }), /kurang/],
    ['memo pesanan lain', tx({ memo: io.memo, lamports: i.lamports }), /Memo/],
    ['tanpa memo', tx({ memo: 'halo', lamports: i.lamports }), /Memo/],
    ['tujuan salah', tx({ memo: i.memo, lamports: i.lamports, to: addr() }), /kurang/],
    ['transaksi gagal', tx({ memo: i.memo, lamports: i.lamports, err: { InstructionError: [0, 'Custom'] } }), /gagal/],
    ['saldo kedai tidak bertambah', tx({ memo: i.memo, lamports: i.lamports, pre: 5000, post: 5000 }), /Saldo/],
    ['dibuat sebelum pesanan', tx({ memo: i.memo, lamports: i.lamports, blockTime: 1000 }), /sebelum/]
  ];
  for (const [name, t, re] of cases) {
    const s = sig();
    chainTx.set(s, t);
    const r = await call('POST', `/api/orders/${code}/pay`, { signature: s });
    assert.equal(r.status, 422, name);
    assert.match(r.json.error, re, name);
  }
  assert.equal((await call('GET', '/api/track?code=' + code)).json.payment, null, 'pesanan tetap belum lunas');
});

test('belum terlihat di jaringan: 202; format tanda tangan salah: 400; pesanan tak dikenal: 404', async () => {
  const code = await newOrder();
  const r = await call('POST', `/api/orders/${code}/pay`, { signature: sig() });
  assert.equal(r.status, 202);
  assert.equal(r.json.pending, true);
  assert.equal((await call('POST', `/api/orders/${code}/pay`, { signature: 'bukan-tanda-tangan' })).status, 400);
  assert.equal((await call('POST', '/api/orders/000-AAA/pay', { signature: sig() })).status, 404);
});

test('pesanan batal tidak bisa dibayar; pelayan mencatat tunai; laporan menghitung kedua cara', async () => {
  const cancelled = await newOrder();
  await call('POST', `/api/staff/orders/${cancelled}/status`, { status: 'batal' }, adminCookie);
  assert.equal((await call('POST', `/api/orders/${cancelled}/pay-intent`, {})).status, 409);

  const cash = await newOrder();
  assert.equal((await call('POST', `/api/staff/orders/${cash}/pay-cash`, {})).status, 401);
  const pc = await call('POST', `/api/staff/orders/${cash}/pay-cash`, {}, adminCookie);
  assert.equal(pc.json.order.payment.method, 'tunai');
  assert.equal((await call('POST', `/api/staff/orders/${cash}/pay-cash`, {}, adminCookie)).status, 409);

  // selesaikan satu pesanan Solana dan satu tunai, lalu cek laporan
  const sol = await newOrder();
  const i = await intent(sol);
  const s = sig();
  chainTx.set(s, tx({ memo: i.memo, lamports: i.lamports }));
  await call('POST', `/api/orders/${sol}/pay`, { signature: s });
  for (const c of [cash, sol]) for (const st of ['diproses', 'siap', 'selesai']) await call('POST', `/api/staff/orders/${c}/status`, { status: st }, adminCookie);
  const rep = await call('GET', '/api/admin/report?days=7', undefined, adminCookie);
  assert.equal(rep.json.paidSolana, 1);
  assert.equal(rep.json.paidCash, 1);
  assert.equal(rep.json.chain.cluster, 'devnet');
  const csv = await fetch(BASE + '/api/admin/export.csv?days=7', { headers: { Cookie: adminCookie } });
  const text = await csv.text();
  assert.ok(text.includes('"solana","' + s + '"'));
});
