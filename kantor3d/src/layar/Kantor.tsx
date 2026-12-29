import {
  Footprints,
  Map as MapIcon,
  Maximize,
  Plus,
  RotateCw,
  Settings2,
  ShoppingCart,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findFreeSpot, hasModel, kindOf, refit, removeItem, tryMove } from '../denah/aturan.ts';
import type { PlacedItem } from '../denah/aturan.ts';
import { areaOf, pointInPolygon } from '../denah/floorplan.ts';
import { buildHouse, HOUSES } from '../denah/kantor.ts';
import { isRecord, useSaved } from '../data/simpan.ts';
import { photoOf, rupiah } from '../data/toko.ts';
import type { Product } from '../data/toko.ts';
import { HouseScene } from '../three/HouseScene.ts';
import type { ViewMode } from '../three/HouseScene.ts';
import { WOOD_FINISHES } from '../three/bahan.ts';
import type { WoodFinishId } from '../three/bahan.ts';
import { Sheet } from './Lembar.tsx';

interface HouseState {
  template: string;
  size: number;
  finish: WoodFinishId;
  items: PlacedItem[];
}

const put = (
  id: string,
  sku: string,
  x: number,
  z: number,
  rotation = 0,
  on?: string
): PlacedItem => ({ id, sku, x, z, rotation, on });

const TRAY_ORDER = ['meja', 'bawah-meja', 'atas-meja', 'biasa'];
const FACING_BACK = Math.PI;
const FIRST_HOUSE: HouseState = {
  template: 'besar',
  size: 1,
  finish: 'asli',
  // Every product of the catalogue has a place here
  items: [
    // Ruang tim
    ...[1.9, 4.2, 6.5].flatMap((x, i) => [
      put(`tim-meja-${i}`, 'RRL-MJK-05', x, 3.1),
      put(`tim-kursi-${i}`, 'RRL-EGZ-09', x + 0.1, 3.75, FACING_BACK),
      put(`tim-monitor-${i}`, 'RRL-MST-10', x + 0.05, 3.08, 0, `tim-meja-${i}`),
    ]),
    put('tim-meja-depan', 'RRL-MJK-05', 4.2, 6),
    put('tim-partisi', 'RRL-PTS-13', 4.2, 5.8, 0, 'tim-meja-depan'),
    put('tim-kursi-depan', 'RRL-EGZ-09', 4.3, 6.65, FACING_BACK),
    put('rak-arsip', 'RRL-RAD-14', 2.2, 0.27),
    put('rak-buku', 'RRL-RKB-01', 6.6, 0.25),
    put('laci-tim', 'RRL-LCI-06', 0.36, 5.9, Math.PI / 2),
    // Ruang rapat
    put('rapat-meja', 'RRL-MJT-02', 10.8, 1.45, Math.PI / 2),
    put('rapat-kursi-0', 'RRL-KRS-04', 9.4, 1.45, Math.PI / 2),
    put('rapat-kursi-1', 'RRL-KRS-04', 12.2, 1.45, -Math.PI / 2),
    // Ruang pimpinan
    put('pimpinan-meja', 'RRL-FDK-08', 10.6, 4.4),
    put('pimpinan-kursi', 'RRL-EGZ-09', 10.6, 5.2, FACING_BACK),
    put('pimpinan-lampu', 'RRL-LMP-07', 11.05, 4.3, 0, 'pimpinan-meja'),
    put('pimpinan-laci', 'RRL-MPD-12', 11.5, 4.4, FACING_BACK),
    put('pimpinan-pijakan', 'RRL-FTR-11', 9.6, 5.6),
    // Ruang istirahat
    put('istirahat-ranjang', 'RRL-TDR-03', 11, 7.4, -Math.PI / 2),
  ],
};

function isHouseState(value: unknown): boolean {
  return (
    isRecord(value) &&
    HOUSES.some((h) => h.id === value.template) &&
    typeof value.size === 'number' &&
    value.size >= 0.8 &&
    value.size <= 1.3 &&
    WOOD_FINISHES.some((f) => f.id === value.finish) &&
    Array.isArray(value.items) &&
    value.items.every(
      (i: unknown) =>
        isRecord(i) &&
        typeof i.id === 'string' &&
        hasModel(String(i.sku)) &&
        [i.x, i.z, i.rotation].every(Number.isFinite)
    )
  );
}

export function HouseScreen({
  active,
  products,
  toPlace,
  onPlaced,
  onAddToCart,
  onBuyAll,
  say,
}: {
  active: boolean;
  products: Product[];
  toPlace: string | null;
  onPlaced: () => void;
  onAddToCart: (product: Product) => void;
  onBuyAll: (counts: Map<string, number>) => void;
  say: (text: string) => void;
}) {
  const [state, setState] = useSaved<HouseState>('rr-tata-kantor-2', FIRST_HOUSE, isHouseState);
  const [past, setPast] = useState<HouseState[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<ViewMode>('atas');
  const container = useRef<HTMLDivElement>(null);
  const scene = useRef<HouseScene | null>(null);
  const house = useMemo(() => buildHouse(state.template, state.size), [state.template, state.size]);

  const change = (next: Partial<HouseState>) => {
    setPast((p) => [...p.slice(-29), state]);
    setState({ ...state, ...next });
  };
  // The scene lives longer than one render, so it reads the current version of this
  const changeRef = useRef(change);
  changeRef.current = change;

  useEffect(() => {
    try {
      const created = new HouseScene(container.current!, state.finish, {
        onSelect: setSelected,
        onMove: (items) => changeRef.current({ items }),
        onLoading: setLoading,
      });
      scene.current = created;
      if (import.meta.env.DEV) Object.assign(window, { kantor: created });
      return () => {
        created.dispose();
        scene.current = null;
      };
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => scene.current?.setHouse(house), [house]);
  useEffect(() => scene.current?.setMode(mode), [mode]);
  useEffect(() => scene.current?.setItems(state.items), [state.items]);
  useEffect(() => scene.current?.setFinish(state.finish), [state.finish]);
  useEffect(() => scene.current?.setSelected(selected), [selected, state.items]);

  const current = state.items.find((i) => i.id === selected);
  const currentProduct = current && products.find((p) => p.sku === current.sku);
  // Desks and chairs first: that is what an office starts with
  const placeable = products
    .filter((p) => hasModel(p.sku))
    .sort((a, b) => TRAY_ORDER.indexOf(kindOf(a.sku)) - TRAY_ORDER.indexOf(kindOf(b.sku)));
  const total = state.items.reduce(
    (sum, i) => sum + (products.find((p) => p.sku === i.sku)?.price || 0),
    0
  );
  const currentRoom =
    current &&
    house.labels.find((label) => {
      const room = house.rooms.find((r) => pointInPolygon({ x: current.x, y: current.z }, r.corners));
      return room && pointInPolygon(label, room.corners);
    });

  const add = (sku: string) => {
    if (!scene.current) return;
    const item: PlacedItem = { id: `${sku}-${Date.now()}`, sku, x: 0, z: 0, rotation: 0 };
    const spot = findFreeSpot(
      item,
      state.items,
      house,
      scene.current.footprintOf,
      scene.current.viewCenter()
    );
    if (!spot) {
      say('Kantor sudah penuh. Hapus barang atau besarkan kantor.');
      return;
    }
    change({ items: [...state.items, spot] });
    setSelected(spot.id);
  };

  useEffect(() => {
    if (!toPlace) return;
    add(toPlace);
    onPlaced();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toPlace]);

  const rotate = () => {
    if (!current || !scene.current) return;
    for (const quarter of [1, 2, 3]) {
      const items = tryMove(
        state.items,
        current.id,
        { x: current.x, z: current.z, rotation: current.rotation + (quarter * Math.PI) / 2 },
        house,
        scene.current.footprintOf
      );
      if (items) {
        change({ items });
        return;
      }
    }
    say('Tidak cukup ruang untuk memutar. Geser dulu.');
  };

  const remove = () => {
    if (!current || !scene.current) return;
    change({ items: removeItem(state.items, current.id, house, scene.current.footprintOf).items });
    setSelected(null);
  };

  const undo = () => {
    const previous = past[past.length - 1];
    if (!previous) return;
    setPast(past.slice(0, -1));
    setState(previous);
    if (!previous.items.some((i) => i.id === selected)) setSelected(null);
  };

  const changeHouse = (template: string, size: number) => {
    if (!scene.current) return;
    const result = refit(state.items, buildHouse(template, size), scene.current.footprintOf);
    change({ template, size, items: result.items });
    if (result.removed.length) {
      say(`${result.removed.length} barang tidak muat dan dikeluarkan. Ketuk Batalkan untuk kembali.`);
    }
  };

  const buyAll = () => {
    const counts = new Map<string, number>();
    for (const item of state.items) counts.set(item.sku, (counts.get(item.sku) || 0) + 1);
    onBuyAll(counts);
  };

  return (
    <div className="house" hidden={!active}>
      <div className="house-canvas" ref={container} />
      {loading && !failed && (
        <p className="house-loading" role="status">
          Memuat kantor…
        </p>
      )}
      {failed && <p className="house-failed">HP ini tidak bisa menampilkan 3D. Menu Belanja tetap bisa dipakai.</p>}

      <div className="house-top">
        <button className="pill" onClick={() => setSettingsOpen(true)}>
          <Settings2 size={18} aria-hidden />
          {HOUSES.find((h) => h.id === state.template)!.name}
        </button>
        <div className="house-tools">
          <button className="pill" onClick={() => setMode(mode === 'atas' ? 'dalam' : 'atas')}>
            {mode === 'atas' ? <Footprints size={18} aria-hidden /> : <MapIcon size={18} aria-hidden />}
            {mode === 'atas' ? 'Masuk' : 'Dari atas'}
          </button>
          <button className="icon-button" onClick={undo} disabled={!past.length} aria-label="Batalkan">
            <Undo2 size={20} />
          </button>
          <button className="icon-button" onClick={() => scene.current?.resetCamera()} aria-label="Lihat seluruh kantor">
            <Maximize size={20} />
          </button>
        </div>
      </div>

      <div className="house-bottom">
        {current ? (
          <div className="piece">
            <div className="piece-info">
              <div>
                <strong>{currentProduct?.name || 'Tidak dijual lagi'}</strong>
                <span>
                  {currentProduct && rupiah(currentProduct.price)}
                  {currentRoom && ` · ${currentRoom.name}`}
                </span>
              </div>
              <button className="text-button" onClick={() => setSelected(null)} data-tutup>
                Selesai
              </button>
            </div>
            <p className="hint">
              {mode === 'atas'
                ? 'Tahan barangnya di layar lalu geser.'
                : 'Untuk menggeser barang, pilih Dari atas.'}
            </p>
            <div className="piece-actions">
              <button onClick={rotate}>
                <RotateCw size={18} aria-hidden /> Putar
              </button>
              <button onClick={remove}>
                <Trash2 size={18} aria-hidden /> Hapus
              </button>
              <button
                className="primary"
                disabled={!currentProduct}
                onClick={() => currentProduct && onAddToCart(currentProduct)}
              >
                <ShoppingCart size={18} aria-hidden /> Beli
              </button>
            </div>
          </div>
        ) : mode === 'dalam' ? (
          <div className="walk">
            <p>
              <strong>Geser layar untuk melihat sekeliling.</strong> Ketuk lantai untuk berjalan, ketuk
              barang untuk melihat harganya.
            </p>
            <div className="chips">
              {house.labels.map((label) => (
                <button key={label.name} onClick={() => scene.current?.enterRoom(label)}>
                  {label.name}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {state.items.length > 0 && (
              <button className="buy-all" onClick={buyAll}>
                <span>
                  Beli semua isi kantor <small>{state.items.length} barang</small>
                </span>
                <strong>{rupiah(total)}</strong>
              </button>
            )}
            <div className="tray">
              {placeable.map((p) => (
                <button key={p.id} onClick={() => add(p.sku)} aria-label={`Taruh ${p.name}`}>
                  <img src={photoOf(p)} alt="" loading="lazy" />
                  <span className="tray-plus">
                    <Plus size={14} aria-hidden />
                  </span>
                  <span className="tray-name">{p.name}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {settingsOpen && (
        <Sheet title="Atur kantor" onClose={() => setSettingsOpen(false)}>
          <h3>Bentuk kantor</h3>
          <div className="choices">
            {HOUSES.map((h) => (
              <button
                key={h.id}
                aria-pressed={h.id === state.template}
                onClick={() => changeHouse(h.id, state.size)}
              >
                {h.name}
              </button>
            ))}
          </div>
          <label className="field">
            <span>
              Ukuran: sekitar {Math.round(house.rooms.reduce((sum, r) => sum + areaOf(r.interior), 0))} m²
            </span>
            <input
              type="range"
              min={0.8}
              max={1.3}
              step={0.1}
              value={state.size}
              onChange={(e) => changeHouse(state.template, Number(e.target.value))}
            />
          </label>
          <h3>Warna kayu</h3>
          <div className="choices">
            {WOOD_FINISHES.map((f) => (
              <button
                key={f.id}
                aria-pressed={f.id === state.finish}
                onClick={() => change({ finish: f.id })}
              >
                <i style={{ background: f.swatch }} /> {f.label}
              </button>
            ))}
          </div>
          <p className="hint">Warna ini hanya untuk melihat suasana, tidak ikut ke pesanan.</p>
          <button
            className="danger"
            disabled={!state.items.length}
            onClick={() => {
              change({ items: [] });
              setSelected(null);
              setSettingsOpen(false);
              say('Kantor dikosongkan. Ketuk Batalkan untuk kembali.');
            }}
          >
            <Trash2 size={18} aria-hidden /> Kosongkan kantor
          </button>
        </Sheet>
      )}
    </div>
  );
}
