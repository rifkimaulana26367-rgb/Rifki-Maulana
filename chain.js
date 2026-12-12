'use strict';
/*
 * Pembayaran dan struk on-chain di Solana.
 *
 * Alur: pelanggan membayar lewat Phantom. Transaksinya berisi (1) transfer SOL ke dompet kedai dan
 * (2) instruksi Memo "ESTEH|<kode pesanan>|<hash struk>". Memo itulah catatan struk yang tersimpan
 * permanen di blockchain. Server TIDAK percaya klien: ia mengambil transaksi dari jaringan Solana
 * lewat JSON-RPC lalu memeriksa sendiri tujuan, jumlah, memo, status, dan waktu.
 * Tanpa pustaka luar: hanya fetch bawaan Node.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const env = process.env;
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MEMO_PROGRAMS = ['MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo'];

function b58decode(s) {
  if (typeof s !== 'string' || !s) return null;
  let n = 0n;
  for (const ch of s) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
  let zeros = 0;
  for (const ch of s) { if (ch === '1') zeros += 1; else break; }
  return Buffer.concat([Buffer.alloc(zeros), body]);
}
const isAddress = (s) => { const b = b58decode(s); return Boolean(b && b.length === 32); };
const isSignature = (s) => { const b = b58decode(s); return Boolean(b && b.length === 64); };

const CLUSTER = ['devnet', 'testnet', 'mainnet-beta'].includes(env.SOLANA_CLUSTER) ? env.SOLANA_CLUSTER : 'devnet';
const RPC_URL = env.SOLANA_RPC_URL || { devnet: 'https://api.devnet.solana.com', testnet: 'https://api.testnet.solana.com', 'mainnet-beta': 'https://api.mainnet-beta.solana.com' }[CLUSTER];
const MERCHANT = (env.MERCHANT_WALLET || '').trim();
const IDR_PER_SOL = Number(env.IDR_PER_SOL || 3000000);
const CDN = 'https://cdn.jsdelivr.net/npm/@solana/web3.js@1.98.0/lib/index.iife.min.js';
const VENDOR_FILE = path.join(__dirname, '..', 'public', 'vendor', 'solana-web3.min.js');

const enabled = () => isAddress(MERCHANT) && IDR_PER_SOL > 0;
const misconfigured = () => Boolean(MERCHANT) && !isAddress(MERCHANT);

function config() {
  const local = fs.existsSync(VENDOR_FILE);
  return {
    enabled: enabled(), cluster: CLUSTER, merchant: enabled() ? MERCHANT : null, idrPerSol: IDR_PER_SOL,
    web3Src: local ? '/vendor/solana-web3.min.js' : CDN, web3Sri: local ? '' : (env.WEB3_SRI || '')
  };
}

const lamportsFor = (totalIdr) => Math.ceil((totalIdr * 1e9) / IDR_PER_SOL);

// Hash struk: sidik jari isi pesanan (tanpa data pribadi). Dicatat di memo transaksi.
function receiptHash(order) {
  const canon = JSON.stringify([order.code, order.total, order.items.map((i) => [i.menuId, i.size, i.qty, i.sugar, i.ice, i.tops.join('+'), i.unit])]);
  return crypto.createHash('sha256').update(canon).digest('hex').slice(0, 16);
}
const memoFor = (order) => `ESTEH|${order.code}|${receiptHash(order)}`;

const explorerUrl = (sig) => `https://explorer.solana.com/tx/${sig}` + (CLUSTER === 'mainnet-beta' ? '' : `?cluster=${CLUSTER}`);

function fail(status, message) { return Object.assign(new Error(message), { status }); }

async function rpc(method, params) {
  try {
    const res = await fetch(RPC_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (j.error) throw new Error(j.error.message || 'error RPC');
    return j.result;
  } catch (e) {
    console.error('[solana]', method, e.message);
    throw Object.assign(fail(502, 'Tidak bisa terhubung ke jaringan Solana. Coba lagi sebentar.'), { rpc: true });
  }
}

async function latestBlockhash() {
  const r = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  return { blockhash: r.value.blockhash, lastValidBlockHeight: r.value.lastValidBlockHeight };
}

/**
 * Memeriksa transaksi di blockchain untuk satu pesanan.
 * Mengembalikan { pending: true } jika belum terlihat di jaringan, { ok: true, ... } jika sah,
 * atau melempar error (status 422) jika transaksi tidak memenuhi syarat.
 */
async function verify(order, signature) {
  if (!isSignature(signature)) throw fail(400, 'Tanda tangan transaksi tidak valid.');
  const tx = await rpc('getTransaction', [signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
  if (!tx) return { pending: true };
  if (!tx.meta || tx.meta.err) throw fail(422, 'Transaksi gagal di blockchain.');

  const msg = tx.transaction && tx.transaction.message;
  if (!msg || !Array.isArray(msg.instructions) || !Array.isArray(msg.accountKeys)) throw fail(422, 'Format transaksi tidak dikenal.');
  const keys = msg.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey));
  const wantMemo = memoFor(order);
  const wantLamports = lamportsFor(order.total);

  let memoOk = false, paid = 0, payer = null;
  for (const ins of msg.instructions) {
    if (ins.program === 'spl-memo' || MEMO_PROGRAMS.includes(ins.programId)) {
      if (typeof ins.parsed === 'string' && ins.parsed === wantMemo) memoOk = true;
    } else if (ins.program === 'system' && ins.parsed && ins.parsed.type === 'transfer' && ins.parsed.info && ins.parsed.info.destination === MERCHANT) {
      paid += Number(ins.parsed.info.lamports);
      payer = payer || ins.parsed.info.source;
    }
  }
  if (!memoOk) throw fail(422, 'Memo transaksi tidak cocok dengan pesanan ini.');
  if (!(paid >= wantLamports)) throw fail(422, 'Jumlah pembayaran kurang dari tagihan.');

  // Pastikan saldo dompet kedai benar-benar bertambah (menolak transfer ke diri sendiri dan trik instruksi).
  const i = keys.indexOf(MERCHANT);
  if (i < 0 || tx.meta.postBalances[i] - tx.meta.preBalances[i] < wantLamports) throw fail(422, 'Saldo dompet kedai tidak bertambah sesuai tagihan.');
  if (tx.blockTime && tx.blockTime * 1000 < order.createdAt - 120000) throw fail(422, 'Transaksi dibuat sebelum pesanan ini ada.');

  return { ok: true, payer, lamports: paid, slot: tx.slot, blockTime: tx.blockTime || null, memo: wantMemo };
}

module.exports = { enabled, misconfigured, config, lamportsFor, memoFor, receiptHash, explorerUrl, latestBlockhash, verify, isAddress, isSignature, CLUSTER, MERCHANT };
