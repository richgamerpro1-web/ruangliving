import { pointInPolygon, polygonInside, polygonsOverlap } from './floorplan.ts';
import type { Point } from './floorplan.ts';
import type { House } from './kantor.ts';

export interface PlacedItem {
  id: string;
  sku: string;
  x: number;
  z: number;
  /** Radians around the vertical axis. */
  rotation: number;
  /** The table this item stands on. */
  on?: string;
}

/** Outline of a model seen from above, relative to its own origin, plus table height if any. */
export interface Footprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  surface?: number;
}

type Kind = 'biasa' | 'meja' | 'atas-meja' | 'bawah-meja';

interface ModelRule {
  kind: Kind;
  surface?: number;
}

// Products that have a 3D model. Others can be bought but not placed.
export const MODEL_RULES: Record<string, ModelRule & { model: number }> = {
  'RRL-RKB-01': { model: 1, kind: 'biasa' },
  'RRL-MJT-02': { model: 2, kind: 'meja' },
  'RRL-TDR-03': { model: 3, kind: 'biasa' },
  'RRL-KRS-04': { model: 4, kind: 'biasa' },
  'RRL-MJK-05': { model: 5, kind: 'meja' },
  'RRL-LCI-06': { model: 6, kind: 'meja' },
  'RRL-LMP-07': { model: 7, kind: 'atas-meja' },
  'RRL-FDK-08': { model: 8, kind: 'meja' },
  'RRL-EGZ-09': { model: 9, kind: 'bawah-meja' },
  'RRL-MST-10': { model: 10, kind: 'atas-meja' },
  'RRL-FTR-11': { model: 11, kind: 'bawah-meja' },
  'RRL-MPD-12': { model: 12, kind: 'bawah-meja' },
  'RRL-PTS-13': { model: 13, kind: 'atas-meja' },
  'RRL-RAD-14': { model: 14, kind: 'biasa' },
};

export const hasModel = (sku: string) => sku in MODEL_RULES;
export const kindOf = (sku: string): Kind => MODEL_RULES[sku]?.kind ?? 'biasa';

/** Pieces may touch slightly, so a chair can stand snug against a desk or wall. */
const TOUCH_MARGIN = 0.03;

export function outline(item: PlacedItem, foot: Footprint, margin = 0): Point[] {
  const cos = Math.cos(item.rotation);
  const sin = Math.sin(item.rotation);
  const x0 = foot.minX + margin;
  const x1 = foot.maxX - margin;
  const z0 = foot.minZ + margin;
  const z1 = foot.maxZ - margin;
  return [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ].map(([x, z]) => ({ x: item.x + x * cos + z * sin, y: item.z - x * sin + z * cos }));
}

export type FootprintOf = (sku: string) => Footprint;

export function tableUnder(
  item: PlacedItem,
  items: PlacedItem[],
  footprintOf: FootprintOf
): PlacedItem | undefined {
  if (kindOf(item.sku) !== 'atas-meja') return undefined;
  return items.find(
    (other) =>
      other.id !== item.id &&
      kindOf(other.sku) === 'meja' &&
      pointInPolygon({ x: item.x, y: item.z }, outline(other, footprintOf(other.sku)))
  );
}

export function canStand(
  item: PlacedItem,
  items: PlacedItem[],
  house: House,
  footprintOf: FootprintOf
): boolean {
  const body = outline(item, footprintOf(item.sku), TOUCH_MARGIN);
  if (!house.rooms.some((room) => polygonInside(body, room.interior))) return false;

  const table = tableUnder(item, items, footprintOf);
  const kind = kindOf(item.sku);
  return !items.some((other) => {
    if (other.id === item.id || other.id === table?.id) return false;
    // Pieces on a table only bump into other pieces on a table
    if (Boolean(table) !== Boolean(other.on)) return false;
    const otherKind = kindOf(other.sku);
    const tucksIn =
      (kind === 'bawah-meja' && otherKind === 'meja') ||
      (kind === 'meja' && otherKind === 'bawah-meja');
    if (tucksIn) return false;
    return polygonsOverlap(body, outline(other, footprintOf(other.sku), TOUCH_MARGIN));
  });
}

/** Nearest free place to a point, or null when the house is full. */
export function findFreeSpot(
  item: PlacedItem,
  items: PlacedItem[],
  house: House,
  footprintOf: FootprintOf,
  near: Point
): PlacedItem | null {
  if (kindOf(item.sku) === 'atas-meja') {
    for (const table of items.filter((i) => kindOf(i.sku) === 'meja')) {
      const candidate = { ...item, x: table.x, z: table.z, rotation: table.rotation, on: table.id };
      if (canStand(candidate, items, house, footprintOf)) return candidate;
    }
  }
  const spots: Point[] = [];
  for (let x = 0.3; x < house.width; x += 0.25) {
    for (let y = 0.3; y < house.depth; y += 0.25) spots.push({ x, y });
  }
  const distance = (p: Point) => Math.hypot(p.x - near.x, p.y - near.y);
  spots.sort((a, b) => distance(a) - distance(b));
  for (const spot of spots) {
    for (const rotation of [item.rotation, item.rotation + Math.PI / 2]) {
      const candidate = { ...item, x: spot.x, z: spot.y, rotation, on: undefined };
      if (!canStand(candidate, items, house, footprintOf)) continue;
      const table = tableUnder(candidate, items, footprintOf);
      return { ...candidate, on: table?.id };
    }
  }
  return null;
}

/** Moves or turns a piece together with everything standing on it. */
export function moveWithLoad(
  items: PlacedItem[],
  id: string,
  next: { x: number; z: number; rotation: number }
): PlacedItem[] {
  const base = items.find((i) => i.id === id);
  if (!base) return items;
  const turn = next.rotation - base.rotation;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return items.map((item) => {
    if (item.id === id) return { ...item, ...next };
    if (item.on !== id) return item;
    const dx = item.x - base.x;
    const dz = item.z - base.z;
    return {
      ...item,
      x: next.x + dx * cos + dz * sin,
      z: next.z - dx * sin + dz * cos,
      rotation: item.rotation + turn,
    };
  });
}

/** After the house changed: keep what fits, find a new place for the rest, report what is left. */
export function refit(
  items: PlacedItem[],
  house: House,
  footprintOf: FootprintOf
): { items: PlacedItem[]; removed: PlacedItem[] } {
  const kept: PlacedItem[] = [];
  const removed: PlacedItem[] = [];
  const ordered = [...items].sort((a, b) => Number(Boolean(a.on)) - Number(Boolean(b.on)));
  for (const item of ordered) {
    const table = item.on ? kept.find((k) => k.id === item.on) : undefined;
    const current = { ...item, on: table?.id };
    const place = canStand(current, kept, house, footprintOf)
      ? { ...current, on: tableUnder(current, kept, footprintOf)?.id }
      : findFreeSpot(current, kept, house, footprintOf, { x: item.x, y: item.z });
    if (place) kept.push(place);
    else removed.push(item);
  }
  return { items: kept, removed };
}

/** The new layout when a piece may go there, or null when a wall or another piece is in the way. */
export function tryMove(
  items: PlacedItem[],
  id: string,
  next: { x: number; z: number; rotation: number },
  house: House,
  footprintOf: FootprintOf
): PlacedItem[] | null {
  const moved = moveWithLoad(items, id, next);
  const index = moved.findIndex((i) => i.id === id);
  if (index < 0) return null;
  moved[index] = { ...moved[index], on: tableUnder(moved[index], moved, footprintOf)?.id };
  const affected = moved.filter((i) => i.id === id || i.on === id);
  return affected.every((i) => canStand(i, moved, house, footprintOf)) ? moved : null;
}

/** Taking a table away puts what stood on it somewhere else. */
export function removeItem(
  items: PlacedItem[],
  id: string,
  house: House,
  footprintOf: FootprintOf
): { items: PlacedItem[]; removed: PlacedItem[] } {
  return refit(items.filter((i) => i.id !== id), house, footprintOf);
}
