import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Vec = [x: number, y: number, z: number];

/**
 * Collects the parts of one product and joins parts of the same material, because every separate
 * mesh costs a phone extra work. Texture coordinates are in metres, so wood grain and fabric have
 * the same scale on every piece.
 */
export class Kit {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(material: THREE.Material, geometry: THREE.BufferGeometry, at: Vec = [0, 0, 0], turn: Vec = [0, 0, 0]): this {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (!geometry.userData.keepUv) projectUv(flat);
    geometry.dispose();
    flat.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...at),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)),
        new THREE.Vector3(1, 1, 1)
      )
    );
    for (const name of Object.keys(flat.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) flat.deleteAttribute(name);
    }
    flat.clearGroups();
    this.parts.set(material, [...(this.parts.get(material) || []), flat]);
    return this;
  }

  /** Board or block with slightly rounded edges, which catch the light like real ones. */
  box(material: THREE.Material, size: Vec, at: Vec, turn?: Vec, edge = 0.004): this {
    const radius = Math.min(edge, Math.min(...size) * 0.45);
    return this.add(material, new RoundedBoxGeometry(...size, 2, radius), at, turn);
  }

  rod(material: THREE.Material, radius: number, length: number, at: Vec, turn?: Vec, top = radius): this {
    return this.add(material, new THREE.CylinderGeometry(top, radius, length, 24), at, turn);
  }

  /** Round bar from one point to another. */
  link(material: THREE.Material, radius: number, from: Vec, to: Vec): this {
    return this.tube(material, radius, [from, to]);
  }

  tube(material: THREE.Material, radius: number, points: Vec[], segments = 32): this {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    return this.add(material, new THREE.TubeGeometry(curve, points.length === 2 ? 1 : segments, radius, 12));
  }

  /** Flat strip of bent wood or metal, following a path in the YZ plane. */
  strip(material: THREE.Material, path: Array<[z: number, y: number]>, width: number, thickness: number, x: number): this {
    const curve = new THREE.CatmullRomCurve3(path.map(([z, y]) => new THREE.Vector3(0, y, z)), false, 'centripetal');
    const steps = path.length * 6;
    const points = curve.getSpacedPoints(steps);
    const outer: THREE.Vector2[] = [];
    const inner: THREE.Vector2[] = [];
    points.forEach((p, i) => {
      const tangent = curve.getTangentAt(i / steps);
      const side = new THREE.Vector2(-tangent.y, tangent.z).multiplyScalar(thickness / 2);
      outer.push(new THREE.Vector2(p.z + side.x, p.y + side.y));
      inner.push(new THREE.Vector2(p.z - side.x, p.y - side.y));
    });
    const shape = new THREE.Shape([...outer, ...inner.reverse()]);
    const bevel = Math.min(0.003, thickness * 0.2);
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: width - bevel * 2,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 1,
    });
    geometry.translate(0, 0, -(width - bevel * 2) / 2);
    // Shape X runs along Z of the furniture
    geometry.rotateY(-Math.PI / 2);
    return this.add(material, geometry, [x, 0, 0]);
  }

  /** Soft, filled shape. `puff` is how far the middle bulges out. */
  cushion(material: THREE.Material, size: Vec, at: Vec, turn?: Vec, puff = 0.015, radius = 0.04): this {
    const half = size.map((s) => s / 2) as Vec;
    const r = Math.min(radius, ...half);
    const thin = size.indexOf(Math.min(...size));
    let geometry: THREE.BufferGeometry = new THREE.BoxGeometry(2, 2, 2, 14, 14, 14);
    geometry.deleteAttribute('uv');
    geometry.deleteAttribute('normal');
    geometry = mergeVertices(geometry);
    const position = geometry.getAttribute('position');
    const p = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      // More points near the edges, where the shape bends
      const spread = [p.x, p.y, p.z].map((v) => Math.sin((v * Math.PI) / 2));
      const raw = spread.map((v, k) => v * half[k]);
      const core = raw.map((v, k) => THREE.MathUtils.clamp(v, -(half[k] - r), half[k] - r));
      const out = new THREE.Vector3(raw[0] - core[0], raw[1] - core[1], raw[2] - core[2]);
      if (out.lengthSq() > 0) out.setLength(r);
      const result = [core[0] + out.x, core[1] + out.y, core[2] + out.z];
      const bulge = [0, 1, 2]
        .filter((k) => k !== thin)
        .reduce((product, k) => product * (1 - (raw[k] / half[k]) ** 2), 1);
      result[thin] += Math.sign(raw[thin]) * Math.min(1, Math.abs(raw[thin]) / half[thin]) * puff * Math.sqrt(Math.max(0, bulge));
      position.setXYZ(i, result[0], result[1], result[2]);
    }
    geometry.computeVertexNormals();
    return this.add(material, geometry, at, turn);
  }

  caster(material: THREE.Material, metal: THREE.Material, x: number, z: number, size = 0.028): this {
    for (const side of [-1, 1]) {
      this.rod(material, size, 0.014, [x + side * 0.013, size, z], [0, 0, Math.PI / 2]);
    }
    return this.box(metal, [0.016, size * 1.5, 0.028], [x, size * 1.75, z]);
  }

  build(): THREE.Group {
    const group = new THREE.Group();
    for (const [material, geometries] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geometries), material);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      for (const g of geometries) g.dispose();
    }
    return group;
  }
}

/** Lays the picture straight onto each face, with its grain along the longer side of the part. */
function projectUv(geometry: THREE.BufferGeometry) {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  const position = geometry.getAttribute('position');
  const uv = new Float32Array(position.count * 2);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  // Neighbouring parts should not show the very same grain
  const shift = (size.x * 7.3 + size.y * 3.1 + size.z * 5.7) % 1;
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1).sub(a);
    c.fromBufferAttribute(position, i + 2).sub(a);
    const normal = b.cross(c);
    const [nx, ny, nz] = normal.toArray().map(Math.abs);
    const axes: ['x' | 'y' | 'z', 'x' | 'y' | 'z'] =
      nx >= ny && nx >= nz ? ['z', 'y'] : ny >= nz ? ['x', 'z'] : ['x', 'y'];
    if (size[axes[0]] > size[axes[1]]) axes.reverse();
    for (let k = 0; k < 3; k++) {
      a.fromBufferAttribute(position, i + k);
      uv[(i + k) * 2] = a[axes[0]] + shift;
      uv[(i + k) * 2 + 1] = a[axes[1]] + shift;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
