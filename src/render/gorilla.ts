/**
 * A seated cartoon gorilla, built from primitives.
 *
 * Origin is the seat, facing +Z. The model is a small rig of nodes the kart
 * view animates — torso (lean and bounce), head (look into corners), and two
 * arms (steer, and swing the snake) — with all the primitives on each node
 * merged by material, so a whole gorilla is a handful of draw calls.
 *
 * Proportions lean cartoon: huge shoulders and forearms, small legs, a big
 * brow and a pale muzzle, with tufts of fur breaking up the round shapes and
 * bright wet eyes. Each roster entry varies the fur, size, bulk, a silverback
 * saddle and a head accessory.
 */

import * as THREE from 'three';
import type { Gorilla } from '../data/gorillas.js';
import { GEO, INK_SKIP, PartBuilder, toon } from './toon.js';

export interface GorillaRig {
  root: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  /** Shoulder pivots, left (+X) then right (-X). */
  arms: [THREE.Group, THREE.Group];
  elbows: [THREE.Group, THREE.Group];
  hands: [THREE.Group, THREE.Group];
  /** Resting arm pose, for the animator to blend back to. */
  rest: { shoulder: THREE.Euler; elbow: THREE.Euler }[];
}

const BLACK = 0x141214;
const WHITE = 0xfbfbf5;
const SILVER = 0xc4c4cc;

/** Fur never goes darker than this: black fur in shade is a hole in the picture. */
function lifted(hex: number): number {
  const c = new THREE.Color(hex);
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
  return c.setHSL(hsl.h, hsl.s, Math.max(0.12, hsl.l * 0.92)).getHex();
}

/** Tufts of fur standing off a rounded part: `n` little cones fanned over the arc facing `dir`. */
function tufts(
  b: PartBuilder, node: THREE.Object3D, mat: THREE.Material,
  at: [number, number, number], size: [number, number, number], dir: [number, number, number],
  n: number, spread: number, len: number, sweep: [number, number, number] = [0, -0.5, 0],
): void {
  const d = new THREE.Vector3(...dir).normalize();
  const side = new THREE.Vector3(0, 1, 0).cross(d);
  if (side.lengthSq() < 0.01) side.set(1, 0, 0);
  side.normalize();
  const other = d.clone().cross(side);
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n) * spread;
    const a = i * 2.39996;
    const out = d.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(other, Math.sin(a) * r).normalize();
    const p = new THREE.Vector3(at[0] + out.x * size[0], at[1] + out.y * size[1], at[2] + out.z * size[2]);
    const lie = out.clone().multiplyScalar(0.75).add(new THREE.Vector3(...sweep)).normalize();
    const L = len * (0.8 + ((i * 7) % 5) * 0.1);
    const g = TUFT.clone().applyMatrix4(
      new THREE.Matrix4().compose(p.addScaledVector(lie, L * 0.3), new THREE.Quaternion().setFromUnitVectors(up, lie), new THREE.Vector3(L * 0.42, L, L * 0.3)),
    );
    // Lit like the fur it stands in, not like a spike.
    const nor = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let k = 0; k < nor.count; k++) nor.setXYZ(k, out.x, out.y, out.z);
    b.add(node, g, mat);
  }
}
const TUFT = new THREE.ConeGeometry(1, 1, 5, 1, true);
{
  // Marked by whole-tile offsets the texture cannot see, so the ink pass knows
  // to skip them: outlined one by one, tufts turn a back into a page of ticks.
  const uv = TUFT.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + INK_SKIP);
}

export function buildGorilla(g: Gorilla): GorillaRig {
  const b = new PartBuilder();
  const furHex = lifted(g.fur);
  const fur = toon(furHex, { kind: 'fur' });
  const dark = toon(lifted(g.furDark), { kind: 'fur' });
  // Sunlit tips on the shoulders, crest and forearms.
  const tip = toon(new THREE.Color(furHex).lerp(new THREE.Color(0xb09a88), 0.22).getHex(), { kind: 'fur' });
  const silver = toon(SILVER, { kind: 'fur' });
  const skin = toon(new THREE.Color(g.skin).lerp(new THREE.Color(0xb08c78), 0.18).getHex(), { kind: 'skin' });
  const k = g.bulk;

  const root = new THREE.Group();
  root.name = g.id;

  // Seat, legs and feet (on the root: they do not lean).
  b.add(root, GEO.sphere, dark, { pos: [0, 0.18, 0], scale: [0.42 * k, 0.24, 0.36] });
  for (const s of [1, -1]) {
    b.add(root, GEO.capsule, dark, { pos: [s * 0.2, 0.17, 0.28], rot: [Math.PI / 2, 0, 0], scale: [0.13, 0.22, 0.13] });
    b.add(root, GEO.sphere, skin, { pos: [s * 0.22, 0.12, 0.52], scale: [0.12, 0.08, 0.16] });
    for (let t = 0; t < 4; t++) b.add(root, GEO.sphereLo, skin, { pos: [s * (0.14 + t * 0.05), 0.13, 0.665 - Math.abs(t - 1.2) * 0.015], scale: [0.03, 0.035, 0.04] });
  }

  const torso = new THREE.Group();
  torso.position.set(0, 0.28, 0);
  root.add(torso);
  b.add(torso, GEO.sphere, fur, { pos: [0, 0.34, 0], scale: [0.5 * k, 0.56, 0.42] });
  b.add(torso, GEO.sphere, skin, { pos: [0, 0.4, 0.22], scale: [0.34 * k, 0.34, 0.2] });
  // Pecs.
  for (const s of [1, -1]) b.add(torso, GEO.sphere, skin, { pos: [s * 0.15 * k, 0.52, 0.27], scale: [0.16 * k, 0.12, 0.1] });
  if (g.silverback) b.add(torso, GEO.sphere, silver, { pos: [0, 0.4, -0.17], scale: [0.44 * k, 0.4, 0.28] });
  // Shoulders: the defining gorilla silhouette.
  for (const s of [1, -1]) b.add(torso, GEO.sphere, fur, { pos: [s * 0.42 * k, 0.66, 0.0], scale: 0.23 * k });
  for (const s of [1, -1]) tufts(b, torso, tip, [s * 0.42 * k, 0.66, 0], [0.22 * k, 0.22 * k, 0.22 * k], [s * 0.5, 0.85, -0.35], 26, 1.7, 0.085, [s * 0.2, -0.7, -0.2]);
  tufts(b, torso, g.silverback ? silver : fur, [0, 0.38, -0.12], [0.45 * k, 0.45, 0.33], [0, 0.45, -1], 34, 1.4, 0.11, [0, -0.95, -0.1]);

  // Head.
  const head = new THREE.Group();
  head.position.set(0, 0.9, 0.1);
  torso.add(head);
  b.add(head, GEO.sphere, fur, { pos: [0, 0, 0], scale: [0.26, 0.28, 0.26] });
  b.add(head, GEO.sphere, fur, { pos: [0, 0.2, -0.05], scale: [0.15, 0.15, 0.2] }); // crest
  tufts(b, head, tip, [0, 0.19, -0.05], [0.14, 0.15, 0.19], [0, 1, -0.5], 9, 0.8, 0.1, [0, 0, -0.8]);
  for (const s of [1, -1]) tufts(b, head, fur, [0, -0.04, 0], [0.25, 0.25, 0.24], [s, -0.35, 0.25], 6, 0.6, 0.11);
  b.add(head, GEO.sphere, skin, { pos: [0, -0.01, 0.17], scale: [0.2, 0.2, 0.12] }); // face
  b.add(head, GEO.sphere, skin, { pos: [0, -0.1, 0.22], scale: [0.17, 0.12, 0.13] }); // muzzle
  b.add(head, GEO.capsule, dark, { pos: [0, 0.08, 0.23], rot: [0, 0, Math.PI / 2], scale: [0.06, 0.2, 0.06] }); // brow
  for (const s of [1, -1]) {
    b.add(head, GEO.sphereLo, toon(BLACK), { pos: [s * 0.045, -0.07, 0.34], scale: [0.028, 0.022, 0.02] }); // nostrils
    b.add(head, GEO.sphere, toon(WHITE, { kind: 'enamel' }), { pos: [s * 0.088, 0.018, 0.25], scale: [0.058, 0.064, 0.055] });
    b.add(head, GEO.sphere, toon(0x6a3d1c, { kind: 'enamel' }), { pos: [s * 0.084, 0.016, 0.286], scale: [0.034, 0.037, 0.024] }); // iris
    b.add(head, GEO.sphere, toon(BLACK, { kind: 'enamel' }), { pos: [s * 0.083, 0.016, 0.3], scale: [0.02, 0.023, 0.014] });
    b.add(head, GEO.sphereLo, toon(0xffffff, { emissive: 0x888888 }), { pos: [s * 0.083 + 0.011, 0.03, 0.311], scale: 0.007 }); // glint
    b.add(head, GEO.sphere, skin, { pos: [s * 0.088, 0.032, 0.245], rot: [0.15, 0, s * -0.18], scale: [0.066, 0.056, 0.057] }); // eyelid
    b.add(head, GEO.sphere, skin, { pos: [s * 0.25, 0.02, -0.01], scale: [0.04, 0.07, 0.06] }); // ears
  }
  b.add(head, GEO.box, toon(0x2a1a18), { pos: [0, -0.16, 0.31], scale: [0.14, 0.025, 0.03] }); // grin
  accessory(b, head, g);

  // Arms: shoulder pivot -> upper arm -> elbow -> forearm -> fist.
  const arms: GorillaRig['arms'] = [new THREE.Group(), new THREE.Group()];
  const elbows: GorillaRig['elbows'] = [new THREE.Group(), new THREE.Group()];
  const hands: GorillaRig['hands'] = [new THREE.Group(), new THREE.Group()];
  const rest: GorillaRig['rest'] = [];
  [1, -1].forEach((s, i) => {
    const arm = arms[i]!;
    arm.position.set(s * 0.46 * k, 0.66, 0.02);
    torso.add(arm);
    b.add(arm, GEO.capsule, fur, { pos: [0, -0.22, 0], scale: [0.14 * k, 0.24, 0.14 * k] });
    const elbow = elbows[i]!;
    elbow.position.set(0, -0.44, 0);
    arm.add(elbow);
    // Forearms bigger than upper arms — cartoon gorilla rule.
    b.add(elbow, GEO.capsule, fur, { pos: [0, -0.2, 0], scale: [0.16 * k, 0.2, 0.16 * k] });
    const hand = hands[i]!;
    hand.position.set(0, -0.42, 0);
    elbow.add(hand);
    b.add(hand, GEO.sphere, skin, { pos: [0, 0, 0], scale: [0.13 * k, 0.11, 0.14] });
    // Knuckles curled round the wheel, and a thumb.
    for (let f = 0; f < 4; f++) b.add(hand, GEO.sphereLo, skin, { pos: [(f - 1.5) * 0.058 * k, -0.075, 0.07], scale: [0.034 * k, 0.05, 0.055] });
    b.add(hand, GEO.sphereLo, skin, { pos: [-s * 0.12 * k, -0.02, 0.05], scale: [0.04, 0.04, 0.065] });
    tufts(b, elbow, tip, [0, -0.2, 0], [0.16 * k, 0.26, 0.16 * k], [s * 0.9, 0.1, -0.5], 9, 0.9, 0.12, [0, -1.1, 0]);
    // Reach forward and in to the wheel.
    arm.rotation.set(-1.05, 0, -s * 0.2);
    elbow.rotation.set(-0.5, 0, s * 0.05);
    rest.push({ shoulder: arm.rotation.clone(), elbow: elbow.rotation.clone() });
  });

  b.build();
  root.scale.setScalar(g.size);
  return { root, torso, head, arms, elbows, hands, rest };
}

function accessory(b: PartBuilder, head: THREE.Group, g: Gorilla): void {
  const metalHat = g.accessory === 'crown';
  const accent = toon(g.accent, { kind: metalHat ? 'metal' : 'paint' });
  switch (g.accessory) {
    case 'crown':
      b.add(head, GEO.cylinder, accent, { pos: [0, 0.27, -0.02], scale: [0.16, 0.08, 0.16] });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        b.add(head, GEO.cone, accent, { pos: [Math.sin(a) * 0.13, 0.36, -0.02 + Math.cos(a) * 0.13], scale: [0.04, 0.12, 0.04] });
      }
      b.add(head, GEO.sphere, toon(0xe0263a, { kind: 'enamel', emissive: 0x3a0408 }), { pos: [0, 0.28, 0.15], scale: 0.035 });
      break;
    case 'bandana':
      b.add(head, GEO.torus, accent, { pos: [0, 0.1, 0], rot: [Math.PI / 2 - 0.15, 0, 0], scale: [0.25, 0.25, 0.3] });
      b.add(head, GEO.sphere, accent, { pos: [0, 0.12, -0.27], scale: [0.06, 0.05, 0.05] });
      b.add(head, GEO.box, accent, { pos: [0.04, 0.05, -0.32], rot: [0.4, 0, 0.3], scale: [0.05, 0.14, 0.02] });
      break;
    case 'goggles':
      b.add(head, GEO.torus, toon(0x3a2a20), { pos: [0, 0.13, 0], rot: [Math.PI / 2 - 0.2, 0, 0], scale: [0.26, 0.26, 0.2] });
      for (const s of [1, -1]) {
        b.add(head, GEO.cylinder, toon(0xb98a4a, { kind: 'metal' }), { pos: [s * 0.09, 0.17, 0.22], rot: [Math.PI / 2 - 0.3, 0, 0], scale: [0.075, 0.05, 0.075] });
        b.add(head, GEO.cylinder, accent, { pos: [s * 0.09, 0.18, 0.25], rot: [Math.PI / 2 - 0.3, 0, 0], scale: [0.06, 0.02, 0.06] });
      }
      break;
    case 'hardhat':
      b.add(head, GEO.sphere, accent, { pos: [0, 0.16, -0.01], scale: [0.27, 0.2, 0.27] });
      b.add(head, GEO.cylinder, accent, { pos: [0, 0.17, 0.02], scale: [0.32, 0.02, 0.32] });
      b.add(head, GEO.box, toon(0xe0b010, { kind: 'paint' }), { pos: [0, 0.3, 0], scale: [0.04, 0.06, 0.4] });
      break;
    case 'flower':
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        b.add(head, GEO.sphere, accent, { pos: [0.2 + Math.cos(a) * 0.06, 0.2 + Math.sin(a) * 0.06, 0.06], scale: [0.045, 0.045, 0.02] });
      }
      b.add(head, GEO.sphere, toon(0xffd43a), { pos: [0.2, 0.2, 0.08], scale: 0.035 });
      break;
    case 'shades':
      for (const s of [1, -1]) b.add(head, GEO.box, toon(0x16161c, { kind: 'enamel' }), { pos: [s * 0.09, 0.03, 0.3], scale: [0.13, 0.08, 0.03] });
      b.add(head, GEO.box, toon(0x16161c, { kind: 'enamel' }), { pos: [0, 0.05, 0.3], scale: [0.08, 0.02, 0.02] });
      b.add(head, GEO.box, toon(0xffffff, { emissive: 0x444444 }), { pos: [0.12, 0.05, 0.316], scale: [0.03, 0.015, 0.005] });
      break;
    case 'headphones':
      b.add(head, GEO.torus, toon(0x2c2934, { kind: 'paint' }), { pos: [0, 0.03, -0.01], rot: [0, Math.PI / 2, 0], scale: [0.29, 0.29, 0.25] });
      for (const s of [1, -1]) b.add(head, GEO.cylinder, accent, { pos: [s * 0.28, 0.02, 0], rot: [0, 0, Math.PI / 2], scale: [0.09, 0.07, 0.09] });
      break;
    case 'none':
      // A scar over one eye — Gus has been through things.
      b.add(head, GEO.box, toon(0x8c5a50), { pos: [-0.09, 0.05, 0.27], rot: [0, 0, 0.5], scale: [0.02, 0.13, 0.01] });
      break;
  }
}
