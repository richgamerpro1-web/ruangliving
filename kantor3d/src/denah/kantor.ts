import { findRooms } from './floorplan.ts';
import type { FloorPlan, Point, Room } from './floorplan.ts';

export interface HouseTemplate {
  id: string;
  name: string;
  plan: FloorPlan;
  /** Name and floor of the room that contains the point. */
  labels: Array<Point & { name: string; floor: FloorKind }>;
  plants: Plant[];
}

export type FloorKind = 'karpet' | 'kayu' | 'parket';

export interface Plant extends Point {
  kind: 'tinggi' | 'lebar';
}

const PLANT_RADIUS = 0.3;
const plant = (kind: Plant['kind'], x: number, y: number): Plant => ({ kind, x, y });

const corner = (id: string, x: number, y: number) => ({ id, x, y });

/** One big room on the left, two smaller ones stacked on the right. */
const threeRooms = (width: number, depth: number, split: number, middle: number): FloorPlan => ({
  corners: [
    corner('a', 0, 0),
    corner('b', split, 0),
    corner('c', width, 0),
    corner('d', width, middle),
    corner('e', split, middle),
    corner('f', width, depth),
    corner('g', split, depth),
    corner('h', 0, depth),
  ],
  walls: [
    { from: 'a', to: 'b', opening: 'jendela' },
    { from: 'b', to: 'c', opening: 'jendela' },
    { from: 'c', to: 'd' },
    { from: 'd', to: 'f', opening: 'jendela' },
    { from: 'f', to: 'g' },
    { from: 'g', to: 'h', opening: 'pintu' },
    { from: 'h', to: 'a', opening: 'jendela' },
    { from: 'b', to: 'e', opening: 'pintu' },
    { from: 'e', to: 'g', opening: 'pintu' },
    { from: 'e', to: 'd' },
  ],
});

export const HOUSES: HouseTemplate[] = [
  {
    id: 'kecil',
    name: 'Kantor kecil',
    plan: threeRooms(10.5, 7, 6.5, 3.5),
    labels: [
      { name: 'Ruang tim', floor: 'karpet', x: 3, y: 3.5 },
      { name: 'Ruang rapat', floor: 'kayu', x: 8, y: 1.5 },
      { name: 'Ruang pimpinan', floor: 'parket', x: 8, y: 5 },
    ],
    plants: [
      plant('tinggi', 6.1, 0.42),
      plant('lebar', 0.5, 6.5),
      plant('tinggi', 10.08, 0.42),
      plant('lebar', 10, 6.5),
    ],
  },
  {
    id: 'besar',
    name: 'Kantor besar',
    plan: {
      corners: [
        corner('a', 0, 0),
        corner('b', 8.5, 0),
        corner('c', 13, 0),
        corner('d', 13, 3),
        corner('e', 8.5, 3),
        corner('f', 13, 6),
        corner('g', 8.5, 6),
        corner('h', 13, 9),
        corner('i', 8.5, 9),
        corner('j', 0, 9),
      ],
      walls: [
        { from: 'a', to: 'b', opening: 'jendela' },
        { from: 'b', to: 'c', opening: 'jendela' },
        { from: 'c', to: 'd' },
        { from: 'd', to: 'f', opening: 'jendela' },
        { from: 'f', to: 'h', opening: 'jendela' },
        { from: 'h', to: 'i' },
        { from: 'i', to: 'j', opening: 'pintu' },
        { from: 'j', to: 'a', opening: 'jendela' },
        { from: 'b', to: 'e', opening: 'pintu' },
        { from: 'e', to: 'g', opening: 'pintu' },
        { from: 'g', to: 'i', opening: 'pintu' },
        { from: 'e', to: 'd' },
        { from: 'g', to: 'f' },
      ],
    },
    labels: [
      { name: 'Ruang tim', floor: 'karpet', x: 4, y: 4.5 },
      { name: 'Ruang rapat', floor: 'kayu', x: 11, y: 1.5 },
      { name: 'Ruang pimpinan', floor: 'parket', x: 11, y: 4.5 },
      { name: 'Ruang istirahat', floor: 'kayu', x: 11, y: 7.5 },
    ],
    plants: [
      plant('tinggi', 0.42, 0.42),
      plant('lebar', 8, 0.5),
      plant('lebar', 0.5, 8.5),
      plant('tinggi', 12.58, 0.42),
      plant('lebar', 12.5, 5.5),
      plant('tinggi', 12.58, 8.58),
    ],
  },
  {
    id: 'satu',
    name: 'Satu ruang kerja',
    plan: {
      corners: [corner('a', 0, 0), corner('b', 5, 0), corner('c', 5, 5.5), corner('d', 0, 5.5)],
      walls: [
        { from: 'a', to: 'b', opening: 'jendela' },
        { from: 'b', to: 'c' },
        { from: 'c', to: 'd', opening: 'pintu' },
        { from: 'd', to: 'a', opening: 'jendela' },
      ],
    },
    labels: [{ name: 'Ruang kerja', floor: 'kayu', x: 2.5, y: 2.5 }],
    plants: [plant('tinggi', 4.58, 5.08), plant('lebar', 0.5, 0.5)],
  },
];

export interface House {
  rooms: Room[];
  labels: HouseTemplate['labels'];
  plants: Plant[];
  /** Floor areas that furniture has to stay out of. */
  obstacles: Point[][];
  center: Point;
  width: number;
  depth: number;
}

export function buildHouse(templateId: string, size: number): House {
  const template = HOUSES.find((h) => h.id === templateId) || HOUSES[0];
  const corners = template.plan.corners.map((c) => ({ ...c, x: c.x * size, y: c.y * size }));
  const width = Math.max(...corners.map((c) => c.x));
  const depth = Math.max(...corners.map((c) => c.y));
  const plants = template.plants.map((p) => ({ ...p, x: p.x * size, y: p.y * size }));
  const r = PLANT_RADIUS;
  return {
    plants,
    obstacles: plants.map(({ x, y }) => [
      { x: x - r, y: y - r },
      { x: x + r, y: y - r },
      { x: x + r, y: y + r },
      { x: x - r, y: y + r },
    ]),
    rooms: findRooms({ corners, walls: template.plan.walls }),
    labels: template.labels.map((l) => ({ ...l, x: l.x * size, y: l.y * size })),
    center: { x: width / 2, y: depth / 2 },
    width,
    depth,
  };
}
