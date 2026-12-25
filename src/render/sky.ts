/**
 * The sky: a painted dome with a three-stop gradient, sun, drifting clouds and
 * layers of distant hills, plus the haze that joins it to the ground.
 *
 * The dome meets the horizon in exactly the fog colour, and fog warms toward
 * the sun by the same rule as the sky, so the world never ends in a seam. The
 * same gradient is baked into the environment map that shiny things reflect.
 */

import * as THREE from 'three';
import type { TrackLook } from '../data/tracks/looks.js';
import { noise } from './surfaces.js';
import { SHARED } from './toon.js';

/** Haze colour in a direction: warmer looking into the sun. The sun's azimuth is the same on every track. */
const HAZE = /* glsl */ `
vec3 hazeToward(vec3 haze, vec3 dir) {
  float s = pow(max(dot(dir, normalize(vec3(62.0, 24.0, 45.0))), 0.0), 5.0);
  return mix(haze, haze * vec3(1.2, 1.05, 0.8), s * 0.75);
}`;

let fogPatched = false;
/** Teach every fogged material the haze rule. Must run before anything is drawn. */
export function patchFog(): void {
  if (fogPatched) return;
  fogPatched = true;
  const c = THREE.ShaderChunk;
  c.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth;\n varying vec3 vFogView;\n#endif';
  c.fog_vertex = '#ifdef USE_FOG\n vFogDepth = - mvPosition.z;\n vFogView = mvPosition.xyz;\n#endif';
  c.fog_pars_fragment = `${c.fog_pars_fragment}\n#ifdef USE_FOG\n varying vec3 vFogView;\n${HAZE}\n#endif`;
  // three mixes fog in last. Drawing straight to the screen (phones), the pixel
  // is already tone mapped by then, so the haze has to go the same way.
  c.fog_fragment = c.fog_fragment.replace(
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    `vec3 hazeDir = normalize( ( vec4( vFogView, 0.0 ) * viewMatrix ).xyz );
    #ifdef TONE_MAPPING
      vec3 haze = linearToOutputTexel( vec4( toneMapping( hazeToward( pow( fogColor, vec3( 2.2 ) ), hazeDir ) ), 1.0 ) ).rgb;
    #else
      vec3 haze = hazeToward( fogColor, hazeDir );
    #endif
    gl_FragColor.rgb = mix( gl_FragColor.rgb, haze, fogFactor );`,
  );
}

const VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const GRADIENT = /* glsl */ `
  uniform vec3 top;
  uniform vec3 mid;
  uniform vec3 horizon;
  ${HAZE}
  vec3 gradient(vec3 d) {
    float h = max(d.y, 0.0);
    vec3 c = mix(hazeToward(horizon, d), mid, smoothstep(0.02, 0.3, h));
    return mix(c, top, smoothstep(0.2, 0.85, h));
  }`;

export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;

  constructor() {
    this.uniforms = {
      top: { value: new THREE.Color() },
      mid: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      glow: { value: new THREE.Color() },
      cloud: { value: new THREE.Color() },
      /** Cloud cover, 0 for none. */
      cover: { value: 1 },
      hill: { value: new THREE.Color() },
      /** 0: no hills; 1: ranges all round; below 1: scattered islands. */
      hills: { value: 1 },
      noiseMap: { value: noise() },
      uTime: SHARED.uTime,
      uSunDir: SHARED.uSunDir,
    };
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform vec3 glow;
        uniform vec3 cloud;
        uniform float cover;
        uniform vec3 hill;
        uniform float hills;
        uniform sampler2D noiseMap;
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        ${GRADIENT}
        // How much cloud there is at a point on the cloud layer.
        float cloudAt(vec2 p) {
          float broad = texture2D(noiseMap, p * 0.11).r;
          float puff = texture2D(noiseMap, p * 0.31 + 0.4).g;
          return broad * 0.68 + puff * 0.32;
        }
        void main() {
          vec3 d = normalize(vDir);
          vec3 col = gradient(d);
          float s = max(dot(d, uSunDir), 0.0);
          col += glow * (pow(s, 24.0) * 0.3 + pow(s, 4.0) * 0.1);
          float open = 1.0;
          if (cover > 0.0 && d.y > 0.0) {
            vec2 p = d.xz / (d.y + 0.16) + vec2(uTime * 0.006, uTime * 0.002);
            float c = cloudAt(p);
            float thick = smoothstep(0.54, 0.7, c) * smoothstep(0.03, 0.16, d.y) * cover;
            // Lit on the side toward the sun, shaded in the thick middle and underneath.
            float lit = clamp((c - cloudAt(p + normalize(uSunDir.xz) * 0.22)) * 5.0 + 0.62, 0.0, 1.0);
            vec3 body = mix(mix(cloud, mid, 0.42) * 0.86, cloud * 1.04 + glow * 0.06, lit);
            col = mix(col, body, thick * 0.94);
            open = 1.0 - thick * 0.8;
          }
          col += glow * smoothstep(0.9988, 0.9994, s) * 5.0 * open;
          // Distant hills, two layers, sinking into the haze.
          if (hills > 0.0 && abs(d.y) < 0.2) {
            float a = atan(d.z, d.x) / 6.2831853;
            for (int i = 0; i < 2; i++) {
              float f = float(i);
              float n = texture2D(noiseMap, vec2(a * (2.0 + f), 0.13 + f * 0.37)).r;
              float fine = texture2D(noiseMap, vec2(a * (9.0 + f * 4.0), 0.61 + f * 0.2)).g;
              float ridge = mix((n - 0.62) * 0.3, 0.018 + n * 0.085, step(0.99, hills)) * (1.0 - f * 0.38) + (fine - 0.5) * 0.012;
              float in_ = 1.0 - smoothstep(ridge - 0.0015, ridge + 0.0015, d.y);
              vec3 tone = mix(hill, hazeToward(horizon, d), 0.62 - f * 0.2 + 0.3 * (1.0 - smoothstep(-0.01, max(ridge, 0.0), d.y)));
              col = mix(col, tone, in_ * smoothstep(-0.05, 0.0, d.y + 0.03));
            }
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 20), mat);
    this.mesh.onBeforeRender = (_r, _s, camera) => {
      this.mesh.position.copy(camera.position);
      this.mesh.updateMatrixWorld();
      this.mesh.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, this.mesh.matrixWorld);
    };
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }

  apply(look: TrackLook): void {
    const set = (k: string, c: number) => (this.uniforms[k]!.value as THREE.Color).set(c);
    set('top', look.skyTop);
    set('mid', look.skyMid);
    set('horizon', look.fog);
    set('glow', look.sun);
    set('cloud', look.clouds ?? 0xffffff);
    set('hill', look.leafDark);
    this.uniforms.cover!.value = look.clouds === undefined ? 0 : 1;
    this.uniforms.hills!.value = look.hills === 'ranges' ? 1 : look.hills === 'islands' ? 0.5 : 0;
  }

  /** What shiny things reflect: this sky over the track's ground colour. */
  environment(renderer: THREE.WebGLRenderer, look: TrackLook): THREE.WebGLRenderTarget {
    const scene = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        top: { value: new THREE.Color(look.skyTop) },
        mid: { value: new THREE.Color(look.skyMid) },
        horizon: { value: new THREE.Color(look.fog) },
        ground: { value: new THREE.Color(look.hemiGround) },
      },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        uniform vec3 ground;
        varying vec3 vDir;
        ${GRADIENT}
        void main() {
          vec3 d = normalize(vDir);
          gl_FragColor = vec4(mix(ground, gradient(d), smoothstep(-0.12, 0.04, d.y)), 1.0);
        }`,
    });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), mat);
    scene.add(ball);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const out = pmrem.fromScene(scene, 0.03);
    pmrem.dispose();
    ball.geometry.dispose();
    mat.dispose();
    return out;
  }
}
