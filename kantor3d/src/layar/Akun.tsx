import { useState } from 'react';
import type { FormEvent } from 'react';
import { getServer, normalizeServer, setServer, shop, ShopError } from '../data/toko.ts';
import type { User } from '../data/toko.ts';
import { Sheet } from './Lembar.tsx';

export function Account({
  user,
  onSignIn,
  onSignOut,
  onServerChanged,
  say,
}: {
  user: User | null;
  onSignIn: (token: string, user: User) => void;
  onSignOut: () => void;
  onServerChanged: () => void;
  say: (text: string) => void;
}) {
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [server, setServerText] = useState(getServer());
  const [serverNote, setServerNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);

  const [reading, setReading] = useState<{ title: string; text: string } | null>(null);
  const showText = async (title: string, file: string) => {
    setReading({ title, text: await (await fetch(`./lisensi/${file}`)).text() });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) || '').trim();
    const password = String(form.get('password') || '');
    setBusy(true);
    setError('');
    try {
      const answer = isNew
        ? await shop.register({ fullName: text('name'), email: text('email'), phone: text('phone'), password })
        : await shop.login(text('email'), password);
      onSignIn(answer.token, answer.user);
      say(`Halo, ${answer.user.fullName}`);
    } catch (e) {
      setError((e as ShopError).message);
    }
    setBusy(false);
  };

  const saveServer = async (event: FormEvent) => {
    event.preventDefault();
    const origin = normalizeServer(server);
    if (!origin) {
      setServerNote({ ok: false, text: 'Alamat belum benar. Contoh: 192.168.1.5:3000' });
      return;
    }
    setChecking(true);
    setServerNote(null);
    try {
      const products = await shop.catalog(origin);
      const changed = origin !== getServer();
      setServer(origin);
      setServerText(origin);
      setServerNote({ ok: true, text: `Tersambung. Ada ${products.length} barang.` });
      if (changed) onServerChanged();
    } catch (e) {
      const problem = e as ShopError;
      setServerNote({
        ok: false,
        text:
          problem.status === 0
            ? 'Tidak tersambung. Pastikan toko sedang jalan dan HP memakai Wi-Fi yang sama.'
            : 'Alamat itu bukan alamat toko Ruangrupa.',
      });
    }
    setChecking(false);
  };

  return (
    <div className="page">
      <h1>Akun</h1>
      {user ? (
        <section className="panel">
          <strong>{user.fullName}</strong>
          <span className="stock">{user.email}</span>
          <button onClick={onSignOut}>Keluar</button>
        </section>
      ) : (
        <form className="panel" onSubmit={submit} key={String(isNew)}>
          <h2>{isNew ? 'Daftar akun baru' : 'Masuk'}</h2>
          {isNew && (
            <>
              <label className="field">
                <span>Nama lengkap</span>
                <input name="name" required minLength={3} maxLength={80} autoComplete="name" />
              </label>
              <label className="field">
                <span>Nomor WhatsApp</span>
                <input name="phone" type="tel" required pattern="[0-9+\- ]{8,20}" title="8 sampai 20 angka" autoComplete="tel" />
              </label>
            </>
          )}
          <label className="field">
            <span>{isNew ? 'Email' : 'Email atau username'}</span>
            <input
              name="email"
              type={isNew ? 'email' : 'text'}
              required
              autoCapitalize="none"
              autoComplete={isNew ? 'email' : 'username'}
            />
          </label>
          <label className="field">
            <span>Kata sandi{isNew && ' (minimal 8 karakter)'}</span>
            <input
              name="password"
              type="password"
              required
              minLength={isNew ? 8 : undefined}
              maxLength={100}
              autoComplete={isNew ? 'new-password' : 'current-password'}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary wide" disabled={busy}>
            {busy ? 'Sebentar…' : isNew ? 'Daftar' : 'Masuk'}
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setIsNew(!isNew);
              setError('');
            }}
          >
            {isNew ? 'Sudah punya akun? Masuk' : 'Belum punya akun? Daftar'}
          </button>
        </form>
      )}

      <form className="panel" onSubmit={saveServer}>
        <h2>Alamat toko</h2>
        <p className="hint">Alamat web CRM Ruangrupa. Pesanan dari aplikasi ini masuk ke sana.</p>
        <label className="field">
          <span>Alamat</span>
          <input
            value={server}
            onChange={(e) => setServerText(e.target.value)}
            placeholder="192.168.1.5:3000"
            inputMode="url"
            autoCapitalize="none"
            required
          />
        </label>
        {serverNote && (
          <p className={serverNote.ok ? 'ok' : 'error'} role="status">
            {serverNote.text}
          </p>
        )}
        <button disabled={checking}>{checking ? 'Mengecek…' : 'Simpan dan cek'}</button>
      </form>

      <section className="credits">
        <p>
          Denah kantor dikembangkan dari proyek blueprint3d (© 2015 FurnishUp Inc.,{' '}
          <button onClick={() => showText('Lisensi blueprint3d', 'blueprint3d-MIT.txt')}>lisensi MIT</button>
          ).{' '}
          <button onClick={() => showText('Kredit foto produk', 'KREDIT-FOTO.txt')}>Kredit foto produk</button> ·{' '}
          <button onClick={() => showText('Kredit bahan 3D', 'KREDIT-3D.txt')}>Kredit bahan 3D</button>
          .
        </p>
      </section>
      {reading && (
        <Sheet title={reading.title} onClose={() => setReading(null)}>
          <p className="long-text">{reading.text}</p>
        </Sheet>
      )}
    </div>
  );
}
