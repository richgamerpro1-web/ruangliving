import { recomputeCompanyLoyaltyAndOrders } from './loyalty.ts';
import { inferProvinceFromCity } from './seed.ts';
import type {
  ServerB2bCompany,
  ServerB2bCompanyOrder,
  ServerCrmDatabase,
  ServerCustomerSource,
  ServerStoreOrder,
  ServerUserRecord,
} from './seed.ts';

/** Records a storefront order on the buyer's company, creating the company when it is new. */
export function syncStorefrontOrderToCompany(
  db: ServerCrmDatabase,
  order: ServerStoreOrder,
  authUser: ServerUserRecord
): ServerB2bCompany | null {
  const ptNameClean = (order.companyName || '').trim();
  if (ptNameClean.length < 2) return null;

  const nowMs = order.createdAtMs || Date.now();
  const isoDate = new Date(nowMs).toISOString().slice(0, 10);
  const companies = Array.isArray(db.b2bCompanies) ? db.b2bCompanies : [];
  const normalizedKey = ptNameClean.toLowerCase();

  let company = companies.find(
    (c) => !c.isArchived && c.ptName.trim().toLowerCase() === normalizedKey
  );

  const effectiveSource: ServerCustomerSource = order.infoSource || 'Belum Diketahui';

  if (!company) {
    const nextCompId = companies.reduce((m, c) => Math.max(m, Number(c.id) || 0), 0) + 1;
    company = {
      id: nextCompId,
      ptName: ptNameClean,
      brandName: ptNameClean,
      industry: 'Korporasi / Storefront',
      address: order.address,
      city: order.city || 'Jakarta',
      province: inferProvinceFromCity(order.city || 'Jakarta'),
      country: 'Indonesia',
      website: '',
      companyPhone: order.customerPhone,
      companyEmail: order.customerEmail,
      npwp: '',
      companySize: 'Menengah',
      leadSource:
        effectiveSource !== 'Belum Diketahui' ? effectiveSource : 'Website Storefront',
      customerSource: effectiveSource,
      firstTouchAttribution:
        effectiveSource !== 'Belum Diketahui' ? effectiveSource : 'Website Storefront',
      lastTouchAttribution:
        effectiveSource !== 'Belum Diketahui' ? effectiveSource : 'Website Storefront',
      loyaltyTier: 'Reguler',
      loyaltyDiscountPercent: 0,
      completedPurchaseCount: 0,
      interestedProduct: order.items.map((it) => it.name).join(', '),
      businessNeeds: 'Pembelian furnitur melalui Storefront Ruangrupa Living',
      estimatedValueIdr: Math.max(0, (order.totalAmount || 0) - (order.shippingFee || 0)),
      cooperationNotes: 'Perusahaan otomatis terdaftar saat transaksi checkout storefront.',
      assignedStaff: 'A',
      prospectStatus: 'Approve',
      initialCommunicationNote: `Transaksi pertama via Storefront (${order.orderNumber}).`,
      isCustomer: true,
      isArchived: false,
      approvedAt: isoDate,
      approvedAtMs: nowMs,
      convertedAt: order.createdAt,
      convertedBy: authUser.identifier,
      createdAt: order.createdAt,
      createdAtMs: nowMs,
      pics: [
        {
          id: 1,
          fullName: order.customerName,
          jobTitle: 'PIC Pembelian',
          department: 'Procurement',
          whatsappPhone: order.customerPhone,
          email: order.customerEmail,
          relationshipNotes: 'PIC otomatis dari checkout storefront.',
          isPrimary: true,
        },
      ],
      activities: [
        {
          id: 1,
          activityType: 'Audit',
          channel: effectiveSource !== 'Belum Diketahui' ? effectiveSource : 'Website',
          summary: `Registrasi Otomatis PT & Pembelian ${order.orderNumber}`,
          detail: `Customer (${authUser.identifier}) membeli melalui storefront atas nama ${ptNameClean}.`,
          isFollowUpDone: true,
          createdBy: authUser.identifier,
          createdAt: order.createdAt,
          createdAtMs: nowMs,
        },
      ],
      orders: [],
    };
    db.b2bCompanies = [company, ...companies];
  } else {
    // Ensure official B2B customer status so purchase enters KPI tables & summary
    company.isCustomer = true;
    company.prospectStatus = 'Approve';
    if (!company.approvedAt) {
      company.approvedAt = isoDate;
      company.approvedAtMs = nowMs;
    }
    if (
      effectiveSource !== 'Belum Diketahui' &&
      (!company.customerSource || company.customerSource === 'Belum Diketahui')
    ) {
      const prevSrc = company.customerSource || 'Belum Diketahui';
      company.customerSource = effectiveSource;
      company.leadSource = effectiveSource;
      company.lastTouchAttribution = effectiveSource;
      const hist = Array.isArray(company.sourceHistory) ? company.sourceHistory : [];
      company.sourceHistory = [
        {
          id: hist.reduce((m, h) => Math.max(m, h.id || 0), 0) + 1,
          previousSource: prevSrc,
          nextSource: effectiveSource,
          reason: `Dipilih saat checkout ${order.orderNumber}`,
          editedBy: authUser.identifier,
          editedAt: order.createdAt,
          editedAtMs: nowMs,
        },
        ...hist,
      ];
    }
  }

  const totalQty = order.items.reduce((s, it) => s + Math.max(1, it.qty || 1), 0);
  const productSummary =
    order.items.length === 1
      ? order.items[0].name
      : order.items.map((it) => `${it.name} (×${it.qty})`).join(', ');
  const netProductAmount = Math.max(0, (order.totalAmount || 0) - (order.shippingFee || 0));
  const grossProductAmount = Math.max(
    netProductAmount,
    Math.round(order.grossSubtotalAmount || order.subtotalAmount || netProductAmount)
  );
  const discountAmt = Math.max(0, Math.min(grossProductAmount, grossProductAmount - netProductAmount));
  const discountPct =
    typeof order.loyaltyDiscountPercent === 'number'
      ? order.loyaltyDiscountPercent
      : grossProductAmount > 0
      ? Math.round((discountAmt / grossProductAmount) * 100)
      : 0;

  const existingOrders = Array.isArray(company.orders) ? company.orders : [];
  const existingIdx = existingOrders.findIndex((o) => o.orderNumber === order.orderNumber);

  const b2bOrderPayload: ServerB2bCompanyOrder = {
    id:
      existingIdx >= 0
        ? existingOrders[existingIdx].id
        : existingOrders.reduce((m, o) => Math.max(m, o.id || 0), 0) + 1,
    orderNumber: order.orderNumber,
    productId: order.items[0]?.productId,
    productName: productSummary,
    qty: totalQty,
    grossAmountIdr: grossProductAmount,
    discountPercent: discountPct,
    discountFixedIdr: discountAmt,
    netAmountIdr: netProductAmount,
    paymentStatus: order.paymentStatus,
    orderDate: isoDate,
    orderDateMs: nowMs,
    notes: [
      `${order.channel || 'Storefront'} (${order.paymentMethod})`,
      effectiveSource !== 'Belum Diketahui' ? `Sumber info: ${effectiveSource}` : '',
      order.discountCode ? `Kode promo: ${order.discountCode}` : '',
      order.notes || '',
    ]
      .filter(Boolean)
      .join(' · '),
    couponCode: order.discountCode,
    loyaltyTierAtOrder: order.loyaltyTierAtOrder,
    loyaltyDiscountApplied: discountAmt > 0,
    createdBy: authUser.identifier,
    createdAt: order.createdAt,
  };

  if (existingIdx >= 0) {
    existingOrders[existingIdx] = b2bOrderPayload;
    company.orders = [...existingOrders];
  } else {
    company.orders = [b2bOrderPayload, ...existingOrders];
    const acts = Array.isArray(company.activities) ? company.activities : [];
    company.activities = [
      {
        id: acts.reduce((m, a) => Math.max(m, a.id || 0), 0) + 1,
        activityType: 'Communication',
        channel: effectiveSource !== 'Belum Diketahui' ? effectiveSource : 'Website',
        summary: `Pembelian Storefront ${order.orderNumber} (${order.paymentStatus})`,
        detail: `${productSummary} · Total Bersih Rp ${netProductAmount.toLocaleString('id-ID')}.`,
        isFollowUpDone: true,
        createdBy: authUser.identifier,
        createdAt: order.createdAt,
        createdAtMs: nowMs,
      },
      ...acts,
    ];
  }

  const recomputed = recomputeCompanyLoyaltyAndOrders(company, db.loyaltyConfig);
  const compIdx = db.b2bCompanies.findIndex((c) => c.id === company!.id);
  if (compIdx >= 0) {
    db.b2bCompanies[compIdx] = recomputed;
  }
  order.linkedCompanyId = recomputed.id;
  return recomputed;
}
