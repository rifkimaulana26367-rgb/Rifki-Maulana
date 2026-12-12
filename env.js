'use strict';
// Membaca .env (jika ada) ke process.env. Variabel yang sudah diset di lingkungan tidak ditimpa.
const fs = require('node:fs');
const path = require('node:path');

try {
  const txt = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
  for (const line of txt.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* tidak ada .env */ }
