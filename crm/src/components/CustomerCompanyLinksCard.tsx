import React, { useEffect, useState } from 'react';
import { CustomerCompanyLink, ThemeTokens } from '../types/crm';
import { apiClient } from '../utils/apiClient';

interface CustomerCompanyLinksCardProps {
  t: ThemeTokens;
  onShowToast: (msg: string) => void;
}

/** Admin review of which customer account may use which company's loyalty tier. */
export function CustomerCompanyLinksCard({ t, onShowToast }: CustomerCompanyLinksCardProps) {
  const [links, setLinks] = useState<CustomerCompanyLink[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient
      .getCompanyLinks()
      .then((res) => setLinks(res.links))
      .catch((err) =>
        onShowToast(err instanceof Error ? err.message : 'Gagal memuat akun pelanggan.')
      );
  }, [onShowToast]);

  const act = async (
    link: CustomerCompanyLink,
    action: 'approve' | 'reject' | 'unlink',
    doneMessage: string
  ) => {
    setBusy(true);
    try {
      const res = await apiClient.updateCompanyLink(link.userId, {
        action,
        ptName: link.requestedPtName,
      });
      setLinks(res.links);
      onShowToast(doneMessage);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal memperbarui akun pelanggan.');
    } finally {
      setBusy(false);
    }
  };

  const secondaryButton = `px-3 py-1.5 rounded-xl border ${t.border} ${t.surface} text-[12px] font-bold disabled:opacity-60`;

  return (
    <div className={`glass-surface p-3 rounded-2xl border ${t.border} space-y-2.5`}>
      <div>
        <h3 className="text-xs font-bold">Persetujuan PT Pelanggan</h3>
        <p className={`text-[12px] ${t.textSec}`}>
          Diskon tier perusahaan baru berlaku setelah Anda menyetujui akun pelanggannya
        </p>
      </div>
      {links.map((link) => (
        <div
          key={link.userId}
          className={`p-2.5 rounded-xl border ${t.border} ${t.surfaceVar} space-y-2 text-[12px]`}
        >
          <p className="font-bold">
            {link.fullName} <span className={`font-normal ${t.textSec}`}>({link.email})</span>
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>PT disetujui: {link.approvedPtName || 'belum ada'}</span>
            {link.approvedPtName && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(link, 'unlink', `Akses ${link.approvedPtName} dicabut.`)}
                className={secondaryButton}
              >
                Cabut Akses
              </button>
            )}
          </div>
          {link.requestedPtName && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-amber-700 dark:text-amber-300">
                Mengajukan: {link.requestedPtName}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act(link, 'approve', `${link.requestedPtName} disetujui.`)}
                  className="px-3 py-1.5 rounded-xl bg-[#9A6B3F] hover:bg-[#825730] text-[#FAF8F4] text-[12px] font-bold disabled:opacity-60"
                >
                  Setujui
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act(link, 'reject', 'Pengajuan ditolak.')}
                  className={secondaryButton}
                >
                  Tolak
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
