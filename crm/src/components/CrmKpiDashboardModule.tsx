import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Info,
  Search,
  ShoppingBag,
  Smile,
} from 'lucide-react';
import {
  CUSTOMER_SOURCES,
  CustomerSource,
  LoyaltyTier,
  MagnumCrmDatabase,
  ThemeTokens,
} from '../types/crm';
import { formatIdr } from '../data/seedData';
import { apiClient } from '../utils/apiClient';
import {
  computeFullCrmKpiSuite,
  isCompletedPaidOrder,
  KpiPeriodPreset,
  resolvePeriodWindow,
} from '../utils/crmKpiEngine';
import { GlinCard } from './GlinUiPrimitives';
import { BreakdownProgressBars, TremorBarChart, TremorLineChart } from './TremorCharts';

interface UnifiedKpiPurchaseRow {
  orderNumber: string;
  ptName: string;
  productLabel: string;
  qty: number;
  infoSource: string;
  loyaltyTier: LoyaltyTier;
  discountPercent: number;
  grossAmountIdr: number;
  discountAmountIdr: number;
  netAmountIdr: number;
  paymentStatus: string;
  isKpiValid: boolean;
  isStorefront: boolean;
  orderDate: string;
  orderDateMs: number;
}

interface CrmKpiDashboardModuleProps {
  t: ThemeTokens;
  db: MagnumCrmDatabase;
  isAdmin: boolean;
  onDbUpdated: (nextDb: MagnumCrmDatabase) => void;
  onShowToast: (msg: string) => void;
}

export default function CrmKpiDashboardModule({
  t,
  db,
  onDbUpdated,
  onShowToast,
}: CrmKpiDashboardModuleProps) {
  const [period, setPeriod] = useState<KpiPeriodPreset>('all');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 89);
    return d.toISOString().slice(0, 10);
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [segment, setSegment] = useState<'ALL' | LoyaltyTier | CustomerSource>('ALL');
  const [selectedMetricKey, setSelectedMetricKey] = useState<string>('new_customers');
  const [selectedChartIdx, setSelectedChartIdx] = useState<number | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const [tableStatusFilter, setTableStatusFilter] = useState<
    'ALL' | 'KPI_VALID' | 'PENDING' | 'CANCELED'
  >('ALL');

  // Isi Nilai Kepuasan riil untuk KPI #6
  const [showSurveyDrawer, setShowSurveyDrawer] = useState(false);
  const activeCompanies = useMemo(
    () => db.b2bCompanies.filter((c) => !c.isArchived),
    [db.b2bCompanies]
  );
  const [survCompanyId, setSurvCompanyId] = useState<number>(activeCompanies[0]?.id || 0);
  const [survCsat, setSurvCsat] = useState(5);
  const [survComment, setSurvComment] = useState('');

  const suite = useMemo(
    () =>
      computeFullCrmKpiSuite(db, {
        period,
        customStart,
        customEnd,
        segment,
      }),
    [db, period, customStart, customEnd, segment]
  );

  const inspectedMetric = useMemo(() => {
    return (
      suite.mainKpis.find((m) => m.key === selectedMetricKey) ||
      suite.mainKpis[0] ||
      null
    );
  }, [suite, selectedMetricKey]);

  const trendLineData = useMemo(
    () =>
      suite.trendSeries.map((pt) => ({
        label: pt.label,
        value: pt.ordersCount,
        secondaryValue: pt.newCustomers,
      })),
    [suite.trendSeries]
  );

  const revenueBarData = useMemo(
    () =>
      suite.trendSeries.map((pt) => ({
        label: pt.label,
        value: pt.revenueIdr,
      })),
    [suite.trendSeries]
  );

  const sourceBars = useMemo(
    () =>
      suite.sourceDistribution.map((s, idx) => ({
        key: s.source,
        label: s.source,
        sublabel: s.revenueIdr > 0 ? formatIdr(s.revenueIdr) : 'Belum ada transaksi berhasil',
        value: s.count,
        formattedValue: `${s.count} PT`,
        color: idx === 0 ? '#9A6B3F' : idx === 1 ? '#C59B6D' : '#6E685F',
      })),
    [suite.sourceDistribution]
  );

  const tierBars = useMemo(
    () =>
      suite.tierDistribution.map((item) => ({
        key: item.tier,
        label: `${item.tier} (${item.discountPercent}%)`,
        sublabel: `${item.pct.toFixed(1)}% dari pelanggan B2B resmi`,
        value: item.count,
        formattedValue: `${item.count} PT`,
        color:
          item.tier === 'Gold'
            ? '#B58432'
            : item.tier === 'Silver'
            ? '#7D8490'
            : item.tier === 'Copper'
            ? '#B86E43'
            : '#8E887E',
      })),
    [suite.tierDistribution]
  );

  // Unified automatic KPI purchase table (B2B + Storefront orders, deduplicated by orderNumber)
  const kpiPurchaseRows = useMemo<UnifiedKpiPurchaseRow[]>(() => {
    const windowRange = resolvePeriodWindow(
      period,
      customStart,
      customEnd,
      db.b2bCompanies
    );
    const seen = new Set<string>();
    const rows: UnifiedKpiPurchaseRow[] = [];

    for (const company of db.b2bCompanies) {
      if (company.isArchived) continue;
      const tierVal: LoyaltyTier = company.loyaltyTier || 'Reguler';
      const srcVal = company.customerSource || 'Belum Diketahui';

      if (segment !== 'ALL') {
        const isTierMatch = tierVal === segment;
        const isSrcMatch = srcVal === segment;
        if (!isTierMatch && !isSrcMatch) continue;
      }

      for (const order of company.orders || []) {
        const key = String(order.orderNumber || '').trim();
        if (!key || seen.has(key)) continue;
        const orderMs = Number(order.orderDateMs || 0);
        if (period !== 'all' && orderMs > 0) {
          if (orderMs < windowRange.startMs || orderMs > windowRange.endMs) continue;
        }
        seen.add(key);

        const isStorefront =
          key.startsWith('ORD-RRL-') ||
          (order.notes || '').toLowerCase().includes('storefront') ||
          (order.notes || '').toLowerCase().includes('sumber info:');

        rows.push({
          orderNumber: key,
          ptName: company.ptName,
          productLabel: order.productName,
          qty: Number(order.qty) || 0,
          infoSource: srcVal,
          loyaltyTier: order.loyaltyTierAtOrder || tierVal,
          discountPercent: Number(order.discountPercent) || 0,
          grossAmountIdr: Number(order.grossAmountIdr) || 0,
          discountAmountIdr: Number(order.discountFixedIdr) || 0,
          netAmountIdr: Number(order.netAmountIdr) || 0,
          paymentStatus: order.paymentStatus,
          isKpiValid: isCompletedPaidOrder(order),
          isStorefront,
          orderDate: order.orderDate || order.createdAt || '-',
          orderDateMs: orderMs,
        });
      }
    }

    // Fallback for any unlinked storefront orders in db.orders
    for (const sOrder of db.orders || []) {
      const key = String(sOrder.orderNumber || '').trim();
      if (!key || seen.has(key)) continue;
      const orderMs = Number(sOrder.createdAtMs || 0);
      if (period !== 'all' && orderMs > 0) {
        if (orderMs < windowRange.startMs || orderMs > windowRange.endMs) continue;
      }
      const tierVal: LoyaltyTier = sOrder.loyaltyTierAtOrder || 'Reguler';
      const srcVal = sOrder.infoSource || 'Belum Diketahui';
      if (segment !== 'ALL' && tierVal !== segment && srcVal !== segment) continue;

      seen.add(key);
      const totalQty = (sOrder.items || []).reduce((acc, it) => acc + (Number(it.qty) || 0), 0);
      const firstLabel =
        sOrder.items && sOrder.items.length > 0
          ? sOrder.items.length > 1
            ? `${sOrder.items[0].name} (+${sOrder.items.length - 1} item)`
            : sOrder.items[0].name
          : 'Produk Furnitur';
      const gross = Number(sOrder.grossSubtotalAmount || sOrder.subtotalAmount || sOrder.totalAmount) || 0;
      const disc = Number(sOrder.discountAmount) || 0;
      const net = Math.max(0, gross - disc);

      rows.push({
        orderNumber: key,
        ptName: sOrder.companyName || sOrder.customerName || 'Pelanggan Storefront',
        productLabel: firstLabel,
        qty: totalQty,
        infoSource: srcVal,
        loyaltyTier: tierVal,
        discountPercent: Number(sOrder.loyaltyDiscountPercent) || 0,
        grossAmountIdr: gross,
        discountAmountIdr: disc,
        netAmountIdr: net,
        paymentStatus: sOrder.paymentStatus,
        isKpiValid: isCompletedPaidOrder({ paymentStatus: sOrder.paymentStatus }),
        isStorefront: true,
        orderDate: sOrder.createdAt || '-',
        orderDateMs: orderMs,
      });
    }

    rows.sort((a, b) => b.orderDateMs - a.orderDateMs);
    return rows;
  }, [db.b2bCompanies, db.orders, period, customStart, customEnd, segment]);

  const filteredKpiRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return kpiPurchaseRows.filter((row) => {
      if (tableStatusFilter === 'KPI_VALID' && !row.isKpiValid) return false;
      if (
        tableStatusFilter === 'PENDING' &&
        row.paymentStatus !== 'Menunggu Pembayaran'
      ) {
        return false;
      }
      if (tableStatusFilter === 'CANCELED' && row.paymentStatus !== 'Dibatalkan') {
        return false;
      }
      if (!q) return true;
      return (
        row.orderNumber.toLowerCase().includes(q) ||
        row.ptName.toLowerCase().includes(q) ||
        row.productLabel.toLowerCase().includes(q) ||
        row.infoSource.toLowerCase().includes(q) ||
        row.loyaltyTier.toLowerCase().includes(q)
      );
    });
  }, [kpiPurchaseRows, tableSearch, tableStatusFilter]);

  const tableSummary = useMemo(() => {
    let grossTotal = 0;
    let discountTotal = 0;
    let netTotal = 0;
    let kpiValidNet = 0;
    let kpiValidCount = 0;
    for (const row of filteredKpiRows) {
      grossTotal += row.grossAmountIdr;
      discountTotal += row.discountAmountIdr;
      netTotal += row.netAmountIdr;
      if (row.isKpiValid) {
        kpiValidNet += row.netAmountIdr;
        kpiValidCount += 1;
      }
    }
    return {
      count: filteredKpiRows.length,
      kpiValidCount,
      grossTotal,
      discountTotal,
      netTotal,
      kpiValidNet,
    };
  }, [filteredKpiRows]);

  const handleSubmitSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!survCompanyId) {
      onShowToast('Pilih perusahaan pelanggan terlebih dahulu.');
      return;
    }
    try {
      const res = await apiClient.recordCustomerSurvey({
        companyId: survCompanyId,
        csatScore: survCsat,
        npsScore: survCsat >= 4 ? 9 : survCsat === 3 ? 7 : 4,
        cesScore: survCsat,
        comment: survComment.trim(),
      });
      onDbUpdated(res.db);
      setSurvComment('');
      setShowSurveyDrawer(false);
      onShowToast('Skor survei kepuasan (CSAT) berhasil disimpan.');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menyimpan survei.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Filters */}
      <GlinCard variant="matte" t={t} className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold">Angka Penting</h2>
            <p className={`text-[12px] ${t.textSec}`}>
              Periode: <strong>{suite.periodLabel}</strong> · Segmen:{' '}
              <strong>{suite.segmentLabel}</strong> · Pelanggan resmi:{' '}
              <strong className="font-mono">{suite.activeCustomersCount} PT</strong> · Pendapatan Bersih:{' '}
              <strong className="font-mono">{formatIdr(suite.realizedRevenueIdr)}</strong>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { k: 'all', l: 'Semua Periode' },
                { k: '30d', l: '30 Hari' },
                { k: '90d', l: '90 Hari' },
                { k: '1y', l: '1 Tahun' },
                { k: 'custom', l: 'Kustom' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => setPeriod(opt.k)}
                className={`px-2.5 py-1 rounded-lg text-[12px] font-bold border whitespace-nowrap ${
                  period === opt.k
                    ? 'bg-[#9A6B3F] text-[#FAF8F4] border-[#9A6B3F]'
                    : `${t.border} ${t.surfaceVar}`
                }`}
              >
                {opt.l}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={segment}
              onChange={(e) =>
                setSegment(e.target.value as 'ALL' | LoyaltyTier | CustomerSource)
              }
              aria-label="Filter Segmen KPI"
              className={`px-3 py-1.5 rounded-xl border ${t.border} ${t.inputBg}`}
            >
              <option value="ALL">Semua Segmen &amp; Sumber</option>
              <optgroup label="Tingkat Loyalitas B2B">
                <option value="Gold">Tier Gold (Diskon 15%)</option>
                <option value="Silver">Tier Silver (Diskon 7%)</option>
                <option value="Copper">Tier Copper (Diskon 3%)</option>
                <option value="Reguler">Tier Reguler (Diskon 0%)</option>
              </optgroup>
              <optgroup label="Asal Pelanggan">
                {CUSTOMER_SOURCES.map((src) => (
                  <option key={src} value={src}>
                    Sumber: {src}
                  </option>
                ))}
              </optgroup>
            </select>

            {period === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className={`px-2.5 py-1.5 rounded-lg border ${t.border} ${t.inputBg} font-mono`}
                />
                <span className={t.textSec}>s/d</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className={`px-2.5 py-1.5 rounded-lg border ${t.border} ${t.inputBg} font-mono`}
                />
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowSurveyDrawer((v) => !v)}
            className={`px-2.5 py-1.5 rounded-xl border text-[12px] font-bold inline-flex items-center gap-1 ${
              showSurveyDrawer
                ? 'bg-[#9A6B3F] text-[#FAF8F4] border-[#9A6B3F]'
                : `${t.border} ${t.surfaceVar}`
            }`}
          >
            <Smile className="w-3.5 h-3.5" />
            Isi Nilai Kepuasan
          </button>
        </div>

        {showSurveyDrawer && (
          <form onSubmit={handleSubmitSurvey} className={`p-3 rounded-xl border ${t.border} ${t.surfaceVar} space-y-2.5 text-xs`}>
            <p className="font-extrabold">Isi nilai kepuasan pelanggan (1–5)</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select
                value={survCompanyId}
                onChange={(e) => setSurvCompanyId(Number(e.target.value))}
                className={`sm:col-span-2 px-2.5 py-1.5 rounded-lg border ${t.border} ${t.inputBg}`}
              >
                {activeCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.ptName}
                  </option>
                ))}
              </select>
              <label className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg border border-black/10 dark:border-white/10">
                <span>Nilai (1–5)</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={survCsat}
                  onChange={(e) => setSurvCsat(Math.min(5, Math.max(1, Number(e.target.value) || 1)))}
                  className={`w-14 px-2 py-1 rounded border ${t.border} ${t.inputBg} font-mono text-center`}
                />
              </label>
              <button type="submit" className="py-1.5 px-3 rounded-lg bg-[#9A6B3F] text-[#FAF8F4] font-bold">
                Simpan
              </button>
            </div>
            <input
              value={survComment}
              onChange={(e) => setSurvComment(e.target.value)}
              placeholder="Catatan komentar pelanggan (opsional)"
              className={`w-full px-2.5 py-1.5 rounded-lg border ${t.border} ${t.inputBg}`}
            />
          </form>
        )}
      </GlinCard>

      {/* Strictly 6 Main CRM KPIs */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider">
            Ringkasan toko
          </h3>
          <span className={`text-[12px] ${t.textSec}`}>
            Klik salah satu untuk melihat cara hitungnya
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {suite.mainKpis.map((kpi) => {
            const isSel = inspectedMetric?.key === kpi.key;
            return (
              <button
                key={kpi.key}
                type="button"
                onClick={() => setSelectedMetricKey(kpi.key)}
                className={`text-left p-4 rounded-2xl border transition-all space-y-1.5 ${
                  isSel
                    ? 'border-[#9A6B3F] bg-[#9A6B3F]/10 shadow-sm'
                    : `${t.border} ${t.surface} hover:border-[#9A6B3F]/60`
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className={`text-[12px] font-bold ${t.primary}`}>{kpi.label}</span>
                  <Info className={`w-3.5 h-3.5 shrink-0 ${t.textSec}`} />
                </div>
                <p className="text-lg font-extrabold font-mono tabular-nums">
                  {kpi.displayValue}
                </p>
                <p className={`text-[12px] leading-snug ${t.textSec}`}>
                  {kpi.formula}
                </p>
                <div className="flex items-center justify-between gap-1 pt-1 border-t border-black/5 dark:border-white/5 text-[12px]">
                  <span className={t.textSec}>Dari {kpi.sampleSize} data</span>
                  <span className="font-mono truncate">{kpi.deltaLabel}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Formula & Calculation Detail Card */}
      {inspectedMetric && (
        <GlinCard variant="matte" t={t} className="p-4 space-y-1.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-extrabold">
              Detail Perhitungan: {inspectedMetric.label} ({inspectedMetric.displayValue})
            </span>
            <span className={`font-mono text-[12px] ${t.primary}`}>
              {inspectedMetric.category} · dari {inspectedMetric.sampleSize} data
            </span>
          </div>
          <p className={`text-[12px] ${t.textSec}`}>
            <strong>Rumus Sederhana:</strong> {inspectedMetric.formula}
          </p>
          <p className={`text-[12px] ${t.textSec}`}>
            <strong>Perhitungan Aktual:</strong> {inspectedMetric.calculationDetail}
          </p>
          <p className={`text-[12px] ${t.textSec}`}>
            <strong>Sumber Data &amp; Periode:</strong> {inspectedMetric.dataSource} ·{' '}
            {inspectedMetric.periodLabel}
          </p>
          {inspectedMetric.limitationNote && (
            <p className="text-[12px] font-semibold text-amber-800 dark:text-amber-300">
              Catatan: {inspectedMetric.limitationNote}
            </p>
          )}
        </GlinCard>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <GlinCard variant="matte" t={t} className="lg:col-span-6 p-4 space-y-3">
          <h3 className="text-xs font-extrabold flex items-center gap-1.5">
            <BarChart3 className={`w-4 h-4 ${t.primary}`} />
            Pesanan berhasil &amp; pelanggan baru
          </h3>
          <TremorLineChart
            t={t}
            data={trendLineData}
            selectedIndex={selectedChartIdx}
            onSelectPoint={(idx) => setSelectedChartIdx((prev) => (prev === idx ? null : idx))}
            primaryLabel="Transaksi Berhasil"
            secondaryLabel="Pelanggan baru"
            secondaryDashed
          />
        </GlinCard>

        <GlinCard variant="matte" t={t} className="lg:col-span-6 p-4 space-y-3">
          <h3 className="text-xs font-extrabold">Total Pendapatan Bersih per Sub-Periode</h3>
          <TremorBarChart
            t={t}
            data={revenueBarData}
            selectedIndex={selectedChartIdx}
            onSelectBar={(idx) => setSelectedChartIdx((prev) => (prev === idx ? null : idx))}
            primaryLabel="Pendapatan Bersih (IDR)"
          />
        </GlinCard>
      </div>

      {/* Tier Distribution + Source Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <GlinCard variant="matte" t={t} className="lg:col-span-6 p-4 space-y-3">
          <h3 className="text-xs font-extrabold">Tingkat diskon pelanggan</h3>
          <BreakdownProgressBars
            t={t}
            items={tierBars}
            emptyMessage="Belum ada pelanggan B2B resmi."
          />
        </GlinCard>

        <GlinCard variant="matte" t={t} className="lg:col-span-6 p-4 space-y-3">
          <h3 className="text-xs font-extrabold">Pembeli &amp; Pendapatan per Sumber (Periode Ini)</h3>
          <BreakdownProgressBars
            t={t}
            items={sourceBars}
            emptyMessage="Belum ada sumber customer yang tercatat."
          />
        </GlinCard>
      </div>

      {/* Automatic KPI Purchases & Transactions Table */}
      <GlinCard variant="matte" t={t} className="p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div>
            <h3 className="text-xs font-extrabold flex items-center gap-1.5">
              <ShoppingBag className={`w-4 h-4 ${t.primary}`} />
              Daftar pesanan
            </h3>
            <p className={`text-[12px] ${t.textSec}`}>
              Setiap pembelian dari Storefront pelanggan maupun B2B otomatis masuk ke tabel ini dan
              memperbarui 6 ringkasan KPI secara real-time.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative min-w-[190px]">
              <Search
                className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${t.textSec}`}
              />
              <input
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Cari order, PT, produk, sumber..."
                className={`w-full pl-8 pr-2.5 py-1.5 rounded-xl border ${t.border} ${t.inputBg} text-xs focus:outline-none focus:border-[#9A6B3F]`}
              />
            </div>
            <select
              value={tableStatusFilter}
              onChange={(e) =>
                setTableStatusFilter(
                  e.target.value as 'ALL' | 'KPI_VALID' | 'PENDING' | 'CANCELED'
                )
              }
              aria-label="Filter Status Transaksi KPI"
              className={`px-2.5 py-1.5 rounded-xl border ${t.border} ${t.inputBg} text-xs`}
            >
              <option value="ALL">Semua Status ({kpiPurchaseRows.length})</option>
              <option value="KPI_VALID">Sudah dihitung (Lunas/Termin)</option>
              <option value="PENDING">Menunggu Pembayaran</option>
              <option value="CANCELED">Dibatalkan</option>
            </select>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className={`p-2.5 rounded-xl border ${t.border} ${t.surfaceVar}`}>
            <p className={`text-[12px] ${t.textSec}`}>Total Transaksi</p>
            <p className="text-sm font-extrabold font-mono tabular-nums">
              {tableSummary.count} <span className={`text-[12px] font-normal ${t.textSec}`}>({tableSummary.kpiValidCount} dihitung)</span>
            </p>
          </div>
          <div className={`p-2.5 rounded-xl border ${t.border} ${t.surfaceVar}`}>
            <p className={`text-[12px] ${t.textSec}`}>Total Bruto</p>
            <p className="text-sm font-extrabold font-mono tabular-nums">
              {formatIdr(tableSummary.grossTotal)}
            </p>
          </div>
          <div className={`p-2.5 rounded-xl border ${t.border} ${t.surfaceVar}`}>
            <p className={`text-[12px] ${t.textSec}`}>Total Potongan Diskon</p>
            <p className="text-sm font-extrabold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
              -{formatIdr(tableSummary.discountTotal)}
            </p>
          </div>
          <div className={`p-2.5 rounded-xl border border-[#9A6B3F]/40 bg-[#9A6B3F]/10`}>
            <p className={`text-[12px] font-bold ${t.primary}`}>Total yang dihitung</p>
            <p className="text-sm font-extrabold font-mono tabular-nums">
              {formatIdr(tableSummary.kpiValidNet)}
            </p>
          </div>
        </div>

        <div className={`overflow-x-auto rounded-xl border ${t.border}`}>
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className={`${t.surfaceVar} border-b ${t.border}`}>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap">No. Order</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap">Nama PT / Perusahaan</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap">Produk &amp; Qty</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap">Sumber Info</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap">Tier &amp; Diskon</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap text-right">Harga Bruto</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap text-right">Potongan</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap text-right">Total Bersih</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap">Status</th>
                <th className="py-2.5 px-3 font-extrabold whitespace-nowrap">Tanggal</th>
              </tr>
            </thead>
            <tbody>
              {filteredKpiRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className={`py-8 text-center ${t.textSec}`}>
                    Belum ada transaksi pembelian yang cocok dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                filteredKpiRows.map((row) => (
                  <tr
                    key={row.orderNumber}
                    className={`border-b ${t.border} last:border-b-0 hover:bg-[#9A6B3F]/5`}
                  >
                    <td className="py-2 px-3 font-mono font-bold whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{row.orderNumber}</span>
                        {row.isStorefront && (
                          <span className="px-1.5 py-0.5 rounded bg-[#9A6B3F]/15 text-[#9A6B3F] dark:text-[#D6AE80] text-[12px] font-sans font-bold">
                            Web
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-3 font-semibold whitespace-nowrap">{row.ptName}</td>
                    <td className="py-2 px-3 max-w-[200px]">
                      <span className="truncate block" title={row.productLabel}>
                        {row.productLabel}
                      </span>
                      <span className={`text-[12px] font-mono ${t.textSec}`}>
                        {row.qty} unit
                      </span>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-md border ${t.border} ${t.surfaceVar} text-[12px] font-semibold`}
                      >
                        {row.infoSource}
                      </span>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap font-mono">
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[12px] font-bold ${
                          row.loyaltyTier === 'Gold'
                            ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                            : row.loyaltyTier === 'Silver'
                            ? 'bg-slate-400/20 text-slate-800 dark:text-slate-200'
                            : row.loyaltyTier === 'Copper'
                            ? 'bg-orange-500/20 text-orange-800 dark:text-orange-300'
                            : 'bg-stone-500/15 text-stone-700 dark:text-stone-300'
                        }`}
                      >
                        {row.loyaltyTier} ({row.discountPercent}%)
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                      {formatIdr(row.grossAmountIdr)}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right whitespace-nowrap text-emerald-700 dark:text-emerald-300">
                      {row.discountAmountIdr > 0 ? `-${formatIdr(row.discountAmountIdr)}` : formatIdr(0)}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums font-extrabold text-right whitespace-nowrap">
                      {formatIdr(row.netAmountIdr)}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[12px] font-bold ${
                          row.isKpiValid
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : row.paymentStatus === 'Menunggu Pembayaran'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-red-500/15 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {row.paymentStatus}
                      </span>
                    </td>
                    <td className={`py-2 px-3 whitespace-nowrap font-mono ${t.textSec}`}>
                      {row.orderDate}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredKpiRows.length > 0 && (
              <tfoot>
                <tr className={`${t.surfaceVar} border-t ${t.border} font-extrabold`}>
                  <td colSpan={5} className="py-2.5 px-3">
                    Total Ringkasan ({tableSummary.count} transaksi · {tableSummary.kpiValidCount} dihitung)
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatIdr(tableSummary.grossTotal)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-300">
                    -{formatIdr(tableSummary.discountTotal)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#9A6B3F] dark:text-[#D6AE80]">
                    {formatIdr(tableSummary.netTotal)}
                  </td>
                  <td colSpan={2} className={`py-2.5 px-3 text-[12px] font-semibold ${t.textSec}`}>
                    Dihitung: {formatIdr(tableSummary.kpiValidNet)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </GlinCard>
    </div>
  );
}
