import * as THREE from 'three';
import type { Materials } from './bahan.ts';
import { Kit } from './perakit.ts';

/*
 * The 14 products, drawn after their photos. Units are metres, the floor is y = 0, the front
 * faces +Z.
 */

const SIDES = [-1, 1];
const QUARTER = Math.PI / 2;

/** Row of books with uneven heights. */
function books(kit: Kit, m: Materials, x: number, y: number, z: number, count: number) {
  const covers = [m.bookRed, m.bookSand, m.bookBlue, m.bookGreen, m.paper];
  let left = x;
  for (let i = 0; i < count; i++) {
    const thick = 0.022 + ((i * 7) % 5) * 0.004;
    const height = 0.2 + ((i * 5) % 4) * 0.018;
    kit.box(covers[(i * 3) % covers.length], [thick, height, 0.15], [left + thick / 2, y + height / 2, z], undefined, 0.002);
    left += thick + 0.002;
  }
}

function bookshelf(m: Materials) {
  const kit = new Kit();
  const [w, h, d] = [0.82, 1.18, 0.3];
  const board = 0.02;
  for (const s of SIDES) kit.box(m.body, [board, h - 0.03, d], [s * (w / 2 - board / 2), h / 2 + 0.015, 0]);
  kit.box(m.body, [w - board * 2, h - 0.05, 0.008], [0, h / 2 + 0.02, -d / 2 + 0.006]);
  for (const y of [0.09, 0.52, 0.84, h - board / 2]) {
    kit.box(m.body, [w - board * 2, board, d - 0.012], [0, y, 0]);
  }
  kit.box(m.body, [w - board * 2, 0.06, 0.016], [0, 0.05, d / 2 - 0.03]);
  // Closed front at the bottom, as on the photo
  kit.box(m.body, [w - 0.006, 0.42, 0.018], [0, 0.315, d / 2 + 0.011]);
  for (const s of SIDES) {
    kit.rod(m.birch, 0.026, 0.02, [s * 0.33, 0.026, d / 2 - 0.02], [0, 0, QUARTER]);
    kit.rod(m.birch, 0.026, 0.02, [s * 0.33, 0.026, -d / 2 + 0.05], [0, 0, QUARTER]);
  }
  books(kit, m, -0.36, 0.53, 0.02, 11);
  books(kit, m, 0.1, 0.85, 0.02, 8);
  kit.add(
    m.whiteMetal,
    new THREE.LatheGeometry(
      [[0.001, 0], [0.045, 0], [0.06, 0.05], [0.04, 0.12], [0.024, 0.16], [0.03, 0.18]].map(([x, y]) => new THREE.Vector2(x, y)),
      28
    ),
    [-0.22, 0.85, 0.02]
  );
  return kit.build();
}

function coffeeTable(m: Materials) {
  const kit = new Kit();
  const [w, h, d] = [0.9, 0.45, 0.55];
  kit.box(m.body, [w, 0.05, d], [0, h - 0.025, 0]);
  for (const x of SIDES) {
    for (const z of SIDES) kit.box(m.body, [0.05, h - 0.05, 0.05], [x * (w / 2 - 0.025), (h - 0.05) / 2, z * (d / 2 - 0.025)]);
  }
  kit.box(m.body, [w - 0.1, 0.016, d - 0.03], [0, 0.2, 0]);
  kit.box(m.paper, [0.21, 0.012, 0.29], [-0.18, 0.214, 0.02], [0, 0.2, 0]);
  kit.box(m.bookBlue, [0.2, 0.014, 0.27], [-0.17, 0.227, 0.02], [0, 0.05, 0]);
  return kit.build();
}

function bed(m: Materials) {
  const kit = new Kit();
  const [w, d] = [1.68, 2.1];
  const back = -d / 2;
  kit.box(m.body, [w, 1, 0.06], [0, 0.5, back + 0.03]);
  for (const s of SIDES) kit.box(m.body, [0.03, 0.2, d - 0.08], [s * (w / 2 - 0.015), 0.28, 0.02]);
  kit.box(m.body, [w, 0.38, 0.035], [0, 0.19, d / 2 - 0.018]);
  kit.box(m.birch, [w - 0.08, 0.03, d - 0.14], [0, 0.25, 0]);
  kit.cushion(m.linen, [1.58, 0.22, 1.94], [0, 0.37, 0.02], undefined, 0.008, 0.05);
  // Duvet, folded open at the top
  kit.cushion(m.linen, [1.66, 0.09, 1.3], [0, 0.49, 0.33], undefined, 0.03, 0.045);
  kit.cushion(m.blueFabric, [1.665, 0.05, 0.5], [0, 0.53, 0.72], undefined, 0.02, 0.025);
  for (const s of SIDES) kit.cushion(m.linen, [0.66, 0.15, 0.42], [s * 0.38, 0.56, -0.68], [0.22, s * 0.04, 0], 0.05, 0.05);
  return kit.build();
}

function loungeChair(m: Materials) {
  const kit = new Kit();
  // Bent birch frame: one strip makes foot, front leg and armrest
  for (const s of SIDES) {
    kit.strip(m.birch, [[-0.36, 0.015], [-0.1, 0.012], [0.2, 0.014], [0.3, 0.05], [0.31, 0.16], [0.24, 0.42], [0.16, 0.535], [0.05, 0.56], [-0.12, 0.555], [-0.26, 0.545]], 0.055, 0.026, s * 0.31);
    kit.strip(m.birch, [[0.27, 0.34], [0, 0.29], [-0.16, 0.33], [-0.27, 0.55], [-0.4, 0.92]], 0.035, 0.024, s * 0.255);
  }
  kit.box(m.birch, [0.62, 0.02, 0.055], [0, 0.014, -0.32]);
  kit.box(m.birch, [0.6, 0.05, 0.02], [0, 0.3, 0.2]);
  kit.box(m.birch, [0.6, 0.05, 0.02], [0, 0.52, -0.3], [-0.35, 0, 0]);
  kit.cushion(m.yellowFabric, [0.55, 0.09, 0.56], [0, 0.385, 0.02], [-0.13, 0, 0], 0.02, 0.04);
  kit.cushion(m.yellowFabric, [0.55, 0.62, 0.09], [0, 0.71, -0.3], [-0.34, 0, 0], 0.02, 0.04);
  kit.cushion(m.yellowFabric, [0.55, 0.17, 0.11], [0, 1.0, -0.36], [-0.34, 0, 0], 0.025, 0.05);
  // Footstool in front
  for (const s of SIDES) {
    kit.strip(m.birch, [[0.42, 0.01], [0.45, 0.2], [0.48, 0.32], [0.55, 0.365], [0.68, 0.37], [0.8, 0.36], [0.87, 0.31], [0.9, 0.2], [0.93, 0.01]], 0.05, 0.024, s * 0.25);
  }
  for (const z of [0.5, 0.85]) kit.box(m.birch, [0.5, 0.045, 0.02], [0, 0.32, z]);
  kit.cushion(m.yellowFabric, [0.5, 0.075, 0.43], [0, 0.4, 0.675], undefined, 0.018, 0.035);
  return kit.build();
}

function workDesk(m: Materials) {
  const kit = new Kit();
  const [w, h, d] = [1.05, 0.75, 0.52];
  kit.box(m.body, [w, 0.028, d], [0, h - 0.014, 0]);
  kit.rod(m.white, 0.032, 0.006, [0, h + 0.002, -d / 2 + 0.07]);
  kit.rod(m.gap, 0.022, 0.007, [0, h + 0.003, -d / 2 + 0.07]);
  // Cabinet on the left with a small drawer above the door
  const cx = -w / 2 + 0.16;
  kit.box(m.body, [0.32, h - 0.028, d - 0.03], [cx, (h - 0.028) / 2, -0.012]);
  kit.box(m.gap, [0.31, 0.02, 0.012], [cx, 0.592, d / 2 - 0.024]);
  kit.box(m.body, [0.308, 0.105, 0.018], [cx, 0.662, d / 2 - 0.012]);
  kit.box(m.body, [0.308, 0.555, 0.018], [cx, 0.3, d / 2 - 0.012]);
  // Wide drawer over the knees
  kit.box(m.body, [0.69, 0.115, d - 0.05], [0.17, h - 0.09, -0.02]);
  kit.box(m.gap, [0.66, 0.012, 0.012], [0.16, h - 0.034, d / 2 - 0.04]);
  kit.box(m.body, [0.655, 0.098, 0.018], [0.16, h - 0.092, d / 2 - 0.036]);
  // Loop-shaped leg
  const lx = w / 2 - 0.02;
  for (const s of SIDES) kit.box(m.whiteMetal, [0.03, h - 0.03, 0.03], [lx, (h - 0.03) / 2, s * (d / 2 - 0.02)]);
  kit.box(m.whiteMetal, [0.03, 0.03, d - 0.04], [lx, 0.015, 0]);
  return kit.build();
}

/** Drawer front with a finger cut-out in the top edge. */
function cutoutFront(width: number, height: number): THREE.BufferGeometry {
  const [x, y] = [width / 2, height / 2];
  const shape = new THREE.Shape();
  shape.moveTo(-x, -y);
  shape.lineTo(x, -y);
  shape.lineTo(x, y);
  shape.lineTo(0.085, y);
  shape.quadraticCurveTo(0.07, y - 0.024, 0.05, y - 0.024);
  shape.lineTo(-0.05, y - 0.024);
  shape.quadraticCurveTo(-0.07, y - 0.024, -0.085, y);
  shape.lineTo(-x, y);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: 0.014, bevelThickness: 0.002, bevelSize: 0.0015, bevelSegments: 1 });
}

function drawerChest(m: Materials) {
  const kit = new Kit();
  const [w, h, d] = [0.67, 0.66, 0.48];
  const bottom = 0.075;
  for (const s of SIDES) kit.box(m.body, [0.018, h - bottom, d], [s * (w / 2 - 0.009), (h + bottom) / 2, 0]);
  kit.box(m.body, [w, 0.018, d], [0, h - 0.009, 0]);
  kit.box(m.body, [w - 0.036, 0.018, d - 0.01], [0, bottom + 0.009, 0]);
  kit.box(m.gap, [w - 0.036, h - bottom - 0.04, d - 0.04], [0, (h + bottom) / 2, -0.01]);
  const heights = [0.075, 0.075, 0.075, 0.095, 0.105, 0.105];
  let top = h - 0.022;
  for (const height of heights) {
    kit.add(m.body, cutoutFront(w - 0.042, height - 0.004), [0, top - height / 2, d / 2 - 0.02]);
    top -= height;
  }
  for (const x of SIDES) for (const z of SIDES) kit.caster(m.rubber, m.blackSteel, x * (w / 2 - 0.06), z * (d / 2 - 0.05), 0.027);
  return kit.build();
}

function taskLamp(m: Materials) {
  const kit = new Kit();
  kit.add(
    m.whiteMetal,
    new THREE.LatheGeometry([[0.001, 0], [0.09, 0], [0.092, 0.012], [0.08, 0.024], [0.02, 0.032], [0.001, 0.033]].map(([x, y]) => new THREE.Vector2(x, y)), 40)
  );
  kit.rod(m.brass, 0.011, 0.025, [0, 0.045, 0]);
  kit.rod(m.whiteMetal, 0.007, 0.36, [0, 0.23, 0]);
  kit.rod(m.brass, 0.011, 0.035, [0, 0.4, 0]);
  kit.rod(m.brass, 0.017, 0.03, [0, 0.425, 0], [0, 0, QUARTER]);
  // Arm balances over the post; the front end carries the shade
  kit.link(m.whiteMetal, 0.007, [0, 0.36, -0.13], [0, 0.545, 0.24]);
  kit.rod(m.brass, 0.012, 0.03, [0, 0.545, 0.245], [0, 0, QUARTER]);
  kit.rod(m.brass, 0.018, 0.05, [0, 0.535, 0.262], [-0.35, 0, 0]);
  kit.add(
    m.whiteMetal,
    new THREE.LatheGeometry([[0.018, 0], [0.026, -0.012], [0.032, -0.04], [0.06, -0.07], [0.082, -0.105], [0.086, -0.13]].map(([x, y]) => new THREE.Vector2(x, y)), 40),
    [0, 0.515, 0.268],
    [-0.35, 0, 0]
  );
  kit.add(m.bulb, new THREE.SphereGeometry(0.026, 20, 14), [0, 0.43, 0.298]);
  kit.tube(m.rubber, 0.0025, [[0, 0.56, 0.24], [0, 0.6, 0.17], [0, 0.56, 0.1], [0, 0.47, 0.06]], 20);
  kit.tube(m.rubber, 0.0025, [[0, 0.36, -0.13], [0, 0.29, -0.18], [0, 0.26, -0.1], [0, 0.34, -0.012]], 20);
  const lamp = kit.build();
  const light = new THREE.SpotLight('#FFDCA8', 3.5, 3.5, 0.95, 0.7, 1.6);
  light.position.set(0, 0.44, 0.29);
  light.target.position.set(0, 0, 0.42);
  lamp.add(light, light.target);
  return lamp;
}

function fitDesk(m: Materials) {
  const kit = new Kit();
  kit.box(m.body, [1.2, 0.03, 0.6], [0, 0.735, 0]);
  for (const s of SIDES) {
    kit.box(m.greySteel, [0.045, 0.69, 0.07], [s * 0.52, 0.375, -0.05]);
    kit.box(m.greySteel, [0.06, 0.03, 0.56], [s * 0.52, 0.015, 0]);
    kit.box(m.greySteel, [0.05, 0.03, 0.5], [s * 0.52, 0.705, 0]);
  }
  kit.box(m.greySteel, [1, 0.06, 0.025], [0, 0.6, -0.08]);
  // Pedal machine: silver rails, white wheel housing, cranks with strapped pedals
  for (const z of [-0.24, 0.2]) {
    kit.box(m.silver, [0.38, 0.035, 0.05], [0, 0.03, z]);
    for (const s of SIDES) kit.box(m.rubber, [0.05, 0.055, 0.06], [s * 0.195, 0.028, z], undefined, 0.012);
  }
  kit.box(m.silver, [0.05, 0.035, 0.46], [0, 0.05, -0.02]);
  const housing = new THREE.Shape();
  housing.moveTo(-0.23, 0.045);
  housing.lineTo(0.19, 0.045);
  housing.quadraticCurveTo(0.2, 0.12, 0.13, 0.18);
  housing.quadraticCurveTo(0, 0.29, -0.13, 0.2);
  housing.quadraticCurveTo(-0.22, 0.13, -0.23, 0.045);
  const side = new THREE.ExtrudeGeometry(housing, { depth: 0.07, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 20 });
  side.translate(0, 0, -0.035);
  side.rotateY(-QUARTER);
  kit.add(m.white, side);
  kit.strip(m.rubber, [[-0.2, 0.15], [-0.12, 0.235], [0, 0.262], [0.09, 0.235], [0.155, 0.17]], 0.075, 0.012, 0);
  kit.rod(m.blackSteel, 0.018, 0.17, [0, 0.16, 0], [0, 0, QUARTER]);
  for (const s of SIDES) {
    const pedal: [number, number, number] = [s * 0.155, 0.16 + s * 0.055, s * 0.075];
    kit.link(m.blackSteel, 0.01, [s * 0.085, 0.16, 0], [s * 0.095, pedal[1], pedal[2]]);
    kit.box(m.rubber, [0.09, 0.022, 0.13], pedal, undefined, 0.008);
    kit.strip(m.rubber, [[pedal[2] - 0.05, pedal[1]], [pedal[2] - 0.035, pedal[1] + 0.055], [pedal[2] + 0.035, pedal[1] + 0.055], [pedal[2] + 0.05, pedal[1]]], 0.028, 0.004, pedal[0]);
  }
  kit.link(m.rubber, 0.006, [0, 0.22, -0.13], [0, 0.32, -0.17]);
  kit.box(m.rubber, [0.07, 0.085, 0.025], [0, 0.345, -0.17], [-0.5, 0, 0], 0.01);
  return kit.build();
}

function massageChair(m: Materials) {
  const kit = new Kit();
  const lean = -0.16;
  kit.cushion(m.leather, [0.56, 0.15, 0.54], [0, 0.47, 0.03], undefined, 0.025, 0.06);
  kit.box(m.rubber, [0.5, 0.05, 0.46], [0, 0.385, 0.01], undefined, 0.02);
  // Padded back in sections, like the seams on the photo
  kit.box(m.rubber, [0.52, 0.72, 0.05], [0, 0.88, -0.31], [lean, 0, 0], 0.024);
  kit.cushion(m.leather, [0.52, 0.2, 0.13], [0, 0.63, -0.2], [lean, 0, 0], 0.03, 0.055);
  kit.cushion(m.leather, [0.3, 0.27, 0.13], [0, 0.85, -0.235], [lean, 0, 0], 0.035, 0.055);
  kit.cushion(m.leather, [0.52, 0.17, 0.13], [0, 1.06, -0.27], [lean, 0, 0], 0.03, 0.055);
  for (const s of SIDES) {
    kit.cushion(m.leather, [0.14, 0.34, 0.16], [s * 0.225, 0.86, -0.215], [lean, 0, 0], 0.02, 0.06);
    // Massage rollers show through the middle section
    for (const y of [0.79, 0.91]) kit.add(m.leather, new THREE.SphereGeometry(0.042, 20, 14), [s * 0.07, y, -0.155 - (y - 0.79) * 0.16]);
  }
  kit.cushion(m.leather, [0.36, 0.17, 0.13], [0, 1.24, -0.29], [lean, 0, 0], 0.035, 0.06);
  for (const s of SIDES) {
    kit.strip(m.silver, [[0.17, 0.42], [0.24, 0.55], [0.2, 0.655], [0.05, 0.675], [-0.14, 0.66], [-0.23, 0.56]], 0.05, 0.016, s * 0.33);
    kit.cushion(m.leather, [0.095, 0.06, 0.36], [s * 0.33, 0.7, 0.02], undefined, 0.012, 0.028);
    kit.box(m.blackSteel, [0.09, 0.03, 0.1], [s * 0.29, 0.4, 0.08]);
  }
  // Remote control on its arm
  kit.link(m.silver, 0.007, [0.35, 0.66, -0.1], [0.37, 0.86, -0.04]);
  kit.box(m.rubber, [0.09, 0.12, 0.02], [0.37, 0.89, -0.02], [-0.5, -0.25, 0], 0.009);
  kit.box(m.silver, [0.06, 0.04, 0.004], [0.368, 0.912, -0.016], [-0.5, -0.25, 0], 0.001);
  kit.rod(m.blackSteel, 0.028, 0.2, [0, 0.27, 0]);
  kit.rod(m.silver, 0.018, 0.12, [0, 0.16, 0]);
  kit.rod(m.silver, 0.045, 0.05, [0, 0.105, 0], undefined, 0.035);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const [x, z] = [Math.sin(a), Math.cos(a)];
    kit.box(m.silver, [0.045, 0.028, 0.29], [x * 0.155, 0.083, z * 0.155], [0.1, a, 0], 0.012);
    kit.caster(m.rubber, m.blackSteel, x * 0.29, z * 0.29, 0.03);
  }
  return kit.build();
}

function monitorArm(m: Materials) {
  const kit = new Kit();
  kit.box(m.silver, [0.12, 0.014, 0.12], [0, 0.007, -0.07], undefined, 0.006);
  kit.rod(m.silver, 0.028, 0.05, [0, 0.035, -0.07], undefined, 0.022);
  // Two polished arm sections, bent like the photo
  kit.strip(m.silver, [[-0.07, 0.05], [-0.12, 0.09], [-0.17, 0.16], [-0.185, 0.2]], 0.042, 0.026, 0);
  kit.rod(m.greySteel, 0.024, 0.05, [0, 0.205, -0.185], [0, 0, QUARTER]);
  kit.strip(m.silver, [[-0.185, 0.21], [-0.165, 0.28], [-0.12, 0.34], [-0.07, 0.365]], 0.038, 0.024, 0);
  kit.box(m.silver, [0.1, 0.1, 0.012], [0, 0.37, -0.045]);
  kit.box(m.rubber, [0.36, 0.2, 0.03], [0, 0.37, -0.025], undefined, 0.012);
  kit.box(m.rubber, [0.62, 0.365, 0.022], [0, 0.37, 0.0], undefined, 0.008);
  const picture = new THREE.PlaneGeometry(0.596, 0.336);
  picture.userData.keepUv = true;
  kit.add(m.screen, picture, [0, 0.374, 0.0115]);
  kit.tube(m.rubber, 0.004, [[0.03, 0.33, -0.04], [0.045, 0.18, -0.12], [0.04, 0.05, -0.15], [0.05, 0.006, -0.17]], 20);
  return kit.build();
}

function footrest(m: Materials) {
  const kit = new Kit();
  const [w, d] = [0.46, 0.36];
  const board = 0.014;
  const [front, back] = [0.09, 0.19];
  const slope = Math.atan2(back - front, d);
  kit.box(m.plywood, [w, board, d], [0, board / 2, 0], undefined, 0.002);
  kit.box(m.plywood, [w, board, Math.hypot(d, back - front) + 0.01], [0, (front + back) / 2 - board / 2, 0], [slope, 0, 0], 0.002);
  kit.box(m.plywood, [w, front - board * 1.5, board], [0, front / 2, d / 2 - board / 2], undefined, 0.002);
  kit.box(m.plywood, [w, back - board * 1.5, board], [0, back / 2, -d / 2 + board / 2], undefined, 0.002);
  // Closed on one side, open with a small shelf on the other
  const profile = new THREE.Shape([
    new THREE.Vector2(-d / 2 + board, board),
    new THREE.Vector2(d / 2 - board, board),
    new THREE.Vector2(d / 2 - board, front - board),
    new THREE.Vector2(-d / 2 + board, back - board * 1.3),
  ]);
  for (const x of [-w / 2 + board, 0.02]) {
    const panel = new THREE.ExtrudeGeometry(profile, { depth: board, bevelEnabled: false });
    panel.rotateY(-QUARTER);
    kit.add(m.plywood, panel, [x, 0, 0]);
  }
  kit.box(m.plywood, [0.09, board, 0.12], [w / 2 - 0.05, 0.085, -d / 2 + 0.075], undefined, 0.002);
  return kit.build();
}

function pedestal(m: Materials) {
  const kit = new Kit();
  const [w, h, d] = [0.4, 0.6, 0.5];
  const bottom = 0.08;
  kit.box(m.blackSteel, [w, h - bottom, d - 0.02], [0, (h + bottom) / 2, -0.01], undefined, 0.006);
  const heights = [0.15, 0.15, 0.2];
  let top = h - 0.008;
  for (const height of heights) {
    const y = top - height / 2;
    kit.box(m.gap, [w - 0.012, 0.012, 0.016], [0, top - 0.004, d / 2 - 0.014]);
    kit.box(m.blackSteel, [w - 0.008, height - 0.03, 0.02], [0, y - 0.01, d / 2 - 0.01], undefined, 0.004);
    // Folded steel lip that serves as handle
    kit.box(m.blackSteel, [w - 0.008, 0.01, 0.03], [0, top - 0.022, d / 2 - 0.002], [0.35, 0, 0], 0.003);
    top -= height + 0.004;
  }
  for (const x of SIDES) for (const z of SIDES) kit.caster(m.rubber, m.blackSteel, x * (w / 2 - 0.05), z * (d / 2 - 0.06), 0.032);
  return kit.build();
}

function deskPartition(m: Materials) {
  const kit = new Kit();
  const [w, h] = [1.04, 0.46];
  for (const s of SIDES) {
    kit.cushion(m.blueFabric, [w / 2 - 0.02, h - 0.07, 0.034], [s * (w / 4 - 0.002), h / 2 + 0.02, 0], undefined, 0.004, 0.01);
    kit.box(m.blackSteel, [0.016, h - 0.02, 0.042], [s * (w / 2 - 0.008), h / 2 + 0.015, 0]);
    kit.box(m.blackSteel, [0.05, 0.02, 0.18], [s * (w / 2 - 0.14), 0.01, 0]);
  }
  kit.box(m.blackSteel, [0.012, h - 0.06, 0.038], [0, h / 2 + 0.015, 0]);
  kit.box(m.blackSteel, [w, 0.026, 0.046], [0, h + 0.012, 0], undefined, 0.008);
  kit.box(m.blackSteel, [w, 0.03, 0.046], [0, 0.035, 0]);
  kit.box(m.paper, [0.09, 0.075, 0.002], [0.32, 0.33, 0.021], [0, 0, 0.12], 0.0005);
  return kit.build();
}

function archiveShelf(m: Materials) {
  const kit = new Kit();
  const [w, h, d] = [0.94, 1.36, 0.34];
  const board = 0.026;
  for (const x of [-w / 2 + board / 2, 0, w / 2 - board / 2]) kit.box(m.archiveFrame, [board, h, d], [x, h / 2, 0]);
  kit.box(m.archiveFrame, [w - 0.02, h - 0.02, 0.01], [0, h / 2, -d / 2 + 0.006]);
  const rows = [0.06, 0.49, 0.92];
  for (const y of [...rows, h - board / 2 - 0.0]) kit.box(m.archiveFrame, [w, board, d + 0.012], [0, y, 0.004]);
  for (const y of rows) {
    for (let i = 0; i < 8; i++) {
      const x = (i < 4 ? -w / 2 + board : board / 2) + 0.0545 + (i % 4) * 0.106;
      const box = 0.102;
      // Boxes are not pushed in equally far
      const z = d / 2 - 0.13 - ((i * 5 + y * 10) % 3) * 0.004;
      kit.box(m.archive, [box, 0.37, 0.25], [x, y + 0.2, z], undefined, 0.003);
      const face = z + 0.125;
      kit.box(m.paper, [0.062, 0.036, 0.002], [x, y + 0.335, face], undefined, 0.0005);
      kit.tube(m.brass, 0.005, [[x, y + 0.27, face], [x, y + 0.255, face + 0.024], [x, y + 0.19, face + 0.03], [x, y + 0.125, face + 0.024], [x, y + 0.11, face]], 14);
      for (const end of [0.27, 0.11]) kit.rod(m.brass, 0.01, 0.004, [x, y + end, face + 0.001], [QUARTER, 0, 0]);
    }
  }
  books(kit, m, -0.4, h, 0.02, 9);
  return kit.build();
}

export const PRODUCT_MODELS: Record<string, (m: Materials) => THREE.Group> = {
  'RRL-RKB-01': bookshelf,
  'RRL-MJT-02': coffeeTable,
  'RRL-TDR-03': bed,
  'RRL-KRS-04': loungeChair,
  'RRL-MJK-05': workDesk,
  'RRL-LCI-06': drawerChest,
  'RRL-LMP-07': taskLamp,
  'RRL-FDK-08': fitDesk,
  'RRL-EGZ-09': massageChair,
  'RRL-MST-10': monitorArm,
  'RRL-FTR-11': footrest,
  'RRL-MPD-12': pedestal,
  'RRL-PTS-13': deskPartition,
  'RRL-RAD-14': archiveShelf,
};
