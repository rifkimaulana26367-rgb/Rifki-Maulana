'use strict';
// Penyimpanan sederhana di satu file JSON (data/db.json). Cukup untuk satu kedai.
// Penulisan atomik: tulis ke file sementara lalu rename, supaya data tidak rusak jika listrik mati.
const fs = require('node:fs');
const path = require('node:path');

const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');

const seed = () => ({
  shop: { name: 'Es Teh Pojok', wa: '0812-0000-0000' },
  menu: [
    { id: 'manis', name: 'Es Teh Manis', desc: 'Teh seduh klasik dengan gula tebu, segar dan pas.', p: { M: 5000, L: 7000 }, color: '#c2570c', best: true, available: true },
    { id: 'tawar', name: 'Es Teh Tawar', desc: 'Teh murni tanpa gula, ringan dan menyegarkan.', p: { M: 4000, L: 6000 }, color: '#9a4a0f', best: false, available: true },
    { id: 'lemon', name: 'Es Teh Lemon', desc: 'Teh dengan perasan lemon segar, asam manis.', p: { M: 8000, L: 10000 }, color: '#d9a800', best: false, available: true },
    { id: 'susu', name: 'Es Teh Susu', desc: 'Teh pekat berpadu susu, lembut dan gurih.', p: { M: 9000, L: 12000 }, color: '#b9835a', best: false, available: true },
    { id: 'leci', name: 'Es Teh Leci', desc: 'Teh dengan sirup dan potongan buah leci.', p: { M: 10000, L: 13000 }, color: '#d97a8c', best: false, available: true },
    { id: 'tarik', name: 'Es Teh Tarik', desc: 'Teh susu ditarik hingga berbusa, aroma kuat.', p: { M: 10000, L: 13000 }, color: '#8c5a34', best: false, available: true }
  ],
  toppings: [
    { id: 'boba', n: 'Boba', p: 3000 },
    { id: 'jelly', n: 'Jelly', p: 2000 },
    { id: 'nata', n: 'Nata de coco', p: 2000 }
  ],
  users: [],
  orders: [],
  seq: 0
});

let db = null;

function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, FILE);
}

function load() {
  fs.mkdirSync(DIR, { recursive: true });
  try {
    db = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') fs.copyFileSync(FILE, FILE + '.rusak-' + Date.now()); // simpan salinan file yang rusak
    db = seed();
    save();
  }
  return db;
}

module.exports = { load, save };
