import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MODEL_RULES, tryMove } from '../denah/aturan.ts';
import type { Footprint, PlacedItem } from '../denah/aturan.ts';
import { WALL_THICKNESS } from '../denah/floorplan.ts';
import type { Point, Room, RoomEdge } from '../denah/floorplan.ts';
import type { House } from '../denah/kantor.ts';
import { buildFurnitureModelByProductId } from './furnitureModels.ts';
import { createFurnitureMaterialBundle } from './materials.ts';
import type { FurnitureMaterialBundle, WoodFinishId } from './materials.ts';

const WALL_HEIGHT = 2.5;
/** Walls between rooms are kept low, so you can look into every room at once. */
const PARTITION_HEIGHT = 1;
const DOOR = { width: 0.9, height: 2.05 };
const WINDOW = { width: 1.5, height: 1.1, sill: 0.95 };
const MAX_LAMP_LIGHTS = 2;

interface SceneCallbacks {
  onSelect: (id: string | null) => void;
  /** Called once when the finger lets go after a move. */
  onMove: (items: PlacedItem[]) => void;
}

interface Drag {
  pointerId: number;
  id: string;
  plane: THREE.Plane;
  offset: THREE.Vector3;
  before: PlacedItem[];
}

export class HouseScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
  private controls: OrbitControls;
  private materials: FurnitureMaterialBundle;
  private finish: WoodFinishId;
  private prototypes = new Map<string, { group: THREE.Group; footprint: Footprint }>();
  private models = new Map<string, THREE.Object3D>();
  private building = new THREE.Group();
  private outerWalls: Array<{ group: THREE.Group; start: THREE.Vector3; normal: THREE.Vector3 }> = [];
  private marker: THREE.Mesh;
  private sun = new THREE.DirectionalLight('#FFF1DC', 2.4);
  private raycaster = new THREE.Raycaster();
  private resizeObserver: ResizeObserver;
  private house: House | null = null;
  private items: PlacedItem[] = [];
  private selected: string | null = null;
  private drag: Drag | null = null;
  private press: { x: number; y: number; id: string | null } | null = null;
  private frame = 0;

  constructor(
    private container: HTMLElement,
    finish: WoodFinishId,
    private callbacks: SceneCallbacks
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);

    this.finish = finish;
    this.materials = createFurnitureMaterialBundle(
      finish,
      Math.min(4, this.renderer.capabilities.getMaxAnisotropy())
    );
    this.materials.setLampLit(true);

    this.scene.background = new THREE.Color('#EFEAE0');
    this.scene.add(new THREE.HemisphereLight('#FFFFFF', '#CDBBA2', 2));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1536, 1536);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target, this.building);

    this.marker = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: '#9A6B3F',
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
      })
    );
    this.marker.visible = false;
    this.scene.add(this.marker);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 26;
    this.controls.minPolarAngle = 0.05;
    this.controls.maxPolarAngle = 1.35;
    this.controls.addEventListener('change', this.requestRender);

    const canvas = this.renderer.domElement;
    // Capture phase: a drag on furniture must win over turning the camera
    container.addEventListener('pointerdown', this.onPointerDown, true);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);

    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(container);
    this.resize();
  }

  /** Size of a product seen from above, measured from its 3D model. */
  footprintOf = (sku: string): Footprint => this.prototype(sku).footprint;

  setHouse(house: House) {
    this.house = house;
    this.disposeBuilding();
    const outline = new Map<string, number>();
    const edgeKey = (room: Room, i: number) =>
      [room.corners[i].id, room.corners[(i + 1) % room.corners.length].id].sort().join('-');
    for (const room of house.rooms) {
      room.edges.forEach((_, i) => {
        const key = edgeKey(room, i);
        outline.set(key, (outline.get(key) || 0) + 1);
      });
    }

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(house.width + 0.3, 0.16, house.depth + 0.3),
      new THREE.MeshStandardMaterial({ color: '#D8CCB8', roughness: 0.95 })
    );
    base.position.set(house.center.x, -0.09, house.center.y);
    this.building.add(base);

    const shared = new Set<string>();
    house.rooms.forEach((room, roomIndex) => {
      this.building.add(this.createFloor(room, roomIndex));
      room.edges.forEach((edge, i) => {
        const key = edgeKey(room, i);
        if (outline.get(key) === 1) this.addOuterWall(edge);
        else if (!shared.has(key)) {
          shared.add(key);
          this.addPartition(room.corners[i], room.corners[(i + 1) % room.corners.length], edge.opening);
        }
      });
    });

    const reach = Math.max(house.width, house.depth) / 2 + 1.5;
    this.sun.position.set(house.center.x - 3, 9, house.center.y - 2.5);
    this.sun.target.position.set(house.center.x, 0, house.center.y);
    const shadow = this.sun.shadow.camera;
    shadow.left = shadow.bottom = -reach;
    shadow.right = shadow.top = reach;
    shadow.far = 24;
    shadow.updateProjectionMatrix();
    this.resetCamera();
  }

  setItems(items: PlacedItem[]) {
    this.items = items;
    const present = new Set(items.map((i) => i.id));
    for (const [id, model] of this.models) {
      if (present.has(id)) continue;
      this.scene.remove(model);
      this.models.delete(id);
    }
    for (const item of items) {
      if (this.models.has(item.id)) continue;
      const model = this.prototype(item.sku).group.clone(true);
      model.userData.itemId = item.id;
      this.models.set(item.id, model);
      this.scene.add(model);
    }
    this.layOut();
  }

  setSelected(id: string | null) {
    this.selected = id;
    this.updateMarker();
    this.requestRender();
  }

  setFinish(finish: WoodFinishId) {
    if (finish === this.finish) return;
    this.finish = finish;
    this.materials.applyFinish(finish);
    this.requestRender();
  }

  resetCamera() {
    if (!this.house) return;
    const { center, width, depth } = this.house;
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfWidth = halfHeight * this.camera.aspect;
    // On an upright phone a wide office fits better when seen from its short side
    const fromSide = this.camera.aspect < 1 && width > depth;
    const [across, away] = fromSide ? [depth, width] : [width, depth];
    const distance = Math.max((across * (fromSide ? 0.95 : 0.76)) / halfWidth, (away * 0.5) / halfHeight) + 1.2;
    this.controls.maxDistance = distance * 1.4;
    this.controls.target.set(center.x, 0.3, center.y);
    this.camera.position
      .set(fromSide ? 0.75 : 0.28, 1.15, fromSide ? 0.24 : 0.9)
      .normalize()
      .multiplyScalar(distance)
      .add(this.controls.target);
    this.controls.update();
    this.requestRender();
  }

  /** Where new furniture should land: the middle of the view. */
  viewCenter(): Point {
    return { x: this.controls.target.x, y: this.controls.target.z };
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.container.removeEventListener('pointerdown', this.onPointerDown, true);
    this.controls.dispose();
    this.disposeBuilding();
    for (const { group } of this.prototypes.values()) {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    this.materials.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private prototype(sku: string) {
    const known = this.prototypes.get(sku);
    if (known) return known;
    const { group } = buildFurnitureModelByProductId(MODEL_RULES[sku].model, this.materials);
    const box = new THREE.Box3();
    group.updateMatrixWorld(true);
    group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      box.expandByObject(o);
    });
    const footprint = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z };
    const entry = { group, footprint };
    this.prototypes.set(sku, entry);
    return entry;
  }

  private layOut() {
    let lamps = 0;
    const onFloorFirst = [...this.items].sort((a, b) => Number(Boolean(a.on)) - Number(Boolean(b.on)));
    for (const item of onFloorFirst) {
      const model = this.models.get(item.id)!;
      model.position.set(item.x, 0, item.z);
      model.rotation.y = item.rotation;
      const table = item.on ? this.models.get(item.on) : undefined;
      if (table) {
        table.updateMatrixWorld(true);
        this.raycaster.set(new THREE.Vector3(item.x, 4, item.z), new THREE.Vector3(0, -1, 0));
        model.position.y = this.raycaster.intersectObject(table, true)[0]?.point.y ?? 0;
      }
      // Every light makes each pixel more expensive on a phone
      model.traverse((o) => {
        if (o instanceof THREE.SpotLight) {
          // A cloned light still points at the target of the original
          const target = model.children.find((c) => c.type === 'Object3D');
          if (target) o.target = target;
          o.visible = lamps++ < MAX_LAMP_LIGHTS;
        }
      });
    }
    this.updateMarker();
    this.requestRender();
  }

  private updateMarker() {
    const item = this.items.find((i) => i.id === this.selected);
    const model = item && this.models.get(item.id);
    this.marker.visible = Boolean(item && model);
    if (!item || !model) return;
    const foot = this.footprintOf(item.sku);
    const center = new THREE.Vector3((foot.minX + foot.maxX) / 2, 0.012, (foot.minZ + foot.maxZ) / 2);
    center.applyAxisAngle(new THREE.Vector3(0, 1, 0), item.rotation).add(model.position);
    this.marker.position.copy(center);
    this.marker.rotation.y = item.rotation;
    this.marker.scale.set(foot.maxX - foot.minX + 0.16, 1, foot.maxZ - foot.minZ + 0.16);
  }

  private createFloor(room: Room, index: number): THREE.Mesh {
    const shape = new THREE.Shape(room.corners.map((c) => new THREE.Vector2(c.x, -c.y)));
    const mesh = new THREE.Mesh(
      new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        map: createPlankTexture(['#D9BC92', '#CFC6B8', '#C9A57A'][index % 3]),
        roughness: 0.75,
      })
    );
    mesh.receiveShadow = true;
    return mesh;
  }

  private addOuterWall(edge: RoomEdge) {
    const along = new THREE.Vector3(edge.end.x - edge.start.x, 0, edge.end.y - edge.start.y);
    const length = along.length();
    along.normalize();
    const group = new THREE.Group();
    group.position.set(edge.start.x, 0, edge.start.y);
    group.rotation.y = Math.atan2(-along.z, along.x);

    const shape = new THREE.Shape();
    shape.moveTo(-WALL_THICKNESS, 0);
    shape.lineTo(length + WALL_THICKNESS, 0);
    shape.lineTo(length + WALL_THICKNESS, WALL_HEIGHT);
    shape.lineTo(-WALL_THICKNESS, WALL_HEIGHT);
    shape.closePath();

    const frame = new THREE.MeshStandardMaterial({ color: '#8A6240', roughness: 0.6 });
    const bar = (w: number, h: number, x: number, y: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.07), frame);
      mesh.position.set(x, y, 0.01);
      group.add(mesh);
    };
    const middle = length / 2;
    if (edge.opening) {
      const isDoor = edge.opening === 'pintu';
      const width = Math.min(isDoor ? DOOR.width : WINDOW.width, length * 0.6);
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

      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(width, height, 0.03),
        isDoor
          ? new THREE.MeshStandardMaterial({ color: '#A67C52', roughness: 0.65 })
          : new THREE.MeshStandardMaterial({ color: '#CFE4EE', roughness: 0.2, emissive: '#9FC4D6', emissiveIntensity: 0.35 })
      );
      panel.position.set(middle, bottom + height / 2, -0.03);
      group.add(panel);
      bar(0.07, height + 0.07, left, bottom + height / 2);
      bar(0.07, height + 0.07, left + width, bottom + height / 2);
      bar(width, 0.07, middle, bottom + height);
      if (isDoor) {
        const knob = new THREE.Mesh(
          new THREE.SphereGeometry(0.035, 12, 12),
          new THREE.MeshStandardMaterial({ color: '#D6AE80', metalness: 0.7, roughness: 0.3 })
        );
        knob.position.set(left + width - 0.12, 1, 0.02);
        group.add(knob);
      } else {
        bar(width, 0.07, middle, bottom);
        bar(0.04, height, middle, bottom + height / 2);
      }
    }

    const wall = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: WALL_THICKNESS / 2, bevelEnabled: false }),
      new THREE.MeshStandardMaterial({ color: '#F6F1E7', roughness: 0.95 })
    );
    wall.position.z = -WALL_THICKNESS / 2;
    wall.receiveShadow = true;
    group.add(wall);
    this.building.add(group);
    this.outerWalls.push({
      group,
      start: group.position.clone(),
      normal: new THREE.Vector3(-along.z, 0, along.x),
    });
  }

  private addPartition(from: Point, to: Point, opening: RoomEdge['opening']) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const gap = opening === 'pintu' ? DOOR.width : 0;
    const material = new THREE.MeshStandardMaterial({ color: '#F6F1E7', roughness: 0.95 });
    const cap = new THREE.MeshStandardMaterial({ color: '#B08A60', roughness: 0.6 });
    const group = new THREE.Group();
    group.position.set(from.x, 0, from.y);
    group.rotation.y = Math.atan2(-(to.y - from.y), to.x - from.x);
    const pieces = gap
      ? [[0, (length - gap) / 2], [(length + gap) / 2, length]]
      : [[0, length]];
    for (const [start, end] of pieces) {
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(end - start, PARTITION_HEIGHT, WALL_THICKNESS),
        material
      );
      wall.position.set((start + end) / 2, PARTITION_HEIGHT / 2, 0);
      wall.castShadow = wall.receiveShadow = true;
      const top = new THREE.Mesh(
        new THREE.BoxGeometry(end - start, 0.03, WALL_THICKNESS + 0.02),
        cap
      );
      top.position.set((start + end) / 2, PARTITION_HEIGHT + 0.015, 0);
      group.add(wall, top);
    }
    this.building.add(group);
  }

  private disposeBuilding() {
    this.building.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      const material = o.material as THREE.MeshStandardMaterial;
      material.map?.dispose();
      material.dispose();
    });
    this.building.clear();
    this.outerWalls = [];
  }

  private aim(event: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1
      ),
      this.camera
    );
  }

  private itemAt(event: PointerEvent): { id: string; point: THREE.Vector3 } | null {
    this.aim(event);
    const hit = this.raycaster.intersectObjects([...this.models.values()], true)[0];
    let object: THREE.Object3D | null = hit?.object ?? null;
    while (object && !object.userData.itemId) object = object.parent;
    return object ? { id: object.userData.itemId as string, point: hit.point } : null;
  }

  private onPointerDown = (event: PointerEvent) => {
    if (!event.isPrimary) {
      // A second finger means zooming, not moving furniture
      this.cancelDrag();
      this.press = null;
      return;
    }
    if (event.button !== 0) return;
    const hit = this.itemAt(event);
    this.press = { x: event.clientX, y: event.clientY, id: hit?.id ?? null };
    // Only the chosen piece moves, so turning the view never shifts furniture by accident
    if (!hit || hit.id !== this.selected) return;
    const item = this.items.find((i) => i.id === hit.id)!;
    this.drag = {
      pointerId: event.pointerId,
      id: hit.id,
      plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y),
      offset: new THREE.Vector3(item.x - hit.point.x, 0, item.z - hit.point.z),
      before: this.items,
    };
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(event.pointerId);
  };

  private onPointerMove = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId || !this.house) return;
    this.aim(event);
    const point = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(drag.plane, point)) return;
    point.add(drag.offset);
    const item = this.items.find((i) => i.id === drag.id);
    if (!item) return;
    const { rotation } = item;
    const attempt = (x: number, z: number) =>
      tryMove(this.items, drag.id, { x, z, rotation }, this.house!, this.footprintOf);
    // When blocked, slide along the wall instead of stopping dead
    const moved = attempt(point.x, point.z) || attempt(point.x, item.z) || attempt(item.x, point.z);
    if (!moved) return;
    this.items = moved;
    this.layOut();
  };

  private onPointerUp = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    const press = this.press;
    const drag = this.drag;
    this.press = null;
    this.drag = null;
    this.controls.enabled = true;
    if (drag && this.items !== drag.before) {
      this.callbacks.onMove(this.items);
      return;
    }
    if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) return;
    if (press.id !== this.selected) this.callbacks.onSelect(press.id);
  };

  private onPointerCancel = () => {
    this.cancelDrag();
    this.press = null;
  };

  private cancelDrag() {
    if (this.drag) {
      this.items = this.drag.before;
      this.drag = null;
      this.layOut();
    }
    this.controls.enabled = true;
  }

  private resize = () => {
    const { clientWidth, clientHeight } = this.container;
    if (!clientWidth || !clientHeight) return;
    const firstTime = this.camera.aspect === 1;
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(clientWidth, clientHeight);
    if (firstTime) this.resetCamera();
    // Setting the size clears the canvas; draw now to avoid a white flash
    this.render();
  };

  // Draws only when something changed: a still picture costs no battery
  private requestRender = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.controls.update();
      this.render();
    });
  };

  private render() {
    const view = new THREE.Vector3();
    for (const { group, start, normal } of this.outerWalls) {
      group.visible = view.copy(this.camera.position).sub(start).dot(normal) > 0;
    }
    this.renderer.render(this.scene, this.camera);
  }
}

function createPlankTexture(base: string): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  const rows = 8;
  const height = size / rows;
  for (let row = 0; row < rows; row++) {
    ctx.fillStyle = `rgba(80, 50, 20, ${((row * 37) % 10) / 110})`;
    ctx.fillRect(0, row * height, size, height);
    ctx.fillStyle = 'rgba(60, 38, 16, 0.28)';
    ctx.fillRect(0, row * height, size, 1.5);
    ctx.fillRect((row * 197) % size, row * height, 1.5, height);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  // Floor coordinates are metres: one picture covers 1.6 m
  texture.repeat.set(1 / 1.6, 1 / 1.6);
  texture.anisotropy = 4;
  return texture;
}
