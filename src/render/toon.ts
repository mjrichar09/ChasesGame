/**
 * The material factory and a mesh-merging builder for procedural models.
 *
 * The look is stylised: bold cartoon shapes, believable surfaces. Everything
 * is made of a few *kinds* — fur, leaf, bark, wood, paint, metal… — each with
 * its own roughness and procedural detail. Desktops get physically based
 * materials that reflect the track's sky; phones get Lambert with the same
 * colours and detail.
 *
 * `PartBuilder` lets a model be described as dozens of primitives (spheres,
 * capsules, boxes) while rendering as a few meshes: parts are grouped by the
 * node they move with and by kind, their colours baked into the vertices, then
 * merged. A gorilla is ~100 primitives but only a couple of draw calls a node.
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { quality } from './quality.js';
import { DETAIL_NEUTRAL, type Surface, bark, fur, grain, stone } from './surfaces.js';

// ------------------------------------------------------------------ shared shader state

/** Uniforms every patched material shares: set once a frame (or once a track). */
export const SHARED = {
  uTime: { value: 0 },
  /** Direction to the sun, world space. */
  uSunDir: { value: new THREE.Vector3(62, 60, 45).normalize() },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  /** The lava's front, metres along the track (far behind when there is none). */
  uLava: { value: -1e6 },
};

/** An edit to a built-in material's shader. Materials can carry several. */
export interface Patch {
  key: string;
  apply(shader: THREE.WebGLProgramParametersWithUniforms): void;
}

const patchesOf = new WeakMap<THREE.Material, Patch[]>();

/** Add shader patches to a material (keeping any it already has). */
export function patched<M extends THREE.Material>(mat: M, ...patches: Patch[]): M {
  const all = [...(patchesOf.get(mat) ?? []), ...patches];
  patchesOf.set(mat, all);
  mat.onBeforeCompile = (shader) => {
    for (const p of all) p.apply(shader);
  };
  const key = all.map((p) => p.key).join('|');
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** A copy of a material that keeps its patches (Material.clone drops them). */
export function cloneMaterial(mat: THREE.Material): THREE.Material {
  const m = mat.clone();
  return patched(m, ...(patchesOf.get(mat) ?? []));
}

/** Trees lean and leaves flutter in the wind. Only ever a few centimetres: the sim's trees stand still. */
const wind = (flutter: boolean): Patch => ({
  key: `wind${flutter ? 1 : 0}`,
  apply(shader) {
    shader.uniforms.uTime = SHARED.uTime;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 windAt = instanceMatrix[3].xz;
        float lean = min(0.2, 0.012 * position.y * position.y / 9.0) * step(0.0, position.y);
        transformed.x += sin(uTime * 0.9 + windAt.x * 0.05 + windAt.y * 0.07) * lean;
        transformed.z += sin(uTime * 0.7 + windAt.y * 0.06) * lean * 0.7;
        ${flutter ? 'transformed += normal * sin(uTime * 4.0 + dot(position, vec3(5.1, 3.7, 6.3)) + windAt.x) * 0.012;' : ''}
      #endif`,
    );
  },
});

/** Leaves keep their soft crown normals from both sides, and glow when the sun is behind them. */
const leafy: Patch = {
  key: 'leafy',
  apply(shader) {
    shader.uniforms.uSunDir = SHARED.uSunDir;
    shader.uniforms.uSunColor = SHARED.uSunColor;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;\nuniform vec3 uSunColor;')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `vec3 toSun = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
        float through = pow(max(dot(-normalize(vViewPosition), toSun), 0.0), 3.0);
        outgoingLight += diffuseColor.rgb * vec3(0.95, 1.1, 0.4) * uSunColor * through * 0.16;
        #include <opaque_fragment>`,
      );
  },
};

// ------------------------------------------------------------------ materials

export type Kind = 'matte' | 'fur' | 'skin' | 'leaf' | 'bark' | 'wood' | 'paint' | 'enamel' | 'rubber' | 'metal' | 'stone';

const KINDS: Record<Kind, { roughness: number; metalness?: number; surface?: () => Surface; normal?: number; env?: number }> = {
  matte: { roughness: 0.85 },
  fur: { roughness: 0.95, surface: fur, normal: 0.8, env: 0.8 },
  skin: { roughness: 0.55 },
  leaf: { roughness: 0.8, env: 0.4 },
  bark: { roughness: 0.92, surface: bark, normal: 1 },
  wood: { roughness: 0.78, surface: grain, normal: 0.7 },
  paint: { roughness: 0.32 },
  enamel: { roughness: 0.14 },
  rubber: { roughness: 0.75 },
  metal: { roughness: 0.34, metalness: 0.8 },
  stone: { roughness: 0.85, surface: stone, normal: 0.9 },
};

export interface LitOpts {
  color?: THREE.ColorRepresentation;
  emissive?: THREE.ColorRepresentation;
  kind?: Kind;
  map?: THREE.Texture;
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  roughness?: number;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

/** A new lit material for this device: PBR on desktop, Lambert on phones. */
export function lit(o: LitOpts): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  const base = {
    color: o.color ?? 0xffffff,
    emissive: o.emissive ?? 0x000000,
    map: o.map ?? null,
    vertexColors: o.vertexColors ?? false,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
    side: o.side ?? THREE.FrontSide,
  };
  if (!quality().rich) return new THREE.MeshLambertMaterial(base);
  const k = KINDS[o.kind ?? 'matte'];
  const m = new THREE.MeshStandardMaterial({ ...base, roughness: o.roughness ?? k.roughness, metalness: k.metalness ?? 0 });
  m.envMapIntensity = k.env ?? 1;
  if (o.normalMap) {
    m.normalMap = o.normalMap;
    m.normalScale.setScalar(o.normalScale ?? k.normal ?? 1);
  }
  return m;
}

/** Is this one of our lit materials (so it takes rim light and ink)? */
export function isLit(m: THREE.Material): boolean {
  return m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshLambertMaterial;
}

/** Roughness and metalness from the vertices, so paint, metal, rubber and skin can share a draw call. */
const surf: Patch = {
  key: 'surf',
  apply(shader) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 surf;\nvarying vec2 vSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurf;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;');
  },
};

/** Kinds with no texture or shader of their own differ only in how they shine. */
const plain = (kind: Kind): boolean => !KINDS[kind].surface && kind !== 'leaf';

function ofKind(kind: Kind, o: LitOpts): THREE.Material {
  const s = KINDS[kind].surface?.();
  const mat = lit({ ...o, kind, map: s?.map, normalMap: s?.normalMap, side: kind === 'leaf' ? THREE.DoubleSide : THREE.FrontSide });
  // Detail maps darken; lift the colour back to what was asked for.
  if (s) (mat.color as THREE.Color).multiplyScalar(1 / DETAIL_NEUTRAL);
  if (kind === 'leaf') patched(mat, wind(quality().rich), ...(quality().rich ? [leafy] : []));
  if (kind === 'bark') patched(mat, wind(false));
  return mat;
}

export interface ToonOpts {
  emissive?: number;
  transparent?: boolean;
  opacity?: number;
  kind?: Kind;
}

const cache = new Map<string, THREE.Material>();
/** What each `toon` material was asked for, so PartBuilder can bake its colour into vertices. */
const recipe = new WeakMap<THREE.Material, { color: THREE.Color; opts: ToonOpts }>();

/** A shared material by colour and kind. */
export function toon(color: number, opts: ToonOpts = {}): THREE.Material {
  const kind = opts.kind ?? 'matte';
  const key = `${color}/${kind}/${opts.emissive ?? 0}/${opts.opacity ?? 1}`;
  let m = cache.get(key);
  if (!m) {
    m = ofKind(kind, { color, emissive: opts.emissive, transparent: opts.transparent, opacity: opts.opacity });
    recipe.set(m, { color: new THREE.Color(color), opts });
    cache.set(key, m);
  }
  return m;
}

/** The white, vertex-coloured material that all parts of a kind share once merged. */
function vertexColoured(opts: ToonOpts): THREE.Material {
  const kind = opts.kind ?? 'matte';
  const key = `vertex/${plain(kind) ? 'plain' : kind}/${opts.emissive ?? 0}/${opts.opacity ?? 1}`;
  let m = cache.get(key);
  if (!m) {
    m = ofKind(kind, { emissive: opts.emissive, transparent: opts.transparent, opacity: opts.opacity, vertexColors: true });
    if (plain(kind) && quality().rich) patched(m, surf);
    recipe.set(m, { color: new THREE.Color(1, 1, 1), opts });
    cache.set(key, m);
  }
  return m;
}

/** The shared material of a kind for geometry that carries its own vertex colours. */
export function baked(kind: Kind): THREE.Material {
  return vertexColoured({ kind });
}

// ------------------------------------------------------------------ models

const fine = typeof matchMedia === 'undefined' || quality().rich;
/** Shared unit primitives, transformed per part. */
export const GEO = {
  sphere: fine ? new THREE.SphereGeometry(1, 20, 14) : new THREE.SphereGeometry(1, 14, 10),
  sphereLo: new THREE.SphereGeometry(1, 8, 6),
  /** Boxes are given softly bevelled edges when they are built. */
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(1, 1, 1, fine ? 16 : 12),
  cone: new THREE.ConeGeometry(1, 1, 10),
  torus: new THREE.TorusGeometry(1, 0.25, fine ? 10 : 8, fine ? 28 : 20),
  /** Rounder versions, for the big hulls you look at all race. */
  hull: new THREE.CylinderGeometry(1, 1, 1, fine ? 32 : 14),
  hoop: new THREE.TorusGeometry(1, 0.25, fine ? 16 : 8, fine ? 44 : 20),
  tub: new THREE.CapsuleGeometry(1, 1, fine ? 10 : 4, fine ? 30 : 12),
  capsule: new THREE.CapsuleGeometry(1, 1, fine ? 6 : 4, fine ? 16 : 10),
};

/** Added to a part's `u`: the ink outline leaves anything beyond it alone. */
export const INK_SKIP = 64;

export interface PartOpts {
  pos?: [number, number, number];
  /** Euler rotation, radians (XYZ). */
  rot?: [number, number, number];
  scale?: [number, number, number] | number;
}

/** A box with bevelled edges at its real size, grain running along its longest side. */
function bevelledBox(x: number, y: number, z: number): THREE.BufferGeometry {
  const [sx, sy, sz] = [Math.abs(x), Math.abs(y), Math.abs(z)];
  const small = Math.min(sx, sy, sz);
  // Tiny parts are not worth the triangles.
  const g = small < 0.05 ? new THREE.BoxGeometry(sx, sy, sz) : new RoundedBoxGeometry(sx, sy, sz, quality().rich ? 2 : 1, Math.min(0.045, small * 0.3));
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const long = sz >= sx && sz >= sy ? 2 : sx >= sy ? 0 : 1;
  for (let i = 0; i < pos.count; i++) {
    const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const n = [Math.abs(nor.getX(i)), Math.abs(nor.getY(i)), Math.abs(nor.getZ(i))];
    const face = n[0]! > n[1]! && n[0]! > n[2]! ? 0 : n[1]! > n[2]! ? 1 : 2;
    const [a, b] = [0, 1, 2].filter((k) => k !== face) as [number, number];
    const v = a === long ? a : b;
    uv.setXY(i, p[v === a ? b : a]!, p[v]!);
  }
  return g;
}

/** Collects primitives per (node, material) and merges them. */
export class PartBuilder {
  private readonly parts = new Map<THREE.Object3D, Map<THREE.Material, THREE.BufferGeometry[]>>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  /** Add a part. Vertex colours already on `geo` are multiplied by the material's. */
  add(node: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, o: PartOpts = {}): void {
    const s = o.scale ?? 1;
    const sv = typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s);
    const box = geo === GEO.box;
    // Fingertips and rivets do not need a smooth sphere.
    if (geo === GEO.sphere && Math.max(Math.abs(sv.x), Math.abs(sv.y), Math.abs(sv.z)) < 0.05) geo = GEO.sphereLo;
    let g = box ? bevelledBox(sv.x, sv.y, sv.z) : geo.clone();
    if (box) sv.setScalar(1);
    this.e.set(...(o.rot ?? [0, 0, 0]));
    this.q.setFromEuler(this.e);
    this.m.compose(new THREE.Vector3(...(o.pos ?? [0, 0, 0])), this.q, sv);
    g.applyMatrix4(this.m);
    if (g.index) {
      const flat = g.toNonIndexed();
      g.dispose();
      g = flat;
    }
    // Merged geometries must agree on attributes.
    const n = g.getAttribute('position').count;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    if (!uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    else if (!box && geo !== uvInMetres.get(geo)) {
      // Round primitives: texture repeats by size, so detail is the same scale on every part.
      const ku = Math.max(1, Math.round(4 * Math.max(sv.x, sv.z)));
      const kv = Math.max(0.5, 2 * sv.y);
      for (let i = 0; i < n; i++) uv.setXY(i, uv.getX(i) * ku, uv.getY(i) * kv);
    }
    const r = recipe.get(mat);
    const color = r?.color ?? new THREE.Color(1, 1, 1);
    const own = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    const nor = g.getAttribute('normal') as THREE.BufferAttribute;
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      // Undersides sit in their own shade.
      const ao = own ? 1 : 0.82 + 0.18 * Math.min(1, Math.max(0, nor.getY(i) * 1.2 + 0.9));
      out[i * 3] = color.r * ao * (own ? own.getX(i) : 1);
      out[i * 3 + 1] = color.g * ao * (own ? own.getY(i) : 1);
      out[i * 3 + 2] = color.b * ao * (own ? own.getZ(i) : 1);
    }
    g.setAttribute('color', new THREE.BufferAttribute(out, 3));
    const kind = r?.opts.kind ?? 'matte';
    if (r && quality().rich && plain(kind)) {
      const s2 = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) s2.set([KINDS[kind].roughness, KINDS[kind].metalness ?? 0], i * 2);
      g.setAttribute('surf', new THREE.BufferAttribute(s2, 2));
    }
    this.push(node, r ? vertexColoured(r.opts) : mat, g);
  }

  private push(node: THREE.Object3D, mat: THREE.Material, g: THREE.BufferGeometry): void {
    let byMat = this.parts.get(node);
    if (!byMat) this.parts.set(node, (byMat = new Map()));
    const list = byMat.get(mat) ?? [];
    list.push(g);
    byMat.set(mat, list);
  }

  /**
   * Merge everything added to `node` into one geometry per material, without
   * creating meshes — for prototypes that become InstancedMeshes.
   */
  geometries(node: THREE.Object3D): Map<THREE.Material, THREE.BufferGeometry> {
    const out = new Map<THREE.Material, THREE.BufferGeometry>();
    const byMat = this.parts.get(node);
    if (!byMat) return out;
    for (const [mat, geos] of byMat) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (merged) out.set(mat, merged);
    }
    this.parts.delete(node);
    return out;
  }

  /** Merge everything into meshes parented to their nodes. */
  build(castShadow = true): void {
    for (const [node, byMat] of this.parts) {
      for (const [mat, geos] of byMat) {
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        const mesh = new THREE.Mesh(merged, mat);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = castShadow;
        node.add(mesh);
      }
    }
    this.parts.clear();
  }
}

const uvInMetres = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/** Mark a geometry whose UVs are already at the right scale, so PartBuilder leaves them alone. */
export function keepUv(g: THREE.BufferGeometry): THREE.BufferGeometry {
  uvInMetres.set(g, g);
  return g;
}
