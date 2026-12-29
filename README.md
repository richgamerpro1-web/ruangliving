# Ruangrupa Living

Proyek toko furnitur Ruangrupa Living. Isinya dua aplikasi yang saling tersambung:

| Folder | Isi |
| --- | --- |
| `crm/` | Website CRM dan toko: pesanan, stok, pelanggan, laporan. |
| `apk/` | File APK aplikasi pembeli, siap dipasang di HP Android. |
| `kantor3d/` | Aplikasi pembeli: tata produk di kantor 3D, lalu beli. Pesanannya masuk ke CRM. |

## Menjalankan CRM

Butuh Node.js 22.

```bash
cd crm
npm install --legacy-peer-deps
npx tsx server.ts
```

Buka alamat yang muncul di layar. Kata sandi awal dibuat otomatis dan disimpan di
`crm/.data/initial-credentials.txt`, atau atur sendiri lewat `.env` (lihat `crm/.env.example`).
Folder `.data` berisi data pelanggan dan tidak ikut ke GitHub.

## Menjalankan aplikasi Kantor 3D

```bash
cd kantor3d
npm install
npm run dev
```

Buka `http://localhost:5174`, masuk ke menu Akun, lalu isi alamat CRM.

## Menyambungkan HP ke CRM

HP dan komputer harus memakai Wi-Fi yang sama. Jalankan CRM, cari alamat IP komputer, lalu isi
di aplikasi: Akun, Alamat toko, misalnya `192.168.1.5:3000`. Kalau CRM sudah jadi website, isi
alamat website-nya.

## Membuat APK sendiri

Butuh Java 21 dan Android SDK.

```bash
cd kantor3d
npm install
npm run apk
```

## Kredit

- Logika denah dan ruangan dikembangkan dari [blueprint3d](https://github.com/furnishup/blueprint3d),
  lisensi MIT, © 2015 FurnishUp Inc. (`kantor3d/lisensi/`).
- Foto produk: lihat `kantor3d/public/lisensi/KREDIT-FOTO.txt`.
- Tekstur, tanaman, dan langit 3D: Poly Haven dan pmndrs/assets, lisensi CC0
  (`kantor3d/public/lisensi/KREDIT-3D.txt`).
- Data pelanggan, harga, dan stok bawaan hanya contoh.
