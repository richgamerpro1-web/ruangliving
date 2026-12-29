import { syncStorefrontOrderToCompany } from './orderSync.ts';
import type {
  ServerCrmDatabase,
  ServerCustomerSource,
  ServerStoreOrder,
  ServerUserRecord,
} from './seed.ts';

const DAY_MS = 86400000;

const label = (ms: number) =>
  new Date(ms).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const DEMO_BUYERS = [
  { identifier: 'budi', fullName: 'Budi Santoso', phone: '081300001111' },
  { identifier: 'sari', fullName: 'Sari Wulandari', phone: '081300002222' },
  { identifier: 'dewi', fullName: 'Dewi Lestari', phone: '081300003333' },
];

/** Extra buyer accounts. Passwords are filled in by the normal account setup, never here. */
export function addDemoBuyers(db: ServerCrmDatabase, nowMs: number): void {
  for (const buyer of DEMO_BUYERS) {
    if (db.users.some((u) => u.identifier.toLowerCase() === buyer.identifier)) continue;
    const id = db.users.reduce((max, u) => Math.max(max, u.id), 0) + 1;
    db.users.push({
      ...buyer,
      id,
      employeeCode: `CUST-${String(id).padStart(3, '0')}`,
      email: `${buyer.identifier}@contoh.id`,
      role: 'customer',
      department: 'Pelanggan',
      position: 'Pelanggan Terdaftar',
      monthlyTaskTarget: 0,
      status: 'Active',
      passwordHash: '',
      passwordSalt: '',
      tokenVersion: 1,
      createdAt: isoDate(nowMs),
      updatedAt: isoDate(nowMs),
    });
  }
}

interface DemoOrder {
  buyer: string;
  company: string;
  daysAgo: number;
  items: Array<[productId: number, qty: number]>;
  paid: boolean;
  city: string;
  address: string;
  method: string;
  source: ServerCustomerSource;
  discount?: number;
  promo?: string;
}

// Oldest first, so order numbers follow the dates
const DEMO_ORDERS: DemoOrder[] = [
  { buyer: 'budi', company: 'CV Sinar Kreatif Bandung', daysAgo: 58, items: [[4, 2], [5, 2]], paid: true, city: 'Bandung', address: 'Jl. Riau No. 21', method: 'Transfer Bank BCA / Mandiri', source: 'Instagram' },
  { buyer: 'dewi', company: 'PT Rumah Belajar Ceria', daysAgo: 47, items: [[1, 3]], paid: true, city: 'Surabaya', address: 'Jl. Darmo No. 88', method: 'QRIS Instan', source: 'TikTok' },
  { buyer: 'pelanggan', company: 'CV Graha Hunian Modern', daysAgo: 36, items: [[2, 1], [6, 2]], paid: true, city: 'Jakarta Utara', address: 'Jl. Boulevard Kelapa Gading Blok LA No. 12', method: 'Transfer Bank BCA / Mandiri', source: 'Rekomendasi Teman/Keluarga', discount: 3 },
  { buyer: 'budi', company: 'CV Sinar Kreatif Bandung', daysAgo: 24, items: [[10, 4], [11, 4]], paid: true, city: 'Bandung', address: 'Jl. Riau No. 21', method: 'QRIS Instan', source: 'Instagram', discount: 10, promo: 'KANTORBARU10' },
  { buyer: 'sari', company: 'PT Kopi Senja Sejahtera', daysAgo: 15, items: [[2, 2], [5, 2]], paid: true, city: 'Jakarta Selatan', address: 'Jl. Senopati No. 40', method: 'Kartu Kredit / Debit', source: 'Google' },
  { buyer: 'dewi', company: 'PT Rumah Belajar Ceria', daysAgo: 8, items: [[13, 2]], paid: true, city: 'Surabaya', address: 'Jl. Darmo No. 88', method: 'Transfer Bank BCA / Mandiri', source: 'TikTok' },
  { buyer: 'pelanggan', company: 'CV Graha Hunian Modern', daysAgo: 5, items: [[3, 1]], paid: true, city: 'Jakarta Utara', address: 'Jl. Boulevard Kelapa Gading Blok LA No. 12', method: 'QRIS Instan', source: 'Rekomendasi Teman/Keluarga', discount: 3 },
  { buyer: 'sari', company: 'PT Kopi Senja Sejahtera', daysAgo: 2, items: [[6, 6]], paid: false, city: 'Jakarta Selatan', address: 'Jl. Senopati No. 40', method: 'Transfer Bank BCA / Mandiri', source: 'Google' },
  { buyer: 'budi', company: 'CV Sinar Kreatif Bandung', daysAgo: 1, items: [[8, 1], [9, 1]], paid: false, city: 'Bandung', address: 'Jl. Riau No. 21', method: 'QRIS Instan', source: 'Instagram' },
  { buyer: 'pelanggan', company: 'CV Graha Hunian Modern', daysAgo: 0, items: [[12, 2]], paid: false, city: 'Jakarta Utara', address: 'Jl. Boulevard Kelapa Gading Blok LA No. 12', method: 'Transfer Bank BCA / Mandiri', source: 'Rekomendasi Teman/Keluarga', discount: 3 },
];

function addOrders(db: ServerCrmDatabase, nowMs: number): void {
  for (const demo of DEMO_ORDERS) {
    const buyer = db.users.find((u) => u.identifier.toLowerCase() === demo.buyer);
    const lines = demo.items.flatMap(([productId, qty]) => {
      const product = db.products.find((p) => p.id === productId);
      return product ? [{ product, qty }] : [];
    });
    if (!buyer || lines.length === 0) continue;

    const discount = demo.discount || 0;
    const items = lines.map(({ product, qty }) => ({
      productId: product.id,
      name: product.name,
      qty,
      unitPrice: Math.round(product.price * (1 - discount / 100)),
      image: product.image,
    }));
    const gross = lines.reduce((sum, { product, qty }) => sum + product.price * qty, 0);
    const net = items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
    const shippingFee = net >= 3000000 ? 0 : 75000;
    const createdAtMs = nowMs - demo.daysAgo * DAY_MS - 2 * 3600000;

    const order: ServerStoreOrder = {
      orderNumber: `ORD-RRL-${new Date(createdAtMs).getFullYear()}-${String(db.orders.length + 1).padStart(4, '0')}`,
      customerId: buyer.id,
      customerUsername: buyer.identifier,
      customerName: buyer.fullName,
      companyName: demo.company,
      infoSource: demo.source,
      customerEmail: buyer.email,
      customerPhone: buyer.phone,
      address: demo.address,
      city: demo.city,
      notes: '',
      paymentMethod: demo.method,
      paymentStatus: demo.paid ? 'Lunas' : 'Menunggu Pembayaran',
      orderStatus: demo.paid ? 'Diproses & Siap Kirim' : 'Menunggu Pembayaran',
      grossSubtotalAmount: gross,
      subtotalAmount: gross,
      loyaltyTierAtOrder: demo.promo || !discount ? 'Reguler' : 'Copper',
      loyaltyDiscountPercent: discount,
      discountCode: demo.promo,
      discountAmount: gross - net,
      shippingFee,
      totalAmount: net + shippingFee,
      items,
      createdAt: label(createdAtMs),
      createdAtMs,
    };
    syncStorefrontOrderToCompany(db, order, buyer);
    db.orders = [order, ...db.orders];
  }
}

function addCompanyLinks(db: ServerCrmDatabase, nowMs: number): void {
  const link = (username: string, ptName: string) => {
    const user = db.users.find((u) => u.identifier.toLowerCase() === username);
    const company = db.b2bCompanies.find((c) => c.ptName === ptName);
    const free = user && !user.approvedCompany && !user.companyRequest;
    return company && free ? { user: user as ServerUserRecord, company } : null;
  };
  const approved = link('pelanggan', 'CV Graha Hunian Modern');
  if (approved) {
    approved.user.approvedCompany = {
      id: approved.company.id,
      ptName: approved.company.ptName,
      approvedBy: 'admin',
      approvedAtMs: nowMs - 60 * DAY_MS,
    };
  }
  const waiting = link('sari', 'PT Kopi Senja Sejahtera');
  if (waiting) {
    waiting.user.companyRequest = {
      id: waiting.company.id,
      ptName: waiting.company.ptName,
      requestedAtMs: nowMs - 2 * DAY_MS,
    };
  }
}

function buildPromos(nowMs: number) {
  const promo = (
    id: number,
    code: string,
    title: string,
    description: string,
    discountPercent: number,
    counts: [views: number, clicks: number, used: number],
    daysAgo: number
  ) => ({
    id,
    code,
    title,
    description,
    targetTier: 'ALL',
    discountPercent,
    isActive: true,
    viewsCount: counts[0],
    clicksCount: counts[1],
    redemptionsCount: counts[2],
    createdAt: label(nowMs - daysAgo * DAY_MS),
    createdAtMs: nowMs - daysAgo * DAY_MS,
  });
  return [
    promo(2, 'AKHIRTAHUN5', 'Promo Akhir Tahun', 'Potongan 5% untuk semua furnitur.', 5, [48, 11, 0], 10),
    promo(1, 'KANTORBARU10', 'Paket Kantor Baru', 'Potongan 10% untuk isi kantor baru Anda.', 10, [126, 34, 1], 30),
  ];
}

function buildCampaigns(db: ServerCrmDatabase, nowMs: number) {
  const recipients = db.b2bCompanies.filter((c) => c.isCustomer).map((c) => c.id);
  const sent = recipients.length;
  const campaign = (
    id: number,
    name: string,
    subject: string,
    rates: { opened: number; clicked: number; responded: number; converted: number },
    daysAgo: number
  ) => ({
    id,
    campaignCode: `CMP-${new Date(nowMs - daysAgo * DAY_MS).getFullYear()}-${String(id).padStart(3, '0')}`,
    name,
    subject,
    targetSegment: 'ALL',
    targetProductCategory: '',
    recipientCompanyIds: recipients,
    sentCount: sent,
    failedCount: 0,
    openedCount: Math.min(sent, rates.opened),
    clickedCount: Math.min(sent, rates.clicked),
    respondedCount: Math.min(sent, rates.responded),
    unsubscribedCount: 0,
    convertedCount: Math.min(sent, rates.converted),
    trackingSupported: true,
    notes: 'Data contoh',
    createdBy: 'A',
    sentAt: label(nowMs - daysAgo * DAY_MS),
    sentAtMs: nowMs - daysAgo * DAY_MS,
  });
  return [
    campaign(2, 'Promo Akhir Tahun', 'Hemat 5% sebelum tahun berganti', { opened: 11, clicked: 6, responded: 3, converted: 2 }, 9),
    campaign(1, 'Kenalan Produk Kantor Baru', 'Kursi, partisi, dan rak arsip baru sudah tersedia', { opened: 10, clicked: 5, responded: 2, converted: 1 }, 29),
  ];
}

function buildEvents(db: ServerCrmDatabase, nowMs: number) {
  const actions: Array<[type: string, buyer: string, productId: number, hoursAgo: number]> = [
    ['cart_add', 'pelanggan', 12, 3],
    ['product_view', 'pelanggan', 12, 4],
    ['cart_add', 'budi', 9, 27],
    ['product_view', 'budi', 9, 28],
    ['wishlist_add', 'budi', 8, 29],
    ['product_view', 'dewi', 13, 200],
    ['wishlist_add', 'pelanggan', 5, 220],
    ['product_view', 'sari', 6, 260],
    ['wishlist_add', 'sari', 2, 380],
    ['product_view', 'dewi', 1, 1130],
  ];
  return actions.map(([eventType, buyer, productId, hoursAgo], index) => ({
    id: actions.length - index,
    eventType,
    productId,
    productName: db.products.find((p) => p.id === productId)?.name,
    ptName: buyer,
    createdAt: label(nowMs - hoursAgo * 3600000),
    createdAtMs: nowMs - hoursAgo * 3600000,
  }));
}

function buildSurveys(db: ServerCrmDatabase, nowMs: number) {
  const answers: Array<
    [ptName: string, csat: number, nps: number, ces: number, daysAgo: number, comment: string, by: string]
  > = [
    ['CV Graha Hunian Modern', 5, 9, 5, 4, 'Barang sampai rapi, perakitannya cepat.', 'pelanggan'],
    ['PT Rumah Belajar Ceria', 4, 8, 4, 7, 'Rak arsipnya kuat. Pengiriman telat sehari.', 'dewi'],
    ['PT Kopi Senja Sejahtera', 5, 10, 5, 13, 'Kursinya nyaman, pengunjung suka.', 'sari'],
    ['CV Sinar Kreatif Bandung', 3, 6, 4, 22, 'Produk bagus, tapi satu dus penyok.', 'budi'],
    ['PT Rumah Belajar Ceria', 4, 8, 5, 45, 'Pesannya gampang.', 'dewi'],
    ['CV Sinar Kreatif Bandung', 5, 9, 4, 56, 'Meja kerjanya pas untuk studio kami.', 'budi'],
  ];
  return answers.map(([ptName, csatScore, npsScore, cesScore, daysAgo, comment, createdBy], index) => ({
    id: answers.length - index,
    companyId: db.b2bCompanies.find((c) => c.ptName === ptName)?.id || 0,
    ptName,
    csatScore,
    npsScore,
    cesScore,
    comment,
    surveyDate: isoDate(nowMs - daysAgo * DAY_MS),
    surveyDateMs: nowMs - daysAgo * DAY_MS,
    createdBy,
  }));
}

function buildComplaints(db: ServerCrmDatabase, nowMs: number) {
  const tickets: Array<{
    ptName: string;
    category: string;
    description: string;
    status: 'Terbuka' | 'Diproses' | 'Selesai';
    daysAgo: number;
    by: string;
  }> = [
    { ptName: 'PT Kopi Senja Sejahtera', category: 'Pengiriman', description: 'Kapan lampu pesanan kami dikirim? Kami butuh sebelum pembukaan cabang.', status: 'Terbuka', daysAgo: 1, by: 'sari' },
    { ptName: 'PT Rumah Belajar Ceria', category: 'Kualitas Produk', description: 'Satu kunci rak arsip agak seret saat diputar.', status: 'Diproses', daysAgo: 6, by: 'dewi' },
    { ptName: 'CV Sinar Kreatif Bandung', category: 'Pengiriman', description: 'Satu dus penyok saat diterima, tapi isinya aman.', status: 'Selesai', daysAgo: 22, by: 'budi' },
    { ptName: 'CV Graha Hunian Modern', category: 'Perakitan', description: 'Minta panduan memasang laci meja.', status: 'Selesai', daysAgo: 33, by: 'pelanggan' },
  ];
  return tickets.map((ticket, index) => {
    const id = tickets.length - index;
    const openedAtMs = nowMs - ticket.daysAgo * DAY_MS;
    const resolvedAtMs = ticket.status === 'Selesai' ? openedAtMs + 2 * DAY_MS : null;
    return {
      id,
      ticketCode: `CMP-TKT-${String(id).padStart(4, '0')}`,
      companyId: db.b2bCompanies.find((c) => c.ptName === ticket.ptName)?.id || 0,
      ptName: ticket.ptName,
      category: ticket.category,
      description: ticket.description,
      status: ticket.status,
      openedAt: label(openedAtMs),
      openedAtMs,
      resolvedAt: resolvedAtMs ? label(resolvedAtMs) : undefined,
      resolvedAtMs,
      assignedTo: 'A',
      createdBy: ticket.by,
    };
  });
}

/** Fills only the parts that are still empty, so data people entered is never touched. */
export function applyDemoData(db: ServerCrmDatabase, nowMs: number): void {
  if (db.orders.length === 0) {
    addOrders(db, nowMs);
    addCompanyLinks(db, nowMs);
  }
  if (db.websitePromos.length === 0) db.websitePromos = buildPromos(nowMs);
  if (db.emailCampaigns.length === 0) db.emailCampaigns = buildCampaigns(db, nowMs);
  if (db.websiteEngagementEvents.length === 0) db.websiteEngagementEvents = buildEvents(db, nowMs);
  if (db.customerSurveys.length === 0) db.customerSurveys = buildSurveys(db, nowMs);
  if (db.customerComplaints.length === 0) db.customerComplaints = buildComplaints(db, nowMs);
  db.demoDataAdded = true;
}

export const DEMO_FEEDBACK = [
  { title: 'Tambah kursi di ruang istirahat', category: 'Fasilitas kerja', message: 'Saat jam makan siang kursinya sering kurang.' },
  { title: 'Rapat pagi dibuat lebih singkat', category: 'Saran', message: 'Cukup 15 menit supaya cepat mulai kerja.' },
  { title: 'Foto produk dari lokasi pelanggan', category: 'Ide dan inovasi', message: 'Bisa dipakai untuk konten Instagram toko.' },
] as const;
