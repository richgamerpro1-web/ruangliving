import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaOf, pointInPolygon } from '../src/denah/floorplan.ts';
import { buildHouse, HOUSES } from '../src/denah/rumah.ts';
import { canStand, findFreeSpot, moveWithLoad, refit, removeItem, tableUnder, tryMove } from '../src/denah/aturan.ts';
import type { Footprint, PlacedItem } from '../src/denah/aturan.ts';

const foot: Footprint = { minX: -0.5, maxX: 0.5, minZ: -0.3, maxZ: 0.3 };
const footprintOf = () => foot;
const item = (id: string, sku: string, x: number, z: number, on?: string): PlacedItem => ({
  id, sku, x, z, rotation: 0, on,
});
const SHELF = 'RRL-RKB-01';
const DESK = 'RRL-MJK-05';
const CHAIR = 'RRL-EGZ-09';
const LAMP = 'RRL-LMP-07';

test('every template gives the expected rooms, each with its own name', () => {
  for (const [id, count] of [['rumah', 3], ['studio', 1], ['kantor', 3]] as const) {
    const house = buildHouse(id, 1);
    assert.equal(house.rooms.length, count, id);
    for (const room of house.rooms) {
      assert.equal(house.labels.filter((l) => pointInPolygon(l, room.interior)).length, 1);
    }
  }
  const studio = buildHouse('studio', 1).rooms[0];
  assert.ok(Math.abs(areaOf(studio.interior) - 4.88 * 5.38) < 0.001);
  assert.equal(HOUSES.length, 3);
});

test('furniture stays inside a room and never goes through a wall', () => {
  const house = buildHouse('rumah', 1);
  assert.ok(canStand(item('a', SHELF, 2, 2), [], house, footprintOf));
  assert.ok(!canStand(item('a', SHELF, 0.3, 2), [], house, footprintOf));
  assert.ok(!canStand(item('a', SHELF, 4.5, 1), [], house, footprintOf));
  assert.ok(!canStand(item('a', SHELF, -3, 2), [], house, footprintOf));
});

test('furniture cannot overlap, but a chair may slide under a desk', () => {
  const house = buildHouse('studio', 1);
  const desk = item('d', DESK, 2, 2);
  assert.ok(!canStand(item('a', SHELF, 2.4, 2), [desk], house, footprintOf));
  assert.ok(canStand(item('a', CHAIR, 2.4, 2.2), [desk], house, footprintOf));
  assert.ok(canStand(item('a', SHELF, 3.2, 2), [desk], house, footprintOf));
});

test('a lamp stands on a desk and follows it', () => {
  const house = buildHouse('studio', 1);
  const desk = item('d', DESK, 2, 2);
  const lamp = findFreeSpot(item('l', LAMP, 0, 0), [desk], house, footprintOf, { x: 0, y: 0 })!;
  assert.equal(lamp.on, 'd');
  assert.equal(tableUnder(lamp, [desk], footprintOf)?.id, 'd');
  const off = { ...lamp, x: lamp.x + 0.2 };
  const moved = moveWithLoad([desk, off], 'd', { x: 3, z: 3, rotation: Math.PI / 2 });
  const movedLamp = moved.find((i) => i.id === 'l')!;
  assert.ok(Math.abs(movedLamp.x - 3) < 1e-9);
  assert.ok(Math.abs(movedLamp.z - 2.8) < 1e-9);
});

test('a free spot is always a valid one, and a full house says so', () => {
  const house = buildHouse('studio', 0.8);
  const items: PlacedItem[] = [];
  for (let i = 0; i < 100; i++) {
    const spot = findFreeSpot(item(`s${i}`, SHELF, 0, 0), items, house, footprintOf, house.center);
    if (!spot) break;
    assert.ok(canStand(spot, items, house, footprintOf));
    items.push(spot);
  }
  assert.ok(items.length > 5 && items.length < 100);
  assert.equal(findFreeSpot(item('x', SHELF, 0, 0), items, house, footprintOf, house.center), null);
});

test('a smaller house moves furniture back inside', () => {
  const big = buildHouse('kantor', 1.3);
  const far = item('a', SHELF, 12.5, 8);
  assert.ok(canStand(far, [], big, footprintOf));
  const small = buildHouse('studio', 1);
  const result = refit([far], small, footprintOf);
  assert.equal(result.removed.length, 0);
  assert.ok(canStand(result.items[0], [], small, footprintOf));
});

test('a move is refused at a wall, and removing a desk puts its lamp down', () => {
  const house = buildHouse('studio', 1);
  const items = [item('d', DESK, 2, 2), item('l', LAMP, 2, 2, 'd')];
  assert.equal(tryMove(items, 'd', { x: 0.1, z: 2, rotation: 0 }, house, footprintOf), null);
  const moved = tryMove(items, 'd', { x: 3, z: 2, rotation: 0 }, house, footprintOf)!;
  assert.equal(moved.find((i) => i.id === 'l')!.x, 3);
  const lifted = tryMove(items, 'l', { x: 2, z: 4, rotation: 0 }, house, footprintOf)!;
  assert.equal(lifted.find((i) => i.id === 'l')!.on, undefined);
  const left = removeItem(items, 'd', house, footprintOf);
  assert.equal(left.items.length, 1);
  assert.equal(left.items[0].on, undefined);
});
