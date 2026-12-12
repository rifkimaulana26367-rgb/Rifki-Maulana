'use strict';
// Panel staf. Pelayan: Pesanan, Menu & stok, Akun. Admin: ditambah Laporan dan Pengguna + ubah menu.
(function () {
  const ROLE = { pelayan: 'Pelayan', admin: 'Admin' };
  const panel = $('panel');
  let me = null;
  let tab = 'orders';
  let timer = null;
  let sound = false;
  let editing = null; // id menu yang sedang diubah (admin)
  let days = 7;

  const stopPoll = () => { if (timer) { clearInterval(timer); timer = null; } };

  function beep() {
    try {
      const C = window.AudioContext || window.webkitAudioContext;
      const ctx = new C();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = 880; g.gain.value = 0.1;
      o.start(); o.stop(ctx.currentTime + 0.25);
    } catch { /* tanpa suara */ }
  }

  function ago(ts) {
    const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
    return m < 1 ? 'baru saja' : m < 60 ? m + ' mnt lalu' : Math.floor(m / 60) + ' jam lalu';
  }
  const hhmm = (ts) => new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  function fail(e, into) {
    if (e.status === 401) { me = null; draw(); return; }
    (into || panel).replaceChildren(el('p', { class: 'err' }, e.message));
  }

  /* ---------- kerangka ---------- */
  async function boot() {
    try { me = (await api('/api/me')).user; } catch { me = null; }
    draw();
  }

  function tabsFor() {
    const t = [['orders', 'Pesanan'], ['menu', 'Menu & stok']];
    if (me.role === 'admin') t.push(['report', 'Laporan'], ['users', 'Pengguna']);
    t.push(['account', 'Akun']);
    return t;
  }

  function draw() {
    stopPoll();
    $('login-view').hidden = !!me;
    $('app-view').hidden = !me;
    $('who-wrap').hidden = !me;
    if (!me) return;
    $('who').textContent = me.name + ' · ' + ROLE[me.role];
    if (!tabsFor().some((t) => t[0] === tab)) tab = 'orders';
    show(tab);
  }

  function show(t) {
    stopPoll();
    tab = t;
    $('tabs').replaceChildren(...tabsFor().map(([id, label]) =>
      el('button', { type: 'button', class: 'tab' + (id === t ? ' on' : ''), 'aria-current': id === t ? 'page' : null, onclick: () => show(id) }, label)));
    panel.replaceChildren(el('p', { class: 'note' }, 'Memuat...'));
    ({ orders: renderOrders, menu: renderMenu, report: renderReport, users: renderUsers, account: renderAccount })[t]();
  }

  /* ---------- login / keluar ---------- */
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-msg').textContent = '';
    try {
      me = (await api('/api/login', { method: 'POST', body: { username: $('u').value, password: $('p').value } })).user;
      $('p').value = '';
      draw();
    } catch (err) { $('login-msg').textContent = err.message; }
  });
  $('logout').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST', body: {} }); } catch { /* abaikan */ }
    me = null;
    draw();
  });

  /* ---------- pesanan ---------- */
  function payBadge(o) {
    const p = o.payment;
    if (!p) return el('span', { class: 'pill s-belum' }, 'Belum bayar');
    if (p.method === 'solana') return el('a', { class: 'pill s-lunas', href: p.explorer, target: '_blank', rel: 'noopener', title: 'Lihat transaksi di Solana Explorer' }, 'Lunas · SOL on-chain');
    return el('span', { class: 'pill s-lunas' }, 'Lunas · tunai');
  }

  async function payCash(o, reload) {
    try { await api(`/api/staff/orders/${encodeURIComponent(o.id)}/pay-cash`, { method: 'POST', body: {} }); } catch (e) { if (e.status === 401) return fail(e); }
    reload();
  }

  function orderCard(o, reload) {
    const next = { baru: ['diproses', 'Proses'], diproses: ['siap', 'Siap'], siap: ['selesai', 'Selesai'] }[o.status];
    const setStatus = async (status) => {
      try { await api(`/api/staff/orders/${encodeURIComponent(o.id)}/status`, { method: 'POST', body: { status } }); reload(); } catch (e) { fail(e); }
    };
    const cancel = el('button', { type: 'button', class: 'rm' }, 'Batalkan');
    let armed = false;
    cancel.addEventListener('click', () => {
      if (!armed) {
        armed = true; cancel.textContent = o.payment ? 'Yakin batal? (sudah lunas, refund manual)' : 'Yakin batal?'; cancel.classList.add('warn');
        setTimeout(() => { armed = false; cancel.textContent = 'Batalkan'; cancel.classList.remove('warn'); }, 3000);
        return;
      }
      setStatus('batal');
    });
    return el('article', { class: 'ocard s-' + o.status },
      el('div', { class: 'ohead' }, el('strong', { class: 'code' }, o.code), el('span', { class: 'age' }, ago(o.createdAt))),
      el('div', { class: 'oname' }, o.name + ' · ' + o.pickup),
      el('div', { class: 'payrow' }, payBadge(o), o.payment || o.status === 'batal' ? null : el('button', { type: 'button', class: 'rm', onclick: () => payCash(o, reload) }, 'Terima tunai')),
      o.note ? el('div', { class: 'onote' }, 'Catatan: ' + o.note) : null,
      el('ul', { class: 'olines' }, o.items.map((i) => el('li', null,
        `${i.qty}x ${i.name} (${i.size})`,
        el('span', { class: 'ometa' }, ` gula ${i.sugar.toLowerCase()}, es ${i.ice.toLowerCase()}` + (i.tops.length ? ', ' + i.tops.join(' + ') : ''))))),
      el('div', { class: 'ofoot' }, el('strong', { class: 'num' }, rp(o.total)),
        el('div', { class: 'oact' }, cancel, next ? el('button', { type: 'button', class: 'btn small', onclick: () => setStatus(next[0]) }, next[1]) : null)));
  }

  async function renderOrders() {
    let known = null;
    const board = el('div', { class: 'board' });
    const hist = el('div', { class: 'hist' });
    panel.replaceChildren(
      el('div', { class: 'bar' }, el('h2', null, 'Antrean pesanan'),
        el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: sound, onchange: (e) => { sound = e.target.checked; if (sound) beep(); } }), 'Bunyi saat ada pesanan baru')),
      board, el('h3', { class: 'sub' }, 'Selesai & batal hari ini'), hist);

    async function refresh() {
      if (document.hidden && known) return;
      try {
        const [a, t] = await Promise.all([api('/api/staff/orders'), api('/api/staff/orders?scope=today')]);
        const cols = [['baru', 'Baru'], ['diproses', 'Diproses'], ['siap', 'Siap diambil']];
        board.replaceChildren(...cols.map(([s, label]) => {
          const list = a.orders.filter((o) => o.status === s);
          return el('div', { class: 'col' }, el('h3', null, label, el('span', { class: 'count' }, String(list.length))),
            list.length ? list.map((o) => orderCard(o, refresh)) : el('p', { class: 'empty' }, 'Kosong'));
        }));
        hist.replaceChildren(t.orders.length
          ? el('ul', { class: 'hlist' }, t.orders.map((o) => el('li', null,
              el('span', { class: 'pill s-' + o.status }, o.status), ` ${o.code} · ${o.name} · `, el('span', { class: 'num' }, rp(o.total)), ` · ${hhmm(o.updatedAt)}`)))
          : el('p', { class: 'note' }, 'Belum ada.'));
        const ids = new Set(a.orders.map((o) => o.id));
        if (known && sound && a.orders.some((o) => !known.has(o.id))) beep();
        known = ids;
      } catch (e) { fail(e, board); }
    }
    await refresh();
    timer = setInterval(refresh, 5000);
  }

  /* ---------- menu & stok ---------- */
  function menuForm(m) {
    const isNew = !m;
    const v = m || { name: '', desc: '', p: { M: 5000, L: 7000 }, color: '#c2570c', best: false };
    const f = {
      name: el('input', { type: 'text', value: v.name, maxlength: 60, required: true, 'aria-label': 'Nama menu', placeholder: 'Nama menu' }),
      desc: el('input', { type: 'text', value: v.desc, maxlength: 140, 'aria-label': 'Deskripsi', placeholder: 'Deskripsi singkat' }),
      M: el('input', { type: 'number', value: v.p.M, min: 500, max: 200000, step: 500, 'aria-label': 'Harga M' }),
      L: el('input', { type: 'number', value: v.p.L, min: 500, max: 200000, step: 500, 'aria-label': 'Harga L' }),
      color: el('input', { type: 'color', value: v.color, 'aria-label': 'Warna' }),
      best: el('input', { type: 'checkbox', checked: v.best })
    };
    const msg = el('p', { class: 'err', role: 'alert' });
    const form = el('form', { class: 'mform' },
      el('div', { class: 'fgrid' }, f.name, f.desc,
        el('label', null, 'Harga M', f.M), el('label', null, 'Harga L', f.L),
        el('label', null, 'Warna', f.color), el('label', { class: 'chk' }, f.best, 'Tandai paling laris')),
      msg,
      el('div', { class: 'oact' },
        isNew ? null : el('button', { type: 'button', class: 'rm', onclick: () => { editing = null; renderMenu(); } }, 'Batal'),
        el('button', { type: 'submit', class: 'btn small' }, isNew ? 'Tambah menu' : 'Simpan')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { name: f.name.value, desc: f.desc.value, p: { M: Number(f.M.value), L: Number(f.L.value) }, color: f.color.value, best: f.best.checked };
      try {
        await api(isNew ? '/api/admin/menu' : '/api/admin/menu/' + encodeURIComponent(m.id), { method: isNew ? 'POST' : 'PUT', body });
        editing = null;
        renderMenu();
      } catch (err) { msg.textContent = err.message; }
    });
    return el('div', { class: isNew ? 'card newmenu' : 'mrow editing' }, isNew ? el('h3', null, 'Tambah menu baru') : null, form);
  }

  async function renderMenu() {
    let data;
    try { data = await api('/api/menu'); } catch (e) { return fail(e); }
    const admin = me.role === 'admin';
    const rows = data.menu.map((m) => {
      if (admin && editing === m.id) return menuForm(m);
      const toggle = el('input', { type: 'checkbox', checked: m.available, 'aria-label': 'Tersedia: ' + m.name, onchange: async (e) => {
        try { await api(`/api/staff/menu/${encodeURIComponent(m.id)}/available`, { method: 'POST', body: { available: e.target.checked } }); renderMenu(); } catch (err) { fail(err); }
      } });
      let delBtn = null;
      if (admin) {
        delBtn = el('button', { type: 'button', class: 'rm' }, 'Hapus');
        let armed = false;
        delBtn.addEventListener('click', async () => {
          if (!armed) { armed = true; delBtn.textContent = 'Yakin hapus?'; delBtn.classList.add('warn'); setTimeout(() => { armed = false; delBtn.textContent = 'Hapus'; delBtn.classList.remove('warn'); }, 3000); return; }
          try { await api('/api/admin/menu/' + encodeURIComponent(m.id), { method: 'DELETE' }); renderMenu(); } catch (err) { fail(err); }
        });
      }
      return el('div', { class: 'mrow' + (m.available ? '' : ' off') },
        el('div', { class: 'minfo' }, el('strong', null, m.name), el('span', { class: 'note num' }, `M ${rp(m.p.M)} · L ${rp(m.p.L)}`)),
        el('div', { class: 'oact' },
          admin ? el('button', { type: 'button', class: 'rm', onclick: () => { editing = m.id; renderMenu(); } }, 'Ubah') : null, delBtn,
          el('label', { class: 'chk' }, toggle, 'Tersedia')));
    });
    panel.replaceChildren(
      el('div', { class: 'bar' }, el('h2', null, 'Menu & stok')),
      el('p', { class: 'note' }, admin ? 'Hilangkan centang Tersedia jika stok habis. Admin juga bisa mengubah harga, menambah, dan menghapus menu.' : 'Hilangkan centang Tersedia jika stok habis, supaya pelanggan tidak bisa memesannya.'),
      el('div', { class: 'mlist' }, rows),
      admin ? menuForm(null) : '');
  }

  /* ---------- laporan (admin) ---------- */
  async function renderReport() {
    let r;
    try { r = await api('/api/admin/report?days=' + days); } catch (e) { return fail(e); }
    const max = Math.max(1, ...r.byDay.map((d) => d.revenue));
    const bars = r.byDay.map((d) => {
      const col = el('div', { class: 'barcol', title: `${d.day}: ${rp(d.revenue)} (${d.orders} pesanan)` });
      const fill = el('div', { class: 'barfill' });
      fill.style.height = Math.max(d.revenue ? 4 : 0, Math.round((d.revenue / max) * 100)) + '%';
      col.append(fill, el('span', { class: 'barlbl' }, d.day.slice(8) + '/' + d.day.slice(5, 7)));
      return col;
    });
    const tile = (label, value) => el('div', { class: 'tile' }, el('span', { class: 'eyebrow' }, label), el('strong', { class: 'num' }, value));
    const shopName = el('input', { type: 'text', id: 'sn', value: '', maxlength: 40 });
    const shopWa = el('input', { type: 'text', id: 'sw', value: '', maxlength: 30 });
    const shopMsg = el('p', { class: 'note', role: 'status' });
    const shopForm = el('form', { class: 'card stack' }, el('h3', null, 'Info kedai'),
      el('label', { class: 'f', for: 'sn' }, 'Nama kedai', shopName), el('label', { class: 'f', for: 'sw' }, 'Nomor WhatsApp', shopWa), shopMsg,
      el('button', { type: 'submit', class: 'btn small' }, 'Simpan info kedai'));
    api('/api/menu').then((d) => { shopName.value = d.shop.name; shopWa.value = d.shop.wa; }).catch(() => {});
    shopForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('/api/admin/shop', { method: 'PUT', body: { name: shopName.value, wa: shopWa.value } }); shopMsg.textContent = 'Tersimpan.'; } catch (err) { shopMsg.textContent = err.message; }
    });
    panel.replaceChildren(
      el('div', { class: 'bar' }, el('h2', null, 'Laporan penjualan'),
        el('div', { class: 'oact' },
          el('select', { 'aria-label': 'Rentang', onchange: (e) => { days = Number(e.target.value); renderReport(); } },
            [[7, '7 hari'], [30, '30 hari'], [90, '90 hari']].map(([v, l]) => el('option', { value: v, selected: v === days }, l))),
          el('a', { class: 'btn small alt', href: '/api/admin/export.csv?days=' + days }, 'Unduh CSV'))),
      el('div', { class: 'tiles' }, tile('Pendapatan', rp(r.revenue)), tile('Pesanan selesai', String(r.done)), tile('Rata-rata per pesanan', rp(r.average)), tile('Dibatalkan', String(r.cancelled)),
        tile('Dibayar on-chain', r.paidSolana + ' (' + (r.paidLamports / 1e9).toFixed(4) + ' SOL)'), tile('Dibayar tunai', String(r.paidCash)), tile('Selesai, belum tercatat bayar', String(r.unpaidDone))),
      el('div', { class: 'card' }, el('h3', null, 'Blockchain'), r.chain.enabled
        ? el('p', { class: 'note mono' }, `Aktif di ${r.chain.cluster}. Dompet kedai: ${r.chain.merchant}. Kurs: Rp${Number(r.chain.idrPerSol).toLocaleString('id-ID')} per SOL.`)
        : el('p', { class: 'note' }, 'Belum aktif. Isi MERCHANT_WALLET di file .env lalu jalankan ulang server.')),
      el('h3', { class: 'sub' }, 'Pendapatan per hari'),
      el('div', { class: 'bars', role: 'img', 'aria-label': 'Grafik pendapatan per hari' }, bars),
      el('h3', { class: 'sub' }, 'Menu terlaris'),
      r.byItem.length
        ? el('div', { class: 'tblwrap' }, el('table', { class: 'tbl' }, el('thead', null, el('tr', null, el('th', null, 'Menu'), el('th', { class: 'r' }, 'Terjual'), el('th', { class: 'r' }, 'Pendapatan'))),
            el('tbody', null, r.byItem.map((i) => el('tr', null, el('td', null, i.name), el('td', { class: 'r num' }, String(i.qty)), el('td', { class: 'r num' }, rp(i.revenue)))))))
        : el('p', { class: 'note' }, 'Belum ada pesanan selesai pada rentang ini.'),
      shopForm);
  }

  /* ---------- pengguna (admin) ---------- */
  async function renderUsers() {
    let users;
    try { users = (await api('/api/admin/users')).users; } catch (e) { return fail(e); }
    const rows = users.map((u) => {
      const self = u.id === me.id;
      const msg = el('span', { class: 'note', role: 'status' });
      const update = async (body) => {
        try { await api('/api/admin/users/' + encodeURIComponent(u.id), { method: 'PUT', body }); renderUsers(); } catch (e) { msg.textContent = e.message; }
      };
      const pw = el('input', { type: 'password', placeholder: 'Password baru', autocomplete: 'new-password', 'aria-label': 'Password baru untuk ' + u.username });
      return el('div', { class: 'urow' + (u.active ? '' : ' off') },
        el('div', { class: 'minfo' }, el('strong', null, u.name), el('span', { class: 'note' }, '@' + u.username + (self ? ' (kamu)' : ''))),
        el('div', { class: 'oact wrapit' },
          el('select', { disabled: self, 'aria-label': 'Peran ' + u.username, onchange: (e) => update({ role: e.target.value }) },
            ['pelayan', 'admin'].map((r) => el('option', { value: r, selected: r === u.role }, ROLE[r]))),
          el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: u.active, disabled: self, onchange: (e) => update({ active: e.target.checked }) }), 'Aktif'),
          pw, el('button', { type: 'button', class: 'btn small alt', onclick: () => { if (pw.value) update({ password: pw.value }); else msg.textContent = 'Isi password baru dulu.'; } }, 'Ganti password'), msg));
    });
    const f = { username: el('input', { type: 'text', id: 'nu', autocapitalize: 'none', required: true }), name: el('input', { type: 'text', id: 'nn', maxlength: 40, required: true }),
      role: el('select', { id: 'nr' }, el('option', { value: 'pelayan' }, 'Pelayan'), el('option', { value: 'admin' }, 'Admin')), password: el('input', { type: 'password', id: 'np', autocomplete: 'new-password', required: true }) };
    const msg = el('p', { class: 'err', role: 'alert' });
    const form = el('form', { class: 'card stack' }, el('h3', null, 'Tambah akun'),
      el('div', { class: 'fgrid' },
        el('label', { class: 'f', for: 'nu' }, 'Username', f.username), el('label', { class: 'f', for: 'nn' }, 'Nama', f.name),
        el('label', { class: 'f', for: 'nr' }, 'Peran', f.role), el('label', { class: 'f', for: 'np' }, 'Password (min. 8 karakter)', f.password)),
      msg, el('button', { type: 'submit', class: 'btn small' }, 'Buat akun'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('/api/admin/users', { method: 'POST', body: { username: f.username.value, name: f.name.value, role: f.role.value, password: f.password.value } }); renderUsers(); } catch (err) { msg.textContent = err.message; }
    });
    panel.replaceChildren(el('div', { class: 'bar' }, el('h2', null, 'Pengguna')),
      el('p', { class: 'note' }, 'Pelayan memproses pesanan dan menandai stok. Admin juga mengatur menu, akun, dan laporan. Menonaktifkan akun langsung mengeluarkan orangnya.'),
      el('div', { class: 'mlist' }, rows), form);
  }

  /* ---------- akun ---------- */
  function renderAccount() {
    const o = el('input', { type: 'password', id: 'op', autocomplete: 'current-password', required: true });
    const n = el('input', { type: 'password', id: 'npw', autocomplete: 'new-password', required: true });
    const msg = el('p', { class: 'note', role: 'status' });
    const form = el('form', { class: 'card stack narrow1' }, el('h3', null, 'Ganti password'),
      el('label', { class: 'f', for: 'op' }, 'Password lama', o), el('label', { class: 'f', for: 'npw' }, 'Password baru (min. 8 karakter)', n), msg,
      el('button', { type: 'submit', class: 'btn small' }, 'Simpan password'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('/api/me/password', { method: 'POST', body: { old: o.value, new: n.value } }); msg.textContent = 'Password diganti.'; o.value = ''; n.value = ''; } catch (err) { msg.textContent = err.message; }
    });
    panel.replaceChildren(el('div', { class: 'bar' }, el('h2', null, 'Akun saya')),
      el('p', { class: 'note' }, `Masuk sebagai ${me.name} (@${me.username}), peran ${ROLE[me.role]}.`), form);
  }

  boot();
})();
