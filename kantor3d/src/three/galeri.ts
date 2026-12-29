// Development page (/galeri.html): shows all products next to each other to compare with photos
import light from '@pmndrs/assets/hdri/apartment.exr';
import * as THREE from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { createMaterials, TextureShelf } from './bahan.ts';
import type { WoodFinishId } from './bahan.ts';
import { PRODUCT_MODELS } from './produk.ts';

const query = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true });
const [cell, columns] = [Number(query.get('sel')) || 380, 4];
const models = Object.entries(PRODUCT_MODELS);
renderer.setSize(cell * columns, cell * Math.ceil(models.length / columns));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.setScissorTest(true);
document.body.append(renderer.domElement);
const manager = new THREE.LoadingManager();
const materials = createMaterials(new TextureShelf(manager));
materials.applyFinish((query.get('warna') as WoodFinishId) || 'asli');
const pmrem = new THREE.PMREMGenerator(renderer);
let triangles = 0;
const scenes = models.map(([, build]) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#DAD6CE');
  scene.environmentIntensity = 0.55;
  const sun = new THREE.DirectionalLight('#FFF3E0', 2.2);
  sun.position.set(1.5, 3, 2.5);
  sun.castShadow = true;
  const model = build(materials);
  const box = new THREE.Box3().setFromObject(model);
  model.traverse((o) => {
    if (o instanceof THREE.Mesh) triangles += o.geometry.getAttribute('position').count / 3;
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#CFC8BB' }));
  floor.receiveShadow = true;
  scene.add(model, sun, floor);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 30);
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  camera.position.set(0.62, 0.5, 1).normalize().multiplyScalar(radius * 3.9).add(center);
  camera.lookAt(center);
  return { scene, camera };
});
new EXRLoader(manager).load(light, (texture) => {
  const environment = pmrem.fromEquirectangular(texture).texture;
  for (const { scene } of scenes) scene.environment = environment;
});
manager.onLoad = () => {
  scenes.forEach(({ scene, camera }, i) => {
    const x = (i % columns) * cell;
    const y = renderer.domElement.clientHeight - (Math.floor(i / columns) + 1) * cell;
    renderer.setViewport(x, y, cell, cell);
    renderer.setScissor(x, y, cell, cell);
    renderer.render(scene, camera);
  });
  console.log(`siap ${Math.round(triangles)} segitiga`);
};
