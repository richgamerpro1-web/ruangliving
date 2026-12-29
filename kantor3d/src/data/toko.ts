import { Capacitor, CapacitorHttp } from '@capacitor/core';
import katalogBawaan from './katalog.json';

export interface Product {
  id: number;
  sku: string;
  name: string;
  category: string;
  flavor: string;
  description: string;
  price: number;
  stock: number;
  image: string;
}

export interface User {
  id: number;
  fullName: string;
  email: string;
  phone?: string;
}

export interface Order {
  orderNumber: string;
  createdAt: string;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  totalAmount: number;
  items: Array<{ productId: number; name: string; qty: number }>;
}

export interface Promo {
  code: string;
  title?: string;
  discountPercent: number;
}

export interface Portal {
  settings: { whatsapp: string };
  products: Product[];
  promos: Promo[];
  myOrders: Order[];
  accountLoyalty: { discountPercent: number; tier: string };
}

export interface OrderRequest {
  items: Array<{ productId: number; qty: number }>;
  companyName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  city: string;
  notes: string;
  paymentMethod: string;
  promoCode: string;
}

export const BUNDLED_PRODUCTS: Product[] = katalogBawaan;

export const PAYMENT_METHODS = [
  'Transfer Bank BCA / Mandiri',
  'QRIS Instan',
  'Bayar di Showroom / COD',
];
export const FREE_SHIPPING_FROM = 3_000_000;
export const SHIPPING_FEE = 75_000;

export const rupiah = (amount: number) => `Rp ${Math.round(amount).toLocaleString('id-ID')}`;

const SERVER_KEY = 'rr-server';
const TOKEN_KEY = 'rr-token';

export const getServer = () =>
  localStorage.getItem(SERVER_KEY) ?? (import.meta.env.VITE_CRM_URL || '').replace(/\/+$/, '');

/** Accepts what people type, such as "192.168.1.5:3000", and returns a full address. */
export function normalizeServer(text: string): string | null {
  const typed = text.trim();
  if (!typed) return null;
  const isLocal = /^(localhost|10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(typed);
  try {
    const url = new URL(/^https?:\/\//i.test(typed) ? typed : `${isLocal ? 'http' : 'https'}://${typed}`);
    return url.origin;
  } catch {
    return null;
  }
}

export function setServer(origin: string) {
  // A login belongs to one server and must not be sent to another
  if (origin !== getServer()) setToken(null);
  localStorage.setItem(SERVER_KEY, origin);
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ShopError extends Error {
  /** `status` is 0 when no answer came back at all. */
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 15_000;

async function send(
  url: string,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  body?: unknown
): Promise<{ status: number; data: unknown }> {
  if (Capacitor.isNativePlatform()) {
    // Sent by Android itself, so a shop on the local Wi-Fi without https also works
    return CapacitorHttp.request({
      url,
      method,
      headers,
      data: body,
      connectTimeout: TIMEOUT_MS,
      readTimeout: TIMEOUT_MS,
    });
  }
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    credentials: 'omit',
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

async function request<T>(path: string, body?: unknown, server = getServer()): Promise<T> {
  if (!server) throw new ShopError('Alamat toko belum diisi. Buka menu Akun.', 0);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token && server === getServer()) headers.Authorization = `Bearer ${token}`;

  let answer: { status: number; data: unknown };
  try {
    answer = await send(server + path, body === undefined ? 'GET' : 'POST', headers, body);
  } catch {
    throw new ShopError('Toko tidak bisa dihubungi. Cek internet dan alamat toko di menu Akun.', 0);
  }
  const data = answer.data as { error?: string } | null;
  if (answer.status < 200 || answer.status >= 300) {
    throw new ShopError(data?.error || `Toko menjawab dengan kesalahan (${answer.status}).`, answer.status);
  }
  if (!data || typeof data !== 'object') {
    throw new ShopError('Alamat itu bukan alamat toko Ruangrupa.', answer.status);
  }
  return data as T;
}

export const shop = {
  async catalog(server?: string): Promise<Product[]> {
    const { products } = await request<{ products: Product[] }>('/api/shop/catalog', undefined, server);
    if (!Array.isArray(products)) throw new ShopError('Alamat itu bukan alamat toko Ruangrupa.', 200);
    return products;
  },
  login: (identifier: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', { identifier, password }),
  register: (form: { fullName: string; email: string; phone: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/register', form),
  me: () => request<{ user: User }>('/api/auth/me'),
  portal: (companyName = '') =>
    request<Portal>(`/api/customer/portal?ptName=${encodeURIComponent(companyName)}`),
  order: (order: OrderRequest, clientOrderId: string) =>
    request<{ order: Order; products: Product[] }>('/api/customer/orders', {
      ...order,
      clientOrderId,
      channel: 'kantor3d',
    }),
};

const bundledPhotos = new Set(BUNDLED_PRODUCTS.map((p) => p.image));

export function photoOf(product: Product): string {
  if (bundledPhotos.has(product.image)) {
    return `./produk/${product.image.split('/').pop()}`;
  }
  return product.image.startsWith('/') ? getServer() + product.image : product.image;
}
