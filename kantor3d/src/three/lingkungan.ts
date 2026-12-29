import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { pointInPolygon, WALL_THICKNESS } from '../denah/floorplan.ts';
import type { Point, Room, RoomEdge } from '../denah/floorplan.ts';
import type { FloorKind, House } from '../denah/kantor.ts';
import type { TextureShelf } from './bahan.ts';

export const WALL_HEIGHT = 2.7;
const PARTITION_BASE = 0.9;
const DOOR = { width: 0.95, height: 2.1 };
const WINDOW = { width: 2.1, height: 1.45, sill: 0.85 };

export interface OuterWall {
  group: THREE.Group;
  start: THREE.Vector3;
  normal: THREE.Vector3;
}

type PropName = 'tanaman-tinggi' | 'tanaman-lebar' | 'jam' | 'bingkai' | 'pohon';

/** The building with everything around it that is not for sale. */
export class Surroundings {
  readonly group = new THREE.Group();
  readonly outdoors = new THREE.Group();
  /** Only drawn when standing inside. */
  readonly ceiling = new THREE.Group();
  outerWalls: OuterWall[] = [];
  floors: THREE.Mesh[] = [];

  private props = new Map<PropName, Promise<THREE.Group>>();
  private loader: GLTFLoader;
  private softEdge = createFade((ctx, size) => {
    const fade = ctx.createLinearGradient(0, 0, 0, size);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(0.6, 'rgba(0,0,0,0.22)');
    fade.addColorStop(1, 'rgba(0,0,0,0.6)');
    return fade;
  });
  private m;

  constructor(
    shelf: TextureShelf,
    manager: THREE.LoadingManager,
    private onChange: () => void
  ) {
    this.loader = new GLTFLoader(manager);
    const standard = (options: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial(options);
    const floor = (map: string, size: number, options: THREE.MeshStandardMaterialParameters = {}) =>
      standard({ map: shelf.get(map, size), normalMap: shelf.get(`${map}-normal`, size), roughness: 0.55, ...options });
    this.m = {
      floors: {
        karpet: floor('karpet', 1.1, { roughness: 1, color: '#FFFFFF' }),
        kayu: floor('lantai-kayu', 2.2, { roughnessMap: shelf.get('lantai-kayu-kasar', 2.2), roughness: 0.8 }),
        parket: floor('parket', 1.8, { roughness: 0.42 }),
      } satisfies Record<FloorKind, THREE.Material>,
      wall: standard({
        color: '#F3F0E9',
        roughness: 0.95,
        normalMap: shelf.get('dinding-normal', 1.6),
        normalScale: new THREE.Vector2(0.5, 0.5),
      }),
      accent: standard({
        color: '#8FA08C',
        roughness: 0.95,
        normalMap: shelf.get('dinding-normal', 1.6),
        normalScale: new THREE.Vector2(0.5, 0.5),
      }),
      trim: standard({ color: '#FBFAF6', roughness: 0.5 }),
      frame: standard({ color: '#2A2A2C', roughness: 0.4, metalness: 0.6 }),
      door: standard({ map: shelf.get('kayu-oak', 1), roughness: 0.55 }),
      handle: standard({ color: '#C9CBCE', roughness: 0.25, metalness: 0.95 }),
      glass: standard({
        color: '#DCEBEE',
        roughness: 0.04,
        metalness: 0.1,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      led: standard({ color: '#FFFFFF', emissive: '#FFF6E8', emissiveIntensity: 1.6 }),
      // Lit by the lamps in reality; the sky light alone leaves it too dark
      ceiling: standard({ color: '#F6F5F1', roughness: 1, side: THREE.DoubleSide, emissive: '#FFF8EC', emissiveIntensity: 0.32 }),
      poster: standard({ map: createPoster(), roughness: 0.6 }),
      base: standard({ color: '#B9B4AA', roughness: 0.95 }),
      paving: floor('paving', 2.4, { roughness: 0.95 }),
      grass: standard({
        map: shelf.get('rumput', 2.6),
        color: '#DDE3D2',
        roughness: 1,
        transparent: true,
        alphaMap: createFade((ctx, size) => {
          const half = size / 2;
          const fade = ctx.createRadialGradient(half, half, 0, half, half, half);
          fade.addColorStop(0, '#FFFFFF');
          fade.addColorStop(0.55, '#FFFFFF');
          fade.addColorStop(1, '#000000');
          return fade;
        }),
      }),
      edge: new THREE.MeshBasicMaterial({ map: this.softEdge, transparent: true, depthWrite: false }),
    };
  }

  rebuild(house: House) {
    this.clear();
    const keyOf = (room: Room, i: number) =>
      [room.corners[i].id, room.corners[(i + 1) % room.corners.length].id].sort().join('-');
    const uses = new Map<string, number>();
    for (const room of house.rooms) {
      room.edges.forEach((_, i) => uses.set(keyOf(room, i), (uses.get(keyOf(room, i)) || 0) + 1));
    }
    const drawn = new Set<string>();
    let hasAccent = false;
    for (const room of house.rooms) {
      this.addFloor(room, house.labels.find((l) => pointInPolygon(l, room.corners))?.floor || 'kayu');
      this.addCeiling(room);
      room.edges.forEach((edge, i) => {
        this.addFloorShade(edge);
        const key = keyOf(room, i);
        if (uses.get(key) === 1) {
          const accent = !edge.opening && !hasAccent;
          hasAccent ||= accent;
          this.addOuterWall(edge, accent);
        } else if (!drawn.has(key)) {
          drawn.add(key);
          this.addPartition(room.corners[i], room.corners[(i + 1) % room.corners.length], edge.opening);
        }
      });
    }
    for (const { kind, x, y } of house.plants) {
      this.place(kind === 'tinggi' ? 'tanaman-tinggi' : 'tanaman-lebar', this.group, (plant) => {
        plant.position.set(x, 0, y);
        plant.rotation.y = x * 2 + y;
        if (kind === 'tinggi') plant.scale.setScalar(1.15);
      });
    }
    this.addOutdoors(house);
  }

  dispose() {
    this.clear();
    this.softEdge.dispose();
    const { floors, ...rest } = this.m;
    this.m.grass.alphaMap?.dispose();
    this.m.poster.map?.dispose();
    for (const material of [...Object.values(floors), ...Object.values(rest)] as THREE.Material[]) {
      material.dispose();
    }
    for (const prop of this.props.values()) {
      void prop.then((model) => disposeGeometry(model), () => undefined);
    }
  }

  /** Puts a copy in place as soon as the model file has arrived. */
  private place(name: PropName, parent: THREE.Object3D, adjust: (model: THREE.Group) => void) {
    let source = this.props.get(name);
    if (!source) {
      source = this.loader.loadAsync(`./model/${name}.glb`).then(({ scene }) => {
        scene.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          o.castShadow = o.receiveShadow = name.startsWith('tanaman');
          const material = (o.material as THREE.Material).name;
          if (/artwork/.test(material)) o.material = this.m.poster;
          // Its reflections hide the picture behind it
          if (/glass/.test(material)) o.visible = false;
        });
        return scene;
      });
      this.props.set(name, source);
    }
    const holder = new THREE.Group();
    holder.userData.keepGeometry = true;
    parent.add(holder);
    source.then(
      (model) => {
        const copy = model.clone(true);
        adjust(copy);
        holder.add(copy);
        this.onChange();
      },
      // Decoration only: without it the office still works
      (error) => console.warn(`Model ${name} tidak termuat`, error)
    );
  }

  private addFloor(room: Room, kind: FloorKind) {
    const shape = new THREE.Shape(room.corners.map((c) => new THREE.Vector2(c.x, -c.y)));
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), this.m.floors[kind]);
    mesh.receiveShadow = true;
    this.floors.push(mesh);
    this.group.add(mesh);
  }

  private addCeiling(room: Room) {
    const shape = new THREE.Shape(room.corners.map((c) => new THREE.Vector2(c.x, -c.y)));
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), this.m.ceiling);
    mesh.position.y = WALL_HEIGHT;
    mesh.castShadow = true;
    this.ceiling.add(mesh);
    const xs = room.interior.map((p) => p.x);
    const ys = room.interior.map((p) => p.y);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const across = Math.max(1, Math.round((right - left) / 2.4));
    const along = Math.max(1, Math.round((bottom - top) / 2.4));
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < along; j++) {
        const x = left + ((i + 0.5) / across) * (right - left);
        const z = top + ((j + 0.5) / along) * (bottom - top);
        const panel = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.02, 0.3), this.m.led);
        panel.position.set(x, WALL_HEIGHT - 0.011, z);
        const rim = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.014, 0.36), this.m.frame);
        rim.position.set(x, WALL_HEIGHT - 0.008, z);
        this.ceiling.add(panel, rim);
      }
    }
  }

  /** Corners between floor and wall get less light. */
  private addFloorShade(edge: RoomEdge) {
    const { group, length } = this.along(edge.start, edge.end);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(length, 0.5).rotateX(-Math.PI / 2), this.m.edge);
    // The dark side of the picture belongs at the wall
    strip.rotation.y = Math.PI;
    strip.position.set(length / 2, 0.004, 0.25);
    group.add(strip);
    this.group.add(group);
  }

  private along(from: Point, to: Point) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const group = new THREE.Group();
    group.position.set(from.x, 0, from.y);
    group.rotation.y = Math.atan2(-(to.y - from.y), to.x - from.x);
    return { group, length };
  }

  private addOuterWall(edge: RoomEdge, accent: boolean) {
    const { group, length } = this.along(edge.start, edge.end);
    const box = (material: THREE.Material, size: [number, number, number], x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    const t = WALL_THICKNESS;
    const shape = new THREE.Shape();
    shape.moveTo(-t, 0);
    shape.lineTo(length + t, 0);
    shape.lineTo(length + t, WALL_HEIGHT);
    shape.lineTo(-t, WALL_HEIGHT);
    shape.closePath();
    const middle = length / 2;
    const isDoor = edge.opening === 'pintu';
    if (edge.opening) {
      const width = isDoor ? DOOR.width : Math.min(WINDOW.width, length * 0.65);
      const bottom = isDoor ? 0 : WINDOW.sill;
      const height = isDoor ? DOOR.height : WINDOW.height;
      const left = middle - width / 2;
      const hole = new THREE.Path();
      hole.moveTo(left, bottom);
      hole.lineTo(left, bottom + height);
      hole.lineTo(left + width, bottom + height);
      hole.lineTo(left + width, bottom);
      hole.closePath();
      shape.holes.push(hole);
      const bar = (w: number, h: number, x: number, y: number) =>
        box(isDoor ? this.m.trim : this.m.frame, [w, h, t + 0.03], x, y, -t / 2);
      bar(0.06, height, left, bottom + height / 2);
      bar(0.06, height, left + width, bottom + height / 2);
      bar(width + 0.06, 0.06, middle, bottom + height);
      if (isDoor) {
        box(this.m.door, [width, height, 0.045], middle, height / 2, -t / 2);
        for (const y of [0.55, 1.45]) box(this.m.door, [width * 0.68, 0.62, 0.012], middle, y, -t / 2 + 0.027);
        const lever = box(this.m.handle, [0.13, 0.02, 0.02], left + width - 0.13, 1.02, 0.02);
        lever.castShadow = true;
        box(this.m.handle, [0.03, 0.16, 0.012], left + width - 0.075, 1.02, -t / 2 + 0.03);
      } else {
        bar(width + 0.06, 0.06, middle, bottom);
        for (const part of [-1, 1]) box(this.m.frame, [0.04, height, 0.05], middle + (part * width) / 6, bottom + height / 2, -t / 2);
        const pane = box(this.m.glass, [width, height, 0.01], middle, bottom + height / 2, -t / 2);
        pane.receiveShadow = false;
        box(this.m.trim, [width + 0.2, 0.035, 0.2], middle, bottom - 0.045, 0.04).castShadow = true;
      }
    }
    const wall = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false }),
      accent ? this.m.accent : this.m.wall
    );
    wall.position.z = -t;
    wall.receiveShadow = true;
    wall.userData.blocksSun = true;
    group.add(wall);

    // Skirting board, left out at the door
    const pieces = isDoor
      ? [[0, middle - DOOR.width / 2 - 0.03], [middle + DOOR.width / 2 + 0.03, length]]
      : [[0, length]];
    for (const [from, to] of pieces) box(this.m.trim, [to - from, 0.09, 0.014], (from + to) / 2, 0.045, 0.007);

    if (isDoor) {
      this.place('jam', group, (clock) => {
        clock.position.set(middle + 1.15, 1.85, 0.005);
        clock.scale.setScalar(1.15);
      });
    } else if (!edge.opening) {
      const count = Math.max(1, Math.floor(length / 1.6));
      for (let i = 0; i < count; i++) {
        this.place('bingkai', group, (frame) => {
          frame.position.set(middle + (i - (count - 1) / 2) * 0.95, 1.62, 0.004);
        });
      }
    }
    this.group.add(group);
    this.outerWalls.push({
      group,
      start: group.position.clone(),
      normal: new THREE.Vector3(-(edge.end.y - edge.start.y) / length, 0, (edge.end.x - edge.start.x) / length),
    });
  }

  /** Low wall with glass on top: rooms stay visible from above and from inside. */
  private addPartition(from: Point, to: Point, opening: RoomEdge['opening']) {
    const { group, length } = this.along(from, to);
    const gap = opening === 'pintu' ? DOOR.width : 0;
    const add = (material: THREE.Material, size: [number, number, number], x: number, y: number, shadow = true) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
      mesh.position.set(x, y, 0);
      mesh.castShadow = shadow;
      mesh.receiveShadow = shadow;
      group.add(mesh);
    };
    const spans = gap ? [[0, (length - gap) / 2], [(length + gap) / 2, length]] : [[0, length]];
    const glassHeight = WALL_HEIGHT - PARTITION_BASE;
    for (const [start, end] of spans) {
      const [width, x] = [end - start, (start + end) / 2];
      add(this.m.wall, [width, PARTITION_BASE, WALL_THICKNESS], x, PARTITION_BASE / 2);
      add(this.m.trim, [width, 0.09, WALL_THICKNESS + 0.028], x, 0.045, false);
      add(this.m.frame, [width, 0.04, WALL_THICKNESS + 0.01], x, PARTITION_BASE + 0.02);
      add(this.m.glass, [width, glassHeight, 0.012], x, PARTITION_BASE + glassHeight / 2, false);
      const posts = Math.max(1, Math.round(width / 1.1));
      for (let i = 0; i <= posts; i++) {
        add(this.m.frame, [0.035, glassHeight, 0.05], start + 0.0175 + (i / posts) * (width - 0.035), PARTITION_BASE + glassHeight / 2);
      }
    }
    if (gap) {
      add(this.m.frame, [gap, 0.045, 0.05], length / 2, DOOR.height);
      add(this.m.glass, [gap, WALL_HEIGHT - DOOR.height, 0.012], length / 2, (WALL_HEIGHT + DOOR.height) / 2, false);
      for (const side of [-1, 1]) add(this.m.frame, [0.045, WALL_HEIGHT, 0.06], length / 2 + side * (gap / 2 + 0.01), WALL_HEIGHT / 2);
    }
    add(this.m.frame, [length, 0.045, 0.06], length / 2, WALL_HEIGHT - 0.022);
    this.group.add(group);
  }

  private addOutdoors(house: House) {
    const { center, width, depth } = house;
    const radius = 42;
    const grass = new THREE.CircleGeometry(radius, 48).rotateX(-Math.PI / 2);
    const lawn = new THREE.Mesh(grass, this.m.grass);
    // The fade picture spans the whole lawn while the grass repeats
    this.m.grass.map!.repeat.set((radius * 2) / 2.6, (radius * 2) / 2.6);
    lawn.position.set(center.x, -0.19, center.y);
    lawn.receiveShadow = true;

    const slab = (material: THREE.Material, w: number, d: number, x: number, z: number, top: number) => {
      const geometry = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
      const position = geometry.getAttribute('position');
      const coords = geometry.getAttribute('uv');
      for (let i = 0; i < position.count; i++) coords.setXY(i, position.getX(i) + x, position.getZ(i) + z);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, top, z);
      mesh.receiveShadow = true;
      this.outdoors.add(mesh);
    };
    slab(this.m.paving, width + 5, depth + 5, center.x, center.y, -0.16);
    slab(this.m.paving, 2.4, 14, center.x * 0.6, depth + 9, -0.165);
    const base = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, 0.17, depth + 0.3), this.m.base);
    base.position.set(center.x, -0.09, center.y);
    this.outdoors.add(lawn, base);

    const trees: Array<[number, number, number]> = [
      [-3.4, -2.6, 3.8],
      [-3.9, depth * 0.38, 4.4],
      [-3.5, depth * 0.85, 3.6],
      [width * 0.2, -3.9, 4.2],
      [width * 0.62, -3.5, 3.5],
      [width + 1.5, -4, 4.4],
      [width + 5.5, depth * 0.3, 3.9],
      [-3.6, depth + 4.5, 3.8],
    ];
    trees.forEach(([x, z, scale], i) => {
      this.place('pohon', this.outdoors, (tree) => {
        const bounds = new THREE.Box3().setFromObject(tree);
        tree.scale.setScalar(scale / (bounds.max.y - bounds.min.y));
        tree.rotation.y = i * 1.9;
        tree.position.set(x, -0.2, z);
      });
    });
  }

  private clear() {
    for (const part of [this.group, this.outdoors, this.ceiling]) {
      disposeGeometry(part);
      part.clear();
    }
    this.outerWalls = [];
    this.floors = [];
  }
}

/** Copies of loaded models share their geometry with the original, so those are left alone. */
function disposeGeometry(root: THREE.Object3D) {
  if (root.userData.keepGeometry) return;
  if (root instanceof THREE.Mesh) root.geometry.dispose();
  for (const child of root.children) disposeGeometry(child);
}

/** Abstract print in the colours of the brand. */
function createPoster(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#EFEAE0';
  ctx.fillRect(0, 0, 256, 360);
  const arch = (color: string, x: number, y: number, r: number) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, Math.PI, 0);
    ctx.lineTo(x + r, 300);
    ctx.lineTo(x - r, 300);
    ctx.fill();
  };
  arch('#C98F5A', 128, 170, 86);
  arch('#9A6B3F', 110, 205, 60);
  arch('#4C5B4B', 158, 235, 42);
  ctx.fillStyle = '#D9A441';
  ctx.beginPath();
  ctx.arc(190, 74, 24, 0, Math.PI * 2);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  return texture;
}

export function createFade(
  paint: (ctx: CanvasRenderingContext2D, size: number) => CanvasGradient
): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = paint(ctx, size);
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
