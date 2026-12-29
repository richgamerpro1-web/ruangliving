import { Box, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { hasModel } from '../denah/aturan.ts';
import { getServer, photoOf, rupiah } from '../data/toko.ts';
import type { Product } from '../data/toko.ts';
import { Sheet } from './Lembar.tsx';

export function Shop({
  products,
  online,
  onAdd,
  onPlace,
  onRetry,
}: {
  products: Product[];
  online: boolean | null;
  onAdd: (product: Product) => void;
  onPlace: (product: Product) => void;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const categories = [...new Set(products.map((p) => p.category))];
  const search = query.trim().toLowerCase();
  const shown = products.filter(
    (p) =>
      (!category || p.category === category) &&
      (!search || `${p.name} ${p.category} ${p.flavor}`.toLowerCase().includes(search))
  );
  const open = products.find((p) => p.id === openId);

  return (
    <div className="page">
      <h1>Belanja</h1>
      {online === false && (
        <div className="notice">
          <p>
            {getServer()
              ? 'Belum tersambung ke toko. Harga dan stok di bawah mungkin sudah berubah.'
              : 'Ini katalog contoh. Isi alamat toko di menu Akun untuk mulai beli.'}
          </p>
          {getServer() && (
            <button className="text-button" onClick={onRetry}>
              Coba lagi
            </button>
          )}
        </div>
      )}
      <label className="search">
        <Search size={18} aria-hidden />
        <input
          type="search"
          placeholder="Cari meja, kursi, lampu"
          aria-label="Cari produk"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="chips">
        {['', ...categories].map((c) => (
          <button key={c} aria-pressed={c === category} onClick={() => setCategory(c)}>
            {c || 'Semua'}
          </button>
        ))}
      </div>
      {!shown.length && <p className="empty">Tidak ada barang yang cocok.</p>}
      <div className="grid">
        {shown.map((p) => (
          <article key={p.id} className="card">
            <button className="card-open" onClick={() => setOpenId(p.id)}>
              <img src={photoOf(p)} alt="" loading="lazy" />
              <strong>{p.name}</strong>
            </button>
            <span className="price">{rupiah(p.price)}</span>
            <span className="stock">{p.stock > 0 ? `Stok ${p.stock}` : 'Habis'}</span>
            <button
              className="card-add"
              onClick={() => onAdd(p)}
              disabled={p.stock < 1}
              aria-label={`Masukkan ${p.name} ke keranjang`}
            >
              <Plus size={18} />
            </button>
          </article>
        ))}
      </div>

      {open && (
        <Sheet title={open.name} onClose={() => setOpenId(null)}>
          <img className="detail-photo" src={photoOf(open)} alt={open.name} />
          <p className="price big">{rupiah(open.price)}</p>
          <p className="stock">
            {open.stock > 0 ? `Stok ${open.stock}` : 'Stok habis'} · {open.flavor}
          </p>
          <p>{open.description}</p>
          <div className="stack">
            {hasModel(open.sku) ? (
              <button onClick={() => onPlace(open)}>
                <Box size={18} aria-hidden /> Coba taruh di kantor
              </button>
            ) : (
              <p className="hint">Barang ini belum punya model 3D, tapi tetap bisa dibeli.</p>
            )}
            <button className="primary" onClick={() => onAdd(open)} disabled={open.stock < 1}>
              Masukkan keranjang
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
