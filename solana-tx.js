/* Penyusun transaksi Solana tanpa pustaka luar (tanpa web3.js, tanpa Buffer).
   Membuat transaksi legacy: transfer SOL + instruksi Memo, belum ditandatangani.
   Phantom yang menandatangani dan mengirimnya. */
(function (root) {
  'use strict';
  var ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  var SYSTEM_PROGRAM = '11111111111111111111111111111111';
  var MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

  function b58decode(s) {
    var bytes = [];
    for (var i = 0; i < s.length; i++) {
      var v = ALPHABET.indexOf(s[i]);
      if (v < 0) throw new Error('Karakter base58 tidak valid.');
      var carry = v;
      for (var j = 0; j < bytes.length; j++) { carry += bytes[j] * 58; bytes[j] = carry & 255; carry >>= 8; }
      while (carry > 0) { bytes.push(carry & 255); carry >>= 8; }
    }
    for (var k = 0; k < s.length && s[k] === '1'; k++) bytes.push(0);
    return new Uint8Array(bytes.reverse());
  }

  function b58encode(buf) {
    var digits = [];
    for (var i = 0; i < buf.length; i++) {
      var carry = buf[i];
      for (var j = 0; j < digits.length; j++) { carry += digits[j] << 8; digits[j] = carry % 58; carry = (carry / 58) | 0; }
      while (carry > 0) { digits.push(carry % 58); carry = (carry / 58) | 0; }
    }
    var out = '';
    for (var k = 0; k < buf.length && buf[k] === 0; k++) out += '1';
    for (var d = digits.length - 1; d >= 0; d--) out += ALPHABET[digits[d]];
    return out;
  }

  function addr(s, label) {
    var b = b58decode(String(s));
    if (b.length !== 32) throw new Error('Alamat ' + label + ' tidak valid.');
    return b;
  }

  function shortvec(n) { // compact-u16
    var out = [];
    for (;;) { var b = n & 0x7f; n >>= 7; if (n) out.push(b | 0x80); else { out.push(b); break; } }
    return out;
  }

  function concat(parts) {
    var len = 0, i;
    for (i = 0; i < parts.length; i++) len += parts[i].length;
    var out = new Uint8Array(len), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }

  // Mengembalikan transaksi terserial (tanda tangan kosong), siap ditandatangani Phantom.
  function buildPayment(o) {
    var payer = addr(o.payer, 'pembayar'), merchant = addr(o.merchant, 'kedai');
    var system = addr(SYSTEM_PROGRAM, 'sistem'), memoProg = addr(MEMO_PROGRAM, 'memo');
    var blockhash = addr(o.blockhash, 'blockhash');
    var lamports = Number(o.lamports);
    if (!Number.isSafeInteger(lamports) || lamports <= 0) throw new Error('Jumlah SOL tidak valid.');
    if (b58encode(payer) === b58encode(merchant)) throw new Error('Dompet pembayar sama dengan dompet kedai. Pakai akun Phantom lain.');
    var memo = new TextEncoder().encode(String(o.memo));
    if (memo.length > 400) throw new Error('Memo terlalu panjang.');

    // transfer: u32 LE indeks instruksi (2) + u64 LE lamports
    var data = new Uint8Array(12), dv = new DataView(data.buffer);
    dv.setUint32(0, 2, true);
    dv.setUint32(4, lamports % 4294967296, true);
    dv.setUint32(8, Math.floor(lamports / 4294967296), true);

    var message = concat([
      Uint8Array.from([1, 0, 2]),                 // header: 1 penanda tangan, 0 readonly-signed, 2 readonly-unsigned
      Uint8Array.from(shortvec(4)),
      payer, merchant, system, memoProg,          // indeks 0..3
      blockhash,
      Uint8Array.from(shortvec(2)),
      Uint8Array.from([2]), Uint8Array.from(shortvec(2)), Uint8Array.from([0, 1]), Uint8Array.from(shortvec(12)), data,
      Uint8Array.from([3]), Uint8Array.from(shortvec(0)), Uint8Array.from(shortvec(memo.length)), memo
    ]);
    return concat([Uint8Array.from([1]), new Uint8Array(64), message]);
  }

  var api = { b58decode: b58decode, b58encode: b58encode, buildPayment: buildPayment, MEMO_PROGRAM: MEMO_PROGRAM };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SolanaTx = api;
})(typeof window !== 'undefined' ? window : globalThis);
