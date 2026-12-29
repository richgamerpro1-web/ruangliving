import { Minus, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { CartContent } from '../App.tsx';
import { isRecord, useSaved } from '../data/simpan.ts';
import {
  FREE_SHIPPING_FROM,
  PAYMENT_METHODS,
  photoOf,
  rupiah,
  shop,
  ShopError,
  SHIPPING_FEE,
} from '../data/toko.ts';
import type { Order, OrderRequest, Portal, Product, User } from '../data/toko.ts';

interface Delivery {
  name: string;
  phone: string;
  address: string;
  city: string;
  company: string;
}

const EMPTY: Delivery = { name: '', phone: '', address: '', city: '', company: '' };
const PENDING_KEY = 'rr-pesanan-tertunda';

/** The same order keeps the same number, so sending it again never orders twice. */
function orderIdFor(order: OrderRequest, userId: number): string {
  const content = JSON.stringify([userId, order]);
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    if (pending?.content === content) return pending.id;
  } catch {
    // Unreadable means there is nothing to repeat
  }
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  localStorage.setItem(PENDING_KEY, JSON.stringify({ id, content }));
  return id;
}

export function Cart({
  cart,
  setCart,
  findProduct,
  user,
  onNeedAccount,
  onShop,
  onSignedOut,
  onDone,
}: {
  cart: CartContent;
  setCart: (cart: CartContent) => void;
  findProduct: (id: string) => Product | undefined;
  user: User | null;
  onNeedAccount: () => void;
  onShop: () => void;
  onSignedOut: () => void;
  onDone: (order: Order, products: Product[]) => void;
}) {
  const [saved, setSaved] = useSaved<Delivery>('rr-alamat', EMPTY, isRecord);
  const delivery = {
    ...EMPTY,
    ...saved,
    name: saved.name || user?.fullName || '',
    phone: saved.phone || user?.phone || '',
  };
  const [notes, setNotes] = useState('');
  const [payment, setPayment] = useState(PAYMENT_METHODS[0]);
  const [promo, setPromo] = useState('');
  const [portal, setPortal] = useState<Portal | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const company = delivery.company.trim();
  useEffect(() => {
    if (!user) return;
    let current = true;
    const timer = window.setTimeout(() => {
      shop.portal(company).then(
        (answer) => current && setPortal(answer),
        (e: ShopError) => {
          if (!current) return;
          setPortal(null);
          if (e.status === 401) onSignedOut();
        }
      );
    }, 400);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [user, company, onSignedOut]);

  const lines = Object.entries(cart).flatMap(([id, qty]) => {
    const product = findProduct(id);
    return product ? [{ product, qty }] : [];
  });
  const missing = Object.keys(cart).length - lines.length;
  const short = lines.filter((l) => l.qty > l.product.stock);

  const setQty = (id: number, qty: number) => {
    const next = { ...cart };
    if (qty > 0) next[id] = qty;
    else delete next[id];
    setCart(next);
  };

  const promoCode = promo.trim().toUpperCase();
  const promoFound = portal?.promos.find((p) => p.code.toUpperCase() === promoCode);
  const percent = Math.max(portal?.accountLoyalty.discountPercent || 0, promoFound?.discountPercent || 0);
  // Rounded per piece, the same way the shop does it
  const gross = lines.reduce((sum, l) => sum + l.product.price * l.qty, 0);
  const net = lines.reduce(
    (sum, l) => sum + Math.round(l.product.price * (1 - percent / 100)) * l.qty,
    0
  );
  const pickup = payment.includes('Showroom') || delivery.city.toLowerCase().includes('ambil');
  const shipping = net >= FREE_SHIPPING_FROM || pickup ? 0 : SHIPPING_FEE;

  if (!lines.length) {
    return (
      <div className="page">
        <h1>Keranjang</h1>
        <div className="empty">
          <p>Keranjang masih kosong.</p>
          <button className="primary" onClick={onShop}>
            Lihat barang
          </button>
        </div>
      </div>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) return;
    const order: OrderRequest = {
      items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
      // The CRM files every order under a customer name
      companyName: company || `${delivery.name.trim()} (Perorangan)`,
      customerName: delivery.name.trim(),
      customerEmail: user.email,
      customerPhone: delivery.phone.trim(),
      address: delivery.address.trim(),
      city: delivery.city.trim(),
      notes: notes.trim(),
      paymentMethod: payment,
      promoCode: promoFound ? promoCode : '',
    };
    setSending(true);
    setError('');
    try {
      const answer = await shop.order(order, orderIdFor(order, user.id));
      localStorage.removeItem(PENDING_KEY);
      onDone(answer.order, answer.products);
    } catch (e) {
      const problem = e as ShopError;
      if (problem.status === 401) {
        onSignedOut();
        setError('Waktu masuk sudah habis. Silakan masuk lagi, isi keranjang tetap ada.');
      } else if (problem.status === 0) {
        setError(`${problem.message} Aman dikirim lagi, pesanan tidak akan dobel.`);
      } else setError(problem.message);
      setSending(false);
    }
  };

  const field = (key: keyof Delivery) => ({
    value: delivery[key],
    onChange: (e: { target: { value: string } }) => setSaved({ ...delivery, [key]: e.target.value }),
  });

  return (
    <form className="page" onSubmit={submit}>
      <h1>Keranjang</h1>
      {missing > 0 && <p className="notice">{missing} barang sudah tidak dijual dan tidak ikut dipesan.</p>}
      <ul className="lines">
        {lines.map(({ product, qty }) => (
          <li key={product.id}>
            <img src={photoOf(product)} alt="" />
            <div>
              <strong>{product.name}</strong>
              <span className="price">{rupiah(product.price)}</span>
              {qty > product.stock && <span className="error">Stok tinggal {product.stock}</span>}
              <div className="stepper">
                <button type="button" onClick={() => setQty(product.id, qty - 1)} aria-label={`Kurangi ${product.name}`}>
                  {qty === 1 ? <Trash2 size={16} /> : <Minus size={16} />}
                </button>
                <b>{qty}</b>
                <button
                  type="button"
                  onClick={() => setQty(product.id, qty + 1)}
                  disabled={qty >= product.stock}
                  aria-label={`Tambah ${product.name}`}
                >
                  <Plus size={16} />
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {user ? (
        <>
          <h2>Kirim ke mana?</h2>
          <label className="field">
            <span>Nama penerima</span>
            <input required minLength={3} autoComplete="name" {...field('name')} />
          </label>
          <label className="field">
            <span>Nomor WhatsApp</span>
            <input required type="tel" pattern="[0-9+\- ]{8,20}" title="8 sampai 20 angka" autoComplete="tel" {...field('phone')} />
          </label>
          <label className="field">
            <span>Alamat lengkap</span>
            <textarea required minLength={5} rows={3} autoComplete="street-address" {...field('address')} />
          </label>
          <label className="field">
            <span>Kota</span>
            <input required autoComplete="address-level2" {...field('city')} />
          </label>
          <label className="field">
            <span>Nama PT atau toko (boleh kosong)</span>
            <input minLength={3} autoComplete="organization" {...field('company')} />
          </label>
          <label className="field">
            <span>Catatan (boleh kosong)</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>

          <h2>Cara bayar</h2>
          <div className="radios">
            {PAYMENT_METHODS.map((m) => (
              <label key={m}>
                <input type="radio" name="bayar" checked={payment === m} onChange={() => setPayment(m)} />
                {m}
              </label>
            ))}
          </div>
          <label className="field">
            <span>Kode promo (boleh kosong)</span>
            <input value={promo} onChange={(e) => setPromo(e.target.value)} autoCapitalize="characters" />
            {promoCode && portal && (
              <small className={promoFound ? 'ok' : 'error'}>
                {promoFound ? `Kode berlaku: potongan ${promoFound.discountPercent}%` : 'Kode ini tidak berlaku.'}
              </small>
            )}
          </label>
        </>
      ) : (
        <div className="notice">
          <p>Masuk atau daftar dulu supaya pesanan bisa dikirim ke toko.</p>
        </div>
      )}

      <dl className="sum">
        <div>
          <dt>Harga barang</dt>
          <dd>{rupiah(gross)}</dd>
        </div>
        {gross > net && (
          <div>
            <dt>Potongan {percent}%</dt>
            <dd>-{rupiah(gross - net)}</dd>
          </div>
        )}
        <div>
          <dt>Ongkir</dt>
          <dd>{shipping ? rupiah(shipping) : 'Gratis'}</dd>
        </div>
        <div className="sum-total">
          <dt>Total</dt>
          <dd>{rupiah(net + shipping)}</dd>
        </div>
      </dl>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {user ? (
        <button className="primary wide" disabled={sending || short.length > 0}>
          {sending ? 'Mengirim pesanan…' : 'Pesan sekarang'}
        </button>
      ) : (
        <button type="button" className="primary wide" onClick={onNeedAccount}>
          Masuk atau daftar
        </button>
      )}
    </form>
  );
}
