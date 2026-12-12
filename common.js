'use strict';
// Pembantu bersama untuk halaman pelanggan dan panel staf.
const $ = (id) => document.getElementById(id);
const rp = (n) => 'Rp' + Number(n).toLocaleString('id-ID');

// Membuat elemen DOM. Teks selalu disisipkan sebagai teks (aman dari XSS).
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    e.append(c);
  }
  return e;
}

async function api(url, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin' };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  let res;
  try { res = await fetch(url, init); } catch { throw Object.assign(new Error('Tidak bisa terhubung ke server.'), { status: 0 }); }
  let data = null;
  try { data = await res.json(); } catch { /* bukan JSON */ }
  if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Terjadi kesalahan.'), { status: res.status });
  return data;
}
