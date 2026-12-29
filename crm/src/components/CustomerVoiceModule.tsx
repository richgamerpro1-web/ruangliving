import React, { useState } from 'react';
import { CustomerComplaintRecord, RuangrupaCrmDatabase, ThemeTokens } from '../types/crm';
import { apiClient } from '../utils/apiClient';

interface CustomerVoiceModuleProps {
  t: ThemeTokens;
  db: RuangrupaCrmDatabase;
  onDbUpdated: (db: RuangrupaCrmDatabase) => void;
  onShowToast: (msg: string) => void;
}

const NEXT_STEP: Record<
  CustomerComplaintRecord['status'],
  { status: CustomerComplaintRecord['status']; label: string }
> = {
  Terbuka: { status: 'Diproses', label: 'Mulai tangani' },
  Diproses: { status: 'Selesai', label: 'Tandai selesai' },
  Selesai: { status: 'Diproses', label: 'Buka lagi' },
};

const STATUS_STYLE: Record<CustomerComplaintRecord['status'], string> = {
  Terbuka: 'bg-red-500/15 text-red-700 dark:text-red-300',
  Diproses: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  Selesai: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
};

/** Everything buyers send through "Bantuan" and "Beri Penilaian", in one place for the team. */
export function CustomerVoiceModule({
  t,
  db,
  onDbUpdated,
  onShowToast,
}: CustomerVoiceModuleProps) {
  const [tab, setTab] = useState<'complaints' | 'surveys'>('complaints');
  const [busyId, setBusyId] = useState<number | null>(null);
  const complaints = db.customerComplaints || [];
  const surveys = db.customerSurveys || [];
  const openCount = complaints.filter((c) => c.status !== 'Selesai').length;

  const moveOn = async (ticket: CustomerComplaintRecord) => {
    setBusyId(ticket.id);
    try {
      const { status } = NEXT_STEP[ticket.status];
      const res = await apiClient.updateCustomerComplaintStatus(ticket.id, status);
      onDbUpdated(res.db);
      onShowToast(`Keluhan ${ticket.ticketCode} sekarang: ${status}.`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menyimpan status keluhan.');
    } finally {
      setBusyId(null);
    }
  };

  const tabClass = (active: boolean) =>
    `px-4 py-2 rounded-xl border text-sm font-bold ${
      active ? 'bg-[#9A6B3F] border-[#9A6B3F] text-[#FAF8F4]' : `${t.border} ${t.surface}`
    }`;
  const cardClass = `p-4 rounded-2xl border ${t.border} ${t.surface} space-y-2 text-sm`;

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={tab === 'complaints'}
          onClick={() => setTab('complaints')}
          className={tabClass(tab === 'complaints')}
        >
          Keluhan ({openCount} belum selesai)
        </button>
        <button
          type="button"
          aria-pressed={tab === 'surveys'}
          onClick={() => setTab('surveys')}
          className={tabClass(tab === 'surveys')}
        >
          Penilaian ({surveys.length})
        </button>
      </div>

      {tab === 'complaints' &&
        (complaints.length === 0 ? (
          <p className={cardClass}>Belum ada keluhan.</p>
        ) : (
          complaints.map((ticket) => (
            <article key={ticket.id} className={cardClass}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-extrabold">{ticket.ptName}</h3>
                  <p className={t.textSec}>
                    {ticket.ticketCode} · {ticket.category} · {ticket.openedAt}
                  </p>
                </div>
                <span className={`px-3 py-1 rounded-lg font-bold ${STATUS_STYLE[ticket.status]}`}>
                  {ticket.status === 'Terbuka' ? 'Baru' : ticket.status}
                </span>
              </div>
              <p>{ticket.description}</p>
              <button
                type="button"
                disabled={busyId === ticket.id}
                onClick={() => moveOn(ticket)}
                className={`px-4 py-2 rounded-xl border ${t.border} font-bold hover:border-[#9A6B3F] disabled:opacity-60`}
              >
                {NEXT_STEP[ticket.status].label}
              </button>
            </article>
          ))
        ))}

      {tab === 'surveys' &&
        (surveys.length === 0 ? (
          <p className={cardClass}>Belum ada penilaian.</p>
        ) : (
          surveys.map((survey) => (
            <article key={survey.id} className={cardClass}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-extrabold">{survey.ptName}</h3>
                  <p className={t.textSec}>{survey.surveyDate}</p>
                </div>
                <strong>Nilai {survey.csatScore} dari 5</strong>
              </div>
              {survey.comment && <p>{survey.comment}</p>}
              <p className={t.textSec}>
                Mau merekomendasikan: {survey.npsScore}/10 · Kemudahan: {survey.cesScore}/5
              </p>
            </article>
          ))
        ))}
    </div>
  );
}
