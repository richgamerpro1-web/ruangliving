/**
 * Room finding and polygon checks.
 *
 * Adapted from blueprint3d (https://github.com/furnishup/blueprint3d), MIT License,
 * Copyright (c) 2015 FurnishUp Inc. See lisensi/blueprint3d-MIT.txt.
 * Changes: plain data instead of classes, no jQuery, metres instead of centimetres,
 * walls carry doors and windows, and inner room outlines are computed here.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Corner extends Point {
  id: string;
}

export type Opening = 'pintu' | 'jendela';

export interface Wall {
  from: string;
  to: string;
  opening?: Opening;
}

export interface FloorPlan {
  corners: Corner[];
  walls: Wall[];
}

export interface RoomEdge {
  /** Inner side of the wall, in the order of the room outline. */
  start: Point;
  end: Point;
  opening?: Opening;
}

export interface Room {
  corners: Corner[];
  /** Outline of the usable floor: the walls' thickness is already taken off. */
  interior: Point[];
  edges: RoomEdge[];
}

export const WALL_THICKNESS = 0.12;

function angle2pi(x1: number, y1: number, x2: number, y2: number): number {
  const theta = -Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2);
  return theta < 0 ? theta + 2 * Math.PI : theta;
}

/** Positive for one winding direction, negative for the other. */
function signedArea(points: Point[]): number {
  return (
    points.reduce((sum, p, i) => {
      const next = points[(i + 1) % points.length];
      return sum + p.x * next.y - next.x * p.y;
    }, 0) / 2
  );
}

export const areaOf = (points: Point[]) => Math.abs(signedArea(points));

/** Smallest closed loops of walls. Each loop is one room. */
function findLoops(plan: FloorPlan): Corner[][] {
  const byId = new Map(plan.corners.map((c) => [c.id, c]));
  const neighbours = new Map<string, Corner[]>(plan.corners.map((c) => [c.id, []]));
  for (const wall of plan.walls) {
    neighbours.get(wall.from)!.push(byId.get(wall.to)!);
    neighbours.get(wall.to)!.push(byId.get(wall.from)!);
  }

  const turn = (prev: Corner, current: Corner, next: Corner) =>
    angle2pi(prev.x - current.x, prev.y - current.y, next.x - current.x, next.y - current.y);

  const tightestLoop = (first: Corner, second: Corner): Corner[] => {
    const visited = new Set([first.id]);
    const stack: Array<{ corner: Corner; path: Corner[] }> = [];
    let next: { corner: Corner; path: Corner[] } | undefined = { corner: second, path: [first] };
    while (next) {
      const { corner, path }: { corner: Corner; path: Corner[] } = next;
      visited.add(corner.id);
      if (corner === first && corner !== second) return path;
      const candidates = neighbours
        .get(corner.id)!
        .filter((c) => !visited.has(c.id) || (c === first && corner !== second));
      const previous = path[path.length - 1];
      candidates.sort((a, b) => turn(previous, corner, b) - turn(previous, corner, a));
      for (const candidate of candidates) stack.push({ corner: candidate, path: [...path, corner] });
      next = stack.pop();
    }
    return [];
  };

  const loops: Corner[][] = [];
  const seen = new Set<string>();
  for (const first of plan.corners) {
    for (const second of neighbours.get(first.id)!) {
      const loop = tightestLoop(first, second);
      // Loops running the other way around are the outside of the building
      if (loop.length < 3 || signedArea(loop) <= 0) continue;
      const key = loop.map((c) => c.id).sort().join('-');
      if (seen.has(key)) continue;
      seen.add(key);
      loops.push(loop);
    }
  }
  return loops;
}

/** Moves every side of a room inwards by `distance`. */
function shrink(points: Point[], distance: number): Point[] {
  const normal = (a: Point, b: Point): Point => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
  };
  return points.map((p, i) => {
    const before = normal(points[(i + points.length - 1) % points.length], p);
    const after = normal(p, points[(i + 1) % points.length]);
    const scale = distance / (1 + before.x * after.x + before.y * after.y);
    return { x: p.x + (before.x + after.x) * scale, y: p.y + (before.y + after.y) * scale };
  });
}

export function findRooms(plan: FloorPlan): Room[] {
  return findLoops(plan).map((corners) => {
    const interior = shrink(corners, WALL_THICKNESS / 2);
    const edges = corners.map((corner, i): RoomEdge => {
      const nextIndex = (i + 1) % corners.length;
      const nextId = corners[nextIndex].id;
      const wall = plan.walls.find(
        (w) =>
          (w.from === corner.id && w.to === nextId) || (w.to === corner.id && w.from === nextId)
      );
      return { start: interior[i], end: interior[nextIndex], opening: wall?.opening };
    });
    return { corners, interior, edges };
  });
}

function linesCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) =>
    (r.y - p.y) * (q.x - p.x) > (q.y - p.y) * (r.x - p.x);
  return side(a, c, d) !== side(b, c, d) && side(a, b, c) !== side(a, b, d);
}

export function pointInPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    if (a.y > point.y !== b.y > point.y) {
      if (point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  });
  return inside;
}

export function polygonsIntersect(first: Point[], second: Point[]): boolean {
  return first.some((a, i) =>
    second.some((c, j) =>
      linesCross(a, first[(i + 1) % first.length], c, second[(j + 1) % second.length])
    )
  );
}

export const polygonInside = (inner: Point[], outer: Point[]) =>
  inner.every((p) => pointInPolygon(p, outer)) && !polygonsIntersect(inner, outer);

export const polygonsOverlap = (first: Point[], second: Point[]) =>
  polygonsIntersect(first, second) ||
  pointInPolygon(first[0], second) ||
  pointInPolygon(second[0], first);
