import light from '@pmndrs/assets/hdri/apartment.exr';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { tryMove } from '../denah/aturan.ts';
import type { Footprint, PlacedItem } from '../denah/aturan.ts';
import { pointInPolygon } from '../denah/floorplan.ts';
import type { Point } from '../denah/floorplan.ts';
import type { House } from '../denah/kantor.ts';
import { createMaterials, TextureShelf } from './bahan.ts';
import type { Materials, WoodFinishId } from './bahan.ts';
import { createFade, Surroundings } from './lingkungan.ts';
import { PRODUCT_MODELS } from './produk.ts';

const MAX_LAMP_LIGHTS = 2;
const EYE_HEIGHT = 1.6;
const WALK_MS = 700;

export type ViewMode = 'atas' | 'dalam';

interface SceneCallbacks {
  onSelect: (id: string | null) => void;
  /** Called once when the finger lets go after a move. */
  onMove: (items: PlacedItem[]) => void;
  /** Pictures and models are still coming in, or everything is there. */
  onLoading: (busy: boolean) => void;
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
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
  private controls: OrbitControls;
  private materials: Materials;
  private shelf: TextureShelf;
  private surroundings: Surroundings;
  private contact: THREE.MeshBasicMaterial;
  private finish: WoodFinishId;
  private prototypes = new Map<string, { group: THREE.Group; footprint: Footprint }>();
  private models = new Map<string, THREE.Object3D>();
  private marker: THREE.Mesh;
  private sun = new THREE.DirectionalLight('#FFF0DA', 3.2);
  private fill = new THREE.HemisphereLight('#FFFFFF', '#E4D8C6', 1);
  private raycaster = new THREE.Raycaster();
  private resizeObserver: ResizeObserver;
  private house: House | null = null;
  private items: PlacedItem[] = [];
  private selected: string | null = null;
  private drag: Drag | null = null;
  private press: { x: number; y: number; lastX: number; lastY: number; id: string | null } | null = null;
  private frame = 0;
  private lastFrame = 0;
  private slowFrames = 0;
  private mode: ViewMode = 'atas';
  private look = { yaw: 0, pitch: 0 };
  private walk: { from: THREE.Vector3; to: THREE.Vector3; start: number } | null = null;

  constructor(
    private container: HTMLElement,
    finish: WoodFinishId,
    private callbacks: SceneCallbacks
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    // Drawing shadows again is only needed when something moved, not when the camera turns
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    container.appendChild(this.renderer.domElement);

    const manager = new THREE.LoadingManager();
    manager.onStart = () => callbacks.onLoading(true);
    manager.onLoad = () => {
      callbacks.onLoading(false);
      this.refresh();
    };
    this.shelf = new TextureShelf(manager);
    this.materials = createMaterials(this.shelf);
    this.finish = finish;
    this.materials.applyFinish(finish);
    this.surroundings = new Surroundings(this.shelf, manager, this.refresh);
    this.contact = new THREE.MeshBasicMaterial({
      map: createFade((ctx, size) => {
        const half = size / 2;
        const fade = ctx.createRadialGradient(half, half, size * 0.12, half, half, half);
        fade.addColorStop(0, 'rgba(0,0,0,0.36)');
        fade.addColorStop(0.55, 'rgba(0,0,0,0.18)');
        fade.addColorStop(1, 'rgba(0,0,0,0)');
        return fade;
      }),
      transparent: true,
      depthWrite: false,
    });

    this.scene.background = new THREE.Color('#C9D6E2');
    const sky = this.shelf.get('langit', 1);
    sky.mapping = THREE.EquirectangularReflectionMapping;
    sky.repeat.set(1, 1);
    this.scene.background = sky;
    this.scene.backgroundIntensity = 1.1;
    new EXRLoader(manager).load(light, (texture) => {
      const generator = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = generator.fromEquirectangular(texture).texture;
      texture.dispose();
      generator.dispose();
      this.requestRender();
    });
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 3;
    this.scene.add(
      this.fill,
      this.sun,
      this.sun.target,
      this.surroundings.group,
      this.surroundings.outdoors,
      this.surroundings.ceiling
    );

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
    this.surroundings.rebuild(house);
    const reach = Math.max(house.width, house.depth) / 2 + 2.5;
    // Afternoon sun from the window side, low enough to fall through the windows
    this.sun.position.set(house.center.x - 7, 9, house.center.y - 6);
    this.sun.target.position.set(house.center.x, 0, house.center.y);
    const shadow = this.sun.shadow.camera;
    shadow.left = shadow.bottom = -reach;
    shadow.right = shadow.top = reach;
    shadow.far = 30;
    shadow.updateProjectionMatrix();
    this.applyMode();
    if (this.mode === 'dalam') this.enterRoom(house.labels[0]);
    else this.resetCamera();
  }

  /** From above to arrange furniture, or standing inside to look around. */
  setMode(mode: ViewMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.cancelDrag();
    this.applyMode();
    if (mode === 'dalam') this.enterRoom(this.house!.labels[0]);
    else this.resetCamera();
  }

  /** Stands at the edge of a room and looks across it. */
  enterRoom(spot: Point) {
    const room = this.house?.rooms.find((r) => pointInPolygon(spot, r.corners));
    if (!room) return;
    const xs = room.interior.map((p) => p.x);
    const ys = room.interior.map((p) => p.y);
    const middle = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...ys) + Math.max(...ys)) / 2);
    // From the corner that has the most free floor
    const corners = room.interior.map((p) =>
      new THREE.Vector3(p.x, 0, p.y).lerp(middle, 0.6 / Math.hypot(p.x - middle.x, p.y - middle.z))
    );
    const space = (p: THREE.Vector3) =>
      Math.min(
        ...this.items.map((i) => Math.hypot(i.x - p.x, i.z - p.z)),
        ...this.house!.plants.map((i) => Math.hypot(i.x - p.x, i.y - p.z)),
        2
      ) + p.z * 0.05;
    const from = corners.reduce((best, p) => (space(p) > space(best) ? p : best));
    this.walk = null;
    this.camera.position.set(from.x, EYE_HEIGHT, from.z);
    this.look.yaw = Math.atan2(from.x - middle.x, from.z - middle.z);
    this.look.pitch = -0.16;
    this.requestRender();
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
    if (this.mode === 'dalam') {
      this.enterRoom(this.nearestLabel());
      return;
    }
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
    if (this.mode === 'dalam') {
      const ahead = this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
      return {
        x: this.camera.position.x + ahead.x * 2,
        y: this.camera.position.z + ahead.z * 2,
      };
    }
    return { x: this.controls.target.x, y: this.controls.target.z };
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.container.removeEventListener('pointerdown', this.onPointerDown, true);
    this.controls.dispose();
    this.surroundings.dispose();
    for (const { group } of this.prototypes.values()) {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    this.materials.dispose();
    this.contact.map?.dispose();
    this.contact.dispose();
    this.scene.environment?.dispose();
    this.shelf.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private prototype(sku: string) {
    const known = this.prototypes.get(sku);
    if (known) return known;
    const group = PRODUCT_MODELS[sku](this.materials);
    const box = new THREE.Box3().setFromObject(group);
    const footprint = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z };
    // Soft shade where the piece meets the floor
    const shade = new THREE.Mesh(
      new THREE.PlaneGeometry((box.max.x - box.min.x) * 1.35, (box.max.z - box.min.z) * 1.35).rotateX(-Math.PI / 2),
      this.contact
    );
    shade.position.set((box.min.x + box.max.x) / 2, 0.007, (box.min.z + box.max.z) / 2);
    shade.name = 'bayangan';
    group.add(shade);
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
        model.position.y = this.raycaster.intersectObject(table, true).find((h) => h.object.name !== 'bayangan')?.point.y ?? 0;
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
    this.refresh();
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

  private applyMode() {
    const inside = this.mode === 'dalam';
    this.surroundings.ceiling.visible = inside;
    // With walls and ceiling in the way, the sun only comes in through the windows
    this.surroundings.group.traverse((o) => {
      if (o.userData.blocksSun) o.castShadow = inside;
    });
    this.scene.environmentIntensity = inside ? 0.9 : 0.8;
    this.fill.intensity = inside ? 1.25 : 1.4;
    this.sun.intensity = inside ? 5 : 3;
    this.controls.enabled = !inside;
    this.camera.fov = inside ? 68 : 42;
    this.camera.near = inside ? 0.05 : 0.3;
    this.camera.updateProjectionMatrix();
    this.refresh();
  }

  private nearestLabel(): Point {
    const { x, z } = this.camera.position;
    const labels = this.house!.labels;
    const room = this.house!.rooms.find((r) => pointInPolygon({ x, y: z }, r.corners));
    return labels.find((l) => room && pointInPolygon(l, room.corners)) || labels[0];
  }

  /** Something in the office changed, so shadows have to be drawn again too. */
  private refresh = () => {
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender();
  };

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
    this.press = {
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      id: hit?.id ?? null,
    };
    if (this.mode === 'dalam') this.renderer.domElement.setPointerCapture(event.pointerId);
    // Only the chosen piece moves, so turning the view never shifts furniture by accident
    if (this.mode === 'dalam' || !hit || hit.id !== this.selected) return;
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
    if (this.mode === 'dalam') {
      if (!this.press || !event.isPrimary) return;
      const turn = 2.4 / this.container.clientHeight;
      this.look.yaw += (event.clientX - this.press.lastX) * turn;
      this.look.pitch = THREE.MathUtils.clamp(this.look.pitch + (event.clientY - this.press.lastY) * turn, -1.2, 0.9);
      this.press.lastX = event.clientX;
      this.press.lastY = event.clientY;
      this.requestRender();
      return;
    }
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
    this.controls.enabled = this.mode === 'atas';
    if (drag && this.items !== drag.before) {
      this.callbacks.onMove(this.items);
      return;
    }
    if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) return;
    if (press.id !== this.selected) this.callbacks.onSelect(press.id);
    else if (this.mode === 'dalam' && !press.id) this.walkTo(event);
  };

  /** Tap on the floor to walk there. */
  private walkTo(event: PointerEvent) {
    this.aim(event);
    const hit = this.raycaster.intersectObject(this.surroundings.group, true).find((h) => h.object.type === 'Mesh');
    if (!hit || !this.surroundings.floors.includes(hit.object as THREE.Mesh)) return;
    const target = { x: hit.point.x, y: hit.point.z };
    if (!this.house!.rooms.some((r) => pointInPolygon(target, r.interior))) return;
    this.walk = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(target.x, EYE_HEIGHT, target.y),
      start: performance.now(),
    };
    this.requestRender();
  }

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
    this.controls.enabled = this.mode === 'atas';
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
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      this.keepSmooth(now);
      if (this.mode === 'atas') this.controls.update();
      else this.stepWalk();
      this.render();
    });
  };

  /** Slow phones get a slightly less sharp picture instead of a stuttering one. */
  private keepSmooth(now: number) {
    const gap = now - this.lastFrame;
    this.lastFrame = now;
    // Longer pauses only mean that nothing moved for a while
    if (gap > 400) return;
    this.slowFrames = gap > 45 ? this.slowFrames + 1 : 0;
    const ratio = this.renderer.getPixelRatio();
    if (this.slowFrames < 12 || ratio <= 1) return;
    this.slowFrames = 0;
    this.renderer.setPixelRatio(Math.max(1, ratio * 0.75));
  }

  private stepWalk() {
    this.camera.rotation.set(this.look.pitch, this.look.yaw, 0, 'YXZ');
    if (!this.walk) return;
    const progress = Math.min(1, (performance.now() - this.walk.start) / WALK_MS);
    this.camera.position.lerpVectors(this.walk.from, this.walk.to, progress * progress * (3 - 2 * progress));
    if (progress === 1) this.walk = null;
    else this.requestRender();
  }

  private render() {
    const view = new THREE.Vector3();
    for (const { group, start, normal } of this.surroundings.outerWalls) {
      group.visible = view.copy(this.camera.position).sub(start).dot(normal) > 0;
    }
    this.renderer.render(this.scene, this.camera);
  }
}
