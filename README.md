# Ruangrupa Living

Proyek toko furnitur Ruangrupa Living. Isinya dua aplikasi yang saling tersambung:

| Folder | Isi |
| --- | --- |
| `crm/` | Website CRM dan toko: pesanan, stok, pelanggan, laporan. |
| `rumah3d/` | Aplikasi pembeli: tata produk di rumah 3D, lalu beli. Pesanannya masuk ke CRM. |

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

## Menjalankan aplikasi Rumah 3D

```bash
cd rumah3d
npm install
npm run dev
```

Buka `http://localhost:5174`, masuk ke menu Akun, lalu isi alamat CRM.

## Kredit

- Logika denah dan ruangan dikembangkan dari [blueprint3d](https://github.com/furnishup/blueprint3d),
  lisensi MIT, © 2015 FurnishUp Inc. (`rumah3d/lisensi/`).
- Foto produk: lihat `rumah3d/public/lisensi/KREDIT-FOTO.txt`.
- Data pelanggan, harga, dan stok bawaan hanya contoh.
