/**
 * Finishing touches that make the cartoon read better.
 *
 * - **Rim light** on characters: sky light catching their edges, strongest from
 *   above, so dark gorillas pop off a brown road.
 * - **Outlines** (desktop): an inverted-hull ink line around karts and gorillas.
 * - **Contact shadows**: a soft dark blob under every kart, on every device —
 *   phones have no shadow maps, and without it karts float.
 * - **Roadside grass** along the road's edges and over the ground beyond.
 */

import * as THREE from 'three';
import { Rng } from '../sim/rng.js';
import type { TrackLook } from '../data/tracks/looks.js';
import type { Track } from '../sim/track.js';
import { LEAF, tuft } from './flora.js';
import { quality } from './quality.js';
import { type Scatter, simple } from './scatter.js';
import { INK_SKIP, type Patch, cloneMaterial, isLit, patched } from './toon.js';

// ------------------------------------------------------------------ rim light

const rimCache = new Map<THREE.Material, THREE.Material>();

const rim: Patch = {
  key: 'rim',
  apply(shader) {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `float rimF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
      float rimUp = 0.5 + 0.5 * (vec4(normal, 0.0) * viewMatrix).y;
      outgoingLight += (vec3(0.62, 0.72, 0.85) * 0.5 + diffuseColor.rgb) * rimF * rimUp * 0.42;
      #include <opaque_fragment>`,
    );
  },
};

/** A rim-lit copy of a material (cached, so karts share them). */
function rimmed(mat: THREE.Material): THREE.Material {
  const hit = rimCache.get(mat);
  if (hit) return hit;
  if (!isLit(mat)) return mat;
  const m = patched(cloneMaterial(mat), rim);
  rimCache.set(mat, m);
  return m;
}

/** Give every lit mesh under `root` a rim light. */
export function rimLight(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) return;
    if (Array.isArray(mesh.material)) return;
    mesh.material = rimmed(mesh.material);
  });
}

// ------------------------------------------------------------------ outlines

let outlineMat: THREE.ShaderMaterial | null = null;
function inkMaterial(): THREE.ShaderMaterial {
  if (outlineMat) return outlineMat;
  outlineMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { width: { value: 0.022 }, ink: { value: new THREE.Color(0x2a1a14) } }]),
    side: THREE.BackSide,
    fog: true,
    vertexShader: /* glsl */ `
      uniform float width;
      #include <fog_pars_vertex>
      void main() {
        vec3 p = position + normal * width;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        if (uv.x > ${(INK_SKIP - 1).toFixed(1)}) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 ink;
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(ink, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  return outlineMat;
}

/** Ink outlines around every mesh under `root` (skips transparent ones). */
export function outline(root: THREE.Object3D): void {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.ink || (mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) return;
    const mat = mesh.material as THREE.Material;
    if (Array.isArray(mat) || mat.transparent || !isLit(mat)) return;
    meshes.push(mesh);
  });
  for (const mesh of meshes) {
    const ink = new THREE.Mesh(mesh.geometry, inkMaterial());
    ink.userData.ink = true;
    ink.castShadow = false;
    ink.renderOrder = -1;
    mesh.add(ink);
  }
}

// ------------------------------------------------------------------ contact shadow

let shadowTex: THREE.Texture | null = null;
/** A soft dark blob that lies on the ground under a kart. */
export function contactShadow(): THREE.Mesh {
  if (!shadowTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    grad.addColorStop(0, 'rgba(0,0,0,0.7)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.5)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    shadowTex = new THREE.CanvasTexture(c);
  }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.3, 4.4),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  mesh.renderOrder = 1;
  return mesh;
}

// ------------------------------------------------------------------ roadside

/**
 * Grass along both edges of the road at the barrier's foot, and drifts of it
 * over the ground just beyond, so the jungle grows right up to the track.
 */
export function roadsideTufts(track: Track, look: TrackLook, scatter: Scatter, heightAt: (x: number, z: number) => number): void {
  const rich = quality().rich;
  const greens = { dark: look.leafDark, light: look.verge };
  const rng = new Rng(55);
  const short: THREE.Matrix4[] = [];
  const tall: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const put = (list: THREE.Matrix4[], x: number, y: number, z: number, s: number) => {
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s, s));
    list.push(m.clone());
  };
  for (let s = 0; s < track.length; s += rich ? 0.6 : 1.1) {
    const k = track.at(s);
    if (!k.road) continue;
    // Grass comes in drifts, not an even fringe.
    const drift = 0.5 + 0.5 * Math.sin(s * 0.21) * Math.sin(s * 0.083 + 2);
    for (const side of [-1, 1]) {
      if (rng.next() > 0.25 + drift * 0.7) continue;
      const at = s + rng.range(-0.3, 0.3);
      const lat = side * (k.halfWidth - rng.range(0.05, 0.55 + drift * 0.6));
      if (track.kickerHeight(at, lat) > 0) continue;
      const p = track.pointAt(at, lat);
      put(short, p.x, p.y - track.surfaceDrop(lat, k.halfWidth), p.z, rng.range(0.6, 1.2));
    }
  }
  scatter.add(simple(LEAF(), tuft(rich ? 7 : 5, 0.42, greens, 61)), short, { cell: 40, reach: rich ? 110 : 70, receive: true, vary: 0.16 });
  // Beyond the barriers: taller clumps on the open ground.
  const want = rich ? 5200 : 1100;
  for (let i = 0; i < want; i++) {
    const s = rng.range(0, track.length);
    const k = track.at(s);
    const lat = (rng.next() < 0.5 ? -1 : 1) * (k.halfWidth + 1.8 + rng.next() ** 1.6 * 20);
    const p = track.pointAt(s, lat);
    const near = track.project({ x: p.x, y: p.y, z: p.z });
    if (Math.abs(near.lateral) < track.at(near.s).halfWidth + 1.6) continue;
    const y = heightAt(p.x, p.z);
    if (y > 70 || y < (look.shoreline ?? -Infinity) + 1.2) continue;
    // Lawn-flat ground sits a little below the road's banks: skip what they would bury.
    if (p.y - y > 6) continue;
    put(tall, p.x, y - 0.03, p.z, rng.range(0.7, 1.5));
  }
  scatter.add(simple(LEAF(), tuft(rich ? 9 : 5, 0.75, greens, 62)), tall, { cell: 40, reach: rich ? 90 : 60, receive: true, vary: 0.18 });
}
