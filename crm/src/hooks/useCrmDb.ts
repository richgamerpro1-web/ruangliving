import { useCallback, useEffect, useRef, useState } from 'react';
import { loadCrmDb, saveCrmDb, syncClientWorkNotifications } from '../data/seedData';
import type { RuangrupaCrmDatabase } from '../types/crm';
import { apiClient } from '../utils/apiClient';
import { applyDbChanges, diffDb, hasChanges } from '../utils/dbChanges';
import type { DbChanges } from '../utils/dbChanges';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface Batch {
  id: string;
  changes: DbChanges;
  sentDb: RuangrupaCrmDatabase;
}

const SAVE_DELAY_MS = 350;
const RETRY_DELAY_MS = 5000;

/**
 * Staff workspace data. The screen updates at once; only the differences from the last known
 * server copy are sent, one save at a time, and a save that fails is repeated until it arrives.
 */
export function useCrmDb(showToast: (msg: string) => void) {
  const [db, setDb] = useState<RuangrupaCrmDatabase>(() => loadCrmDb());
  const [dbLoading, setDbLoading] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const dbRef = useRef(db);
  const serverDbRef = useRef<RuangrupaCrmDatabase | null>(null);
  const unsentRef = useRef<Batch | null>(null);
  const timerRef = useRef<number | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  const show = useCallback((next: RuangrupaCrmDatabase) => {
    dbRef.current = next;
    setDb(next);
    saveCrmDb(next);
  }, []);

  /** Takes a fresh server copy and puts edits made since `since` back on top of it. */
  const accept = useCallback(
    (serverDb: RuangrupaCrmDatabase, since: RuangrupaCrmDatabase | null) => {
      const newer = since ? diffDb(since, dbRef.current) : null;
      serverDbRef.current = serverDb;
      show(newer && hasChanges(newer) ? applyDbChanges(serverDb, newer) : serverDb);
    },
    [show]
  );

  const isDirty = useCallback(
    () =>
      unsentRef.current !== null ||
      (serverDbRef.current !== null && hasChanges(diffDb(serverDbRef.current, dbRef.current))),
    []
  );

  const enqueue = useCallback((job: () => Promise<void>): Promise<void> => {
    queueRef.current = queueRef.current.then(job, job);
    return queueRef.current;
  }, []);

  const scheduleRef = useRef<(delayMs: number) => void>(() => {});

  const saveJob = useCallback(async () => {
    while (serverDbRef.current && isDirty()) {
      const batch: Batch = unsentRef.current ?? {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        changes: diffDb(serverDbRef.current, dbRef.current),
        sentDb: dbRef.current,
      };
      unsentRef.current = batch;
      setSaveState('saving');
      try {
        const res = await apiClient.saveCrmChanges(batch.id, batch.changes);
        unsentRef.current = null;
        accept(res.db, batch.sentDb);
        setSaveState('saved');
      } catch (err) {
        const status = (err as { status?: number }).status;
        setSaveState('error');
        if (status === 400 || status === 413) {
          // The server will never take this one: say so and show what is really stored
          unsentRef.current = null;
          showToast(`Tidak tersimpan: ${(err as Error).message}`);
          accept(serverDbRef.current, null);
        } else if (status === 401 || status === 403) {
          showToast('Belum tersimpan: sesi Anda sudah habis. Keluar, lalu masuk lagi.');
        } else {
          showToast('Belum tersimpan. Dicoba lagi otomatis, jangan tutup halaman ini.');
          scheduleRef.current(RETRY_DELAY_MS);
        }
        return;
      }
    }
  }, [accept, isDirty, showToast]);

  const schedule = useCallback(
    (delayMs: number) => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void enqueue(saveJob);
      }, delayMs);
    },
    [enqueue, saveJob]
  );
  scheduleRef.current = schedule;

  const flushChanges = useCallback(() => enqueue(saveJob), [enqueue, saveJob]);

  const hydrateInternalCrm = useCallback(
    () =>
      enqueue(async () => {
        await saveJob();
        if (unsentRef.current) return;
        setDbLoading(true);
        try {
          const res = await apiClient.getInternalCrmDb();
          accept(res.db, serverDbRef.current);
        } catch {
          showToast('Tidak bisa mengambil data terbaru dari server.');
        } finally {
          setDbLoading(false);
        }
      }),
    [accept, enqueue, saveJob, showToast]
  );

  const commitDbUpdate = useCallback(
    (
      updater: (prev: RuangrupaCrmDatabase) => RuangrupaCrmDatabase,
      immediateSync = false
    ) => {
      if (!serverDbRef.current) {
        showToast('Belum tersambung ke server, jadi perubahan tidak disimpan. Coba lagi sebentar.');
        void hydrateInternalCrm();
        return;
      }
      const next = updater(dbRef.current);
      show({
        ...next,
        workNotifications: syncClientWorkNotifications(next.workSchedules, next.workNotifications),
      });
      schedule(immediateSync ? 0 : SAVE_DELAY_MS);
    },
    [hydrateInternalCrm, schedule, show, showToast]
  );

  /** Reply of another route. When own edits are on their way, fetch again in turn instead. */
  const handleDbSynced = useCallback(
    (serverDb: RuangrupaCrmDatabase) => {
      if (isDirty()) void hydrateInternalCrm();
      else accept(serverDb, null);
    },
    [accept, hydrateInternalCrm, isDirty]
  );

  const replaceWithServerDb = useCallback(
    (serverDb: RuangrupaCrmDatabase) => {
      unsentRef.current = null;
      accept(serverDb, null);
    },
    [accept]
  );

  const forgetServerDb = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    unsentRef.current = null;
    serverDbRef.current = null;
    setSaveState('idle');
  }, []);

  useEffect(() => {
    if (saveState !== 'saved') return;
    const timer = window.setTimeout(() => setSaveState('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (isDirty()) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);

  return {
    db,
    dbLoading,
    saveState,
    commitDbUpdate,
    hydrateInternalCrm,
    handleDbSynced,
    replaceWithServerDb,
    forgetServerDb,
    flushChanges,
  };
}
