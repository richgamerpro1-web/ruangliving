import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Building2, Package, ShoppingBag, ShoppingCart, User as UserIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { hasModel } from './denah/aturan.ts';
import { isRecord, useSaved } from './data/simpan.ts';
import { BUNDLED_PRODUCTS, getServer, getToken, setToken, shop, ShopError } from './data/toko.ts';
import type { Order, Product, User } from './data/toko.ts';
import { Account } from './layar/Akun.tsx';
import { Shop } from './layar/Belanja.tsx';
import { Cart } from './layar/Keranjang.tsx';
import { Orders } from './layar/Pesanan.tsx';
import { HouseScreen } from './layar/Kantor.tsx';

export type Tab = 'kantor' | 'belanja' | 'keranjang' | 'pesanan' | 'akun';
/** Product id to amount. */
export type CartContent = Record<string, number>;

const TABS = [
  { id: 'kantor', label: 'Kantor', icon: Building2 },
  { id: 'belanja', label: 'Belanja', icon: ShoppingBag },
  { id: 'keranjang', label: 'Keranjang', icon: ShoppingCart },
  { id: 'pesanan', label: 'Pesanan', icon: Package },
  { id: 'akun', label: 'Akun', icon: UserIcon },
] as const;

export function App() {
  const [tab, setTab] = useState<Tab>('kantor');
  const [products, setProducts] = useState<Product[]>(BUNDLED_PRODUCTS);
  const [online, setOnline] = useState<boolean | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [cart, setCart] = useSaved<CartContent>('rr-keranjang', {}, isRecord);
  const [toPlace, setToPlace] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(0);
  const cartCount = Object.values(cart).reduce((sum, n) => sum + n, 0);

  const say = useCallback((text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3500);
  }, []);

  const loadProducts = useCallback(async () => {
    if (!getServer()) {
      setOnline(false);
      return;
    }
    try {
      setProducts(await shop.catalog());
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }, []);

  useEffect(() => {
    void loadProducts();
    if (!getToken() || !getServer()) return;
    shop.me().then(
      (answer) => setUser(answer.user),
      (error: ShopError) => {
        if (error.status === 401) setToken(null);
      }
    );
  }, [loadProducts]);

  // Prices and stock change while the app is open
  useEffect(() => {
    if (tab === 'belanja' || tab === 'keranjang') void loadProducts();
  }, [tab, loadProducts]);

  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = NativeApp.addListener('backButton', () => {
      const closeButton = document.querySelector<HTMLButtonElement>('[data-tutup]');
      if (closeButton) closeButton.click();
      else if (tabRef.current !== 'kantor') setTab('kantor');
      else void NativeApp.exitApp();
    });
    return () => void listener.then((l) => l.remove());
  }, []);

  const signIn = (token: string, next: User) => {
    setToken(token);
    setUser(next);
  };
  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  const addToCart = (product: Product) => {
    const amount = cart[product.id] || 0;
    if (amount >= product.stock) {
      say(product.stock ? `Stok hanya ${product.stock}` : 'Stok sedang habis');
      return;
    }
    setCart({ ...cart, [product.id]: amount + 1 });
    say(`${product.name} masuk keranjang`);
  };

  const buyHouse = (counts: Map<string, number>) => {
    const next = { ...cart };
    const short: string[] = [];
    for (const [sku, wanted] of counts) {
      const product = products.find((p) => p.sku === sku);
      if (!product || product.stock < wanted) short.push(product?.name || sku);
      if (!product) continue;
      const amount = Math.min(product.stock, Math.max(next[product.id] || 0, wanted));
      if (amount > 0) next[product.id] = amount;
    }
    setCart(next);
    setTab('keranjang');
    if (short.length) say(`Stok kurang: ${short.join(', ')}`);
  };

  const place = (product: Product) => {
    if (!hasModel(product.sku)) return;
    setToPlace(product.sku);
    setTab('kantor');
  };

  const orderDone = (order: Order, updated: Product[]) => {
    setCart({});
    setProducts(updated);
    setTab('pesanan');
    say(`Pesanan ${order.orderNumber} sudah masuk ke toko`);
  };

  const productsById = (id: string) => products.find((p) => String(p.id) === id);

  return (
    <div className="app">
      <main>
        <HouseScreen
          active={tab === 'kantor'}
          products={products}
          toPlace={toPlace}
          onPlaced={() => setToPlace(null)}
          onAddToCart={addToCart}
          onBuyAll={buyHouse}
          say={say}
        />
        {tab === 'belanja' && (
          <Shop products={products} online={online} onAdd={addToCart} onPlace={place} onRetry={loadProducts} />
        )}
        {tab === 'keranjang' && (
          <Cart
            cart={cart}
            setCart={setCart}
            findProduct={productsById}
            user={user}
            onNeedAccount={() => setTab('akun')}
            onShop={() => setTab('belanja')}
            onSignedOut={signOut}
            onDone={orderDone}
          />
        )}
        {tab === 'pesanan' && (
          <Orders user={user} onNeedAccount={() => setTab('akun')} onSignedOut={signOut} />
        )}
        {tab === 'akun' && (
          <Account
            user={user}
            onSignIn={signIn}
            onSignOut={signOut}
            onServerChanged={() => {
              setUser(null);
              void loadProducts();
            }}
            say={say}
          />
        )}
      </main>
      <div className="toast" role="status" data-show={Boolean(toast)}>
        {toast}
      </div>
      <nav>
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setTab(id)}
          >
            <span className="nav-icon">
              <Icon size={22} aria-hidden />
              {id === 'keranjang' && cartCount > 0 && <b>{cartCount}</b>}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
