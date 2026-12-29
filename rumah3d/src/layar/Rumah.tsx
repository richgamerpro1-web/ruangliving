import {
  Maximize,
  Plus,
  RotateCw,
  Settings2,
  ShoppingCart,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findFreeSpot, hasModel, refit, removeItem, tryMove } from '../denah/aturan.ts';
import type { PlacedItem } from '../denah/aturan.ts';
import { areaOf, pointInPolygon } from '../denah/floorplan.ts';
import { buildHouse, HOUSES } from '../denah/rumah.ts';
import { isRecord, useSaved } from '../data/simpan.ts';
import { photoOf, rupiah } from '../data/toko.ts';
import type { Product } from '../data/toko.ts';
import { HouseScene } from '../three/HouseScene.ts';
import { WOOD_FINISH_PRESETS } from '../three/materials.ts';
import type { WoodFinishId } from '../three/materials.ts';
import { Sheet } from './Lembar.tsx';

interface HouseState {
  template: string;
  size: number;
  finish: WoodFinishId;
  items: PlacedItem[];
}

const put = (sku: string, x: number, z: number, rotation = 0, on?: string): PlacedItem => ({
  id: `awal-${sku}`,
  sku,
  x,
  z,
  rotation,
  on,
});

const FIRST_HOUSE: HouseState = {
  template: 'rumah',
  size: 1,
  finish: 'oak',
  items: [
    put('RRL-RKB-01', 1.1, 0.45),
    put('RRL-MJT-02', 2.3, 3.4),
    put('RRL-KRS-04', 0.9, 3.4, Math.PI / 2),
    put('RRL-TDR-03', 6.2, 1.35),
    put('RRL-MJK-05', 6.6, 4),
    put('RRL-EGZ-09', 6.6, 4.85, Math.PI),
    put('RRL-LMP-07', 7.05, 4, 0, 'awal-RRL-MJK-05'),
  ],
};

function isHouseState(value: unknown): boolean {
  return (
    isRecord(value) &&
    HOUSES.some((h) => h.id === value.template) &&
    typeof value.size === 'number' &&
    value.size >= 0.8 &&
    value.size <= 1.3 &&
    String(value.finish) in WOOD_FINISH_PRESETS &&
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
  const [state, setState] = useSaved<HouseState>('rr-rumah', FIRST_HOUSE, isHouseState);
  const [past, setPast] = useState<HouseState[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [failed, setFailed] = useState(false);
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
      });
      scene.current = created;
      if (import.meta.env.DEV) Object.assign(window, { rumah: created });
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
  useEffect(() => scene.current?.setItems(state.items), [state.items]);
  useEffect(() => scene.current?.setFinish(state.finish), [state.finish]);
  useEffect(() => scene.current?.setSelected(selected), [selected, state.items]);

  const current = state.items.find((i) => i.id === selected);
  const currentProduct = current && products.find((p) => p.sku === current.sku);
  const placeable = products.filter((p) => hasModel(p.sku));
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
      say('Rumah sudah penuh. Hapus barang atau besarkan rumah.');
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
      {failed && <p className="house-failed">HP ini tidak bisa menampilkan 3D. Menu Belanja tetap bisa dipakai.</p>}

      <div className="house-top">
        <button className="pill" onClick={() => setSettingsOpen(true)}>
          <Settings2 size={18} aria-hidden />
          {HOUSES.find((h) => h.id === state.template)!.name}
        </button>
        <div className="house-tools">
          <button className="icon-button" onClick={undo} disabled={!past.length} aria-label="Batalkan">
            <Undo2 size={20} />
          </button>
          <button className="icon-button" onClick={() => scene.current?.resetCamera()} aria-label="Lihat seluruh rumah">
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
            <p className="hint">Tahan barangnya di layar lalu geser.</p>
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
        ) : (
          <>
            {state.items.length > 0 && (
              <button className="buy-all" onClick={buyAll}>
                <span>
                  Beli semua isi rumah <small>{state.items.length} barang</small>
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
        <Sheet title="Atur rumah" onClose={() => setSettingsOpen(false)}>
          <h3>Bentuk rumah</h3>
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
            {Object.values(WOOD_FINISH_PRESETS).map((f) => (
              <button
                key={f.id}
                aria-pressed={f.id === state.finish}
                onClick={() => change({ finish: f.id })}
              >
                <i style={{ background: f.swatchHex }} /> {f.label}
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
              say('Rumah dikosongkan. Ketuk Batalkan untuk kembali.');
            }}
          >
            <Trash2 size={18} aria-hidden /> Kosongkan rumah
          </button>
        </Sheet>
      )}
    </div>
  );
}
