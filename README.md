# Es Teh Pojok

Situs UMKM es teh dengan **tiga peran**, pelacak status pesanan, dan asisten AI (Groq, OpenAI, atau LLM kustom). Pembayaran SOL lewat Phantom dan struk yang tercatat di blockchain Solana. Tanpa dependensi npm: cukup Node.js 18 atau lebih baru.

## Peran

| Peran | Masuk? | Bisa apa |
|---|---|---|
| **Pelanggan** | Tidak perlu | Melihat menu, menyusun keranjang, mengirim pesanan, memantau status dengan kode pesanan, bertanya ke asisten AI |
| **Pelayan** | Ya (`/staff.html`) | Melihat antrean (Baru, Diproses, Siap), mengubah status pesanan, membatalkan, menandai menu habis/tersedia, bunyi notifikasi pesanan baru, ganti password sendiri |
| **Admin** | Ya (`/staff.html`) | Semua hak pelayan, ditambah: tambah/ubah/hapus menu dan harga, buat dan nonaktifkan akun pelayan/admin, reset password, laporan penjualan (7/30/90 hari), unduh CSV, ubah nama kedai dan nomor WhatsApp |

## Alur pesanan

1. Pelanggan memilih menu, mengatur gula/es/topping, mengisi nama, menekan **Kirim pesanan**, lalu mendapat kode (misal `001-ENP`).
2. Pesanan muncul di kolom **Baru** pada panel pelayan. Pelayan menekan **Proses**, lalu **Siap**, lalu **Selesai**.
3. Halaman pelanggan memperbarui statusnya otomatis setiap 5 detik, termasuk jumlah pesanan di depannya.
4. Hanya pesanan berstatus **Selesai** yang dihitung sebagai pendapatan di laporan.

Harga selalu dihitung ulang oleh server dari daftar menu. Harga yang dikirim browser diabaikan.

## Menjalankan

```bash
cp .env.example .env        # opsional, isi sesuai kebutuhan
node server.js
```

Buka http://127.0.0.1:3000 (pelanggan) dan http://127.0.0.1:3000/staff.html (staf).

Saat pertama kali jalan, server membuat akun admin dan **menampilkan password acaknya sekali di terminal**. Catat, masuk, lalu ganti di menu Akun. Anda juga bisa menentukan sendiri lewat `ADMIN_USERNAME` dan `ADMIN_PASSWORD` di `.env`, lalu menghapus baris password itu setelah berhasil masuk.

Buat akun pelayan: masuk sebagai admin, buka tab **Pengguna**.

## Data

Semua data (menu, pesanan, akun) tersimpan di `data/db.json`. Cukup untuk satu kedai. Cadangkan file itu secara berkala. Menghapus file tersebut mengembalikan menu bawaan dan membuat akun admin baru.

## Asisten AI (opsional)

Isi minimal satu penyedia di `.env`. Tanpa key, bagian asisten tidak tampil di halaman pelanggan.

| Penyedia | Yang diisi |
|---|---|
| Groq | `GROQ_API_KEY`, opsional `GROQ_MODEL` |
| OpenAI | `OPENAI_API_KEY`, opsional `OPENAI_MODEL` |
| LLM kustom | `LLM_BASE_URL`, `LLM_MODEL`, opsional `LLM_API_KEY` (Ollama, LM Studio, OpenRouter, vLLM) |

Asisten selalu membaca menu dan harga terbaru dari data kedai, termasuk menu yang sedang habis. Pilihan **Otomatis** mencoba penyedia sesuai `PROVIDER_ORDER` dan pindah ke berikutnya jika satu gagal. Jika gagal, chat menampilkan penyebabnya (key ditolak, model salah, kuota habis). Isi `SHOW_AI_ERRORS=0` di produksi untuk menyembunyikannya.

Nama model bisa berubah. Jika penyedia menolak, cek daftar model terbaru di dashboard mereka.

## Keamanan

- Password di-hash dengan scrypt. Login dibatasi 5 kali gagal per IP, lalu dikunci 10 menit.
- Sesi memakai cookie `HttpOnly` dan `SameSite=Strict`. Isi `COOKIE_SECURE=1` jika memakai HTTPS (sangat disarankan).
- Semua permintaan yang mengubah data wajib membawa header `X-Requested-With` (perlindungan CSRF).
- Menonaktifkan akun atau mengganti password langsung memutus sesi akun itu. Admin tidak bisa menonaktifkan dirinya sendiri, dan selalu ada minimal satu admin aktif.
- Pemesanan dibatasi (`ORDER_RATE_PER_MIN`), maksimal 20 baris dan 50 gelas per pesanan.
- Header keamanan (CSP, nonsniff, frame deny) dikirim di semua halaman. Seluruh teks dari pengguna ditampilkan sebagai teks, bukan HTML.
- CSV menetralkan sel berawalan `=`, `+`, `-`, `@` agar aman dibuka di Excel.
- API key AI hanya ada di server. Browser tidak pernah menerimanya.

## Pasang di server

Jalankan di belakang Nginx atau Caddy dengan HTTPS, lalu isi `TRUST_PROXY=1` dan `COOKIE_SECURE=1`. Agar tetap hidup, jalankan dengan pm2 (`pm2 start server.js --name esteh`) atau systemd.

## Ganti isi usaha

- Menu, harga, nama kedai, nomor WhatsApp: lewat panel admin.
- Alamat dan jam buka: edit `public/index.html` (bagian Lokasi & jam buka) dan `system.txt` agar AI menjawab sama.

## Tes

```bash
node --test test/smoke.test.js
```

Menguji peran dan akses, urutan status, perhitungan harga di server, stok habis, laporan, CSV, penguncian akun, dan ganti password.

## Struktur

```
server.js        server HTTP dan semua rute API
lib/db.js        penyimpanan JSON (atomik)
lib/auth.js      hash password dan sesi
lib/ai.js        Groq / OpenAI / LLM kustom
system.txt       aturan jawaban asisten AI
public/          index.html (pelanggan), staff.html (pelayan & admin), JS dan CSS
test/            tes otomatis
data/            db.json dibuat otomatis
```

Alamat, jam buka, dan nomor WhatsApp bawaan hanyalah contoh. Ganti sebelum dipakai.


## Blockchain (Solana + Phantom)

**Fungsi 1, bayar on-chain.** Pelanggan menghubungkan dompet Phantom, menekan *Bayar dengan Phantom*, lalu menyetujui satu transaksi yang berisi (a) transfer SOL ke dompet kedai dan (b) instruksi Memo `ESTEH|<kode>|<hash>`.

**Fungsi 2, struk on-chain.** Memo itu menyimpan sidik jari (SHA-256) dari isi pesanan, jadi struk tidak bisa diubah diam-diam. Halaman `/struk.html?kode=...` menampilkan struk publik dan tombol *Verifikasi ke blockchain sekarang*.

**Server tidak percaya browser.** Setelah transaksi dikirim, server mengambil transaksi dari RPC Solana dan memeriksa: tidak error, memo cocok dengan pesanan, tujuan transfer = dompet kedai, jumlah >= tagihan, saldo dompet kedai benar-benar naik, waktu transaksi tidak sebelum pesanan dibuat, dan tanda tangan belum pernah dipakai pesanan lain. Baru setelah itu pesanan berstatus Lunas.

### Mengaktifkan
1. Pasang Phantom, buat dompet, salin alamat publiknya.
2. Isi `.env`: `MERCHANT_WALLET=<alamat>`, `SOLANA_CLUSTER=devnet`, `IDR_PER_SOL=<kurs>`.
3. Jalankan ulang `node server.js`. Log awal menampilkan status Solana.
4. Untuk uji coba, ganti Phantom ke jaringan **Devnet** (Settings, Developer Settings, Testnet Mode) dan minta SOL gratis di https://faucet.solana.com.

Transaksi disusun oleh `public/solana-tx.js` (tanpa pustaka luar, tanpa CDN, tanpa `Buffer`), lalu diserahkan ke Phantom untuk ditandatangani dan dikirim.

### Pelayan dan admin
Pesanan menampilkan lencana *Lunas · SOL on-chain* atau *Belum bayar*. Pelayan bisa menekan *Terima tunai* untuk pembayaran tunai. Laporan admin menambah jumlah bayar on-chain, tunai, dan yang belum tercatat; CSV memuat kolom pembayaran dan tx_solana.

### Batasan jujur
- Server sudah diuji dengan RPC Solana tiruan (20 tes otomatis). Tombol bayar di browser sudah diuji dengan Phantom tiruan (tanpa `Buffer`). **Belum diuji dengan Phantom, web3.js, dan jaringan Solana sungguhan.** Coba dulu di devnet.
- Kurs rupiah ke SOL tetap (`IDR_PER_SOL`), tidak otomatis. Tidak ada fitur refund otomatis; pembatalan pesanan lunas harus dikembalikan manual.
- Jangan pakai mainnet sebelum Anda yakin dengan dompet, kurs, dan aturan kedai.
