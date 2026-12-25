/**
 * Procedural surface textures: clay, turf, bark, wood grain, fur, stone,
 * planks and general-purpose noise.
 *
 * Each is painted into a height field from tileable value noise and stamped
 * details, then turned into a detail map and (desktop only) a normal map
 * worked out from the same heights, so light and pattern always agree. The
 * maps are near-white: the material's colour decides the hue, which lets five
 * tracks and eight karts share one set. Built on first use, seeded, no files.
 */

import * as THREE from 'three';
import { Rng } from '../sim/rng.js';
import { quality } from './quality.js';

export interface Surface {
  /** Near-white detail in RGB; soft low-frequency noise in alpha, for shaders. */
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture | null;
}

/** Tileable fractal noise, 0..1, `fx` × `fy` cells across the first octave. */
function fbm(size: number, fx: number, fy: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  const rng = new Rng(seed);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const nx = fx << o;
    const ny = fy << o;
    if (nx > size || ny > size) break;
    const lattice = new Float32Array(nx * ny);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
    for (let y = 0; y < size; y++) {
      const v = (y / size) * ny;
      const y0 = Math.floor(v);
      let ty = v - y0;
      ty = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % ny) * nx;
      const r1 = ((y0 + 1) % ny) * nx;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * nx;
        const x0 = Math.floor(u);
        let tx = u - x0;
        tx = tx * tx * (3 - 2 * tx);
        const a = x0 % nx;
        const b = (x0 + 1) % nx;
        const p = lattice[r0 + a]! + (lattice[r0 + b]! - lattice[r0 + a]!) * tx;
        const q = lattice[r1 + a]! + (lattice[r1 + b]! - lattice[r1 + a]!) * tx;
        out[y * size + x]! += (p + (q - p) * ty) * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  // Stretch to use the whole range: summed noise bunches up around the middle.
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1, Math.max(0, (out[i]! / total - 0.5) * 1.7 + 0.5));
  return out;
}

function texture(data: Uint8Array<ArrayBuffer>, size: number, srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = quality().rich ? 8 : 4;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Heights (0..1) to a tangent-space normal map; `strength` in texels per unit height. */
function normals(h: Float32Array, size: number, strength: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const up = ((y + 1) % size) * size;
    const down = ((y + size - 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const dx = (h[y * size + ((x + size - 1) % size)]! - h[y * size + ((x + 1) % size)]!) * strength;
      const dy = (h[down + x]! - h[up + x]!) * strength;
      const l = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = (dx * l * 0.5 + 0.5) * 255;
      data[i + 1] = (dy * l * 0.5 + 0.5) * 255;
      data[i + 2] = (l * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  return texture(data, size, false);
}

/** Heights and per-texel shade (1 = the material's own colour) to a finished surface. */
function surface(size: number, h: Float32Array, shade: Float32Array, strength: number, soft: Float32Array): Surface {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    // Written as sRGB: 0.8 linear is the neutral level, leaving room for highlights.
    const v = Math.round(255 * Math.min(1, Math.max(0, shade[i]! * 0.8)) ** (1 / 2.2));
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = soft[i]! * 255;
  }
  return { map: texture(data, size, true), normalMap: quality().rich ? normals(h, size, strength) : null };
}

/** What the neutral level of a detail map is; materials divide their colour by it. */
export const DETAIL_NEUTRAL = 0.8;

const cache = new Map<string, Surface>();
function once(key: string, make: () => Surface): Surface {
  let s = cache.get(key);
  if (!s) cache.set(key, (s = make()));
  return s;
}

/** Stamp a soft-edged pebble into the heights and shade. */
function pebble(h: Float32Array, shade: Float32Array, size: number, x: number, y: number, r: number, lift: number, tone: number): void {
  const R = Math.ceil(r);
  for (let j = -R; j <= R; j++)
    for (let i = -R; i <= R; i++) {
      const d = Math.hypot(i, j) / r;
      if (d >= 1) continue;
      const k = ((((y + j) | 0) + size) % size) * size + ((((x + i) | 0) + size) % size);
      const dome = Math.sqrt(1 - d * d);
      h[k] = Math.max(h[k]!, 0.45 + dome * lift);
      shade[k] = tone * (0.82 + 0.18 * dome);
    }
}

/** Sun-baked clay: gentle mottling, hairline cracks and small half-buried stones. */
export function clay(): Surface {
  return once('clay', () => {
    const S = 512;
    const broad = fbm(S, 4, 4, 5, 5);
    const fine = fbm(S, 40, 40, 3, 6);
    const vein = fbm(S, 5, 5, 4, 7);
    const h = new Float32Array(S * S);
    const shade = new Float32Array(S * S);
    for (let i = 0; i < h.length; i++) {
      const crack = Math.max(0, 1 - Math.abs(vein[i]! - 0.5) * 55) * (broad[i]! > 0.55 ? 1 : 0);
      h[i] = broad[i]! * 0.4 + fine[i]! * 0.12 - crack * 0.1;
      shade[i] = 0.93 + (broad[i]! - 0.5) * 0.22 + (fine[i]! - 0.5) * 0.14 - crack * 0.12;
    }
    const rng = new Rng(8);
    for (let i = 0; i < 230; i++) pebble(h, shade, S, rng.next() * S, rng.next() * S, rng.range(1.6, 4.6), 0.16, rng.range(0.8, 1.16));
    return surface(S, h, shade, 5, fbm(S, 4, 4, 4, 9));
  });
}

/** Short strokes laid over each other: turf (every way) or fur (one way). */
function strokes(S: number, n: number, len: [number, number], spread: number, seed: number): Float32Array {
  const h = new Float32Array(S * S);
  const rng = new Rng(seed);
  for (let i = 0; i < n; i++) {
    const a = Math.PI / 2 + rng.range(-spread, spread);
    const L = rng.range(len[0], len[1]);
    let x = rng.next() * S;
    let y = rng.next() * S;
    const top = 0.25 + (i / n) * 0.75;
    for (let d = 0; d < L; d++) {
      const v = top * (0.55 + 0.45 * (d / L));
      const k = ((y | 0) % S) * S + ((x | 0) % S);
      h[k] = v;
      h[((y | 0) % S) * S + (((x | 0) + 1) % S)] = v * 0.86;
      x = (x + Math.cos(a) + S) % S;
      y = (y + Math.sin(a) + S) % S;
    }
  }
  return h;
}

/** Turf: thousands of blades lying every way. */
export function turf(): Surface {
  return once('turf', () => {
    const S = 512;
    const h = strokes(S, 15000, [9, 24], Math.PI, 11);
    const soft = fbm(S, 4, 4, 5, 12);
    const shade = new Float32Array(S * S);
    for (let i = 0; i < h.length; i++) shade[i] = 0.62 + h[i]! * 0.42 + (soft[i]! - 0.5) * 0.18;
    return surface(S, h, shade, 1.6, soft);
  });
}

/** Tree bark: deep ridges running up the trunk (along V), broken into plates. */
export function bark(): Surface {
  return once('bark', () => {
    const S = 512;
    const ridge = fbm(S, 9, 2, 4, 13);
    const plate = fbm(S, 5, 6, 4, 14);
    const h = new Float32Array(S * S);
    const shade = new Float32Array(S * S);
    for (let i = 0; i < h.length; i++) {
      const groove = Math.min(1, Math.abs(ridge[i]! - 0.5) * 4.5);
      const split = Math.min(1, Math.abs(plate[i]! - 0.5) * 6);
      h[i] = groove * 0.6 + split * 0.18 + ridge[i]! * 0.2;
      shade[i] = 0.66 + groove * 0.28 + split * 0.08 + (plate[i]! - 0.5) * 0.14;
    }
    return surface(S, h, shade, 3.2, fbm(S, 4, 4, 4, 15));
  });
}

/** The worn top of a great branch: long soft fibres running along it (V), low contrast so it drives calm. */
export function deck(): Surface {
  return once('deck', () => {
    const S = 512;
    const fibre = fbm(S, 26, 2, 4, 41);
    const wave = fbm(S, 5, 2, 4, 42);
    const h = new Float32Array(S * S);
    const shade = new Float32Array(S * S);
    for (let i = 0; i < h.length; i++) {
      const split = Math.max(0, fibre[i]! - 0.72) * 2.4;
      h[i] = fibre[i]! * 0.5 + wave[i]! * 0.2 - split * 0.5;
      shade[i] = 0.92 + (fibre[i]! - 0.5) * 0.24 + (wave[i]! - 0.5) * 0.16 - split * 0.4;
    }
    return surface(S, h, shade, 2.6, fbm(S, 4, 4, 4, 43));
  });
}

/** Sawn or worn timber: fine grain along V. */
export function grain(): Surface {
  return once('grain', () => {
    const S = 256;
    const g = fbm(S, 24, 1, 4, 16);
    const wave = fbm(S, 6, 2, 3, 17);
    const h = new Float32Array(S * S);
    const shade = new Float32Array(S * S);
    for (let i = 0; i < h.length; i++) {
      h[i] = g[i]! * 0.5 + wave[i]! * 0.2;
      shade[i] = 0.84 + (g[i]! - 0.5) * 0.3 + (wave[i]! - 0.5) * 0.2;
    }
    return surface(S, h, shade, 2.2, wave);
  });
}

/** Plush fur: fine strands lying along V. */
export function fur(): Surface {
  return once('fur', () => {
    const S = 256;
    const h = strokes(S, 6500, [14, 34], 0.35, 18);
    const soft = fbm(S, 4, 4, 3, 19);
    const shade = new Float32Array(S * S);
    for (let i = 0; i < h.length; i++) shade[i] = 0.66 + h[i]! * 0.44 + (soft[i]! - 0.5) * 0.14;
    return surface(S, h, shade, 1.5, soft);
  });
}

/** Rock: broken, pitted, with a few cracks. */
export function stone(): Surface {
  return once('stone', () => {
    const S = 256;
    const a = fbm(S, 3, 3, 6, 20);
    const b = fbm(S, 4, 4, 5, 21);
    const h = new Float32Array(S * S);
    const shade = new Float32Array(S * S);
    for (let i = 0; i < h.length; i++) {
      const crack = Math.max(0, 1 - Math.abs(b[i]! - 0.5) * 30);
      h[i] = a[i]! * 0.7 - crack * 0.2;
      shade[i] = 0.9 + (a[i]! - 0.5) * 0.34 - crack * 0.22;
    }
    return surface(S, h, shade, 3.5, a);
  });
}

/** Deck boards laid across V, five to a tile, each its own shade, with gaps and nail heads. */
export function planks(): Surface {
  return once('planks', () => {
    const S = 512;
    const g = fbm(S, 2, 40, 3, 22);
    const rng = new Rng(23);
    const tone = Array.from({ length: 5 }, () => rng.range(0.8, 1.1));
    const h = new Float32Array(S * S);
    const shade = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      const board = (y / S) * 5;
      const f = board - Math.floor(board);
      const edge = Math.min(1, Math.min(f, 1 - f) * 16);
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        h[i] = edge * 0.8 + g[i]! * 0.2;
        shade[i] = tone[Math.floor(board)]! * (0.42 + 0.58 * edge) * (0.92 + (g[i]! - 0.5) * 0.26);
      }
    }
    for (let k = 0; k < 5; k++)
      for (const x of [0.05, 0.45, 0.55, 0.95]) pebble(h, shade, S, x * S, ((k + 0.5) / 5) * S, 4, 0.5, 0.42);
    return surface(S, h, shade, 3, fbm(S, 4, 4, 4, 24));
  });
}

let noiseTex: THREE.DataTexture | null = null;
/** Four independent soft noises in RGBA (linear), for clouds, foam, lava and glints. */
export function noise(): THREE.DataTexture {
  if (noiseTex) return noiseTex;
  const S = 256;
  const ch = [fbm(S, 4, 4, 6, 31), fbm(S, 5, 5, 5, 32), fbm(S, 8, 8, 5, 33), fbm(S, 3, 3, 3, 34)];
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = ch[c]![i]! * 255;
  noiseTex = texture(data, S, false);
  return noiseTex;
}

let ripplesTex: THREE.DataTexture | null = null;
/** Ripples on water, as a normal map. */
export function ripples(): THREE.DataTexture {
  return (ripplesTex ??= normals(fbm(256, 7, 7, 4, 35), 256, 5));
}
