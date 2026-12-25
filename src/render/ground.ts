/**
 * The surfaces you drive on, over and past: road, bark deck, turf, terrain,
 * water and lava. Each is a lit material with a shader patch that works in
 * metres, so nothing stretches, and breaks up its own tiling.
 */

import * as THREE from 'three';
import type { TrackLook } from '../data/tracks/looks.js';
import { type Terrain } from '../sim/terrain.js';
import { quality } from './quality.js';
import { clay, deck, noise, planks, ripples, turf } from './surfaces.js';
import { type Patch, SHARED, lit, patched } from './toon.js';

/** Metres per repeat of the road and ground textures. */
export const ROAD_TILE = 5;
const GROUND_TILE = 6;

/**
 * Road shading, across `lane` = (metres from the centre line, half width,
 * metres along, metres above the ground beside it): two soft worn ruts, loose lighter dirt between, a ragged
 * turf verge at each edge (and wherever a low or banked stretch sinks into
 * the ground, so the two meet green to green), shade at the barrier's foot, and the glow of
 * approaching lava.
 */
function roadPatch(look: TrackLook): Patch {
  const u = {
    verge: { value: new THREE.Color(look.verge) },
    turfMap: { value: turf().map },
    uLava: SHARED.uLava,
  };
  return {
    key: 'road',
    apply(shader) {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 lane;\nvarying vec4 vLane;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLane = lane;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vLane;\nuniform vec3 verge;\nuniform sampler2D turfMap;\nuniform float uLava;')
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec4 tex = texture2D(map, vMapUv);
          float n1 = texture2D(map, vMapUv * 0.37).a;
          float n2 = texture2D(map, vMapUv * 0.11 + 0.3).a;
          vec3 road = diffuseColor.rgb * tex.rgb * mix(0.86, 1.12, n2);
          float lat = abs(vLane.x);
          float rut = exp(-pow((lat - 2.7 + (n1 - 0.5) * 1.2) / 0.85, 6.0));
          road *= 1.0 - rut * 0.27;
          road *= 1.0 + 0.14 * (1.0 - smoothstep(0.2, 1.6, lat + (n1 - 0.5)));
          float edge = vLane.y - lat;
          float grass = 1.0 - smoothstep(-0.2, 0.35, edge - 2.5 + (n1 - 0.5) * 2.6 + (n2 - 0.5) * 1.6 + (0.75 - tex.g) * 1.2);
          grass *= smoothstep(-2.5, -0.2, edge) * 0.55 + 0.45;
          grass = max(grass, 1.0 - smoothstep(0.02, 0.4, vLane.w + (n1 - 0.5) * 0.35));
          vec3 turfTex = texture2D(turfMap, vMapUv * 1.3).rgb;
          vec3 green = verge * turfTex * 1.3 * mix(0.82, 1.14, n1);
          diffuseColor.rgb = mix(road, green, grass);
          diffuseColor.rgb *= mix(0.68, 1.0, smoothstep(0.55, 1.7, edge + step(edge, 0.0) * 3.0));`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance += vec3(1.0, 0.28, 0.03) * 0.9 * pow(1.0 - smoothstep(0.0, 14.0, vLane.z - uLava), 2.0);`,
        );
    },
  };
}

/** The road surface. Needs `uv` in tiles of ROAD_TILE metres and a `lane` attribute. */
export function roadMaterial(look: TrackLook, side: THREE.Side = THREE.FrontSide): THREE.Material {
  const s = look.road === 'bark' ? deck() : clay();
  const m = lit({ color: look.roadBase, kind: 'matte', roughness: 0.88, map: s.map, normalMap: s.normalMap, normalScale: 0.8, side });
  (m.color as THREE.Color).multiplyScalar(1.25);
  return patched(m, roadPatch(look));
}

/** Deck boards, for ramps and treetop platforms; UVs in tiles of about 4 m. */
export function plankMaterial(): THREE.Material {
  const s = planks();
  const m = lit({ color: 0xb98450, kind: 'wood', map: s.map, normalMap: s.normalMap, normalScale: 0.8, side: THREE.DoubleSide });
  (m.color as THREE.Color).multiplyScalar(1.2);
  return m;
}

/** What is special about shaped ground: a beach the sea washes, or a volcano with fire under its crust. */
export type GroundKind = 'plain' | 'shore' | 'volcano';

/** World-space UVs and large soft patches of lighter, yellower turf. */
const groundPatch = (kind: GroundKind): Patch => ({
  key: `ground-${kind}`,
  apply(shader) {
    shader.uniforms.uTime = SHARED.uTime;
    shader.uniforms.noiseMap = { value: noise() };
    shader.uniforms.glow = { value: lavaGlow() };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;\nuniform sampler2D noiseMap;\nuniform float uTime;\nuniform float glow;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec4 tex = texture2D(map, vMapUv);
        vec4 tex2 = texture2D(map, vMapUv * 0.31 + 0.37);
        vec3 macro = texture2D(noiseMap, vWorld.xz / 140.0).rgb;
        diffuseColor.rgb *= mix(tex.rgb, tex2.rgb, 0.4);
        diffuseColor.rgb *= mix(0.74, 1.26, macro.r);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.3, 1.08, 0.7), smoothstep(0.45, 0.8, macro.g) * 0.7);`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${
          kind === 'shore'
            ? /* glsl */ `
        // Wet sand, and foam washing up and down the beach.
        float wash = 0.62 + 0.28 * sin(uTime * 0.8 + macro.b * 9.0) + (texture2D(noiseMap, vWorld.xz / 9.0).g - 0.5) * 0.5;
        diffuseColor.rgb *= mix(0.68, 1.0, smoothstep(wash, wash + 0.7, vWorld.y));
        float bubbles = texture2D(noiseMap, vWorld.xz / 3.5 + uTime * 0.01).b;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.98, 0.96), 0.8 * (1.0 - smoothstep(wash - 0.02, wash + 0.02, vWorld.y)) * smoothstep(wash - 0.2, wash - 0.02, vWorld.y) * smoothstep(0.35, 0.6, bubbles + 0.25 * smoothstep(wash - 0.07, wash, vWorld.y)));`
            : ''
        }`,
      );
    if (kind === 'volcano')
      // Fire showing through cracks in the bare upper slopes, brighter toward the crater.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        float vein = abs(texture2D(noiseMap, vWorld.xz / 95.0 + (texture2D(noiseMap, vWorld.xz / 37.0).rg - 0.5) * 0.12).b - 0.5);
        float high = smoothstep(60.0, 125.0, vWorld.y);
        float crackle = 1.0 - smoothstep(0.004, 0.012 + 0.022 * high, vein);
        totalEmissiveRadiance += vec3(1.0, 0.24, 0.03) * glow * 0.55 * crackle * high * (0.7 + 0.3 * sin(uTime * 1.3 + macro.g * 14.0));`,
      );
  },
});

/** Jungle floor. */
export function turfMaterial(color: THREE.ColorRepresentation): THREE.Material {
  const s = turf();
  const m = lit({ color, map: s.map, normalMap: s.normalMap, normalScale: 0.6, roughness: 0.95 });
  (m.color as THREE.Color).multiplyScalar(1.35);
  return patched(m, groundPatch('plain'));
}

/** Shaped ground: coloured by its vertices. */
export function terrainMaterial(kind: GroundKind): THREE.Material {
  const s = turf();
  const m = lit({ color: new THREE.Color(1.35, 1.35, 1.35), map: s.map, normalMap: s.normalMap, normalScale: 0.7, roughness: 0.95, vertexColors: true });
  return patched(m, groundPatch(kind));
}

/** World metres to ground texture coordinates. */
export const groundUv = (x: number): number => x / GROUND_TILE;

/** Cut earth, for the ends of the road at gaps: vertex-shaded, UVs in metres / ROAD_TILE. */
export function earthMaterial(): THREE.Material {
  const s = clay();
  return lit({ color: 0xffffff, map: s.map, normalMap: s.normalMap, normalScale: 1.2, roughness: 0.95, vertexColors: true, side: THREE.DoubleSide });
}

// ------------------------------------------------------------------ water

export interface WaterOpts {
  shallow: number;
  deep: number;
  opacity: number;
  /** Depth from the sea floor (a coast). Otherwise depth and foam follow the `u` coordinate, 0..1 bank to bank. */
  terrain?: Terrain;
  /** Which way it runs, metres a second (world x, z). */
  flow?: [number, number];
}

/** Water: shallow to deep colour, foam at the banks, ripples that catch the sun. */
export function waterMaterial(o: WaterOpts): THREE.Material {
  const rich = quality().rich;
  const m = lit({ color: 0xffffff, transparent: o.opacity < 1, opacity: o.opacity, side: THREE.DoubleSide, roughness: 0.1 });
  if (m instanceof THREE.MeshStandardMaterial) m.envMapIntensity = 1.5;
  let floor: THREE.DataTexture | null = null;
  const area = new THREE.Vector4(0, 0, 1, 1);
  if (o.terrain) {
    const t = o.terrain;
    // Depth of water over the sea floor, 0..8 m in 8 bits, linear filtered.
    const d = new Uint8Array(t.nx * t.nz);
    for (let i = 0; i < d.length; i++) d[i] = Math.min(255, Math.max(0, ((0.4 - t.heights[i]!) / 8) * 255));
    floor = new THREE.DataTexture(d, t.nx, t.nz, THREE.RedFormat);
    floor.unpackAlignment = 1;
    floor.magFilter = floor.minFilter = THREE.LinearFilter;
    floor.needsUpdate = true;
    area.set(t.x0, t.z0, 1 / (t.nx * t.dx), 1 / (t.nz * t.dx));
  }
  const uniforms = {
    shallow: { value: new THREE.Color(o.shallow) },
    deep: { value: new THREE.Color(o.deep) },
    noiseMap: { value: noise() },
    rippleMap: { value: rich ? ripples() : null },
    floorMap: { value: floor },
    area: { value: area },
    flow: { value: new THREE.Vector2(...(o.flow ?? [0.5, 0.35])) },
    uTime: SHARED.uTime,
  };
  return patched(m, {
    key: `water${floor ? 1 : 0}${rich ? 1 : 0}`,
    apply(shader) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWorld;\nvarying float vAcross;${floor ? '' : '\nattribute float across;'}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;\nvAcross = ${floor ? '0.0' : 'across'};`);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWorld;
          varying float vAcross;
          uniform vec3 shallow;
          uniform vec3 deep;
          uniform sampler2D noiseMap;
          uniform sampler2D rippleMap;
          uniform sampler2D floorMap;
          uniform vec4 area;
          uniform vec2 flow;
          uniform float uTime;`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec2 w = vWorld.xz;
          float n = texture2D(noiseMap, w / 11.0 - flow * uTime * 0.09).r;
          float fine = texture2D(noiseMap, w / 4.3 - flow * uTime * 0.23 + 0.3).g;
          ${
            floor
              ? /* glsl */ `vec2 f = (w - area.xy) * area.zw;
          float inside = step(0.0, min(min(f.x, f.y), min(1.0 - f.x, 1.0 - f.y)));
          float depth = mix(1.0, texture2D(floorMap, f).r, inside);
          float deepness = smoothstep(0.03, 0.8, depth);
          float foam = smoothstep(0.78, 0.86, fine + 0.2 * (1.0 - smoothstep(0.0, 0.06, depth)) * (0.75 + 0.25 * sin(uTime * 0.8)));`
              : /* glsl */ `float bank = 1.0 - abs(vAcross);
          float deepness = smoothstep(0.0, 0.85, bank + (n - 0.5) * 0.4);
          float foam = smoothstep(0.78, 0.86, fine * 0.85 + 0.45 * (1.0 - smoothstep(0.0, 0.2, bank)));`
          }
          vec3 body = mix(shallow, deep, deepness) * mix(0.88, 1.12, n);
          // Bright threads of light in the shallows.
          float net = 1.0 - smoothstep(0.0, 0.055, abs(n * 0.5 + fine * 0.5 - 0.5));
          body += shallow * net * 0.35 * (1.0 - deepness * 0.75);
          diffuseColor.rgb *= mix(body, vec3(0.96, 1.0, 0.99), foam * 0.85);
          diffuseColor.a = mix(diffuseColor.a, 1.0, max(foam * 0.6, deepness * 0.5));`,
        );
      if (rich)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          vec3 r1 = texture2D(rippleMap, w / 6.0 - flow * uTime * 0.12).xyz - 0.5;
          vec3 r2 = texture2D(rippleMap, w.yx / 9.7 + flow.yx * uTime * 0.07).xyz - 0.5;
          // Ripples smooth out with distance, or they turn to glitter.
          float calm = 1.0 / (1.0 + length(vViewPosition) * 0.02);
          vec2 rip = (r1.xy + r2.xy) * 0.42 * calm;
          normal = normalize(normal + (viewMatrix * vec4(rip.x, 0.0, rip.y, 0.0)).xyz);`,
        );
    },
  });
}

// ------------------------------------------------------------------ lava

/** GLSL: molten rock at a point — dark crust plates drifting apart over glowing cracks. `heat` 0..1. */
export const LAVA_GLSL = /* glsl */ `
  uniform sampler2D noiseMap;
  vec3 lavaAt(vec2 p, vec2 drift, float time, float heat, float glow) {
    vec2 q = p / 21.0 - drift * time / 21.0;
    vec2 warp = texture2D(noiseMap, q * 0.7 + time * 0.006).rg - 0.5;
    float a = texture2D(noiseMap, q + warp * 0.32).r;
    float b = texture2D(noiseMap, q * 2.3 - warp * 0.4).g;
    float ridge = abs(a - 0.5) * 2.0 + abs(b - 0.5) * 0.55;
    float crack = 1.0 - smoothstep(0.03, mix(0.2, 0.75, heat), ridge);
    float pulse = 0.85 + 0.15 * sin(time * 1.7 + a * 12.0);
    vec3 crust = mix(vec3(0.035, 0.012, 0.01), vec3(0.13, 0.03, 0.018), b);
    vec3 hot = mix(vec3(1.0, 0.13, 0.01), vec3(1.0, 0.56, 0.12), crack * crack);
    return crust + hot * crack * glow * pulse;
  }`;

/** How far past white lava glows: bloom needs headroom, phones have none. */
export const lavaGlow = (): number => (quality().rich ? 1.9 : 1.25);

/** A pool of lava, in world metres (the crater lake, the fissures). */
export function lavaMaterial(heat: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), noiseMap: { value: noise() }, uTime: SHARED.uTime, heat: { value: heat }, glow: { value: lavaGlow() } },
    fog: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      uniform float uTime;
      uniform float heat;
      uniform float glow;
      ${LAVA_GLSL}
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(lavaAt(vWorld.xz, vec2(0.5, 0.3), uTime, heat, glow), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}
