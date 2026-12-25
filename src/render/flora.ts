/**
 * Everything that grows, drawn with some botany: palms with ringed, curving
 * trunks and fronds of separate drooping leaflets; broadleaf trees with
 * fluted trunks, forking limbs and crowns of real leaves; ferns, bushes,
 * flowers and grass; and the giant crowns and trunks of the treetop tracks.
 *
 * The leafy look is one shape, `leafClump`: a dark lumpy core covered in
 * folded leaf cards that all take their light from the clump's round form, so
 * a crown shades like a soft ball but has a crisp leafy edge. Leaves are real
 * triangles, not transparent sheets, so nothing needs sorting.
 *
 * Each builder adds its parts to a PartBuilder node, so a whole tree merges
 * into one geometry per material and instances by the hundred. `Detail` 2 is
 * for close up on desktop, 1 for close up on phones, 0 for far away. They keep
 * to the envelopes the sim's solids assume (`sim/props.ts`): a palm's trunk
 * reaches 9 m with its tuft 0.6 m off to the side; a broadleaf's trunk is
 * 6 m with its crown round 7.4 m.
 */

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../sim/rng.js';
import { GEO, type PartBuilder, baked, keepUv, toon } from './toon.js';

export type Detail = 0 | 1 | 2;

/** A track's foliage colours: deep shade and full sun. */
export interface Greens {
  dark: number;
  light: number;
}

const UP = new THREE.Vector3(0, 1, 0);

/** The shared foliage material: colour comes from the vertices. */
export const LEAF = () => baked('leaf');

/** Euler angles (XYZ) that turn +Y to point along `dir`. */
function aim(dir: THREE.Vector3): [number, number, number] {
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize()));
  return [e.x, e.y, e.z];
}

/** Collects triangles with their own normals and colours. */
class Tris {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  vert(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color): void {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(c.r, c.g, c.b);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((this.pos.length / 3) * 2), 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

// ------------------------------------------------------------------ leaves

const clumps = new Map<string, THREE.BufferGeometry>();
/**
 * A clump of leaves, unit radius (leaves reach a little past it): a dark
 * lumpy core under `cards` folded leaves of length `size`.
 */
export function leafClump(variant: number, cards: number, size: number, greens: Greens, coreDetail = 1): THREE.BufferGeometry {
  const key = `${variant}/${cards}/${size}/${greens.dark}/${greens.light}/${coreDetail}`;
  const hit = clumps.get(key);
  if (hit) return hit;
  const dark = new THREE.Color(greens.dark);
  const light = new THREE.Color(greens.light);
  const c = new THREE.Color();
  const lump = (d: THREE.Vector3) =>
    0.9 + Math.sin(d.x * 4.1 + variant * 1.7) * Math.sin(d.y * 3.3 + variant) * Math.sin(d.z * 3.9 + variant * 2.3) * 0.2 + Math.sin((d.x + d.z) * 7 + variant) * 0.05;
  /** On the clump's surface in direction `d`; flatter underneath, like a real crown. */
  const at = (d: THREE.Vector3, r: number) => {
    const p = d.clone().multiplyScalar(lump(d) * r);
    if (p.y < 0) p.y *= 0.7;
    return p;
  };
  const t = new Tris();
  // The core. With no cards it is the whole crown, so it is lit up like one.
  let core: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, coreDetail);
  core.deleteAttribute('normal');
  core.deleteAttribute('uv');
  core = mergeVertices(core);
  const cp = core.getAttribute('position') as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  const idx = core.index!;
  for (let i = 0; i < idx.count; i++) {
    const d = p.fromBufferAttribute(cp, idx.getX(i)).clone().normalize();
    const h = d.y * 0.5 + 0.5;
    c.copy(dark).lerp(light, cards ? h * 0.3 : 0.08 + h * h * 0.72).multiplyScalar(cards ? 0.62 : 0.8 + 0.2 * h);
    t.vert(at(d, cards ? 0.92 : 1.04), d, c);
  }
  // Leaves, spread evenly over the ball, each folded along its midrib.
  const rng = new Rng(300 + variant);
  for (let i = 0; i < cards; i++) {
    const y = 1 - ((i + 0.5) / cards) * 1.86;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.39996 + rng.range(-0.3, 0.3);
    const d = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    // Leaves point outward and droop: away from the top, tips hanging.
    const out = d.clone().addScaledVector(UP, -d.dot(UP)).normalize();
    if (out.lengthSq() < 0.5) out.set(1, 0, 0);
    const along = out.multiplyScalar(0.8).addScaledVector(UP, rng.range(-0.75, 0.1)).addScaledVector(d, rng.range(0.35, 0.75));
    along.add(new THREE.Vector3(rng.range(-0.5, 0.5), rng.range(-0.2, 0.2), rng.range(-0.5, 0.5))).normalize();
    const side = new THREE.Vector3().crossVectors(along, d).normalize();
    const L = size * rng.range(0.75, 1.25);
    const w = L * 0.36;
    const base = at(d, 0.86);
    const mid = base.clone().addScaledVector(along, L * 0.42);
    const tip = base.clone().addScaledVector(along, L).addScaledVector(UP, -L * 0.14);
    const lift = d.clone().multiplyScalar(w * 0.4);
    const left = mid.clone().addScaledVector(side, w).add(lift);
    const right = mid.clone().addScaledVector(side, -w).add(lift);
    const h = d.y * 0.5 + 0.5;
    const tone = Math.min(1, Math.max(0, 0.1 + h * h * 0.8 + rng.range(-0.2, 0.2)));
    const inner = new THREE.Color().copy(dark).lerp(light, tone * 0.6).multiplyScalar(0.72);
    const outer = new THREE.Color().copy(dark).lerp(light, tone).multiplyScalar(rng.range(0.95, 1.15));
    const nl = d.clone().addScaledVector(side, 0.3).normalize();
    const nr = d.clone().addScaledVector(side, -0.3).normalize();
    t.vert(base, d, inner), t.vert(left, nl, outer), t.vert(tip, d, outer);
    t.vert(base, d, inner), t.vert(tip, d, outer), t.vert(right, nr, outer);
  }
  const g = t.build();
  clumps.set(key, g);
  return g;
}

/**
 * One long arching leaf along +Z from the origin (a palm frond, a fern): a
 * midrib that rises then droops, with a bent leaflet either side of every
 * segment hanging down in a V, shaded at the rib and bright at the tips.
 */
function frondGeometry(n: number, L: number, width: number, droop: number, rib: THREE.Color, tipc: THREE.Color): THREE.BufferGeometry {
  const t = new Tris();
  const spine = (f: number) => new THREE.Vector3(0, L * (0.36 * f - droop * f * f), L * f);
  const mid = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t0 = i / n;
    const a = spine(t0);
    const c = spine((i + 0.82) / n);
    // Leaflets are longest in the middle of the frond.
    const w = width * (Math.sin(Math.PI * Math.min(1, t0 * 1.12 + 0.07)) ** 0.75 + 0.07);
    for (const side of [-1, 1]) {
      const elbow = spine(Math.min(1, t0 + 1.2 / n)).add(new THREE.Vector3(side * w * 0.6, -0.12 * w, 0));
      const elbowB = spine(Math.min(1, t0 + 1.75 / n)).add(new THREE.Vector3(side * w * 0.5, -0.12 * w, 0));
      const tip = spine(Math.min(1.04, t0 + 2.4 / n)).add(new THREE.Vector3(side * w, -0.62 * w, 0));
      const nor = new THREE.Vector3(side * 0.45, 0.9, -0.1).normalize();
      const nt = new THREE.Vector3(side * 0.85, 0.5, 0.1).normalize();
      mid.copy(rib).lerp(tipc, 0.6);
      t.vert(a, nor, rib), t.vert(c, nor, rib), t.vert(elbow, nor, mid);
      t.vert(c, nor, rib), t.vert(elbowB, nor, mid), t.vert(elbow, nor, mid);
      t.vert(elbow, nor, mid), t.vert(elbowB, nor, mid), t.vert(tip, nt, tipc);
    }
  }
  return t.build();
}

function place(g0: THREE.BufferGeometry, at: THREE.Vector3, yaw: number, pitch: number, size: number): THREE.BufferGeometry {
  const g = g0.clone();
  g.scale(size, size, size);
  g.rotateX(-pitch);
  g.rotateY(yaw);
  g.translate(at.x, at.y, at.z);
  return g;
}

// ------------------------------------------------------------------ trunks

/**
 * A trunk swept along a curve: `sides` round, radius by `radius(t, angle)`,
 * bark texture in metres, optionally mossy.
 */
function sweep(
  curve: (t: number) => THREE.Vector3,
  radius: (t: number, a: number) => number,
  rings: number,
  sides: number,
  color: (t: number, a: number, c: THREE.Color) => void,
  vScale: number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const p = curve(t);
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const r = radius(t, a);
      pos.push(p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r);
      uv.push((j / sides) * 2, t * vScale);
      color(t, a, c);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j;
      idx.push(a, a + sides + 1, a + 1, a + 1, a + sides + 1, a + sides + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Close the shading seam where the sweep meets itself.
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i <= rings; i++) {
    const a = i * (sides + 1);
    const b = a + sides;
    const n = new THREE.Vector3(nor.getX(a) + nor.getX(b), nor.getY(a) + nor.getY(b), nor.getZ(a) + nor.getZ(b)).normalize();
    nor.setXYZ(a, n.x, n.y, n.z);
    nor.setXYZ(b, n.x, n.y, n.z);
  }
  return keepUv(g);
}

/**
 * A jungle giant's trunk, 1 m tall and about 1 m in radius (scaled to size by
 * its instance): fluted, flaring into buttress roots at the foot, mossy low
 * down and on one side. `height` is what it will be scaled to, for the bark.
 */
export function giantTrunk(height: number, radius: number, detail: Detail, bark = 0x6b4e36, moss = 0x5f8a3a, flareTo = 1.7): THREE.BufferGeometry {
  const wood = new THREE.Color(bark);
  const green = new THREE.Color(moss);
  const sides = detail === 2 ? 28 : detail === 1 ? 16 : 9;
  const flutes = 5;
  return sweep(
    (t) => new THREE.Vector3(0, t ** 1.6, 0),
    (t, a) => {
      const h = t ** 1.6;
      const foot = Math.exp(-(h * height) / 1.9);
      const flute = Math.cos(a * flutes + 0.6) * 0.5 + 0.5;
      return 1 - h * 0.1 + Math.cos(a * 3 + h * 5) * 0.025 + flute * 0.05 + foot * (flareTo - 1) * (0.25 + 0.75 * flute ** 2);
    },
    detail === 2 ? 12 : detail === 1 ? 7 : 4,
    sides,
    (t, a, c) => {
      const h = t ** 1.6 * height;
      const flute = Math.cos(a * flutes + 0.6) * 0.5 + 0.5;
      c.copy(wood).multiplyScalar(0.72 + 0.28 * flute);
      c.lerp(green, 0.75 * Math.max(0, Math.cos(a - 1)) * Math.exp(-h / 7) + 0.4 * Math.exp(-h / 0.8));
      c.multiplyScalar(0.7 + 0.3 * Math.min(1, h / 1.5));
    },
    height / (radius * 3.4),
  );
}

/** A limb from `a` to `b`, tapering from `r0` to `r1`. */
function limb(b: PartBuilder, n: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number): void {
  const d = to.clone().sub(a);
  const mid = a.clone().addScaledVector(d, 0.5);
  b.add(n, new THREE.CylinderGeometry(r1, r0, 1, sides, 1, true), mat, { pos: [mid.x, mid.y, mid.z], rot: aim(d), scale: [1, d.length(), 1] });
}

// ------------------------------------------------------------------ trees

/** A coconut palm, 9 m to the crown, leaning toward +X. */
export function palm(b: PartBuilder, n: THREE.Object3D, detail: Detail, greens: Greens): void {
  const wood = new THREE.Color(0x9a7450);
  const RINGS = detail === 2 ? 34 : detail === 1 ? 18 : 6;
  // The trunk curves: upright at the foot, leaning out toward the crown.
  const at = (t: number) => new THREE.Vector3(0.6 * t * t, 9 * t, 0.12 * Math.sin(t * 3));
  b.add(
    n,
    sweep(
      at,
      // Leaf scars: each ring a little lip. A bulge at the foot.
      (t) => (0.34 - 0.12 * t + 0.3 * Math.exp(-t * 22)) * (Math.round(t * RINGS) % 2 ? 0.93 : 1.05),
      RINGS,
      detail === 2 ? 10 : detail === 1 ? 7 : 5,
      (t, _a, c) => c.copy(wood).multiplyScalar((Math.round(t * RINGS) % 2 ? 0.78 : 1.04) * (0.72 + 0.28 * Math.min(1, t * 8))),
      5,
    ),
    baked('bark'),
  );
  const top = at(1);
  const leaf = LEAF();
  if (detail > 0) {
    // The husk collar where the fronds sprout, and the coconuts under it.
    b.add(n, GEO.sphereLo, toon(0x7a6530, { kind: 'bark' }), { pos: [top.x, top.y - 0.05, top.z], scale: [0.4, 0.5, 0.4] });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.4;
      b.add(n, GEO.sphereLo, toon(0x6b4524, { kind: 'bark' }), { pos: [top.x + Math.cos(a) * 0.36, top.y - 0.42 - (i % 2) * 0.12, top.z + Math.sin(a) * 0.36], scale: [0.22, 0.24, 0.22] });
    }
  }
  // Fronds: an outer ring arching out and drooping, an inner ring of young
  // ones standing up, and two dead ones hanging down the trunk.
  const segs = detail === 2 ? 17 : detail === 1 ? 9 : 5;
  const dark = new THREE.Color(greens.dark);
  const light = new THREE.Color(greens.light);
  const frond = frondGeometry(segs, 4.1, detail === 0 ? 1.15 : 1.0, 0.8, dark.clone().lerp(light, 0.2).multiplyScalar(0.8), dark.clone().lerp(light, 0.72));
  const young = frondGeometry(Math.ceil(segs * 0.7), 4.1, 0.9, 0.8, dark.clone().lerp(light, 0.45), light);
  for (let i = 0; i < 12; i++) {
    const yaw = (i / 12) * Math.PI * 2 + (i % 2) * 0.2;
    b.add(n, place(frond, top, yaw, 0.32 - (i % 3) * 0.17, 0.92 + ((i * 7) % 5) * 0.06), leaf);
  }
  for (let i = 0; i < 5; i++) b.add(n, place(young, top.clone().setY(top.y + 0.15), (i / 5) * Math.PI * 2 + 0.7, 0.95, 0.6), leaf);
  if (detail > 0) {
    const dead = frondGeometry(Math.ceil(segs * 0.6), 4.1, 0.7, 0.8, new THREE.Color(0x7a5a34), new THREE.Color(0xb08f58));
    for (const yaw of [2.2, 4.4]) b.add(n, place(dead, top.clone().setY(top.y - 0.3), yaw, -1.15, 0.7), leaf);
  }
}

/** A broadleaf jungle tree: 6 m trunk, crown about 7.4 m up and 3 m round. */
export function broadleaf(b: PartBuilder, n: THREE.Object3D, detail: Detail, greens: Greens): void {
  const bark = baked('bark');
  const wood = toon(0x7d5a3c, { kind: 'bark' });
  const fork = new THREE.Vector3(0.25, 4.8, -0.1);
  // Trunk with a slight lean, flaring into roots at the foot.
  const trunk = giantTrunk(4.8, 0.5, detail, 0x7d5a3c, 0x5f8a3a, 2.6);
  const lean = new THREE.Matrix4().makeShear(0, 0, fork.x / 4.8, fork.z / 4.8, 0, 0);
  const t = keepUv(trunk.clone().scale(0.46, 4.8, 0.46).applyMatrix4(lean));
  b.add(n, t, bark);
  // Limbs forking up into the crown.
  if (detail > 0)
    for (const [x, y, z] of [[-1.5, 6.6, 0.6], [1.6, 6.3, 0.7], [0.3, 7.4, -1.4], [0.4, 7.8, 0.2]] as const)
      limb(b, n, wood, fork, new THREE.Vector3(x, y, z), 0.34, 0.12, detail === 2 ? 8 : 5);
  // The crown: a core, a lower ring, an upper ring and a top, turned every which way.
  const leaf = LEAF();
  const cards = detail === 2 ? 84 : detail === 1 ? 22 : 0;
  const parts: [number, number, number, number][] = [[0.2, 7.5, 0, 1.8]];
  if (detail === 0) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      parts.push([Math.cos(a) * 1.7, 6.9, Math.sin(a) * 1.7, 1.45]);
    }
    parts.push([0.1, 8.8, 0, 1.4]);
  } else {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const r = 1.95 + (i % 3) * 0.2;
      parts.push([Math.cos(a) * r, 6.5 + (i % 2) * 0.4, Math.sin(a) * r, 1.1 + (i % 3) * 0.15]);
    }
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.4;
      parts.push([Math.cos(a) * 1.4, 7.9 + (i % 2) * 0.3, Math.sin(a) * 1.4, 1.1 + (i % 2) * 0.2]);
    }
    parts.push([0.5, 9.1, 0.3, 1.0], [-0.4, 9.2, -0.4, 0.9]);
  }
  parts.forEach(([x, y, z, s], i) =>
    b.add(n, leafClump(i % 3, cards, 0.46, greens, detail === 2 ? 2 : 1), leaf, { pos: [x, y, z], rot: [0, i * 1.3, 0], scale: [s, s * 0.84, s] }),
  );
  // A few vines hanging out of the crown.
  if (detail === 2)
    for (const [x, z, len] of [[1.7, 0.9, 2.2], [-1.4, -1.2, 1.6], [0.6, -1.9, 2.6]] as const)
      b.add(n, GEO.cylinder, toon(0x3f7030), { pos: [x, 6.2 - len / 2, z], scale: [0.03, len, 0.03] });
}

// ------------------------------------------------------------------ undergrowth

/** A fern: arching fronds in a rosette, knee to waist high. */
export function fern(b: PartBuilder, n: THREE.Object3D, detail: Detail, greens: Greens): void {
  const dark = new THREE.Color(greens.dark);
  const light = new THREE.Color(greens.light);
  const leaf = frondGeometry(detail === 2 ? 9 : 5, 1.5, 0.34, 0.75, dark.clone().multiplyScalar(0.85), dark.clone().lerp(light, 0.85));
  const count = detail === 0 ? 5 : 9;
  const at = new THREE.Vector3(0, 0.02, 0);
  for (let i = 0; i < count; i++) b.add(n, place(leaf, at, (i / count) * Math.PI * 2 + (i % 2) * 0.15, 0.5 + (i % 3) * 0.22, 0.85 + (i % 4) * 0.12), LEAF());
}

/** A low bush: three leafy clumps, bigger leaves than a tree's. */
export function bush(b: PartBuilder, n: THREE.Object3D, detail: Detail, greens: Greens): void {
  const cards = detail === 2 ? 60 : detail === 1 ? 24 : 0;
  ([[0, 0, 1.15], [0.95, 0.3, 0.85], [-0.8, -0.25, 0.95]] as const).forEach(([x, z, s], i) =>
    b.add(n, leafClump(i, cards, 0.62, greens), LEAF(), { pos: [x, s * 0.5, z], rot: [0, i * 2, 0], scale: [s, s * 0.8, s] }),
  );
}

/** A jungle flower: a stalk, two leaves and five open petals. Never yellow — that is for pickups. */
export function flower(b: PartBuilder, n: THREE.Object3D, _detail: Detail, greens: Greens): void {
  b.add(n, GEO.cylinder, toon(0x4f8a34), { pos: [0, 0.4, 0], scale: [0.03, 0.8, 0.03] });
  const t = new Tris();
  const up = new THREE.Vector3(0, 1, 0);
  const petal = new THREE.Color(0xff5a4a);
  const deep = new THREE.Color(0xc4243c);
  const blade = (a: number, r: number, w: number, y0: number, y1: number, inner: THREE.Color, outer: THREE.Color) => {
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const o = new THREE.Vector3(0, y0, 0);
    const tip = dir.clone().multiplyScalar(r).setY(y1);
    const l = dir.clone().multiplyScalar(r * 0.55).addScaledVector(side, w).setY((y0 + y1) / 2 + 0.05);
    const rr = dir.clone().multiplyScalar(r * 0.55).addScaledVector(side, -w).setY((y0 + y1) / 2 + 0.05);
    t.vert(o, up, inner), t.vert(l, up, outer), t.vert(tip, up, outer);
    t.vert(o, up, inner), t.vert(tip, up, outer), t.vert(rr, up, outer);
  };
  for (let i = 0; i < 5; i++) blade((i / 5) * Math.PI * 2, 0.34, 0.13, 0.8, 0.92, deep, petal);
  const g = new THREE.Color(greens.light);
  for (let i = 0; i < 3; i++) blade(i * 2.1 + 0.5, 0.45, 0.1, 0.15, 0.35, new THREE.Color(greens.dark), g);
  b.add(n, t.build(), LEAF());
  b.add(n, GEO.sphereLo, toon(0xfff0d8), { pos: [0, 0.86, 0], scale: 0.07 });
}

/** A mossy boulder. */
export function rock(b: PartBuilder, n: THREE.Object3D, detail: Detail, greens: Greens, base = 0x9a948a, moss = 0.85): void {
  const g = new THREE.IcosahedronGeometry(1, detail === 0 ? 1 : 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).normalize();
    // Chiselled: push the ball out to a few flat planes.
    let r = 1.15;
    for (const [x, y, z, d] of [[0.9, 0.3, 0.2, 0.86], [-0.7, 0.5, 0.5, 0.88], [0.1, 0.95, -0.2, 0.74], [-0.3, 0.2, -0.93, 0.84], [0.35, 0.35, 0.87, 0.9]] as const) {
      const k = p.x * x + p.y * y + p.z * z;
      if (k > 0.05) r = Math.min(r, d / k);
    }
    r *= 1 + Math.sin(p.x * 9 + p.y * 7) * Math.sin(p.z * 8) * 0.03;
    pos.setXYZ(i, p.x * r, p.y * r, p.z * r);
  }
  const m = mergeVertices(stripped(g)).toNonIndexed();
  m.computeVertexNormals();
  const nor = m.getAttribute('normal') as THREE.BufferAttribute;
  const mp = m.getAttribute('position') as THREE.BufferAttribute;
  const stone = new THREE.Color(base);
  const green = new THREE.Color(greens.light).lerp(new THREE.Color(greens.dark), 0.45);
  const c = new THREE.Color();
  const col = new Float32Array(mp.count * 3);
  const uv = new Float32Array(mp.count * 2);
  for (let i = 0; i < mp.count; i++) {
    const up = nor.getY(i);
    c.copy(stone).multiplyScalar(0.68 + 0.32 * Math.min(1, mp.getY(i) + 0.75)).lerp(green, moss * THREE.MathUtils.smoothstep(up, 0.55, 0.9));
    c.toArray(col, i * 3);
    uv[i * 2] = mp.getX(i) + mp.getY(i) * 0.4;
    uv[i * 2 + 1] = mp.getZ(i) + mp.getY(i) * 0.6;
  }
  m.setAttribute('color', new THREE.BufferAttribute(col, 3));
  m.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  b.add(n, keepUv(m), baked('stone'), { pos: [0, 0.3, 0], scale: [1.2, 0.85, 1.0] });
}

function stripped(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  return g;
}

/** A tuft of grass: curved blades, dark at the root, `height` tall. */
export function tuft(blades: number, height: number, greens: Greens, seed: number): THREE.BufferGeometry {
  const t = new Tris();
  const rng = new Rng(seed);
  const root = new THREE.Color(greens.dark).multiplyScalar(0.8);
  const tip = new THREE.Color(greens.light);
  const mid = new THREE.Color();
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const h = height * rng.range(0.65, 1.2);
    const w = 0.035 + height * 0.05;
    const o = dir.clone().multiplyScalar(rng.range(0.02, 0.14));
    const bend = rng.range(0.25, 0.6) * h;
    const m = o.clone().addScaledVector(dir, bend * 0.35).setY(h * 0.6);
    const e = o.clone().addScaledVector(dir, bend).setY(h * 0.95);
    // Lit from above like the turf they stand in, not like little walls.
    const n = new THREE.Vector3(dir.x * 0.35, 0.93, dir.z * 0.35).normalize();
    const f = rng.range(0.6, 1);
    mid.copy(root).lerp(tip, 0.6 * f);
    const end = new THREE.Color().copy(root).lerp(tip, f);
    const ol = o.clone().addScaledVector(side, w);
    const or = o.clone().addScaledVector(side, -w);
    const ml = m.clone().addScaledVector(side, w * 0.75);
    const mr = m.clone().addScaledVector(side, -w * 0.75);
    t.vert(ol, n, root), t.vert(or, n, root), t.vert(ml, n, mid);
    t.vert(or, n, root), t.vert(mr, n, mid), t.vert(ml, n, mid);
    t.vert(ml, n, mid), t.vert(mr, n, mid), t.vert(e, n, end);
  }
  return t.build();
}
