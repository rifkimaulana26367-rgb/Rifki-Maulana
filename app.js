'use strict';
// Halaman pelanggan: menu, keranjang, kirim pesanan, lacak status, asisten AI.
(function () {
  const SUGAR = ['Normal', 'Kurang manis', 'Tanpa gula'];
  const ICE = ['Normal', 'Sedikit es', 'Tanpa es'];
  const STEPS = [['baru', 'Diterima'], ['diproses', 'Diproses'], ['siap', 'Siap diambil'], ['selesai', 'Selesai']];
  const KEY = 'esteh-kode';

  let DATA = null;
  const cart = [];
  let uid = 1;
  let trackTimer = null;

  const byId = (id) => DATA.menu.find((m) => m.id === id);
  const store = {
    get() { try { return localStorage.getItem(KEY); } catch { return null; } },
    set(v) { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* abaikan */ } }
  };

  /* ---------- menu ---------- */
  function renderMenu() {
    const grid = $('menu-grid');
    grid.replaceChildren();
    DATA.menu.forEach((m) => {
      const swatch = el('div', { class: 'swatch' });
      swatch.style.background = m.color;
      const sizes = ['M', 'L'].map((s) => el('label', null, el('input', { type: 'radio', name: 'sz-' + m.id, value: s, checked: s === 'M' }), el('span', null, s)));
      const btn = el('button', { type: 'button', class: 'btn add', disabled: !m.available }, m.available ? 'Tambah' : 'Habis');
      const card = el('article', { class: 'item' + (m.available ? '' : ' off') },
        swatch,
        m.best && m.available ? el('span', { class: 'badge' }, 'Paling laris') : null,
        !m.available ? el('span', { class: 'badge soldout' }, 'Stok habis') : null,
        el('h3', null, m.name),
        el('p', { class: 'desc' }, m.desc),
        el('p', { class: 'price num' }, rp(m.p.M) + ' / ' + rp(m.p.L)),
        el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Ukuran ' + m.name }, sizes),
        btn);
      btn.addEventListener('click', () => {
        addToCart(m.id, card.querySelector('input:checked').value);
        btn.textContent = 'Ditambah ✓';
        setTimeout(() => { btn.textContent = 'Tambah'; }, 900);
      });
      grid.append(card);
    });
    $('f-menu').textContent = DATA.menu.length;
    $('f-top').textContent = DATA.toppings.length;
    $('top-note').textContent = 'Topping menambah harga per gelas: ' + DATA.toppings.map((t) => t.n + ' +' + rp(t.p)).join(', ') + '. Pilih langsung di tiap gelas pada keranjang.';
  }

  /* ---------- keranjang ---------- */
  function addToCart(id, size) { cart.push({ uid: uid++, id, size, sugar: 0, ice: 0, tops: [], qty: 1 }); renderCart(); }
  function lineUnit(l) {
    return byId(l.id).p[l.size] + l.tops.reduce((s, id) => s + (DATA.toppings.find((t) => t.id === id) || { p: 0 }).p, 0);
  }
  const total = () => cart.reduce((s, l) => s + lineUnit(l) * l.qty, 0);

  function renderCart() {
    const ul = $('lines');
    ul.replaceChildren();
    if (!cart.length) ul.append(el('li', { class: 'empty' }, 'Keranjang masih kosong. Pilih minuman dari menu di atas.'));
    cart.forEach((l) => {
      const m = byId(l.id);
      const sel = (list, key) => el('select', { onchange: (e) => { l[key] = +e.target.value; renderCart(); } },
        list.map((s, i) => el('option', { value: i, selected: i === l[key] }, s)));
      ul.append(el('li', { class: 'line' },
        el('div', { class: 'line-top' }, el('strong', null, m.name + ' (' + l.size + ')'), el('span', { class: 'num' }, rp(lineUnit(l)))),
        el('div', { class: 'opts' }, el('label', null, 'Gula', sel(SUGAR, 'sugar')), el('label', null, 'Es', sel(ICE, 'ice'))),
        el('div', { class: 'tops' }, DATA.toppings.map((t) => el('label', null,
          el('input', { type: 'checkbox', checked: l.tops.includes(t.id), onchange: (e) => {
            l.tops = e.target.checked ? [...l.tops, t.id] : l.tops.filter((x) => x !== t.id);
            renderCart();
          } }), t.n + ' +' + rp(t.p).replace('Rp', '')))),
        el('div', { class: 'line-bot' },
          el('div', { class: 'qty' },
            el('button', { type: 'button', 'aria-label': 'Kurangi', onclick: () => { l.qty = Math.max(1, l.qty - 1); renderCart(); } }, '−'),
            el('span', { class: 'num' }, String(l.qty)),
            el('button', { type: 'button', 'aria-label': 'Tambah', onclick: () => { l.qty = Math.min(20, l.qty + 1); renderCart(); } }, '+')),
          el('button', { type: 'button', class: 'rm', onclick: () => { cart.splice(cart.indexOf(l), 1); renderCart(); } }, 'Hapus'))));
    });
    $('total').textContent = rp(total());
  }

  function waText() {
    let t = 'Halo ' + DATA.shop.name + ', saya mau pesan:\n';
    cart.forEach((l, i) => {
      const tn = l.tops.map((id) => DATA.toppings.find((x) => x.id === id).n);
      t += (i + 1) + '. ' + l.qty + 'x ' + byId(l.id).name + ' (' + l.size + ') - gula: ' + SUGAR[l.sugar] + ', es: ' + ICE[l.ice] + (tn.length ? ', topping: ' + tn.join(' + ') : '') + ' = ' + rp(lineUnit(l) * l.qty) + '\n';
    });
    return t + 'Total: ' + rp(total()) + '\nAtas nama: ' + ($('cust').value.trim() || '(isi nama)') + '\nPengambilan: ' + $('pick').value;
  }

  $('copy').addEventListener('click', () => {
    if (!cart.length) { $('copied').textContent = 'Tambahkan minuman dulu.'; return; }
    const txt = waText();
    const ok = () => { $('copied').textContent = 'Teks tersalin. Tempel di WhatsApp.'; };
    try { navigator.clipboard.writeText(txt).then(ok, () => { $('copied').textContent = txt; }); } catch { $('copied').textContent = txt; }
  });
  $('copywa').addEventListener('click', () => {
    try { navigator.clipboard.writeText($('wa').textContent).then(() => { $('copywa').textContent = 'Tersalin'; }, () => {}); } catch { /* abaikan */ }
  });

  /* ---------- kirim pesanan ---------- */
  $('send').addEventListener('click', async () => {
    const msg = (t) => { $('omsg').textContent = t || ''; };
    msg('');
    if (!cart.length) return msg('Tambahkan minuman dulu.');
    const name = $('cust').value.trim();
    if (!name) { msg('Isi nama pemesan.'); $('cust').focus(); return; }
    $('send').disabled = true;
    try {
      const r = await api('/api/orders', { method: 'POST', body: {
        name, pickup: $('pick').value, note: $('note').value.trim(),
        items: cart.map((l) => ({ id: l.id, size: l.size, qty: l.qty, sugar: l.sugar, ice: l.ice, tops: l.tops }))
      } });
      cart.length = 0;
      renderCart();
      store.set(r.code);
      startTrack(r.code);
      $('track').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      msg(e.message);
      if (e.status === 400) loadMenu(); // menu mungkin berubah (stok habis, harga diubah)
    } finally { $('send').disabled = false; }
  });

  /* ---------- lacak status ---------- */
  function stopTrack() { if (trackTimer) { clearInterval(trackTimer); trackTimer = null; } }

  function drawTrack(r) {
    const box = $('track');
    const idx = STEPS.findIndex((s) => s[0] === r.status);
    const cancelled = r.status === 'batal';
    let note;
    if (cancelled) note = 'Pesanan ini dibatalkan. Hubungi kedai jika ada pertanyaan.';
    else if (r.status === 'siap') note = r.pickup === 'Antar' ? 'Pesananmu siap dan segera diantar.' : 'Pesananmu sudah siap. Sebutkan kode ' + r.code + ' ke pelayan.';
    else if (r.status === 'selesai') note = 'Pesanan selesai. Terima kasih!';
    else note = r.ahead > 0 ? 'Ada ' + r.ahead + ' pesanan di depanmu.' : 'Pesananmu sedang di urutan terdepan.';
    $('track-main').replaceChildren(
      el('div', { class: 'track-head' },
        el('div', null, el('span', { class: 'eyebrow' }, 'Kode pesanan'), el('strong', { class: 'tcode' }, r.code)),
        el('strong', { class: 'num' }, rp(r.total))),
      cancelled ? el('p', { class: 'cancelled' }, 'Dibatalkan') : el('ol', { class: 'tsteps' }, STEPS.map((s, i) =>
        el('li', { class: i < idx ? 'done' : i === idx ? 'now' : '' }, s[1]))),
      el('p', { class: 'tnote' }, note),
      el('p', { class: 'note' }, r.items.join(', ')),
      (r.status === 'selesai' || cancelled) ? el('button', { type: 'button', class: 'btn small', onclick: () => { store.set(null); box.hidden = true; } }, 'Pesan lagi') : '');
    box.hidden = false;
    renderPay(r);
  }

  function startTrack(code) {
    stopTrack();
    const poll = async () => {
      try {
        const r = await api('/api/track?code=' + encodeURIComponent(code));
        drawTrack(r);
        if (r.status === 'selesai' || r.status === 'batal') stopTrack();
      } catch (e) {
        if (e.status === 404) { store.set(null); stopTrack(); $('track').hidden = true; }
      }
    };
    poll();
    trackTimer = setInterval(() => { if (!document.hidden) poll(); }, 5000);
  }

  /* ---------- blockchain: Phantom + bayar SOL + struk on-chain ---------- */
  // Pelanggan membayar lewat Phantom. Transaksi berisi transfer SOL ke dompet kedai dan memo
  // "ESTEH|kode|hash" (catatan struk yang tersimpan di blockchain). Server memverifikasi sendiri ke jaringan Solana.
  let CHAIN = { enabled: false };
  let wallet = null;
  let payBusy = false;
  let payKey = '';
  const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
  const shortAddr = (a) => a.slice(0, 4) + '…' + a.slice(-4);
  const provider = () => { const p = (window.phantom && window.phantom.solana) || window.solana; return p && p.isPhantom ? p : null; };
  const sigStore = {
    get(code) { try { return localStorage.getItem('esteh-sig-' + code); } catch { return null; } },
    set(code, v) { try { if (v) localStorage.setItem('esteh-sig-' + code, v); else localStorage.removeItem('esteh-sig-' + code); } catch { /* abaikan */ } }
  };

  function loadWeb3() {
    if (window.solanaWeb3) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = CHAIN.web3Src;
      s.crossOrigin = 'anonymous';
      if (CHAIN.web3Sri) s.integrity = CHAIN.web3Sri;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Pustaka Solana gagal dimuat. Periksa koneksi internet.'));
      document.head.append(s);
    });
  }

  function drawWallet() {
    $('wbtn').textContent = wallet ? 'Phantom: ' + shortAddr(wallet) : 'Hubungkan Phantom';
    $('wbtn').setAttribute('aria-pressed', wallet ? 'true' : 'false');
    $('wdis').hidden = !wallet;
  }

  async function connectWallet() {
    const p = provider();
    if (!p) throw new Error('Phantom tidak terdeteksi. Pasang ekstensi Phantom lalu muat ulang halaman.');
    const r = await p.connect();
    wallet = r.publicKey.toString();
    drawWallet();
    if (p.on && !p._esteh) {
      p._esteh = true;
      p.on('disconnect', () => { wallet = null; drawWallet(); });
      p.on('accountChanged', (pk) => { wallet = pk ? pk.toString() : null; drawWallet(); });
    }
  }

  async function initChain() {
    try { CHAIN = await api('/api/chain/config'); } catch { CHAIN = { enabled: false }; }
    if (!CHAIN.enabled) return;
    $('wallet-box').hidden = false;
    $('wbtn').addEventListener('click', async () => {
      $('wmsg').textContent = '';
      if (wallet) return;
      try { await connectWallet(); } catch (e) { $('wmsg').textContent = e.code === 4001 ? 'Koneksi dibatalkan di Phantom.' : e.message; }
    });
    $('wdis').addEventListener('click', () => {
      const p = provider();
      if (p && p.disconnect) { try { p.disconnect(); } catch { /* abaikan */ } }
      wallet = null;
      drawWallet();
    });
  }

  async function confirmPayment(code, signature, setMsg) {
    setMsg('Memverifikasi transaksi di blockchain...');
    try {
      const out = await api('/api/orders/' + encodeURIComponent(code) + '/pay', { method: 'POST', body: { signature } });
      if (out.pending) throw Object.assign(new Error(out.message), { pending: true });
      sigStore.set(code, null);
      return out;
    } catch (e) {
      if (e.status === 422 || e.status === 409) sigStore.set(code, null); // transaksi tidak sah: buang, boleh bayar ulang
      throw e;
    }
  }

  async function payWithPhantom(r, setMsg) {
    const p = provider();
    if (!p) throw new Error('Phantom tidak terdeteksi. Pasang ekstensi Phantom lalu muat ulang halaman.');
    if (!wallet) await connectWallet();
    setMsg('Menyiapkan tagihan...');
    const intent = await api('/api/orders/' + encodeURIComponent(r.code) + '/pay-intent', { method: 'POST', body: {} });
    const bh = await api('/api/chain/blockhash');
    if (!window.SolanaTx) throw new Error('Modul pembayaran gagal dimuat. Muat ulang halaman.');
    const raw = window.SolanaTx.buildPayment({ payer: wallet, merchant: intent.merchant, lamports: intent.lamports, memo: intent.memo, blockhash: bh.blockhash });
    setMsg('Setujui pembayaran di Phantom...');
    const res = await p.request({ method: 'signAndSendTransaction', params: { message: window.SolanaTx.b58encode(raw) } });
    const signature = typeof res === 'string' ? res : res.signature;
    sigStore.set(r.code, signature); // disimpan agar bisa dicek ulang jika konfirmasi tertunda
    return confirmPayment(r.code, signature, setMsg);
  }

  function renderPay(r) {
    const box = $('track-pay');
    const key = [r.code, r.status, r.payment ? r.payment.method : 'belum', CHAIN.enabled].join('|');
    if (payBusy || key === payKey) return;
    payKey = key;

    if (r.payment) {
      const sol = r.payment.method === 'solana';
      box.replaceChildren(el('div', { class: 'paybox ok' },
        el('strong', null, sol ? 'Lunas, dibayar on-chain (SOL)' : 'Lunas (tunai)'),
        sol ? el('p', { class: 'note' }, r.payment.sol + ' SOL di jaringan ' + r.payment.cluster + '. Memo struk tercatat permanen di blockchain.') : null,
        sol ? el('p', null, el('a', { href: r.payment.explorer, target: '_blank', rel: 'noopener' }, 'Lihat transaksi di Solana Explorer'), ' · ',
          el('a', { href: 'struk.html?kode=' + encodeURIComponent(r.code) }, 'Buka struk')) : el('p', null, el('a', { href: 'struk.html?kode=' + encodeURIComponent(r.code) }, 'Buka struk'))));
      return;
    }
    if (r.status === 'batal') { box.replaceChildren(); return; }
    if (!CHAIN.enabled) { box.replaceChildren(el('p', { class: 'note' }, 'Bayar tunai di kasir saat mengambil pesanan.')); return; }

    const msg = el('p', { class: 'note', role: 'status' });
    const setMsg = (t, bad) => { msg.textContent = t; msg.className = bad ? 'err' : 'note'; };
    const btn = el('button', { type: 'button', class: 'btn' }, sigStore.get(r.code) ? 'Cek pembayaran sebelumnya' : 'Bayar dengan Phantom');
    btn.addEventListener('click', async () => {
      payBusy = true;
      btn.disabled = true;
      try {
        const saved = sigStore.get(r.code);
        if (saved) await confirmPayment(r.code, saved, setMsg); else await payWithPhantom(r, setMsg);
        payBusy = false;
        payKey = '';
        startTrack(r.code);
      } catch (e) {
        payBusy = false;
        btn.disabled = false;
        const cancelled = e.code === 4001 || /reject|denied|cancel/i.test(e.message || '');
        setMsg(cancelled ? 'Pembayaran dibatalkan di Phantom.' : (e.message || 'Pembayaran gagal.'), !e.pending);
        if (sigStore.get(r.code)) btn.textContent = 'Cek pembayaran sebelumnya';
      }
    });
    box.replaceChildren(el('div', { class: 'paybox' },
      el('strong', null, 'Bayar dengan SOL'),
      el('p', { class: 'note' }, '≈ ' + (r.total / CHAIN.idrPerSol).toFixed(5) + ' SOL untuk ' + rp(r.total) + ' (kurs Rp' + Number(CHAIN.idrPerSol).toLocaleString('id-ID') + ' per SOL)'),
      CHAIN.cluster !== 'mainnet-beta' ? el('p', { class: 'badge soldout' }, 'Jaringan uji coba: ' + CHAIN.cluster + ' (bukan uang asli)') : null,
      btn, msg,
      el('p', { class: 'note' }, 'Atau bayar tunai di kasir. Pembayaran SOL diverifikasi server langsung ke blockchain sebelum pesananmu ditandai lunas.')));
  }

  /* ---------- asisten AI ---------- */
  const CHIPS = ['Aku nggak suka manis, enaknya apa?', 'Rekomendasi untuk 4 orang, budget Rp50.000', 'Apa bedanya Es Teh Susu dan Es Teh Tarik?'];
  const hist = [];
  let busy = false;

  function addMsg(role, text) {
    const d = el('div', { class: 'm ' + role }, text);
    $('msgs').append(d);
    $('msgs').scrollTop = $('msgs').scrollHeight;
    return d;
  }

  async function ask(q) {
    q = (q || '').trim();
    if (!q || busy) return;
    busy = true;
    $('chat-in').value = '';
    addMsg('u', q);
    const out = addMsg('a', 'Mengetik...');
    try {
      const r = await api('/api/chat', { method: 'POST', body: { provider: $('prov').value, messages: hist.slice(-8).concat([{ role: 'user', content: q }]) } });
      out.textContent = r.reply;
      hist.push({ role: 'user', content: q }, { role: 'assistant', content: r.reply });
    } catch (e) {
      out.textContent = e.message;
    }
    busy = false;
    $('msgs').scrollTop = $('msgs').scrollHeight;
  }

  async function initChat() {
    try {
      const d = await api('/api/providers');
      if (!d.providers.length) return;
      [{ id: 'auto', label: 'Otomatis' }].concat(d.providers).forEach((p) => $('prov').append(el('option', { value: p.id }, p.label)));
      $('asisten').hidden = false;
      $('nav-ai').hidden = false;
      addMsg('a', 'Halo! Aku asisten ' + DATA.shop.name + '. Mau dibantu pilih rasa atau hitung budget?');
      CHIPS.forEach((c) => $('sugg').append(el('button', { type: 'button', onclick: () => ask(c) }, c)));
      $('chat-form').addEventListener('submit', (e) => { e.preventDefault(); ask($('chat-in').value); });
    } catch { /* tanpa AI */ }
  }

  /* ---------- mulai ---------- */
  async function loadMenu() {
    DATA = await api('/api/menu');
    $('menu-load').hidden = true;
    $('shop-name').textContent = DATA.shop.name;
    $('foot-name').textContent = DATA.shop.name;
    $('wa').textContent = DATA.shop.wa;
    document.title = DATA.shop.name;
    // buang item keranjang yang menunya sudah dihapus
    for (let i = cart.length - 1; i >= 0; i--) if (!byId(cart[i].id)) cart.splice(i, 1);
    renderMenu();
    renderCart();
  }

  (async function start() {
    try {
      await loadMenu();
    } catch (e) {
      $('menu-load').textContent = 'Menu belum bisa dimuat. ' + e.message;
      return;
    }
    await initChain();
    initChat();
    const saved = store.get();
    if (saved) startTrack(saved);
  })();
})();
