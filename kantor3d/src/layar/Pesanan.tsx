import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { rupiah, shop } from '../data/toko.ts';
import type { Portal, ShopError, User } from '../data/toko.ts';

export function Orders({
  user,
  onNeedAccount,
  onSignedOut,
}: {
  user: User | null;
  onNeedAccount: () => void;
  onSignedOut: () => void;
}) {
  const [portal, setPortal] = useState<Portal | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setPortal(await shop.portal());
    } catch (e) {
      const problem = e as ShopError;
      if (problem.status === 401) onSignedOut();
      setError(problem.message);
    }
    setLoading(false);
  }, [onSignedOut]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  if (!user) {
    return (
      <div className="page">
        <h1>Pesanan saya</h1>
        <div className="empty">
          <p>Masuk dulu untuk melihat pesanan.</p>
          <button className="primary" onClick={onNeedAccount}>
            Masuk atau daftar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Pesanan saya</h1>
        <button className="icon-button" onClick={load} disabled={loading} aria-label="Muat ulang">
          <RefreshCw size={20} />
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!portal && loading && <p className="empty">Memuat pesanan…</p>}
      {portal && !portal.myOrders.length && <p className="empty">Belum ada pesanan.</p>}
      {portal?.myOrders.map((order) => (
        <article key={order.orderNumber} className="order">
          <header>
            <strong>{order.orderNumber}</strong>
            <span className="badge" data-paid={order.paymentStatus === 'Lunas'}>
              {order.paymentStatus}
            </span>
          </header>
          <span className="stock">{order.createdAt}</span>
          <ul>
            {order.items.map((item) => (
              <li key={item.productId}>
                {item.qty} × {item.name}
              </li>
            ))}
          </ul>
          <footer>
            <span>{order.orderStatus}</span>
            <strong>{rupiah(order.totalAmount)}</strong>
          </footer>
          {order.paymentStatus === 'Menunggu Pembayaran' && (
            <p className="hint">
              Bayar lewat {order.paymentMethod}. Toko mengubah status ini setelah pembayaran diterima.
              Tanya toko: {portal.settings.whatsapp}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}
