/**
 * Junk karts the gorillas built themselves, one style per gorilla.
 *
 * Every kart shares the same rig — chassis, four wheels on visible coil
 * springs and stub axles, a steering wheel, and a seat with a backrest for
 * the gorilla — so the kart view can animate any of them from the sim. The springs are drawn on purpose: they
 * stretch and squash with the real suspension, which is where most of the
 * game's bounce reads on screen.
 *
 * Coordinates match the sim: origin at the chassis centre, nose along +Z,
 * local +X on the kart's left.
 */

import * as THREE from 'three';
import type { Gorilla, KartStyle } from '../data/gorillas.js';
import { KART } from '../data/tuning.js';
import { type GorillaRig, buildGorilla } from './gorilla.js';
import { GEO, type Kind, PartBuilder, toon } from './toon.js';

export interface WheelRig {
  /** Moves up and down with the suspension. */
  node: THREE.Group;
  /** Turns with the steering (fronts only). */
  steer: THREE.Group;
  /** Rolls. */
  spin: THREE.Group;
  spring: THREE.Mesh;
  front: boolean;
  mount: THREE.Vector3;
}

export interface KartRig {
  root: THREE.Group;
  /** Chassis + gorilla, squashed and tilted by the animator. */
  body: THREE.Group;
  wheels: WheelRig[];
  steeringWheel: THREE.Group;
  gorilla: GorillaRig;
  /** Where boost flames come out, chassis coordinates. */
  exhaust: THREE.Vector3;
}

let springGeo: THREE.BufferGeometry | null = null;
/** A unit-height coil, scaled in Y to the current spring length. */
function coil(): THREE.BufferGeometry {
  if (springGeo) return springGeo;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 80; i++) {
    const t = i / 80;
    const a = t * Math.PI * 2 * 5;
    pts.push(new THREE.Vector3(Math.cos(a) * 0.09, -t, Math.sin(a) * 0.09));
  }
  springGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.025, 5, false);
  return springGeo;
}

export function buildKart(g: Gorilla): KartRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const b = new PartBuilder();
  const seatY = chassis(b, body, g.kart, g.kartColor, g.kartTrim);
  seat(b, body, g, seatY);
  fittings(b, body, g.kart, g.kartTrim);

  // Steering column and wheel.
  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(0, seatY + 0.42, 0.55);
  steeringWheel.rotation.x = -0.9;
  body.add(steeringWheel);
  b.add(body, GEO.cylinder, toon(0x3a3a3e, { kind: 'metal' }), { pos: [0, seatY + 0.2, 0.68], rot: [-0.6, 0, 0], scale: [0.03, 0.5, 0.03] });
  b.add(steeringWheel, GEO.torus, toon(0x2b2018, { kind: 'rubber' }), { scale: [0.17, 0.17, 0.2] });
  b.add(steeringWheel, GEO.box, toon(0x2b2018, { kind: 'rubber' }), { scale: [0.3, 0.035, 0.03] });

  // Wheels on springs.
  const wheels: WheelRig[] = [];
  const springMat = toon(0xd9d4c4, { kind: 'metal' });
  for (const [x, z, front] of [
    [KART.wheelX, KART.wheelFrontZ, true],
    [-KART.wheelX, KART.wheelFrontZ, true],
    [KART.wheelX, KART.wheelRearZ, false],
    [-KART.wheelX, KART.wheelRearZ, false],
  ] as const) {
    const mount = new THREE.Vector3(x, KART.wheelMountY, z);
    const node = new THREE.Group();
    node.position.copy(mount);
    root.add(node);
    const steer = new THREE.Group();
    node.add(steer);
    const spin = new THREE.Group();
    steer.add(spin);
    wheel(b, spin, g.kart, Math.sign(x), g.kartTrim);
    axle(b, node, Math.sign(x));
    const spring = new THREE.Mesh(coil(), springMat);
    spring.position.copy(mount);
    root.add(spring);
    wheels.push({ node, steer, spin, spring, front, mount });
  }
  b.build();

  const gorilla = buildGorilla(g);
  gorilla.root.position.set(0, seatY, -0.25);
  body.add(gorilla.root);

  return { root, body, wheels, steeringWheel, gorilla, exhaust: new THREE.Vector3(0, 0.05, -1.3) };
}

/** What each kart's body is made of. */
const BODY: Record<KartStyle, Kind> = {
  logRaft: 'bark', barrel: 'wood', crate: 'wood', bamboo: 'paint', canoe: 'paint', tire: 'rubber', bathtub: 'enamel', stone: 'stone',
};

/**
 * What every junk kart has bolted on: twin tailpipes where the boost comes
 * out, a front bumper bar and a pair of mismatched headlamps.
 */
function fittings(b: PartBuilder, body: THREE.Group, style: KartStyle, trim: number): void {
  const pipe = toon(0xa7a9b0, { kind: 'metal' });
  const soot = toon(0x1d1a1a);
  for (const s of [1, -1]) {
    b.add(body, GEO.cylinder, pipe, { pos: [s * 0.27, -0.02, -1.2], rot: [Math.PI / 2 - 0.16, 0, 0], scale: [0.075, 0.5, 0.075] });
    b.add(body, GEO.torus, pipe, { pos: [s * 0.27, 0.02, -1.44], rot: [-0.16, 0, 0], scale: [0.075, 0.075, 0.09] });
    b.add(body, GEO.cylinder, soot, { pos: [s * 0.27, 0.021, -1.445], rot: [Math.PI / 2 - 0.16, 0, 0], scale: [0.058, 0.02, 0.058] });
    b.add(body, GEO.box, pipe, { pos: [s * 0.42, -0.06, 1.24], scale: [0.05, 0.05, 0.22] });
  }
  const bar = toon(trim, { kind: style === 'stone' ? 'stone' : 'paint' });
  b.add(body, GEO.cylinder, bar, { pos: [0, -0.06, 1.36], rot: [0, 0, Math.PI / 2], scale: [0.06, 1.2, 0.06] });
  for (const s of [1, -1]) b.add(body, GEO.sphere, bar, { pos: [s * 0.6, -0.06, 1.36], scale: [0.075, 0.075, 0.075] });
  for (const [x, r] of [[0.36, 0.115], [-0.36, 0.09]] as const) {
    b.add(body, GEO.sphere, pipe, { pos: [x, 0.17, 1.2], scale: [r, r, r * 0.9] });
    b.add(body, GEO.sphere, toon(0xf0bd5a, { kind: 'enamel', emissive: 0x4a2f08 }), { pos: [x, 0.17, 1.2 + r * 0.45], scale: [r * 0.78, r * 0.78, r * 0.55] });
  }
}

/** Builds the chassis and returns the seat height. */
function chassis(b: PartBuilder, body: THREE.Group, style: KartStyle, color: number, trim: number): number {
  const main = toon(color, { kind: BODY[style] });
  const accent = toon(trim, { kind: style === 'stone' ? 'stone' : style === 'barrel' ? 'metal' : 'paint' });
  const wood = toon(0x7a4f2c, { kind: 'wood' });
  const vine = toon(0x3f7d2c);
  switch (style) {
    case 'logRaft': {
      for (const x of [-0.6, -0.2, 0.2, 0.6]) {
        b.add(body, GEO.cylinder, main, { pos: [x, 0, 0], rot: [Math.PI / 2, 0, 0], scale: [0.2, 2.4, 0.2] });
        b.add(body, GEO.cylinder, toon(0xc79a62, { kind: 'wood' }), { pos: [x, 0, 1.21], rot: [Math.PI / 2, 0, 0], scale: [0.17, 0.02, 0.17] });
      }
      for (const z of [-0.8, 0.8]) b.add(body, GEO.torus, vine, { pos: [0, 0, z], scale: [0.85, 0.3, 0.6] });
      b.add(body, GEO.box, wood, { pos: [0, 0.22, -0.3], scale: [0.7, 0.08, 0.6] });
      return 0.24;
    }
    case 'barrel': {
      b.add(body, GEO.hull, main, { pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0], scale: [0.6, 2.3, 0.55] });
      for (const z of [-0.9, -0.3, 0.3, 0.9]) b.add(body, GEO.hoop, accent, { pos: [0, 0, z], scale: [0.6, 0.56, 0.3] });
      b.add(body, GEO.hull, toon(0x4d2e17, { kind: 'wood' }), { pos: [0, 0, 1.16], rot: [Math.PI / 2, 0, 0], scale: [0.5, 0.02, 0.46] });
      return 0.4;
    }
    case 'crate': {
      b.add(body, GEO.box, main, { pos: [0, 0, 0], scale: [1.5, 0.6, 2.3] });
      // Slats stand proud of the box everywhere — flush faces flicker.
      for (const z of [-1.13, 0, 1.13]) b.add(body, GEO.box, toon(0x8c6a3c, { kind: 'wood' }), { pos: [0, 0, z], scale: [1.54, 0.64, 0.1] });
      b.add(body, GEO.box, toon(0x8c6a3c, { kind: 'wood' }), { pos: [0, 0, 0], rot: [0.26, 0, 0], scale: [1.56, 0.08, 2.3] });
      b.add(body, GEO.box, accent, { pos: [0.8, 0, 0.5], scale: [0.02, 0.3, 0.3] });
      b.add(body, GEO.box, accent, { pos: [-0.8, 0, 0.5], scale: [0.02, 0.3, 0.3] });
      return 0.3;
    }
    case 'bamboo': {
      const pole = toon(color, { kind: 'paint' });
      for (const x of [-0.7, 0.7]) b.add(body, GEO.cylinder, pole, { pos: [x, 0, 0], rot: [Math.PI / 2, 0, 0], scale: [0.08, 2.5, 0.08] });
      for (const z of [-1.1, -0.4, 0.4, 1.1]) {
        b.add(body, GEO.cylinder, pole, { pos: [0, 0, z], rot: [0, 0, Math.PI / 2], scale: [0.07, 1.5, 0.07] });
        for (const x of [-0.7, 0.7]) b.add(body, GEO.sphere, toon(0x8c9a3c, { kind: 'paint' }), { pos: [x, 0, z], scale: 0.1 });
      }
      for (let x = -0.55; x <= 0.56; x += 0.18) b.add(body, GEO.cylinder, pole, { pos: [x, 0.08, -0.1], rot: [Math.PI / 2, 0, 0], scale: [0.06, 1.6, 0.06] });
      b.add(body, GEO.box, accent, { pos: [0, 0.18, -0.3], scale: [0.6, 0.06, 0.5] });
      return 0.2;
    }
    case 'canoe': {
      b.add(body, GEO.sphere, main, { pos: [0, 0, 0], scale: [0.72, 0.38, 1.35] });
      b.add(body, GEO.box, toon(0x1d5f52, { kind: 'paint' }), { pos: [0, 0.2, -0.1], scale: [1.0, 0.1, 1.5] });
      b.add(body, GEO.hoop, accent, { pos: [0, 0.05, 0], rot: [Math.PI / 2, 0, 0], scale: [0.73, 1.36, 0.3] });
      return 0.26;
    }
    case 'tire': {
      b.add(body, GEO.hoop, main, { pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0], scale: [0.85, 1.15, 1.2] });
      b.add(body, GEO.hull, accent, { pos: [0, -0.05, 0], scale: [0.7, 0.1, 1.0] });
      b.add(body, GEO.box, toon(0x3d3d40, { kind: 'metal' }), { pos: [0, 0.1, -0.3], scale: [0.6, 0.15, 0.6] });
      return 0.2;
    }
    case 'bathtub': {
      b.add(body, GEO.tub, main, { pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0], scale: [0.7, 1.0, 0.4] });
      b.add(body, GEO.tub, toon(0x9fd3e6, { kind: 'enamel' }), { pos: [0, 0.22, 0], rot: [Math.PI / 2, 0, 0], scale: [0.6, 0.85, 0.1] });
      for (const x of [-0.6, 0.6]) for (const z of [-0.9, 0.9]) b.add(body, GEO.sphere, accent, { pos: [x, -0.3, z], scale: [0.12, 0.08, 0.12] });
      b.add(body, GEO.cylinder, toon(0xd8b448, { kind: 'metal' }), { pos: [0, 0.45, -1.0], scale: [0.04, 0.6, 0.04] });
      b.add(body, GEO.cylinder, toon(0xd8b448, { kind: 'metal' }), { pos: [0, 0.75, -0.9], rot: [0.6, 0, 0], scale: [0.12, 0.05, 0.12] });
      // Rubber duck, obviously.
      b.add(body, GEO.sphere, toon(0xffd43a, { kind: 'paint' }), { pos: [0.4, 0.42, 0.85], scale: [0.11, 0.09, 0.13] });
      b.add(body, GEO.sphere, toon(0xffd43a, { kind: 'paint' }), { pos: [0.4, 0.53, 0.92], scale: 0.07 });
      b.add(body, GEO.cone, toon(0xf28c28), { pos: [0.4, 0.53, 1.0], rot: [Math.PI / 2, 0, 0], scale: [0.03, 0.05, 0.03] });
      return 0.24;
    }
    case 'stone': {
      b.add(body, GEO.box, main, { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1.5, 0.5, 2.3] });
      b.add(body, GEO.box, main, { pos: [0, 0.32, 0.85], rot: [-0.3, 0, 0], scale: [1.2, 0.3, 0.5] });
      for (const [x, z, s] of [[0.5, -0.8, 0.3], [-0.6, 0.3, 0.25], [0.2, 0.9, 0.2]] as const)
        b.add(body, GEO.sphereLo, accent, { pos: [x, 0.26, z], scale: [s, 0.08, s] });
      return 0.26;
    }
  }
}

/** What each kart's seat is made of: cushion and frame. */
const SEATS: Record<KartStyle, { pad: number; frame: number }> = {
  logRaft: { pad: 0x5b8c3a, frame: 0x6e4524 },
  barrel: { pad: 0x2f2f33, frame: 0x4d2e17 },
  crate: { pad: 0x3c6e9e, frame: 0x8c6a3c },
  bamboo: { pad: 0xc9b47a, frame: 0x8c9a3c },
  canoe: { pad: 0xe0c060, frame: 0x1d5f52 },
  tire: { pad: 0xffcc1f, frame: 0x3d3d40 },
  bathtub: { pad: 0xf29f3c, frame: 0xd8b448 },
  stone: { pad: 0x5f8f3e, frame: 0x7c776d },
};

/**
 * A bucket seat under the gorilla: a cushion, a reclined backrest with a
 * rolled top, and two posts down into the chassis, so the gorilla sits *in*
 * the kart instead of hovering on it. Sized to the gorilla.
 */
function seat(b: PartBuilder, body: THREE.Group, g: Gorilla, seatY: number): void {
  const { pad, frame } = SEATS[g.kart];
  const padMat = toon(pad, { kind: 'rubber' });
  const frameMat = toon(frame, { kind: 'wood' });
  const w = (0.5 + 0.42 * g.bulk) * g.size;
  // The gorilla sits at z = -0.25; its back is about 0.5 m behind that.
  const backZ = -0.25 - 0.5 * g.size - 0.07;
  b.add(body, GEO.box, frameMat, { pos: [0, seatY - 0.09, -0.3], scale: [w + 0.08, 0.06, 0.78] });
  b.add(body, GEO.box, padMat, { pos: [0, seatY - 0.03, -0.27], scale: [w - 0.06, 0.08, 0.68] });
  // Backrest: frame, cushion and a rolled top, leaning back.
  const lean = -0.22;
  const h = 0.62 * g.size;
  const up = (d: number): [number, number, number] => [0, seatY + 0.02 + Math.cos(lean) * d, backZ + Math.sin(lean) * d];
  b.add(body, GEO.box, frameMat, { pos: up(h / 2), rot: [lean, 0, 0], scale: [w + 0.08, h, 0.07] });
  const [, py, pz] = up(h / 2);
  b.add(body, GEO.box, padMat, { pos: [0, py, pz + 0.06], rot: [lean, 0, 0], scale: [w - 0.06, h - 0.1, 0.07] });
  b.add(body, GEO.cylinder, padMat, { pos: up(h), rot: [0, 0, Math.PI / 2], scale: [0.07, w + 0.1, 0.07] });
  // Posts down into the chassis.
  for (const x of [-1, 1]) {
    b.add(body, GEO.cylinder, frameMat, { pos: [x * (w / 2 - 0.04), seatY - 0.3, -0.3], scale: [0.04, 0.42, 0.04] });
    b.add(body, GEO.cylinder, frameMat, { pos: [x * (w / 2 - 0.04), seatY - 0.2, backZ + 0.02], scale: [0.04, 0.4, 0.04] });
  }
}

/**
 * A stub axle from the hub in under the chassis, with a collar at the hub.
 * It rides with the wheel's suspension (on the wheel node), and does not
 * steer — the front wheels turn on their hubs at its end.
 */
function axle(b: PartBuilder, node: THREE.Group, side: number): void {
  const steel = toon(0x45454b, { kind: 'metal' });
  const inner = 0.22;
  const len = KART.wheelX - inner;
  b.add(node, GEO.cylinder, steel, { pos: [-side * len / 2, 0, 0], rot: [0, 0, Math.PI / 2], scale: [0.05, len, 0.05] });
  b.add(node, GEO.cylinder, steel, { pos: [-side * 0.12, 0, 0], rot: [0, 0, Math.PI / 2], scale: [0.09, 0.07, 0.09] });
  // Where it meets the frame: a block the spring can sit on.
  b.add(node, GEO.box, toon(0x2e2e33, { kind: 'metal' }), { pos: [-side * (len - 0.05), 0, 0], scale: [0.16, 0.12, 0.16] });
}

function wheel(b: PartBuilder, spin: THREE.Group, style: KartStyle, side: number, trim: number): void {
  const r = KART.wheelRadius;
  const axle: [number, number, number] = [0, 0, Math.PI / 2];
  const outward = side * 0.06;
  switch (style) {
    case 'tire':
    case 'bathtub':
      b.add(spin, GEO.torus, toon(0x222225, { kind: 'rubber' }), { pos: [outward, 0, 0], rot: [0, Math.PI / 2, 0], scale: [r * 0.8, r * 0.8, r * 1.4] });
      b.add(spin, GEO.cylinder, toon(trim, { kind: 'paint' }), { pos: [outward, 0, 0], rot: axle, scale: [r * 0.55, 0.2, r * 0.55] });
      // Tread blocks round the tyre, and a hub nut.
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        b.add(spin, GEO.box, toon(0x2c2c30, { kind: 'rubber' }), { pos: [outward, Math.sin(a) * r * 0.985, Math.cos(a) * r * 0.985], rot: [-a, 0, 0], scale: [r * 0.42, r * 0.17, r * 0.05] });
      }
      b.add(spin, GEO.cylinder, toon(0xc9ccd2, { kind: 'metal' }), { pos: [outward + side * 0.11, 0, 0], rot: axle, scale: [r * 0.2, 0.05, r * 0.2] });
      break;
    case 'stone':
    case 'crate':
      b.add(spin, GEO.cylinder, toon(style === 'stone' ? 0x9a958a : 0x7e5632, { kind: style === 'stone' ? 'stone' : 'wood' }), { pos: [outward, 0, 0], rot: axle, scale: [r, 0.28, r] });
      b.add(spin, GEO.cylinder, toon(0x55524b, { kind: 'metal' }), { pos: [outward + side * 0.15, 0, 0], rot: axle, scale: [r * 0.3, 0.04, r * 0.3] });
      b.add(spin, GEO.box, toon(0x55524b, { kind: 'metal' }), { pos: [outward + side * 0.145, 0, 0], scale: [0.02, r * 1.7, 0.06] });
      break;
    default:
      // Coconut wheels: hairy brown shells with three "eyes".
      b.add(spin, GEO.sphere, toon(0x6b4325, { kind: 'bark' }), { pos: [outward, 0, 0], scale: [0.16, r, r] });
      b.add(spin, GEO.cylinder, toon(0xf3ead2), { pos: [outward + side * 0.15, 0, 0], rot: axle, scale: [r * 0.62, 0.02, r * 0.62] });
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        b.add(spin, GEO.sphereLo, toon(0x3a2414), { pos: [outward + side * 0.165, Math.sin(a) * 0.09, Math.cos(a) * 0.09], scale: 0.03 });
      }
  }
}
