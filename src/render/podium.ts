/**
 * The stages a kart is shown off on: the winners' podium and the menu's
 * turntable.
 *
 * Both look knocked together from what lies around the track, like the karts:
 * first place is a big crate, second a pile of lashed logs, third a heap of
 * old tyres, with a painted board on each and a banner strung up behind.
 */

import * as THREE from 'three';
import { Rng } from '../sim/rng.js';
import { quality } from './quality.js';
import { GEO, PartBuilder, lit, toon } from './toon.js';

/** Where karts stand, best first, in the stage's frame (+Z faces the camera). Second is on the camera's left. */
export const STEPS = [
  { x: 0, h: 1.75, paint: 0xf6c12e },
  { x: -3.9, h: 1.2, paint: 0xcfd6de },
  { x: 3.9, h: 0.85, paint: 0xd08a4a },
] as const;
const WIDE = 3.4;

const wood = (c: number) => toon(c, { kind: 'wood' });
const OAK = wood(0xa8713e);
const PALE = wood(0xcf9a5c);
const DARK = wood(0x4c3018);
const ROPE = wood(0xdcc690);
const RUBBER = toon(0x2b2826, { kind: 'rubber' });

/** Planks laid side by side along X, their tops at `y`. */
function planks(b: PartBuilder, n: THREE.Object3D, x: number, y: number, w: number, d: number, rng: Rng): void {
  const count = 6;
  const each = d / count;
  for (let i = 0; i < count; i++) {
    b.add(n, GEO.box, i % 3 === 1 ? OAK : PALE, {
      pos: [x + rng.range(-0.06, 0.06), y - 0.07, -d / 2 + (i + 0.5) * each],
      rot: [0, rng.range(-0.012, 0.012), 0],
      scale: [w + rng.range(0, 0.2), 0.14, each - 0.05],
    });
  }
}

/** A slatted crate from the ground to `h`. */
function crate(b: PartBuilder, n: THREE.Object3D, x: number, z: number, w: number, h: number, d: number): void {
  b.add(n, GEO.box, DARK, { pos: [x, h / 2, z], scale: [w - 0.24, h - 0.1, d - 0.24] });
  const rows = Math.max(2, Math.round(h / 0.42));
  for (let i = 0; i < rows; i++) {
    const y = ((i + 0.5) * h) / rows;
    const s = h / rows - 0.06;
    const mat = i % 2 ? OAK : PALE;
    for (const f of [-1, 1]) {
      b.add(n, GEO.box, mat, { pos: [x, y, z + (f * (d - 0.12)) / 2], scale: [w - 0.2, s, 0.1] });
      b.add(n, GEO.box, mat, { pos: [x + (f * (w - 0.12)) / 2, y, z], scale: [0.1, s, d - 0.2] });
    }
  }
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) b.add(n, GEO.box, OAK, { pos: [x + (sx * (w - 0.1)) / 2, h / 2, z + (sz * (d - 0.1)) / 2], scale: [0.24, h, 0.24] });
}

function tyre(b: PartBuilder, n: THREE.Object3D, x: number, y: number, z: number, r: number, flat = true, turn = 0): void {
  // The torus is 1.25 across its tube: squash it to a tyre's section.
  b.add(n, GEO.torus, RUBBER, { pos: [x, y, z], rot: flat ? [Math.PI / 2, 0, 0] : [0, turn, 0], scale: [r * 0.8, r * 0.8, r * 0.95] });
}

/** Cloth with words on it, hung from its ends. */
function banner(text: string, w: number, h: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = Math.round((1024 * h) / w);
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffd257';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#c8452c';
  g.fillRect(0, 0, c.width, 14);
  g.fillRect(0, c.height - 14, c.width, 14);
  g.fillStyle = '#3a2412';
  g.font = `${Math.round(c.height * 0.66)}px "Lilita One", "Arial Black", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height * 0.54);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const geo = new THREE.PlaneGeometry(w, h, 16, 1);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - 0.35 * (1 - (p.getX(i) / (w / 2)) ** 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, lit({ map, side: THREE.DoubleSide }));
  mesh.castShadow = true;
  return mesh;
}

/** The painted number board on a step's front. */
function board(place: number, paint: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = `#${paint.toString(16).padStart(6, '0')}`;
  g.fillRect(0, 0, 128, 128);
  g.lineWidth = 10;
  g.strokeStyle = '#3a2412';
  g.strokeRect(5, 5, 118, 118);
  g.fillStyle = '#3a2412';
  g.font = '92px "Lilita One", "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(place), 64, 70);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), lit({ map }));
}

/** The winners' podium, with `places` of its steps numbered. */
export function winnersStage(places: number): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const rng = new Rng(12);

  // First: one big crate, with a painted top edge.
  crate(b, g, STEPS[0].x, 0, WIDE, STEPS[0].h - 0.14, WIDE);
  // Second: a log pile, sawn ends to the front.
  const r = (STEPS[1].h - 0.14) / 4;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 6 - row; i++) {
      const x = STEPS[1].x - WIDE / 2 + r * (1 + row) + i * ((WIDE - 2 * r) / 5);
      const y = r + row * r * 1.95;
      const z = rng.range(-0.08, 0.08);
      b.add(g, GEO.cylinder, wood(0x7d5530), { pos: [x, y, z], rot: [Math.PI / 2, 0, 0], scale: [r, WIDE, r] });
      b.add(g, GEO.cylinder, PALE, { pos: [x, y, z + WIDE / 2], rot: [Math.PI / 2, 0, 0], scale: [r * 0.84, 0.05, r * 0.84] });
      b.add(g, GEO.cylinder, OAK, { pos: [x, y, z + WIDE / 2 + 0.02], rot: [Math.PI / 2, 0, 0], scale: [r * 0.4, 0.05, r * 0.4] });
    }
  }
  for (const z of [-1, 1]) b.add(g, GEO.box, ROPE, { pos: [STEPS[1].x, (STEPS[1].h - 0.14) / 2, z], scale: [WIDE + 0.12, STEPS[1].h - 0.16, 0.12] });
  // Third: tyres, two deep.
  for (const x of [-1, 0, 1])
    for (const z of [-1, 0, 1])
      for (const y of [0.18, 0.53]) tyre(b, g, STEPS[2].x + x * 1.12, y, z * 1.12, 0.56);

  for (const [i, s] of STEPS.entries()) {
    planks(b, g, s.x, s.h, WIDE + 0.1, WIDE + 0.1, rng);
    // A strip of the place's colour along the front.
    b.add(g, GEO.box, toon(s.paint, { kind: 'paint' }), { pos: [s.x, s.h - 0.09, WIDE / 2 + 0.1], scale: [WIDE + 0.3, 0.24, 0.1] });
    if (i >= places) continue;
    const plate = board(i + 1, s.paint);
    plate.scale.setScalar([1.15, 0.8, 0.56][i]!);
    plate.position.set(s.x, (s.h - 0.2) / 2, WIDE / 2 + 0.16);
    g.add(plate);
  }

  // Odds and ends at the sides.
  tyre(b, g, -6.5, 0.2, 1.1, 0.62);
  tyre(b, g, -6.45, 0.6, 1.05, 0.62);
  tyre(b, g, -6.55, 1.0, 1.12, 0.62);
  crate(b, g, 6.6, 0.8, 1.2, 1.0, 1.2);
  tyre(b, g, 6.0, 0.62, 1.75, 0.62, false, 0.35);
  // Bananas heaped on the crate.
  for (let i = 0; i < 9; i++) b.add(g, GEO.capsule, toon(0xffd93b, { kind: 'paint' }), { pos: [6.6 + rng.range(-0.4, 0.4), 1.08 + rng.range(0, 0.2), 0.8 + rng.range(-0.4, 0.4)], rot: [Math.PI / 2, rng.range(-1, 1), rng.range(-1, 1)], scale: [0.09, 0.16, 0.09] });

  // Two poles and a rope of pennants, the banner between them.
  const POLE = 7.4;
  for (const s of [-1, 1]) {
    b.add(g, GEO.cylinder, wood(0x8c6238), { pos: [s * POLE, 3.5, -2.6], rot: [0, 0, s * -0.03], scale: [0.2, 7, 0.2] });
    for (const y of [5.9, 6.5]) b.add(g, GEO.cylinder, ROPE, { pos: [s * (POLE + 0.08), y, -2.6], scale: [0.25, 0.16, 0.25] });
    b.add(g, GEO.sphere, toon(0xffd93b, { kind: 'paint' }), { pos: [s * (POLE + 0.1), 7.1, -2.6], scale: 0.3 });
  }
  const PENNANTS = [0xe0482e, 0xffd23a, 0x2aa7c9, 0x6cc04a];
  const tri = new THREE.ConeGeometry(1, 1, 3, 1);
  for (let i = 0; i <= 22; i++) {
    const u = i / 11 - 1;
    const y = 4.55 + u * u * 1.3;
    b.add(g, GEO.box, ROPE, { pos: [u * POLE, y + 0.03, -2.5], rot: [0, 0, u * 0.35], scale: [0.72, 0.05, 0.05] });
    if (i > 0 && i < 22) b.add(g, tri, toon(PENNANTS[i % 4]!), { pos: [u * POLE, y - 0.3, -2.5], rot: [Math.PI, 0, 0], scale: [0.24, 0.6, 0.05] });
  }
  b.build();
  const cloth = banner('TOP BANANAS', POLE * 1.7, 1.5);
  cloth.position.set(0, 6.45, -2.6);
  g.add(cloth);
  return g;
}

/** The menu's stage: a round deck of planks on a ring of upright logs. Its top is at y = 0.42. */
export function turntable(): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const R = 2.6;
  b.add(g, GEO.hull, DARK, { pos: [0, 0, 0], scale: [R - 0.1, 0.7, R - 0.1] });
  const n = quality().rich ? 38 : 26;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = (Math.PI * R) / n;
    b.add(g, GEO.cylinder, i % 3 ? OAK : wood(0x8c5e34), { pos: [Math.cos(a) * R, -0.02 + Math.sin(i * 5) * 0.04, Math.sin(a) * R], scale: [r, 0.74, r] });
  }
  b.add(g, GEO.hoop, ROPE, { pos: [0, 0.08, 0], rot: [Math.PI / 2, 0, 0], scale: [R + 0.12, R + 0.12, 0.22] });
  // Deck planks, cut to the circle.
  for (let i = -4; i <= 4; i++) {
    const z = i * 0.56;
    const half = Math.sqrt(Math.max(0.1, (R - 0.05) ** 2 - (Math.abs(z) + 0.1) ** 2));
    b.add(g, GEO.box, i % 2 ? PALE : wood(0xdcab6c), { pos: [0, 0.36, z], scale: [half * 2, 0.12, 0.53] });
  }
  b.build();
  return g;
}
