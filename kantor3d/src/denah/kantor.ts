import { findRooms } from './floorplan.ts';
import type { FloorPlan, Point, Room } from './floorplan.ts';

export interface HouseTemplate {
  id: string;
  name: string;
  plan: FloorPlan;
  /** A name for the room that contains the point. */
  labels: Array<Point & { name: string }>;
}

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
      { name: 'Ruang tim', x: 3, y: 3.5 },
      { name: 'Ruang rapat', x: 8, y: 1.5 },
      { name: 'Ruang pimpinan', x: 8, y: 5 },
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
      { name: 'Ruang tim', x: 4, y: 4.5 },
      { name: 'Ruang rapat', x: 11, y: 1.5 },
      { name: 'Ruang pimpinan', x: 11, y: 4.5 },
      { name: 'Ruang santai', x: 11, y: 7.5 },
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
    labels: [{ name: 'Ruang kerja', x: 2.5, y: 2.5 }],
  },
];

export interface House {
  rooms: Room[];
  labels: HouseTemplate['labels'];
  center: Point;
  width: number;
  depth: number;
}

export function buildHouse(templateId: string, size: number): House {
  const template = HOUSES.find((h) => h.id === templateId) || HOUSES[0];
  const corners = template.plan.corners.map((c) => ({ ...c, x: c.x * size, y: c.y * size }));
  const width = Math.max(...corners.map((c) => c.x));
  const depth = Math.max(...corners.map((c) => c.y));
  return {
    rooms: findRooms({ corners, walls: template.plan.walls }),
    labels: template.labels.map((l) => ({ ...l, x: l.x * size, y: l.y * size })),
    center: { x: width / 2, y: depth / 2 },
    width,
    depth,
  };
}
