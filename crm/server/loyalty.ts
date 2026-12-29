import {
  getServerLoyaltyTierByCount,
  normalizeServerLoyaltyTier,
  normalizeServerProspectStatus,
} from './seed.ts';
import type { ServerB2bCompany, ServerLoyaltyConfig } from './seed.ts';

export function recomputeCompanyLoyaltyAndOrders(
  comp: ServerB2bCompany,
  config?: ServerLoyaltyConfig
): ServerB2bCompany {
  const normalizedStatus = normalizeServerProspectStatus(comp.prospectStatus);
  const isCust = Boolean(comp.isCustomer);

  if (!isCust) {
    return {
      ...comp,
      prospectStatus: normalizedStatus,
      isCustomer: false,
      completedPurchaseCount: 0,
      loyaltyTier: 'Reguler',
      loyaltyDiscountPercent: 0,
      orders: [],
    };
  }

  const rawOrders = Array.isArray(comp.orders) ? comp.orders : [];
  const seenOrderKeys = new Set<string>();
  const cleanOrders = rawOrders
    .filter((ord) => {
      const k = String(ord.orderNumber || ord.id);
      if (seenOrderKeys.has(k)) return false;
      seenOrderKeys.add(k);
      return true;
    })
    .map((ord) => {
      const gross = Math.max(0, Math.round(Number(ord.grossAmountIdr) || 0));
      // Ensure discount is never applied twice: derive single effective discount capped to gross
      const rawPct = Math.min(80, Math.max(0, Number(ord.discountPercent) || 0));
      const computedDiscountFromPct = Math.round(gross * (rawPct / 100));
      const fixedFromOrder = Math.max(0, Math.round(Number(ord.discountFixedIdr) || 0));
      const singleDiscount = Math.min(
        gross,
        rawPct > 0 ? computedDiscountFromPct : fixedFromOrder
      );
      const net = Math.max(0, gross - singleDiscount);
      const loyaltyTierAtOrder = ord.loyaltyTierAtOrder
        ? normalizeServerLoyaltyTier(ord.loyaltyTierAtOrder)
        : undefined;
      return {
        ...ord,
        grossAmountIdr: gross,
        discountPercent: rawPct,
        discountFixedIdr: singleDiscount,
        netAmountIdr: net,
        loyaltyTierAtOrder,
        loyaltyDiscountApplied: Boolean(ord.loyaltyDiscountApplied || singleDiscount > 0),
      };
    });

  const completedPurchaseCount = cleanOrders.filter(
    (o) => o.paymentStatus !== 'Dibatalkan' && o.paymentStatus !== 'Menunggu Pembayaran'
  ).length;
  const tierInfo = getServerLoyaltyTierByCount(completedPurchaseCount, config);

  return {
    ...comp,
    prospectStatus: normalizedStatus,
    isCustomer: true,
    orders: cleanOrders,
    completedPurchaseCount,
    loyaltyTier: tierInfo.tier,
    loyaltyDiscountPercent: tierInfo.discountPercent,
  };
}
