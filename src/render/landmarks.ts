/**
 * One big thing to steer by on every track: a gorilla's head carved from a
 * mossy crag, a waterfall in a shaft of light, a lantern-lit treehouse
 * village, the wrecked freighter all the junk came from, burning watchtowers.
 *
 * They stand well off the road where the course points at them, so they grow
 * ahead of you corner after corner. Nothing here is solid: every landmark
 * keeps clear of the band where trees are (`TREE_REACH`), and only trees no
 * kart can touch are left out to make room for it (`Landmark.clears`).
 *
 * All shapes are built once; what moves (water, fire, smoke) moves in its
 * shader. Phones get coarser sculpting of the same silhouettes.
 */

import * as THREE from 'three';
import type { TrackLook } from '../data/tracks/looks.js';
import { Rng } from '../sim/rng.js';
import { type Greens, LEAF, giantTrunk, leafClump } from './flora.js';
import { quality } from './quality.js';
import { noise } from './surfaces.js';
import { GEO, PartBuilder, SHARED, baked, keepUv, toon } from './toon.js';

export interface Landmark {
  group: THREE.Group;
  /** Would scenery standing here be inside it? */
  clears(x: number, z: number): boolean;
}

/** Where each landmark is, a close view of it, and the stretch of road (s) it is best seen from. */
export const SIGHTS: Record<string, { at: [number, number, number]; from: [number, number, number]; s: number }> = {
  'vine-valley': { at: [-8, 18, 152], from: [14, 14, 98], s: 60 },
  'canopy-creek': { at: [14, 13, 160], from: [4, 11, 116], s: 54 },
  'treetop-tangle': { at: [26, 33, -92], from: [4, 38, -56], s: 708 },
  'coconut-cove': { at: [0, 9, -166], from: [-24, 14, -100], s: 636 },
  'lava-run': { at: [-318, 95, -112], from: [-291, 86, -82], s: 570 },
};

type HeightAt = (x: number, z: number) => number;

/** The landmark for a track, or null. */
export function buildLandmark(id: string, look: TrackLook, heightAt: HeightAt): Landmark | null {
  const greens = { dark: look.leafDark, light: look.leafLight };
  switch (id) {
    case 'vine-valley':
      return stand([{ x: -8, z: 152, r: 30 }], (g) => {
        // Turned from the straight enough for the sun to rake across its face.
        const head = gorillaRock(greens);
        head.scale.setScalar(1.25);
        place(g, head, -8, -0.5, 152, 2.6);
      });
    case 'canopy-creek':
      return stand([{ x: 14, z: 158, r: 30 }], (g) => place(g, waterfall(greens), 14, -0.5, 160, Math.PI + 0.1));
    case 'treetop-tangle':
      return stand([{ x: 26, z: -92, r: 16 }], (g) => place(g, treehouses(look, greens), 26, -0.5, -92, 0.9));
    case 'coconut-cove':
      return stand([{ x: 0, z: -166, r: 30 }], (g) => {
        const ship = freighter();
        ship.rotation.set(-0.05, 1.05, 0.17, 'YXZ');
        ship.scale.setScalar(1.2);
        ship.position.set(0, 1.4, -166);
        g.add(ship);
      });
    case 'lava-run':
      return stand(
        [{ x: -318, z: -112, r: 13 }, { x: 226, z: -486, r: 13 }],
        (g) => {
          for (const [x, z, yaw] of [[-318, -112, 0.4], [226, -486, 1.9]] as const) place(g, watchtower(), x, heightAt(x, z) - 0.5, z, yaw);
        },
      );
    default:
      return null;
  }
}

function stand(spots: { x: number; z: number; r: number }[], fill: (g: THREE.Group) => void): Landmark {
  const group = new THREE.Group();
  fill(group);
  return { group, clears: (x, z) => spots.some((s) => Math.hypot(x - s.x, z - s.z) < s.r) };
}

function place(g: THREE.Group, o: THREE.Object3D, x: number, y: number, z: number, yaw: number): void {
  o.position.set(x, y, z);
  o.rotation.y = yaw;
  g.add(o);
}

// ---------------------------------------------------------------- sculpting

const smooth = THREE.MathUtils.smoothstep;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Stone carved from a ball: `shape` gives how far out the surface is in each
 * direction (+Z is the front, which gets the most polygons) and `paint` its
 * colour. Facets are left flat, like chiselled rock.
 */
function carve(
  cols: number,
  rows: number,
  size: THREE.Vector3,
  shape: (d: THREE.Vector3) => number,
  paint: (d: THREE.Vector3, up: number, c: THREE.Color) => void,
): THREE.BufferGeometry {
  const at = (i: number, j: number) => {
    const u = (i / cols) * Math.PI * 2 - Math.PI;
    const az = u - 0.55 * Math.sin(u);
    const el = (0.5 - j / rows) * Math.PI;
    const d = V(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    return { d, p: d.clone().multiplyScalar(shape(d)).multiply(size) };
  };
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const c = new THREE.Color();
  const e1 = V(0, 0, 0);
  const e2 = V(0, 0, 0);
  const tri = (a: ReturnType<typeof at>, b: ReturnType<typeof at>, k: ReturnType<typeof at>) => {
    const n = e1.subVectors(b.p, a.p).cross(e2.subVectors(k.p, a.p));
    if (n.lengthSq() < 1e-9) return;
    n.normalize();
    paint(a.d.clone().add(b.d).add(k.d).normalize(), n.y, c);
    for (const v of [a, b, k]) {
      pos.push(v.p.x, v.p.y, v.p.z);
      nor.push(n.x, n.y, n.z);
      uv.push((v.p.x + v.p.y * 0.3) / 3, (v.p.z + v.p.y) / 3);
      col.push(c.r, c.g, c.b);
    }
  };
  const grid = Array.from({ length: cols + 1 }, (_, i) => Array.from({ length: rows + 1 }, (_, j) => at(i, j)));
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const [a, b, k, l] = [grid[i]![j]!, grid[i + 1]![j]!, grid[i]![j + 1]!, grid[i + 1]![j + 1]!];
      tri(a, k, b);
      tri(b, k, l);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return keepUv(g);
}

/** Cheap lumpiness in a direction, about −1..1. */
const lumps = (d: THREE.Vector3, k: number, seed: number) => Math.sin(d.x * k + seed) * Math.sin(d.y * k * 1.1 + seed * 2.3) * Math.sin(d.z * k * 0.9 + seed * 1.7) + 0.4 * Math.sin(d.x * k * 2.3 + d.y * k * 1.7 + seed);

/** A bump of width `w` radians centred on `c`. */
const bump = (d: THREE.Vector3, c: THREE.Vector3, w: number) => Math.exp(-((Math.acos(Math.min(1, Math.max(-1, d.dot(c)))) / w) ** 2));

/** A mossy crag. */
function crag(seed: number, size: THREE.Vector3, stone: number, moss: number, fineness = 1): THREE.BufferGeometry {
  const base = new THREE.Color(stone);
  const green = new THREE.Color(moss);
  const n = Math.round((quality().rich ? 30 : 13) * fineness);
  return carve(
    n,
    Math.round(n * 0.7),
    size,
    (d) => 1 + lumps(d, 2.6, seed) * 0.16 + lumps(d, 6, seed + 3) * 0.05,
    (d, up, c) => {
      c.copy(base).multiplyScalar(0.72 + 0.2 * (d.y + 0.6) + lumps(d, 9, seed) * 0.07);
      c.lerp(green, 0.9 * smooth((up + d.y) * 0.5 + lumps(d, 5, seed) * 0.12, 0.4, 0.62));
    },
  );
}

/** A vine or rope hanging between points. */
function strand(b: PartBuilder, n: THREE.Object3D, mat: THREE.Material, pts: THREE.Vector3[], r: number, steps = 8): void {
  b.add(n, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), steps, r, 4), mat);
}

const cards = (rich: number, phone: number) => (quality().rich ? rich : phone);

// ---------------------------------------------------------------- vine valley

/** A gorilla's head as big as a hill, carved from the crag it stands in and long since overgrown. Faces +Z. */
function gorillaRock(greens: Greens): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const STONE = 0xe2d3b4;
  const n = (x: number, y: number, z: number) => V(x, y, z).normalize();
  const eyes = [n(0.31, 0.15, 0.94), n(-0.31, 0.15, 0.94)];
  const nostrils = [n(0.1, -0.2, 0.97), n(-0.1, -0.2, 0.97)];
  const cheeks = [n(0.72, -0.08, 0.68), n(-0.72, -0.08, 0.68)];
  const crest = n(0, 1, -0.12);
  const muzzle = n(0, -0.42, 0.9);
  const nose = n(0, -0.16, 0.99);
  const front = (d: THREE.Vector3) => smooth(d.z, 0.25, 0.7);
  /** The parts that go inward, 0..1: painted dark. */
  const hollow = (d: THREE.Vector3) => {
    const mouth = Math.exp(-(((d.y + 0.5 - d.x * d.x * 0.3) / 0.03) ** 2)) * smooth(d.z, 0.62, 0.75);
    return Math.min(1, eyes.reduce((a, e) => a + bump(d, e, 0.19), 0) + nostrils.reduce((a, e) => a + bump(d, e, 0.055), 0) * 0.8 + mouth);
  };
  const shape = (d: THREE.Vector3) => {
    const brow = Math.exp(-(((d.y - 0.4 + Math.abs(d.x) * 0.16) / 0.075) ** 2)) * front(d) * (1 - smooth(Math.abs(d.x), 0.55, 0.85));
    return (
      1 +
      bump(d, crest, 0.55) * 0.34 +
      brow * 0.2 +
      bump(d, muzzle, 0.44) * 0.32 +
      bump(d, nose, 0.2) * 0.07 +
      cheeks.reduce((a, e) => a + bump(d, e, 0.3), 0) * 0.07 -
      hollow(d) * 0.17 +
      lumps(d, 5, 1) * 0.018 * (1 - front(d) * 0.6)
    );
  };
  const face = new THREE.Color(STONE);
  const fur = new THREE.Color(0x6d6a55);
  const moss = new THREE.Color(greens.light).lerp(new THREE.Color(greens.dark), 0.35);
  const rich = quality().rich;
  const head = carve(rich ? 76 : 44, rich ? 60 : 36, V(14, 15, 13), shape, (d, up, c) => {
    // A pale bare face, as on the real thing, in a darker weathered head.
    const bare = Math.max(bump(d, muzzle, 0.5), bump(d, n(0, 0.12, 1), 0.52)) ** 0.7;
    c.copy(fur).lerp(face, smooth(bare, 0.35, 0.62)).multiplyScalar(0.9 + lumps(d, 8, 2) * 0.07);
    c.multiplyScalar(1 - 0.72 * hollow(d));
    c.lerp(moss, (1 - 0.75 * smooth(bare, 0.35, 0.62)) * 0.92 * smooth(up + lumps(d, 6, 5) * 0.14, 0.42, 0.66));
  });
  b.add(g, head, baked('stone'), { pos: [0, 15.5, 0], rot: [0.05, 0, 0] });
  // Eyes, deep under the brow: polished stone that still catches the light.
  for (const s of [1, -1]) {
    b.add(g, GEO.sphere, toon(0xe0b45c, { emissive: 0x2a1c08 }), { pos: [s * 4.0, 17.5, 10.7], scale: [1.35, 1.1, 1.2] });
    b.add(g, GEO.sphere, toon(0x2a2018), { pos: [s * 3.9, 17.45, 11.6], scale: [0.62, 0.7, 0.5] });
    // Heavy lids, so it broods rather than stares.
    b.add(g, GEO.sphere, toon(0x8b8069, { kind: 'stone' }), { pos: [s * 4.05, 18.35, 10.9], rot: [0.25, 0, s * 0.22], scale: [1.75, 0.75, 1.35] });
  }
  // Ears, and shoulders of tumbled rock it rises out of.
  for (const s of [1, -1]) {
    b.add(g, crag(4, V(1.7, 3.2, 2.4), 0x857c68, greens.light, 0.7), baked('stone'), { pos: [s * 13.6, 17, -1.5], rot: [0, s * 0.4, 0] });
    b.add(g, crag(7 + s, V(12, 8.5, 10), 0x8d8470, greens.light), baked('stone'), { pos: [s * 14.5, 0.5, -2] });
    b.add(g, crag(11 + s, V(4.4, 3.4, 4), 0x9a917c, greens.light, 0.7), baked('stone'), { pos: [s * 10, 0.4, 9.5], rot: [0, s, 0] });
  }
  b.add(g, crag(16, V(5, 2.8, 4), 0x948b76, greens.light, 0.7), baked('stone'), { pos: [1.5, 0, 13] });
  // A jungle for a haircut, with creepers down the temples.
  const clump = (v: number) => leafClump(v, cards(150, 36), cards(0.28, 0.36), greens, 1);
  for (const [i, x, y, z, s] of [[0, -4.5, 33, -3, 4.6], [1, 3.5, 34.5, -4, 5.2], [2, -9.5, 27.5, -4, 4], [0, 9.5, 28, -5, 4.4], [1, 0, 32.5, -9, 5], [2, 17, 8.6, -2, 4.6], [1, -18, 8.2, -3, 5]] as const)
    b.add(g, clump(i), LEAF(), { pos: [x, y, z], scale: [s, s * 0.7, s] });
  const vine = toon(0x4d7a34, { kind: 'leaf' });
  const leaf = leafClump(1, cards(10, 5), 0.8, greens, 0);
  for (const [x, z, len] of [[-9.6, 8, 12], [-7.4, 9.8, 6], [8.4, 9.2, 9], [10.8, 6.6, 15], [12.6, 3, 11], [-12.4, 4, 15]] as const) {
    const top = 27 - Math.abs(x) * 0.18;
    const out = (k: number) => V(x * (1 + k * 0.24), top - len * k, z + 1.6 * Math.sin(k * 2.4) + 1.4);
    strand(b, g, vine, [out(-0.15), out(0.3), out(0.65), out(1)], 0.13);
    for (let k = 0.1; k < 1; k += 1.7 / len) {
      const p = out(k);
      b.add(g, leaf, LEAF(), { pos: [p.x, p.y, p.z], scale: 0.75 });
    }
  }
  b.build(false);
  return g;
}

// ---------------------------------------------------------------- canopy creek

/** Light coming down, or glowing round something: additive, soft at its outline. */
function glow(color: number, strength: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { tint: { value: new THREE.Color(color).multiplyScalar(strength) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFace;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vFace = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFace;
      uniform vec3 tint;
      void main() {
        float along = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y) * 0.6);
        gl_FragColor = vec4(tint * along * vFace * vFace, 1.0);
      }`,
  });
}

/** Shared by falling water, fire and smoke: noise scrolled over a card, faded into the haze. */
function moving(body: string, blending: THREE.Blending, uniforms: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
  const additive = blending === THREE.AdditiveBlending;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending,
    fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), noiseMap: { value: noise() }, uTime: SHARED.uTime, ...uniforms },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vSeed;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vSeed = modelMatrix[3].x * 0.13;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vSeed;
      uniform sampler2D noiseMap;
      uniform float uTime;
      #include <fog_pars_fragment>
      void main() {
        ${body}
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        ${additive ? 'gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar * 1.6, vFogDepth);' : '#include <fog_fragment>'}
      }`,
  });
}

/** A waterfall off a mossy horseshoe of cliff into a pool, in the one place the sun gets through. Faces +Z. */
function waterfall(greens: Greens): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const TOP = 27;
  const stone = 0x7d8272;
  // The cliff: ledges of crag stepping up and round the back of the pool.
  for (const [i, x, y, z, w, h, d] of [
    [1, -8.5, 13, -6, 9, 15, 8], [2, 8.5, 12.5, -6, 9, 15.5, 8], [3, 0, 10, -11, 9, 15, 7],
    [4, -18, 8, -1, 9, 12.5, 9], [5, 18, 7, -1, 9, 13.5, 9],
    [6, -23, 2.5, 9, 7, 8, 8], [7, 23, 2.5, 8, 7, 7, 8],
    [8, -10, 1, 5, 4, 3.4, 3.6], [9, 10.5, 0.8, 5.5, 4.4, 3, 3.6], [10, -4.6, 0.2, 13.5, 2.6, 1.8, 2.2], [11, 6.4, 0.2, 14.5, 2.2, 1.5, 2],
  ] as const)
    b.add(g, crag(i * 1.7, V(w, h, d), stone, greens.light, w > 6 ? 1 : 0.7), baked('stone'), { pos: [x, y, z] });
  const clump = (v: number) => leafClump(v, cards(130, 32), cards(0.28, 0.36), greens, 1);
  for (const [v, x, y, z, s] of [[0, -10, 28, -5, 5.4], [1, 10.5, 28, -5, 5.6], [2, -19, 20.5, -1, 5.4], [0, 19, 20, -1, 5.4], [1, -23.5, 10, 9, 4.4], [2, 23.5, 9, 8, 4.4], [1, -12, 14, 3, 2.4], [2, 12.5, 11, 3, 2.6]] as const)
    b.add(g, clump(v), LEAF(), { pos: [x, y, z], scale: [s, s * 0.7, s] });
  const vine = toon(0x3f7034, { kind: 'leaf' });
  for (const [x, z, len] of [[-7.4, 2.4, 13], [-11, 3, 9], [7.8, 2.6, 11], [12, 3, 8], [-16.5, 8, 9], [17, 7.6, 10]] as const) strand(b, g, vine, [V(x, 24, z - 2), V(x * 1.02, 24 - len * 0.5, z), V(x, 24 - len, z + 0.3)], 0.14, 5);
  b.build(false);

  // The fall: two sheets a little apart, curling over the lip.
  const sheet = (w: number, out: number) => {
    const geo = new THREE.PlaneGeometry(w, 1, 8, 14);
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const t = 0.5 - p.getY(i);
      const u = p.getX(i) / (w / 2);
      // Over the lip, then down, spreading as it goes.
      p.setXYZ(i, p.getX(i) * (0.72 + 0.4 * t), t < 0.12 ? TOP - 1 - t * 9 : TOP - 2.1 - (t - 0.12) * ((TOP - 2.1) / 0.88), out - 5 + 6 * Math.sqrt(Math.min(1, t * 2.4)) + (1 - u * u) * 0.9);
    }
    return geo;
  };
  const water = moving(
    /* glsl */ `
        float streak = texture2D(noiseMap, vec2(vUv.x * 1.1 + 0.2, vUv.y * 0.16 + uTime * 0.2)).b;
        float fine = texture2D(noiseMap, vec2(vUv.x * 3.1, vUv.y * 0.35 + uTime * 0.36)).r;
        float white = smoothstep(0.38, 0.72, streak * 0.6 + fine * 0.5 + (1.0 - vUv.y) * 0.12);
        float edge = 1.0 - smoothstep(0.3, 0.5, abs(vUv.x - 0.5) + (fine - 0.5) * 0.16);
        vec3 col = mix(vec3(0.16, 0.5, 0.5), vec3(0.95, 1.02, 1.0), white);
        gl_FragColor = vec4(col, edge * (0.55 + 0.45 * white));`,
    THREE.NormalBlending,
  );
  for (const [w, out, order] of [[9.5, 2.2, 2], [6, 3.3, 3]] as const) {
    const m = new THREE.Mesh(sheet(w, out), water);
    m.renderOrder = order;
    g.add(m);
  }
  // The pool, churned white under the fall.
  const pool = new THREE.Mesh(
    new THREE.CircleGeometry(11.5, 32),
    moving(
      /* glsl */ `
        vec2 p = (vUv - 0.5) * 2.0;
        vec2 q = p - vec2(0.0, 0.5);
        float r = length(q);
        float rings = texture2D(noiseMap, vec2(atan(q.x, q.y) * 0.32, r * 0.7 - uTime * 0.07)).b;
        float foam = smoothstep(0.42, 0.62, rings + 0.42 * (1.0 - smoothstep(0.12, 0.75, r)));
        foam = max(foam, smoothstep(0.86, 0.97, length(p)) * 0.7);
        gl_FragColor = vec4(mix(vec3(0.1, 0.36, 0.34), vec3(0.88, 0.98, 0.94), foam), 0.92 * (1.0 - smoothstep(0.96, 1.0, length(p))));`,
      THREE.NormalBlending,
    ),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0, 0.35, 7.5);
  pool.renderOrder = 1;
  g.add(pool);
  // Spray hanging at the foot.
  const mist = moving(
    /* glsl */ `
        vec2 p = (vUv - 0.5) * 2.0;
        float n = texture2D(noiseMap, vUv * vec2(0.7, 0.5) + vec2(vSeed, -uTime * 0.05)).r;
        gl_FragColor = vec4(vec3(0.9, 1.0, 0.95), 0.55 * smoothstep(0.25, 0.8, n) * (1.0 - smoothstep(0.25, 1.0, length(p))));`,
    THREE.NormalBlending,
  );
  for (const [x, z, s] of [[-2.5, 6, 11], [3, 7.2, 10]] as const) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.75), mist);
    m.position.set(x, s * 0.3, z);
    m.renderOrder = 4;
    g.add(m);
  }
  const light = glow(0xfff0b8, 0.17);
  for (const [x, r0, r1, lean] of [[2, 5, 10, -0.16], [-3, 2.4, 5, -0.1]] as const) {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, 46, 18, 1, true), light);
    shaft.position.set(x, 23, 7);
    shaft.rotation.z = lean;
    shaft.renderOrder = 5;
    g.add(shaft);
  }
  return g;
}

// ---------------------------------------------------------------- treetop tangle

/** Huts, decks and rope bridges round three giant trunks, hung with lanterns. */
function treehouses(look: TrackLook, greens: Greens): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const rng = new Rng(19);
  const rich = quality().rich;
  const wood = (c: number) => toon(c, { kind: 'wood' });
  const timber = wood(0x8a5c34);
  const rope = wood(0xd2b986);
  const thatch = toon(0xd3a24e, { kind: 'fur' });
  const shade = toon(0xa87a36, { kind: 'fur' });
  const lit = toon(0xffc45a, { emissive: 0xffa02e });
  const TRUNKS = [
    { x: 0, z: 0, top: 52, r: 3 },
    { x: 11.5, z: -5, top: 45, r: 2.5 },
    { x: -9.5, z: -8.5, top: 47, r: 2.6 },
  ];
  for (const t of TRUNKS) b.add(g, giantTrunk(t.top, t.r, rich ? 1 : 0, 0x6f5138, look.verge, 1.8), baked('bark'), { pos: [t.x, 0, t.z], scale: [t.r, t.top, t.r] });
  const lantern = (x: number, y: number, z: number, s = 0.42) => {
    b.add(g, GEO.sphereLo, lit, { pos: [x, y, z], scale: [s, s * 1.25, s] });
    b.add(g, GEO.cylinder, timber, { pos: [x, y + s * 1.25, z], scale: [s * 0.55, s * 0.4, s * 0.55] });
  };
  /** A round deck about trunk `t` at height `y`, with a railing and a hut to one side. */
  const house = (t: (typeof TRUNKS)[number], y: number, turn: number, size: number, hut: boolean) => {
    const R = t.r + 2.7 * size;
    b.add(g, GEO.hull, wood(0xb27a44), { pos: [t.x, y, t.z], scale: [R, 0.4, R] });
    b.add(g, GEO.hull, timber, { pos: [t.x, y - 0.5, t.z], scale: [R * 0.8, 0.7, R * 0.8] });
    const posts = rich ? 14 : 9;
    for (let i = 0; i < posts; i++) {
      const a = (i / posts) * Math.PI * 2;
      b.add(g, GEO.box, timber, { pos: [t.x + Math.cos(a) * R * 0.95, y + 0.8, t.z + Math.sin(a) * R * 0.95], scale: [0.18, 1.4, 0.18] });
      // Struts under it, back to the trunk.
      if (i % 3 === 0) strand(b, g, timber, [V(t.x + Math.cos(a) * R * 0.85, y - 0.5, t.z + Math.sin(a) * R * 0.85), V(t.x + Math.cos(a) * t.r * 0.9, y - 3.4, t.z + Math.sin(a) * t.r * 0.9)], 0.17, 1);
    }
    b.add(g, new THREE.TorusGeometry(1, 0.012, 4, posts * 2), rope, { pos: [t.x, y + 1.4, t.z], rot: [Math.PI / 2, 0, 0], scale: [R * 0.95, R * 0.95, 8] });
    if (hut) {
      const hx = t.x + Math.cos(turn) * (t.r + 1.5 * size);
      const hz = t.z + Math.sin(turn) * (t.r + 1.5 * size);
      const w = 2.5 * size;
      b.add(g, GEO.hull, wood(0xc99a5e), { pos: [hx, y + 1.7 * size, hz], scale: [w, 3.2 * size, w] });
      b.add(g, GEO.cone, shade, { pos: [hx, y + 4.2 * size, hz], scale: [w * 1.55, 2.4 * size, w * 1.55] });
      b.add(g, GEO.cone, thatch, { pos: [hx, y + 5.3 * size, hz], scale: [w * 1.12, 2.6 * size, w * 1.12] });
      b.add(g, GEO.cone, thatch, { pos: [hx, y + 6.5 * size, hz], scale: [w * 0.6, 2.2 * size, w * 0.6] });
      // Windows lit from inside, all the way round the outside.
      for (const a of [-1.25, -0.42, 0.42, 1.25]) {
        const c = turn + a;
        b.add(g, GEO.box, timber, { pos: [hx + Math.cos(c) * w * 0.99, y + 1.9 * size, hz + Math.sin(c) * w * 0.99], rot: [0, -c + Math.PI / 2, 0], scale: [1.15 * size, 1.4 * size, 0.2] });
        b.add(g, GEO.box, lit, { pos: [hx + Math.cos(c) * w * 1.03, y + 1.9 * size, hz + Math.sin(c) * w * 1.03], rot: [0, -c + Math.PI / 2, 0], scale: [0.85 * size, 1.1 * size, 0.16] });
      }
    }
    for (let i = 0; i < 4; i++) {
      const a = turn + 0.8 + (i / 4) * Math.PI * 2;
      lantern(t.x + Math.cos(a) * R, y - 0.7, t.z + Math.sin(a) * R);
    }
  };
  const [a, c, d] = TRUNKS as [(typeof TRUNKS)[number], (typeof TRUNKS)[number], (typeof TRUNKS)[number]];
  house(a, 30, 0.9, 1.25, true);
  house(a, 41, 2.6, 0.95, true);
  house(c, 26.5, 0.2, 1.1, true);
  house(c, 36, -0.8, 0.85, true);
  house(d, 28, 2.4, 1.15, true);
  house(d, 38, 1.7, 0.8, false);
  /** A sagging bridge of planks between two decks, lanterns strung along it. */
  const bridge = (p: THREE.Vector3, q: THREE.Vector3) => {
    const sag = (k: number) => p.clone().lerp(q, k).setY(p.y + (q.y - p.y) * k - 4 * k * (1 - k) * 1.3);
    const yaw = Math.atan2(q.x - p.x, q.z - p.z);
    const count = Math.round(p.distanceTo(q) / 0.8);
    for (let i = 0; i <= count; i++) {
      const s = sag(i / count);
      b.add(g, GEO.box, wood(0xc08a50), { pos: [s.x, s.y, s.z], rot: [0, yaw, 0], scale: [1.7, 0.12, 0.55] });
    }
    for (const side of [-0.85, 0.85]) {
      const off = V(Math.cos(yaw) * side, 1.1, -Math.sin(yaw) * side);
      strand(b, g, rope, [0, 0.25, 0.5, 0.75, 1].map((k) => sag(k).add(off)), 0.07, 8);
    }
    for (const k of [0.25, 0.5, 0.75]) {
      const s = sag(k);
      lantern(s.x, s.y - 0.75, s.z, 0.36);
    }
  };
  bridge(V(5.6, 30.2, -2.4), V(6.6, 26.7, -3));
  bridge(V(3.6, 41.2, -2), V(7.6, 36.2, -3.4));
  bridge(V(-4.8, 30.2, -4), V(-5, 28.2, -5.4));
  bridge(V(-3.2, 41.2, -3), V(-6, 38.2, -5.6));
  // Crowns, well above the roofs.
  for (const t of TRUNKS)
    for (let i = 0; i < 4; i++) {
      const w = i * 1.6 + t.x;
      const s = rng.range(5, 6.6);
      b.add(g, leafClump(i % 3, cards(180, 44), cards(0.24, 0.34), greens, 1), LEAF(), { pos: [t.x + Math.cos(w) * 4.6, t.top + rng.range(-1, 2.6), t.z + Math.sin(w) * 4.6], scale: [s, s * 0.6, s] });
    }
  b.build(false);
  return g;
}

// ---------------------------------------------------------------- coconut cove

/** The wreck the whole field built their karts from: a rusting freighter, bow up the beach (+Z), its boxes sliding off. */
function freighter(): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const rng = new Rng(8);
  const LEN = 58;
  const BEAM = 6.4;
  const rich = quality().rich;
  const nu = rich ? 36 : 18;
  const nv = rich ? 12 : 8;
  /** Half-width of the hull at `t` (stern 0, bow 1) and depth `v` (deck 0, keel 1). */
  const half = (t: number, v: number) => {
    const bow = t > 0.72 ? Math.sqrt(Math.max(0, 1 - ((t - 0.72) / (0.28 - 0.055 * v * 1.4)) ** 2.2)) : 1;
    const stern = 0.72 + 0.28 * smooth(t, 0, 0.14);
    return BEAM * bow * stern * Math.sqrt(Math.max(0, 1 - v ** 5)) * (1 - 0.12 * v);
  };
  const deckY = (t: number) => 5.4 + 3.6 * smooth(t, 0.7, 1) ** 1.3 + 1.2 * (1 - smooth(t, 0, 0.16));
  const KEEL = -5;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const rust = new THREE.Color(0xa8552a);
  for (const side of [1, -1]) {
    const first = pos.length / 3;
    for (let i = 0; i <= nu; i++) {
      const t = i / nu;
      const top = deckY(t);
      for (let j = 0; j <= nv; j++) {
        const v = j / nv;
        const y = top + (KEEL - top) * v;
        // Flared at the bow, and raked: the stem leans out over the beach.
        const z = -LEN / 2 + t * LEN + smooth(t, 0.8, 1) * (1 - v) * 4.5;
        const x = half(Math.min(t, 0.999), v) * side;
        pos.push(x, y, z);
        uv.push(z / 3, y / 3);
        const streak = Math.sin(i * 7.3 + side) * Math.sin(i * 2.9) + 0.4 * Math.sin(j * 2.1 + i);
        if (y > top - 0.8) c.set(0xe9dfc8);
        else if (y < 0.2) c.set(0x8e3b2c);
        else c.set(0x2f6f86);
        c.lerp(rust, Math.min(0.85, Math.max(0, streak * 0.75 + v * 0.4 - 0.1)));
        c.multiplyScalar(0.9 + 0.12 * Math.sin(i * 5.1 + j * 3.7));
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = first + i * (nv + 1) + j;
        const q = a + nv + 1;
        idx.push(...(side > 0 ? [a, q, a + 1, q, q + 1, a + 1] : [a, a + 1, q, q, a + 1, q + 1]));
      }
  }
  // Deck and transom.
  const deck = pos.length / 3;
  for (let i = 0; i <= nu; i++) {
    const t = i / nu;
    for (const side of [1, -1]) {
      pos.push(half(Math.min(t, 0.999), 0) * side, deckY(t) - 0.7, -LEN / 2 + t * LEN + smooth(t, 0.8, 1) * 4.5);
      uv.push(side * 2, i);
      c.set(0x9a6a48).multiplyScalar(0.9 + 0.1 * Math.sin(i * 3));
      col.push(c.r, c.g, c.b);
    }
    if (i < nu) idx.push(deck + i * 2, deck + i * 2 + 1, deck + i * 2 + 2, deck + i * 2 + 1, deck + i * 2 + 3, deck + i * 2 + 2);
  }
  for (let j = 0; j < nv; j++) {
    const l = (nu + 1) * (nv + 1);
    idx.push(j, j + 1, l + j, l + j, j + 1, l + j + 1);
  }
  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hull.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  hull.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  hull.setIndex(idx);
  hull.computeVertexNormals();
  b.add(g, keepUv(hull), baked('stone'));

  // Superstructure at the stern, funnel with a banana-yellow band, wheelhouse windows.
  const white = toon(0xe8e0cc, { kind: 'matte' });
  const rusty = toon(0xa05a34);
  const dark = toon(0x22303a, { kind: 'paint' });
  const y0 = 5;
  b.add(g, GEO.box, white, { pos: [0, y0 + 2, -19], scale: [10.4, 4.2, 11] });
  b.add(g, GEO.box, white, { pos: [0, y0 + 5.6, -18.5], scale: [9, 3.2, 8] });
  b.add(g, GEO.box, white, { pos: [0, y0 + 8.7, -17.4], scale: [10.8, 3, 5.4] });
  b.add(g, GEO.box, rusty, { pos: [0, y0 + 10.35, -17.4], scale: [11.4, 0.3, 6] });
  b.add(g, GEO.box, dark, { pos: [0, y0 + 9, -14.66], scale: [9.8, 1.1, 0.14] });
  for (const s of [-1, 1]) {
    b.add(g, GEO.box, dark, { pos: [s * 5.42, y0 + 9, -17.4], scale: [0.14, 1.1, 4.4] });
    for (let i = 0; i < 4; i++) b.add(g, GEO.cylinder, dark, { pos: [s * 5.22, y0 + 2.6, -22.5 + i * 2.4], rot: [0, 0, Math.PI / 2], scale: [0.45, 0.1, 0.45] });
    for (const y of [4.3, 7.4]) b.add(g, GEO.box, rusty, { pos: [s * 5, y0 + y, -18.6], scale: [0.5, 0.2, 9] });
  }
  b.add(g, GEO.hull, rusty, { pos: [0, y0 + 11, -22], rot: [-0.12, 0, 0], scale: [1.8, 7, 2.2] });
  b.add(g, GEO.hull, toon(0xffd23a, { kind: 'paint' }), { pos: [0, y0 + 12, -22.1], rot: [-0.12, 0, 0], scale: [1.88, 1.9, 2.28] });
  b.add(g, GEO.hull, toon(0x2a2624), { pos: [0, y0 + 14.4, -22.4], rot: [-0.12, 0, 0], scale: [1.95, 0.5, 2.35] });
  b.add(g, GEO.cylinder, rusty, { pos: [0, y0 + 13.5, -16], scale: [0.16, 6.5, 0.16] });

  // Two derricks, one fallen askew.
  for (const [z, tilt, boom] of [[-9, 0.04, 0.9], [11.5, -0.14, 0.5]] as const) {
    b.add(g, GEO.cylinder, toon(0xd8a83c, { kind: 'paint' }), { pos: [tilt * -6, y0 + 6, z], rot: [0, 0, tilt], scale: [0.36, 13, 0.36] });
    b.add(g, GEO.box, toon(0xd8a83c, { kind: 'paint' }), { pos: [0, y0 + 11, z], rot: [0, 0, tilt], scale: [5, 0.4, 0.4] });
    const tip = V(3.8 * boom, y0 + 10.5, z + 8.4);
    strand(b, g, toon(0xc08a30, { kind: 'paint' }), [V(0, y0 + 1.6, z + 0.4), tip], 0.22, 1);
    strand(b, g, toon(0x3a3632), [V(tilt * -12, y0 + 12.2, z), tip, V(tip.x, tip.y - 4, tip.z)], 0.07, 4);
  }

  // Cargo: painted boxes, still stacked aft, slipping to the low side forward.
  const PAINT = [0xd6452f, 0x2f8fb0, 0xf0b52e, 0x5da047, 0xe8dcc0, 0xc56a2c];
  const box = (x: number, y: number, z: number, i: number, rot: [number, number, number] = [0, 0, 0]) => {
    const mat = toon(PAINT[i % PAINT.length]!, { kind: 'paint' });
    b.add(g, GEO.box, mat, { pos: [x, y, z], rot, scale: [2.5, 2.5, 5.8] });
    // Corrugation, as a few raised ribs.
    if (rich) for (let k = -2; k <= 2; k++) b.add(g, GEO.box, mat, { pos: [x, y, z + k * 1.05 * Math.cos(rot[1])], rot, scale: [2.62, 2.2, 0.3] });
  };
  let i = 0;
  for (const z of [-4.8, 2]) for (const x of [-3.7, -1.1, 1.5, 4.1]) for (let k = 0; k < (Math.abs(x) < 2 ? 2 : 1) + (rng.next() < 0.4 ? 1 : 0); k++) box(x, 6 + k * 2.55, z, i++);
  box(-4.4, 6.6, 9, 0, [0, 0.35, 0.1]);
  box(-6.2, 6.4, 15, 2, [0.12, 0.7, 0.5]);
  box(1, 6, 16.6, 4, [0, -0.25, 0]);
  // Overboard, lying in the shallows.
  box(-12.5, 0.4, 6, 1, [0.2, 0.9, 0.3]);
  box(-15, 0.6, 14, 5, [-0.1, 0.2, -0.25]);
  box(12, 1.6, 19, 3, [0.15, -0.6, 0.2]);

  // A hole torn in the bow, anchor chain, and a name.
  for (const s of [-1, 1]) {
    b.add(g, GEO.sphereLo, toon(0x1a1614), { pos: [s * 5.1, 2.6, 15.5], rot: [0, s * 0.3, 0.3], scale: [0.9, 1.5, 2.6] });
    strand(b, g, toon(0x3a3430), [V(s * 3, 7, 26), V(s * 4.2, 3, 27), V(s * 5.4, -1, 30)], 0.16, 4);
  }
  b.build(false);
  return g;
}

// ---------------------------------------------------------------- lava run

/** A tall timber lookout, alight, trailing smoke across the sky. */
function watchtower(): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const char = toon(0x3a2a24, { kind: 'wood' });
  const timber = toon(0x7a5036, { kind: 'wood' });
  const ember = toon(0xff7a2a, { emissive: 0xff4a10 });
  const H = 25;
  const at = (s: number, t: number, y: number) => {
    const w = 5.2 - (y / H) * 2.4;
    return V(s * w, y, t * w);
  };
  const beam = (p: THREE.Vector3, q: THREE.Vector3, r: number, mat = timber) => strand(b, g, mat, [p, q], r, 1);
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const;
  corners.forEach(([sx, sz], i) => {
    beam(at(sx, sz, -3), at(sx, sz, H), 0.42);
    const [tx, tz] = corners[(i + 1) % 4]!;
    for (let y = 1; y < H - 1; y += 8) {
      beam(at(sx, sz, y), at(tx, tz, y), 0.22);
      beam(at(sx, sz, y), at(tx, tz, y + 8 > H ? H : y + 8), 0.17, y > 10 ? char : timber);
      beam(at(tx, tz, y), at(sx, sz, y + 8 > H ? H : y + 8), 0.17, y > 10 ? char : timber);
    }
  });
  // Lookout: deck, rail, posts and a thatched roof half gone.
  b.add(g, GEO.box, char, { pos: [0, H, 0], scale: [9, 0.6, 9] });
  for (const [sx, sz] of corners) b.add(g, GEO.box, char, { pos: [sx * 3.7, H + 2.6, sz * 3.7], scale: [0.4, 5, 0.4] });
  for (const s of [-1, 1]) {
    b.add(g, GEO.box, char, { pos: [0, H + 1.5, s * 4.1], scale: [8.6, 0.3, 0.25] });
    b.add(g, GEO.box, char, { pos: [s * 4.1, H + 1.5, 0], scale: [0.25, 0.3, 8.6] });
  }
  const roof = new THREE.ConeGeometry(1, 1, 4, 1, false, 0.6, Math.PI * 1.55);
  b.add(g, roof, toon(0x4a3020, { kind: 'fur' }), { pos: [0, H + 7, 0], rot: [0, Math.PI / 4, 0], scale: [7.2, 4.4, 7.2] });
  b.add(g, GEO.box, ember, { pos: [0, H + 0.5, 0], scale: [6.4, 0.5, 6.4] });
  for (const [sx, sz] of corners) b.add(g, GEO.box, ember, { pos: [sx * 3.7, H + 5, sz * 3.7], scale: [0.46, 0.6, 0.46] });
  b.build(false);

  // Fire: a ring of cards, each a tongue of scrolling noise.
  const fire = moving(
    /* glsl */ `
        float t = uTime * 0.55 + vSeed;
        vec2 q = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        float n = texture2D(noiseMap, vec2(q.x * 0.22 + vSeed, q.y * 0.3 - t)).r * 0.65 + texture2D(noiseMap, vec2(q.x * 0.5, q.y * 0.6 - t * 1.7)).b * 0.35;
        float body = (1.0 - q.y) * 1.15 - abs(q.x) * (0.55 + q.y * 0.9) + (n - 0.5) * 1.7 * (0.35 + q.y);
        float a = smoothstep(0.02, 0.45, body) * smoothstep(0.0, 0.08, q.y);
        vec3 col = mix(vec3(0.85, 0.09, 0.0), vec3(1.0, 0.42, 0.05), smoothstep(0.1, 0.55, body));
        col = mix(col, vec3(1.0, 0.86, 0.36), smoothstep(0.5, 0.95, body));
        gl_FragColor = vec4(col * a * glow, 1.0);`,
    THREE.AdditiveBlending,
    { glow: { value: quality().rich ? 1.15 : 1 } },
  );
  fire.fragmentShader = `uniform float glow;\n${fire.fragmentShader}`;
  flames(g, fire, [[0, H + 0.6, 0, 12, 15, 0], [0, H + 0.6, 0, 12, 15, Math.PI / 2], [0, H + 0.6, 0, 11, 12, Math.PI / 4], [0, H + 0.6, 0, 11, 12, -Math.PI / 4], [3, 14, 3, 5, 7, 0.5], [-3.4, 8, 3, 4.4, 6, 2]]);
  // Smoke: a leaning plume, lit from below.
  const smoke = moving(
    /* glsl */ `
        vec2 q = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        float t = uTime * 0.045;
        float n = texture2D(noiseMap, vec2(q.x * 0.3 + vSeed, q.y * 0.8 - t)).r * 0.6 + texture2D(noiseMap, vec2(q.x * 0.6 + 0.4, q.y * 1.7 - t * 1.9)).b * 0.4;
        float body = 1.0 - abs(q.x) * 1.15 + (n - 0.55) * 1.3;
        float a = smoothstep(0.15, 0.6, body) * smoothstep(0.0, 0.1, q.y) * (1.0 - smoothstep(0.5, 1.0, q.y));
        vec3 col = mix(vec3(0.05, 0.035, 0.045), vec3(0.17, 0.12, 0.13), n);
        col += vec3(0.9, 0.24, 0.04) * (1.0 - smoothstep(0.0, 0.3, q.y)) * 0.5;
        gl_FragColor = vec4(col, a * 0.85);`,
    THREE.NormalBlending,
  );
  const plume = new THREE.PlaneGeometry(1, 1, 1, 12);
  const p = plume.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5;
    p.setXYZ(i, p.getX(i) * (9 + t * 26) + t * t * 22, H + 6 + t * 62, 0);
  }
  for (const [i, yaw] of [0.2, 0.2 + Math.PI / 2].entries()) {
    const m = new THREE.Mesh(plume, smoke);
    m.rotation.y = yaw;
    m.renderOrder = 2 + i;
    g.add(m);
  }
  return g;
}

/** Upright fire cards merged into one mesh: `[x, y, z, width, height, yaw]`. */
function flames(g: THREE.Group, mat: THREE.Material, list: readonly (readonly [number, number, number, number, number, number])[]): void {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  list.forEach(([x, y, z, w, h, yaw], i) => {
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      pos.push(x + Math.cos(yaw) * (u - 0.5) * w, y + v * h, z - Math.sin(yaw) * (u - 0.5) * w);
      uv.push(u, v);
    }
    const k = i * 4;
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 5;
  g.add(m);
}
