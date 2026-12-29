import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  MessageSquareText,
  Package,
  ShieldCheck,
} from 'lucide-react';
import { RuangrupaCrmDatabase, ThemeTokens } from '../types/crm';
import { apiClient } from '../utils/apiClient';

export type HomeTarget =
  | 'crm:orders'
  | 'crm:followups'
  | 'crm:voice'
  | 'crm:prospects'
  | 'crm:packages'
  | 'crm:early_warning'
  | 'admin:employees';

interface HomeTodayModuleProps {
  t: ThemeTokens;
  db: RuangrupaCrmDatabase;
  isAdmin: boolean;
  userName: string;
  attentionCount: number;
  onOpen: (target: HomeTarget) => void;
}

const LOW_STOCK_LIMIT = 5;

/** First screen for staff & admin: what needs doing now, most urgent first. */
export function HomeTodayModule({
  t,
  db,
  isAdmin,
  userName,
  attentionCount,
  onOpen,
}: HomeTodayModuleProps) {
  const [ptRequests, setPtRequests] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    apiClient
      .getCompanyLinks()
      .then((res) => setPtRequests(res.links.filter((l) => l.requestedPtName).length))
      .catch(() => setPtRequests(0));
  }, [isAdmin]);

  const now = Date.now();
  const unpaid = (db.orders || []).filter((o) => o.paymentStatus === 'Menunggu Pembayaran').length;
  const late = db.workSchedules.filter((s) => s.status !== 'Selesai' && now > s.deadlineMs).length;
  const complaints = (db.customerComplaints || []).filter((c) => c.status !== 'Selesai').length;
  const lowStock = db.products.filter((p) => p.stock <= LOW_STOCK_LIMIT).length;
  const newLeads = db.b2bCompanies.filter(
    (c) => !c.isCustomer && !c.isArchived && c.prospectStatus === 'Follow Up'
  ).length;

  const tasks: Array<{
    show: boolean;
    title: string;
    help: string;
    target: HomeTarget;
    Icon: typeof Package;
  }> = [
    {
      show: unpaid > 0,
      title: `${unpaid} pesanan menunggu pembayaran`,
      help: isAdmin
        ? 'Cek uangnya sudah masuk, lalu konfirmasi pesanannya.'
        : 'Lihat pesanannya. Konfirmasi pembayaran dilakukan Admin.',
      target: 'crm:orders',
      Icon: ClipboardList,
    },
    {
      show: ptRequests > 0,
      title: `${ptRequests} permintaan diskon perusahaan`,
      help: 'Setujui atau tolak supaya pelanggan tahu diskonnya.',
      target: 'admin:employees',
      Icon: ShieldCheck,
    },
    {
      show: complaints > 0,
      title: `${complaints} keluhan pelanggan belum selesai`,
      help: 'Baca keluhannya, lalu tangani.',
      target: 'crm:voice',
      Icon: MessageSquareText,
    },
    {
      show: late > 0,
      title: `${late} jadwal tim sudah lewat batas waktu`,
      help: 'Selesaikan atau tandai yang sudah beres.',
      target: 'crm:followups',
      Icon: AlertTriangle,
    },
    {
      show: newLeads > 0,
      title: `${newLeads} calon pelanggan perlu dihubungi`,
      help: 'Telepon atau kirim WhatsApp, lalu perbarui statusnya.',
      target: 'crm:prospects',
      Icon: Building2,
    },
    {
      show: attentionCount > 0,
      title: `${attentionCount} peringatan soal pelanggan`,
      help: 'Misalnya sudah lama tidak belanja atau punya keluhan.',
      target: 'crm:early_warning',
      Icon: AlertTriangle,
    },
    {
      show: lowStock > 0,
      title: `${lowStock} produk stoknya tinggal sedikit`,
      help: `Stok ${LOW_STOCK_LIMIT} atau kurang. Tambah stok bila perlu.`,
      target: 'crm:packages',
      Icon: Package,
    },
  ];
  const visible = tasks.filter((task) => task.show);

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h2 className="text-xl font-extrabold tracking-tight">Halo, {userName}</h2>
        <p className={`text-sm ${t.textSec}`}>
          {visible.length > 0
            ? 'Ini yang perlu dikerjakan. Klik salah satu untuk membukanya.'
            : 'Semua beres. Tidak ada yang perlu dikerjakan sekarang.'}
        </p>
      </div>

      {visible.length > 0 ? (
        <ul className="space-y-2.5">
          {visible.map(({ title, help, target, Icon }) => (
            <li key={title}>
              <button
                type="button"
                onClick={() => onOpen(target)}
                className={`w-full text-left p-4 rounded-2xl border ${t.border} ${t.surface} hover:border-[#9A6B3F] flex items-center gap-3.5 transition-colors`}
              >
                <Icon className="w-5 h-5 shrink-0 text-[#9A6B3F] dark:text-[#D6AE80]" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-extrabold">{title}</span>
                  <span className={`block text-sm ${t.textSec}`}>{help}</span>
                </span>
                <ChevronRight className={`w-5 h-5 shrink-0 ${t.textSec}`} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <CheckCircle2 className="w-10 h-10 text-emerald-700 dark:text-emerald-400" />
      )}
    </div>
  );
}
