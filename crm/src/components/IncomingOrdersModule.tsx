import React, { useState } from 'react';
import { MapPin, Phone } from 'lucide-react';
import { RuangrupaCrmDatabase, StoreOrder, ThemeTokens } from '../types/crm';
import { apiClient } from '../utils/apiClient';
import { formatIdr } from '../data/seedData';

interface IncomingOrdersModuleProps {
  t: ThemeTokens;
  db: RuangrupaCrmDatabase;
  isAdmin: boolean;
  onDbUpdated: (db: RuangrupaCrmDatabase) => void;
  onShowToast: (msg: string) => void;
}

/** Storefront orders in one list, with the admin payment confirmation. */
export function IncomingOrdersModule({
  t,
  db,
  isAdmin,
  onDbUpdated,
  onShowToast,
}: IncomingOrdersModuleProps) {
  const orders = db.orders || [];
  const isWaiting = (o: StoreOrder) => o.paymentStatus === 'Menunggu Pembayaran';
  const waitingCount = orders.filter(isWaiting).length;
  const [showAll, setShowAll] = useState(false);
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const visible = showAll ? orders : orders.filter(isWaiting);

  const confirmPayment = async (orderNumber: string) => {
    setBusy(true);
    try {
      const res = await apiClient.confirmStorefrontPayment(orderNumber);
      onDbUpdated(res.db);
      onShowToast(`Pembayaran ${orderNumber} dikonfirmasi. Pesanan siap diproses.`);
      setAskingFor(null);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal mengonfirmasi pembayaran.');
    } finally {
      setBusy(false);
    }
  };

  const tabClass = (active: boolean) =>
    `px-4 py-2 rounded-xl border text-sm font-bold ${
      active ? 'bg-[#9A6B3F] border-[#9A6B3F] text-[#FAF8F4]' : `${t.border} ${t.surface}`
    }`;

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={!showAll}
          onClick={() => setShowAll(false)}
          className={tabClass(!showAll)}
        >
          Belum dibayar ({waitingCount})
        </button>
        <button
          type="button"
          aria-pressed={showAll}
          onClick={() => setShowAll(true)}
          className={tabClass(showAll)}
        >
          Semua pesanan ({orders.length})
        </button>
      </div>

      {visible.length === 0 && (
        <p className={`p-8 rounded-2xl border ${t.border} ${t.surface} text-center text-sm`}>
          {showAll
            ? 'Belum ada pesanan dari toko.'
            : 'Tidak ada pesanan yang menunggu pembayaran.'}
        </p>
      )}

      {visible.map((order) => (
        <article
          key={order.orderNumber}
          className={`p-4 rounded-2xl border ${t.border} ${t.surface} space-y-3 text-sm`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-extrabold">{order.companyName || order.customerName}</h3>
              <p className={t.textSec}>
                {order.orderNumber} · {order.createdAt}
                {order.channel && ` · dari ${order.channel}`}
              </p>
            </div>
            <span
              className={`px-3 py-1 rounded-lg font-bold ${
                isWaiting(order)
                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : order.paymentStatus === 'Dibatalkan'
                  ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                  : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
              }`}
            >
              {isWaiting(order) ? 'Belum dibayar' : order.paymentStatus}
            </span>
          </div>

          <ul>
            {order.items.map((item, idx) => (
              <li key={`${item.productId}-${idx}`}>
                {item.qty} × {item.name}
              </li>
            ))}
          </ul>

          <div className={`space-y-1 ${t.textSec}`}>
            <p className="flex gap-1.5">
              <Phone className="w-4 h-4 mt-0.5 shrink-0" />
              {order.customerName}, {order.customerPhone}
            </p>
            <p className="flex gap-1.5">
              <MapPin className="w-4 h-4 mt-0.5 shrink-0" />
              {order.address}, {order.city}
            </p>
          </div>

          <div
            className={`pt-3 border-t ${t.border} flex flex-wrap items-center justify-between gap-3`}
          >
            <p>
              <span className={t.textSec}>{order.paymentMethod}</span>
              <strong className="block text-base tabular-nums">
                {formatIdr(order.totalAmount)}
              </strong>
            </p>
            {isWaiting(order) && !isAdmin && (
              <p className={t.textSec}>Menunggu konfirmasi Admin</p>
            )}
            {isWaiting(order) && isAdmin && askingFor !== order.orderNumber && (
              <button
                type="button"
                onClick={() => setAskingFor(order.orderNumber)}
                className="px-4 py-2.5 rounded-xl bg-[#9A6B3F] hover:bg-[#825730] text-[#FAF8F4] font-extrabold"
              >
                Pembayaran sudah diterima
              </button>
            )}
            {isWaiting(order) && isAdmin && askingFor === order.orderNumber && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold">Uang {formatIdr(order.totalAmount)} sudah masuk?</p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => confirmPayment(order.orderNumber)}
                  className="px-4 py-2.5 rounded-xl bg-[#9A6B3F] hover:bg-[#825730] text-[#FAF8F4] font-extrabold disabled:opacity-60"
                >
                  {busy ? 'Menyimpan...' : 'Ya, sudah masuk'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setAskingFor(null)}
                  className={`px-4 py-2.5 rounded-xl border ${t.border} font-bold`}
                >
                  Belum
                </button>
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
