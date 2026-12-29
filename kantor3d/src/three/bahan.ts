import * as THREE from 'three';

export type WoodFinishId = 'asli' | 'oak' | 'walnut' | 'birch' | 'charcoal';

export const WOOD_FINISHES: Array<{ id: WoodFinishId; label: string; swatch: string }> = [
  { id: 'asli', label: 'Seperti foto', swatch: '#F4F3EF' },
  { id: 'oak', label: 'Oak Hangat', swatch: '#B98F5E' },
  { id: 'walnut', label: 'Walnut Espresso', swatch: '#6B4936' },
  { id: 'birch', label: 'Birch Krem', swatch: '#D6C3A4' },
  { id: 'charcoal', label: 'Arang Matte', swatch: '#3A3836' },
];

/** Pictures arrive after the first frame; whoever loads them gets told when to draw again. */
export class TextureShelf {
  private loader: THREE.TextureLoader;
  private loaded = new Map<string, THREE.Texture>();

  constructor(manager: THREE.LoadingManager) {
    this.loader = new THREE.TextureLoader(manager);
  }

  /** `size` is how many metres one copy of the picture covers. */
  get(name: string, size = 1, isColor = !/-(normal|kasar)$/.test(name)): THREE.Texture {
    const key = `${name}|${size}`;
    const known = this.loaded.get(key);
    if (known) return known;
    const texture = this.loader.load(`./tekstur/${name}.webp`);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    // This leather picture does not tile by itself
    if (name.startsWith('kulit')) texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
    texture.repeat.set(1 / size, 1 / size);
    texture.anisotropy = 8;
    if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
    this.loaded.set(key, texture);
    return texture;
  }

  dispose() {
    for (const texture of this.loaded.values()) texture.dispose();
  }
}

export type Materials = ReturnType<typeof createMaterials>;

export function createMaterials(shelf: TextureShelf) {
  const standard = (options: THREE.MeshStandardMaterialParameters) =>
    new THREE.MeshStandardMaterial(options);
  const fabric = (color: string, depth = 1) =>
    standard({
      color,
      roughness: 0.95,
      normalMap: shelf.get('kain-normal', 0.35),
      normalScale: new THREE.Vector2(depth, depth),
    });

  const all = {
    /** Main surface of most furniture. Follows the chosen finish. */
    body: standard({ color: '#F1F0EC', roughness: 0.42 }),
    /** Real wood in the product photo, whatever finish is chosen. */
    birch: standard({ map: shelf.get('kayu-birch', 0.9), roughness: 0.5 }),
    plywood: standard({ map: shelf.get('kayu-oak', 0.8), color: '#F3D9AE', roughness: 0.65 }),
    archive: standard({ map: shelf.get('kayu-oak', 0.6), color: '#D98A4C', roughness: 0.5 }),
    archiveFrame: standard({ map: shelf.get('kayu-oak', 0.8), color: '#A9713F', roughness: 0.55 }),
    white: standard({ color: '#F1F0EC', roughness: 0.4 }),
    gap: standard({ color: '#1C1B1A', roughness: 0.9 }),
    yellowFabric: fabric('#D9980F'),
    blueFabric: fabric('#7E94AE', 1.4),
    linen: fabric('#F4F2EC', 0.8),
    leather: standard({
      color: '#1D1C1D',
      roughness: 0.62,
      roughnessMap: shelf.get('kulit-kasar', 0.6),
      normalMap: shelf.get('kulit-normal', 0.6),
      normalScale: new THREE.Vector2(1.3, 1.3),
    }),
    blackSteel: standard({ color: '#232325', roughness: 0.45, metalness: 0.55 }),
    rubber: standard({ color: '#1A1A1B', roughness: 0.85 }),
    silver: standard({ color: '#C9CBCE', roughness: 0.24, metalness: 0.95 }),
    greySteel: standard({ color: '#8D9299', roughness: 0.4, metalness: 0.8 }),
    brass: standard({ color: '#C39A52', roughness: 0.28, metalness: 0.95 }),
    whiteMetal: standard({ color: '#EFEEE8', roughness: 0.32, metalness: 0.1, side: THREE.DoubleSide }),
    bulb: standard({ color: '#FFF1D2', emissive: '#FFD594', emissiveIntensity: 3 }),
    paper: standard({ color: '#EFE6CF', roughness: 0.9 }),
    bookRed: standard({ color: '#8C3B2E', roughness: 0.8 }),
    bookGreen: standard({ color: '#3F5648', roughness: 0.8 }),
    bookBlue: standard({ color: '#2F4560', roughness: 0.8 }),
    bookSand: standard({ color: '#C9B48F', roughness: 0.8 }),
    screen: standard({ color: '#000000', emissive: '#FFFFFF', emissiveMap: createScreenPicture(), roughness: 0.2 }),
  };

  const applyFinish = (finish: WoodFinishId) => {
    all.body.map = finish === 'asli' ? null : shelf.get(`kayu-${finish}`, 0.9);
    all.body.color.set(finish === 'asli' ? '#F1F0EC' : '#FFFFFF');
    all.body.roughness = finish === 'asli' ? 0.42 : 0.55;
    all.body.needsUpdate = true;
  };

  const dispose = () => {
    all.screen.emissiveMap?.dispose();
    for (const material of Object.values(all)) material.dispose();
  };
  return { ...all, applyFinish, dispose };
}

/** A spreadsheet-like page, so monitors look switched on. */
function createScreenPicture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 288;
  const ctx = canvas.getContext('2d')!;
  const block = (color: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  block('#F6F3EC', 0, 0, 512, 288);
  block('#2B2620', 0, 0, 84, 288);
  for (let i = 0; i < 6; i++) block(i === 1 ? '#D6AE80' : '#5A5148', 14, 26 + i * 34, 56, 10);
  block('#2B2620', 108, 24, 150, 14);
  for (let i = 0; i < 3; i++) block('#FFFFFF', 108 + i * 130, 56, 116, 56);
  for (let i = 0; i < 3; i++) block('#9A6B3F', 120 + i * 130, 82, 60, 14);
  block('#FFFFFF', 108, 128, 376, 136);
  [40, 62, 54, 84, 72, 98, 110].forEach((h, i) => block('#9A6B3F', 128 + i * 50, 254 - h, 28, h));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
