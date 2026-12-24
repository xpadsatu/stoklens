# MedikaOpt — Stok Lensa Optik Multi-Cabang (Web / PWA)

Aplikasi Web & Progressive Web App (PWA) manajemen stok lensa optik multi-cabang yang dirancang khusus untuk **tablet 11 inci landscape** dengan gaya **glassmorphism**, palet **teal & lime**, toggle **mode terang/gelap**, sinkronisasi real-time **Firebase Cloud Firestore (`medika-opt`)**, dan dukungan penuh **offline-first**.

## Fitur Utama

### 1. Wizard Cek Stok 3 Langkah Cepat
- **Langkah 1 — Input Resep Kacamata:** Pilih cabang aktif, pilih cabang pembanding, isi ukuran OD & OS (`SPH`, `CYL`, `AXIS`, `ADD`) dengan tombol stepper ramah sentuh tablet, tombol salin `OD → OS`, serta validasi kelipatan 0.25 D & AXIS otomatis.
- **Langkah 2 — Pilih Jenis Lensa:** Kartu besar **Single Vision (SV)**, **Kryptok (KYP)**, dan **Progresif (PROG)**. Jika nilai `ADD` terisi (> 0), sistem otomatis menyorot rekomendasi **KYP** & **PROG**.
- **Langkah 3 — Fitur Lensa & Ketersediaan Stok:** Filter cepat **Anti UV**, **Radiasi (Blueray)**, dan **Photochromic**. Menampilkan kartu stok real-time per cabang, badge status (**Aman / Menipis / Habis**), tombol **Potong Stok** (konfirmasi OD / OS / Keduanya), dan tombol **Ajukan Mutasi** antar-cabang.

### 2. Menu Pendukung via Sidebar
- **Tambah Stok Masuk:** Form terpisah untuk SV, KYP, dan PROG (mencatat cabang, resep OD/OS, fitur, jumlah masuk, dan catatan/faktur).
- **Mutasi Antar-Cabang:** Alur lengkap `Pending → Dikirim → Diterima / Ditolak` dengan pembaruan stok otomatis.
- **Audit & Export PDF:** KPI stok, rekap stok per cabang, rekap mutasi, log transaksi keluar-masuk, serta **Export Laporan PDF**.
- **Mode Owner (PIN):** PIN keypad sentuh (default demo: `1234`) untuk membuka edit katalog master lensa, penyesuaian opname audit, pengelolaan cabang, dan konfigurasi Firebase `medika-opt`.

### 3. PWA & Offline-First
- Dilengkapi `manifest.webmanifest` dan Service Worker (`sw.js`) sehingga dapat diinstal langsung ke layar utama tablet/HP cabang dan tetap bekerja saat internet terputus.

## Menghubungkan ke Firebase Cloud Firestore (`medika-opt`)

1. Buka [Firebase Console](https://console.firebase.google.com/) dan pilih proyek **`medika-opt`**.
2. Aktifkan **Cloud Firestore** (mode production atau test).
3. Masuk ke **Project Settings → Your apps → Web App**, lalu salin `apiKey` dan `appId`.
4. Anda dapat memasukkan kredensial melalui salah satu cara:
   - Langsung di dalam aplikasi: **Mode Owner (PIN `1234`) → Sinkronisasi Firebase (`medika-opt`)**, atau
   - Edit `DEFAULT_FIREBASE_CONFIG` di [`js/firebase-config.js`](./js/firebase-config.js) sebelum deploy ke Vercel.

## Cara Deploy ke GitHub & Vercel

Aplikasi ini menggunakan arsitektur **zero-build ES Modules** (tanpa perlu proses compile Node.js), sehingga sangat cepat dan bebas error saat di-deploy:

```bash
git init
git add .
git commit -m "feat: MedikaOpt Stok Lensa Optik Multi-Cabang PWA"
git branch -M main
git remote add origin https://github.com/<username>/<nama-repo>.git
git push -u origin main
```

1. Buka [Vercel Dashboard](https://vercel.com/new) dan klik **Import Git Repository**.
2. Pilih repository GitHub Anda.
3. Biarkan **Framework Preset: Other** dan **Build Command: (kosong)**, lalu klik **Deploy**.
4. `vercel.json` sudah otomatis mengatur header PWA (`sw.js` dan `manifest.webmanifest`).
