'use strict';
// Struk publik. Untuk pembayaran SOL, tombol verifikasi meminta server memeriksa ulang transaksinya ke blockchain.
(function () {
  const fmt = (ts) => new Date(ts).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

  async function load(code, verify) {
    $('msg').textContent = '';
    try {
      const r = await api('/api/receipt/' + encodeURIComponent(code) + (verify ? '?verify=1' : ''));
      draw(r);
    } catch (e) {
      $('receipt').replaceChildren();
      $('msg').textContent = e.message;
    }
  }

  function draw(r) {
    const p = r.payment;
    const sol = p && p.method === 'solana';
    const items = el('ul', { class: 'olines' }, r.items.map((i) => el('li', null,
      `${i.qty}x ${i.name} (${i.size})` + (i.tops.length ? ' + ' + i.tops.join(', ') : '') + ' — ' + rp(i.subtotal))));

    const parts = [
      el('div', { class: 'track-head' },
        el('div', null, el('span', { class: 'eyebrow' }, 'Kode pesanan'), el('strong', { class: 'tcode' }, r.code)),
        el('strong', { class: 'num' }, rp(r.total))),
      el('p', { class: 'note' }, fmt(r.createdAt) + ' · status pesanan: ' + r.status),
      items,
      p ? el('div', { class: 'paybox ok' }, el('strong', null, sol ? 'Lunas, dibayar on-chain (SOL)' : 'Lunas (tunai)'),
          el('p', { class: 'note' }, 'Dibayar ' + fmt(p.paidAt))) : el('div', { class: 'paybox' }, el('strong', null, 'Belum dibayar'))
    ];

    if (sol) {
      const result = el('div', { id: 'vresult', role: 'status' });
      if (r.verified === true) result.append(el('p', { class: 'vok' }, '✓ Terverifikasi: transaksi ada di blockchain, jumlah dan tujuan benar, memo cocok dengan pesanan ini.'));
      if (r.verified === false) result.append(el('p', { class: 'err' }, '✗ Verifikasi gagal: ' + (r.verifyError || 'tidak dapat dipastikan')));
      if (r.verified === null) result.append(el('p', { class: 'note' }, 'Transaksi belum terlihat di jaringan. Coba lagi sebentar.'));
      parts.push(
        el('h3', { class: 'sub' }, 'Bukti di blockchain'),
        el('dl', { class: 'proof' },
          el('dt', null, 'Jaringan'), el('dd', null, p.cluster),
          el('dt', null, 'Jumlah'), el('dd', { class: 'num' }, p.sol + ' SOL'),
          el('dt', null, 'Memo struk'), el('dd', { class: 'mono' }, r.memo),
          el('dt', null, 'Hash isi pesanan'), el('dd', { class: 'mono' }, r.hash),
          el('dt', null, 'Tanda tangan transaksi'), el('dd', { class: 'mono' }, p.signature),
          el('dt', null, 'Dompet pembayar'), el('dd', { class: 'mono' }, p.payer || '-'),
          el('dt', null, 'Dompet kedai'), el('dd', { class: 'mono' }, r.chain.merchant || '-')),
        el('div', { class: 'oact' },
          el('button', { type: 'button', class: 'btn', onclick: () => load(r.code, true) }, 'Verifikasi ke blockchain sekarang'),
          el('a', { class: 'btn alt small', href: p.explorer, target: '_blank', rel: 'noopener' }, 'Buka di Solana Explorer')),
        result,
        el('p', { class: 'note' }, 'Cara cek sendiri: buka Solana Explorer, cari bagian Memo, dan pastikan isinya sama dengan memo struk di atas. Hash itu dihitung dari isi pesanan, jadi struk ini tidak bisa diubah setelah tercatat.'));
    }
    $('receipt').replaceChildren(el('div', { class: 'track receipt' }, parts));
  }

  $('f').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('code').value.trim().toUpperCase();
    if (code) { history.replaceState(null, '', '?kode=' + encodeURIComponent(code)); load(code, false); }
  });

  const q = new URLSearchParams(location.search).get('kode');
  if (q) { $('code').value = q; load(q, false); }
})();
