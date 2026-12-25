/**
 * Lava Run's set-pieces: the mountain, the sea, the lava, the crater, the huts.
 *
 * - **Terrain** is the sim's terrain grid, coloured by height: black rock at
 *   the summit, ash, then jungle green, then sand at the shore.
 * - **Lava** is one long strip draped over the road and its banks for the
 *   whole course. A shader cuts it off at the sim's lava front each frame, so
 *   the flow on screen is exactly the flow that kills. The front edge glows
 *   hottest; behind it the crust churns.
 * - **Huts** line the road, thicker toward the village at the bottom; the
 *   lava chars them as it passes.
 */

import * as THREE from 'three';
import { Rng } from '../sim/rng.js';
import { type Terrain, terrainHeight } from '../sim/terrain.js';
import { type Track, WALL_THICK } from '../sim/track.js';
import type { TrackLook } from '../data/tracks/looks.js';
import { rock } from './flora.js';
import { type GroundKind, LAVA_GLSL, groundUv, lavaGlow, lavaMaterial, terrainMaterial, waterMaterial } from './ground.js';
import { radialTexture } from './itemsView.js';
import { Scatter } from './scatter.js';
import { noise } from './surfaces.js';
import { GEO, PartBuilder, toon } from './toon.js';

export interface VolcanoView {
  group: THREE.Group;
  /** Lava front (sim `s`), time, and where the crater is for effects. */
  update(front: number, time: number): void;
  crater: THREE.Vector3;
}

export function buildVolcanoView(track: Track, terrain: Terrain, look: TrackLook, scatter: Scatter): VolcanoView {
  const group = new THREE.Group();
  group.add(terrainMesh(track, terrain));
  boulders(track, terrain, look, scatter);
  group.add(ocean(terrain, look));
  const lava = lavaStrip(track, terrain);
  group.add(lava.mesh);
  const crater = craterAndSmoke(track, terrain);
  group.add(crater.group);
  const huts = hutRow(track, terrain);
  group.add(huts.group);
  return {
    group,
    crater: crater.at,
    update(front: number, time: number) {
      lava.uniforms.front!.value = front;
      lava.uniforms.time!.value = time;
      crater.update(time);
      huts.update(front, time);
    },
  };
}

/** The volcano's colours by height: rock at the summit, ash, jungle, sand at the shore. */
function volcanoColour(y: number, c: THREE.Color): void {
  const rock = new THREE.Color(0x564c49);
  const ash = new THREE.Color(0x8a7468);
  const green = new THREE.Color(0x5a5a30);
  const sand = new THREE.Color(0xa88468);
  if (y > 95) c.copy(ash).lerp(rock, Math.min(1, (y - 95) / 30));
  else if (y > 45) c.copy(green).lerp(ash, (y - 45) / 50);
  else if (y > 3) c.copy(green);
  else c.copy(sand).lerp(green, Math.max(0, y / 3));
}

/**
 * The terrain's points, with those under the road drawn a little lower. Road
 * and ground share a height there, and the ground's coarse triangles would
 * otherwise poke through the road's edge as a row of teeth. Only the drawing
 * changes: the sim keeps its own copy.
 */
function tuckedUnder(track: Track, t: Terrain): Float32Array {
  const out = t.vertices.slice();
  for (const k of track.samples) {
    if (!k.road) continue;
    const hw = k.halfWidth + WALL_THICK;
    const reach = hw + 1;
    for (let iz = Math.max(0, Math.floor((k.p.z - reach - t.z0) / t.dx)); iz < t.nz && t.z0 + iz * t.dx <= k.p.z + reach; iz++)
      for (let ix = Math.max(0, Math.floor((k.p.x - reach - t.x0) / t.dx)); ix < t.nx && t.x0 + ix * t.dx <= k.p.x + reach; ix++) {
        const dx = t.x0 + ix * t.dx - k.p.x;
        const dz = t.z0 + iz * t.dx - k.p.z;
        if (Math.abs(dx * k.t.x + dz * k.t.z) > 1 || Math.abs(dx * k.r.x + dz * k.r.z) > hw) continue;
        const i = (iz * t.nx + ix) * 3 + 1;
        const road = k.p.y + (dx * k.r.x + dz * k.r.z) * k.r.y;
        // A road passing well overhead is no reason to dig.
        if (Math.abs(road - t.vertices[i]!) < 2.5) out[i] = Math.min(out[i]!, road - 0.9);
      }
  }
  return out;
}

/** A terrain grid as a mesh, coloured by `colour(height)`; steep ground shows bare rock. */
export function terrainMesh(track: Track, t: Terrain, colour: (y: number, c: THREE.Color) => void = volcanoColour, rockColor = 0x564c49, kind: GroundKind = 'volcano'): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(tuckedUnder(track, t), 3));
  geo.setIndex(new THREE.BufferAttribute(t.indices, 1));
  geo.computeVertexNormals();
  const colors = new Float32Array(t.vertices.length);
  const c = new THREE.Color();
  const rock = new THREE.Color(rockColor);
  const normals = geo.attributes.normal as THREE.BufferAttribute;
  const rng = new Rng(17);
  const strata = new THREE.Color();
  for (let i = 0; i < t.vertices.length / 3; i++) {
    const y = t.vertices[i * 3 + 1]!;
    colour(y, c);
    // Steep ground shows bare rock; a little noise so it is not banded.
    const steep = 1 - normals.getY(i);
    // Strata: bands of lighter and darker rock across the steep faces.
    const band = 0.88 + 0.16 * Math.sin(y * 1.1 + Math.sin(t.vertices[i * 3]! * 0.05) * 2);
    c.lerp(strata.copy(rock).multiplyScalar(band), 0.85 * THREE.MathUtils.smoothstep(steep, 0.12, 0.34));
    c.multiplyScalar(rng.range(0.96, 1.04));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // World-space UVs for a noise texture, so the slopes are not one flat colour.
  const uv = new Float32Array((t.vertices.length / 3) * 2);
  for (let i = 0; i < t.vertices.length / 3; i++) {
    uv[i * 2] = groundUv(t.vertices[i * 3]!);
    uv[i * 2 + 1] = groundUv(t.vertices[i * 3 + 2]!);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const mesh = new THREE.Mesh(geo, terrainMaterial(kind));
  mesh.receiveShadow = true;
  return mesh;
}

/** Boulders strewn over the bare upper slopes, half sunk in the ash. */
function boulders(track: Track, terrain: Terrain, look: TrackLook, scatter: Scatter): void {
  const rng = new Rng(63);
  const list: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let i = 0; i < 900 && list.length < 260; i++) {
    const x = terrain.x0 + rng.next() * terrain.nx * terrain.dx;
    const z = terrain.z0 + rng.next() * terrain.nz * terrain.dx;
    const y = terrainHeight(terrain, x, z);
    if (Number.isNaN(y) || y < 30) continue;
    const near = track.project({ x, y, z });
    if (Math.abs(near.lateral) < track.at(near.s).halfWidth + 4) continue;
    const sc = rng.range(0.8, 3.2);
    q.setFromEuler(new THREE.Euler(rng.next(), rng.next() * 6, rng.next()));
    m.compose(new THREE.Vector3(x, y - sc * 0.3, z), q, new THREE.Vector3(sc * 1.2, sc * 0.8, sc));
    list.push(m.clone());
  }
  const make = (detail: 0 | 2) => {
    const b = new PartBuilder();
    const node = new THREE.Object3D();
    rock(b, node, detail, { dark: look.leafDark, light: look.leafLight }, 0x5a4a44, 0.15);
    return b.geometries(node);
  };
  scatter.add({ near: make(2), far: make(0) }, list, { cell: 80, cast: true, receive: true, lod: 60 });
}

export function ocean(t: Terrain, look: TrackLook): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(4000, 4000),
    waterMaterial({ shallow: look.waterShallow, deep: look.waterDeep, opacity: 0.86, terrain: t }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(t.x0 + (t.nx * t.dx) / 2, 0.4, t.z0 + (t.nz * t.dx) / 2);
  mesh.receiveShadow = true;
  return mesh;
}

/** The lava flow along the course, cut off at the front by a shader. */
function lavaStrip(track: Track, terrain: Terrain): { mesh: THREE.Mesh; uniforms: Record<string, THREE.IUniform> } {
  const COLS = 14;
  const pos: number[] = [];
  const along: number[] = [];
  const across: number[] = [];
  const idx: number[] = [];
  const n = track.samples.length;
  for (let i = 0; i < n; i++) {
    const k = track.samples[i]!;
    const spread = k.halfWidth + 14;
    for (let j = 0; j <= COLS; j++) {
      const lat = -spread + (2 * spread * j) / COLS;
      const p = track.pointAt(k.s, lat);
      // On the road: just over it. Beyond: over the ground, but never far
      // below the road (it spills down the slope, it does not hang in the air).
      let y = p.y + 0.3;
      if (Math.abs(lat) > k.halfWidth + 0.6) {
        const g = terrainHeight(terrain, p.x, p.z);
        y = Number.isNaN(g) ? p.y + 0.3 : Math.max(g + 0.25, Math.min(p.y + 0.3, g + 3));
      }
      pos.push(p.x, y, p.z);
      along.push(k.s);
      across.push(Math.abs(lat) / spread);
    }
  }
  const row = COLS + 1;
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < COLS; j++) {
      const a = i * row + j;
      idx.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
  geo.setAttribute('across', new THREE.Float32BufferAttribute(across, 1));
  geo.setIndex(idx);
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    { front: { value: -1e9 }, time: { value: 0 }, glow: { value: lavaGlow() } },
  ]) as Record<string, THREE.IUniform>;
  uniforms.noiseMap = { value: noise() };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float along;
      attribute float across;
      varying float vAlong;
      varying float vAcross;
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vAlong = along;
        vAcross = across;
        vWorld = position;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float front;
      uniform float time;
      varying float vAlong;
      varying float vAcross;
      varying vec3 vWorld;
      uniform float glow;
      ${LAVA_GLSL}
      #include <fog_pars_fragment>
      void main() {
        float behind = front - vAlong;
        // The flow front bulges forward in the middle, in slow lobes.
        float lobes = texture2D(noiseMap, vWorld.xz / 26.0).r - 0.5;
        float edge = behind + (1.0 - vAcross * vAcross) * 4.0 + lobes * 5.0;
        if (edge < 0.0) discard;
        // Fresh and mostly molten at the front, crusting over behind.
        float heat = 1.0 - smoothstep(0.0, 55.0, behind) * 0.85;
        vec3 col = lavaAt(vWorld.xz, vec2(1.2, 0.4), time, heat, glow);
        // The leading edge is white-hot.
        col = mix(vec3(1.0, 0.42, 0.07) * glow, col, smoothstep(0.0, 2.2, edge));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

/** The crater: a glowing lava lake and a column of smoke billowing out. */
function craterAndSmoke(track: Track, terrain: Terrain): { group: THREE.Group; at: THREE.Vector3; update(time: number): void } {
  const g = new THREE.Group();
  const h = terrainHeight(terrain, 0, 0);
  const at = new THREE.Vector3(0, Number.isNaN(h) ? track.samples[0]!.p.y + 20 : h + 1.5, 0);
  const lake = new THREE.Mesh(new THREE.CircleGeometry(30, 32), lavaMaterial(0.7));
  lake.rotation.x = -Math.PI / 2;
  lake.position.copy(at);
  g.add(lake);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 120),
    new THREE.MeshBasicMaterial({ map: radialTexture(), color: 0xff5a10, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.copy(at).y += 2;
  g.add(glow);
  // Smoke: big soft puffs rising in a loop, darker as they climb.
  const puffMat = new THREE.SpriteMaterial({ map: radialTexture(), color: 0x3a3330, transparent: true, depthWrite: false, opacity: 0.85 });
  const puffs: { sprite: THREE.Sprite; phase: number; drift: number }[] = [];
  for (let i = 0; i < 26; i++) {
    const sprite = new THREE.Sprite(puffMat.clone());
    g.add(sprite);
    puffs.push({ sprite, phase: i / 26, drift: (i % 5) - 2 });
  }
  const light = new THREE.PointLight(0xff5a10, 2500, 220, 1.6);
  light.position.copy(at).y += 12;
  g.add(light);
  return {
    group: g,
    at,
    update(time: number) {
      for (const p of puffs) {
        const t = (time * 0.05 + p.phase) % 1;
        p.sprite.position.set(at.x + p.drift * 6 + t * 40, at.y + 10 + t * 170, at.z + Math.sin(p.phase * 20) * 12 + t * 20);
        const size = 30 + t * 90;
        p.sprite.scale.set(size, size, 1);
        (p.sprite.material as THREE.SpriteMaterial).opacity = 0.8 * Math.min(1, t * 6) * (1 - t);
      }
      light.intensity = 2200 + Math.sin(time * 7) * 300 + Math.sin(time * 13) * 200;
    },
  };
}

/** Thatched huts along the road; the lava chars them as it goes by. */
function hutRow(track: Track, terrain: Terrain): { group: THREE.Group; update(front: number, time: number): void } {
  const g = new THREE.Group();
  const rng = new Rng(91);
  const proto = (wall: number, roof: number) => {
    const b = new PartBuilder();
    const node = new THREE.Object3D();
    b.add(node, GEO.cylinder, toon(wall, { kind: 'wood' }), { pos: [0, 1.3, 0], scale: [2.2, 2.6, 2.2] });
    b.add(node, GEO.cone, toon(roof, { kind: 'fur' }), { pos: [0, 3.35, 0], scale: [3.2, 1.7, 3.2] });
    b.add(node, GEO.cone, toon(roof, { kind: 'fur' }), { pos: [0, 4.1, 0], scale: [2.2, 1.7, 2.2] });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.39;
      b.add(node, GEO.cylinder, toon(0x7a5230, { kind: 'wood' }), { pos: [Math.cos(a) * 2.2, 1.35, Math.sin(a) * 2.2], scale: [0.12, 2.7, 0.12] });
    }
    b.add(node, GEO.box, toon(0x2a1a0e), { pos: [0, 0.9, 2.15], scale: [0.9, 1.6, 0.2] });
    b.add(node, GEO.cylinder, toon(0x7a5230), { pos: [0, 5.05, 0], scale: [0.12, 0.6, 0.12] });
    return b.geometries(node);
  };
  const fresh = proto(0xc09460, 0xb8924e);
  const burnt = proto(0x3a2a22, 0x2a1d18);
  const huts: { s: number; m: THREE.Matrix4 }[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let s = track.startS + 40; s < track.length - 20; s += rng.range(12, 34)) {
    // More huts toward the village at the bottom.
    const village = s / track.length;
    if (rng.next() > 0.35 + village * 0.6) continue;
    const k = track.at(s);
    if (!k.road) continue;
    const side = rng.next() < 0.5 ? -1 : 1;
    const p = track.pointAt(s, side * (k.halfWidth + rng.range(5, 12)));
    const near = track.project({ x: p.x, y: p.y, z: p.z });
    if (Math.abs(near.lateral) < track.at(near.s).halfWidth + 3.5) continue;
    const y = terrainHeight(terrain, p.x, p.z);
    if (Number.isNaN(y)) continue;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(k.p.x - p.x, k.p.z - p.z));
    m.compose(new THREE.Vector3(p.x, y - 0.2, p.z), q, new THREE.Vector3(1, 1, 1).multiplyScalar(rng.range(0.8, 1.2)));
    huts.push({ s, m: m.clone() });
  }
  const make = (geos: Map<THREE.Material, THREE.BufferGeometry>) =>
    [...geos].map(([mat, geo]) => {
      const inst = new THREE.InstancedMesh(geo, mat, huts.length);
      inst.castShadow = true;
      g.add(inst);
      return inst;
    });
  const freshMeshes = make(fresh);
  const burntMeshes = make(burnt);
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  let charred = -1;
  const place = (n: number) => {
    huts.forEach((h, i) => {
      for (const inst of freshMeshes) inst.setMatrixAt(i, i < n ? hidden : h.m);
      for (const inst of burntMeshes) inst.setMatrixAt(i, i < n ? h.m : hidden);
    });
    for (const inst of [...freshMeshes, ...burntMeshes]) inst.instanceMatrix.needsUpdate = true;
  };
  place(0);
  return {
    group: g,
    update(front: number) {
      // Huts are in course order, so "charred" is just a count.
      let n = 0;
      while (n < huts.length && huts[n]!.s < front - 6) n++;
      if (n !== charred) {
        charred = n;
        place(n);
      }
    },
  };
}
