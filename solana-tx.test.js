'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const tx = require('../public/solana-tx.js');

test('base58 cocok dengan vektor dikenal dan bolak-balik', () => {
  assert.strictEqual(tx.b58encode(new Uint8Array(32)), '11111111111111111111111111111111');
  assert.strictEqual(tx.b58encode(Buffer.from('hello world')), 'StV1DL6CwTryKyV');
  assert.deepStrictEqual(Buffer.from(tx.b58decode('StV1DL6CwTryKyV')).toString(), 'hello world');
  for (let i = 0; i < 50; i++) {
    const b = crypto.randomBytes(1 + (i % 64)); if (i % 3 === 0) b[0] = 0;
    assert.deepStrictEqual(Buffer.from(tx.b58decode(tx.b58encode(b))), b);
  }
  assert.strictEqual(Buffer.from(tx.b58decode('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')).length, 32);
});

test('transaksi: struktur pesan legacy benar (transfer + memo)', () => {
  const payer = tx.b58encode(crypto.randomBytes(32)), merchant = tx.b58encode(crypto.randomBytes(32));
  const bh = tx.b58encode(crypto.randomBytes(32));
  const lamports = 1666667 + 5 * 4294967296; // melewati batas 32-bit
  const memo = 'ESTEH|001-ABC|0123456789abcdef';
  const raw = Buffer.from(tx.buildPayment({ payer, merchant, lamports, memo, blockhash: bh }));
  let o = 0;
  assert.strictEqual(raw[o++], 1);                                // 1 slot tanda tangan
  assert.ok(raw.subarray(o, o + 64).every((x) => x === 0)); o += 64; // masih kosong
  assert.deepStrictEqual([...raw.subarray(o, o + 3)], [1, 0, 2]); o += 3;
  assert.strictEqual(raw[o++], 4);
  const keys = []; for (let i = 0; i < 4; i++) { keys.push(tx.b58encode(raw.subarray(o, o + 32))); o += 32; }
  assert.deepStrictEqual(keys, [payer, merchant, '11111111111111111111111111111111', tx.MEMO_PROGRAM]);
  assert.strictEqual(tx.b58encode(raw.subarray(o, o + 32)), bh); o += 32;
  assert.strictEqual(raw[o++], 2);
  assert.deepStrictEqual([raw[o++], raw[o++], raw[o++], raw[o++], raw[o++]], [2, 2, 0, 1, 12]);
  assert.strictEqual(raw.readUInt32LE(o), 2); assert.strictEqual(Number(raw.readBigUInt64LE(o + 4)), lamports); o += 12;
  assert.deepStrictEqual([raw[o++], raw[o++], raw[o++]], [3, 0, Buffer.byteLength(memo)]);
  assert.strictEqual(raw.subarray(o, o + Buffer.byteLength(memo)).toString(), memo); o += Buffer.byteLength(memo);
  assert.strictEqual(o, raw.length);
});

test('transaksi: menolak input salah', () => {
  const k = tx.b58encode(crypto.randomBytes(32));
  const base = { payer: k, merchant: tx.b58encode(crypto.randomBytes(32)), lamports: 1000, memo: 'x', blockhash: k };
  assert.throws(() => tx.buildPayment({ ...base, merchant: k }), /sama dengan dompet kedai/);
  assert.throws(() => tx.buildPayment({ ...base, lamports: 0 }), /tidak valid/);
  assert.throws(() => tx.buildPayment({ ...base, payer: 'bukan-alamat' }), /tidak valid/);
});
