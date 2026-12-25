/**
 * Renderer, sky, light and the post stack.
 *
 * One warm low sun against a cool sky fill, humid haze that layers the
 * distance (and hides the draw distance), reflections baked from the sky, and
 * a shadow box that travels ahead of the camera. Filmic but colourful: the
 * neutral tone mapper keeps saturated greens and yellows saturated.
 *
 * Two tiers (`quality.ts`): phones draw straight to the screen with no
 * shadows; desktops go through a multisampled HDR target, bloom and a grade.
 * If a device cannot keep up, resolution steps down (`pace`).
 */

import * as THREE from 'three';
import type { TrackLook } from '../data/tracks/looks.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { type Quality, quality } from './quality.js';
import { Sky, patchFog } from './sky.js';
import { SHARED } from './toon.js';

/** Half the width of the sun's shadow box, metres, and how far ahead of the player it is centred. */
const SHADOW_HALF = 48;
const SHADOW_AHEAD = 28;
const SHADOW_MAP = 2048;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  readonly quality: Quality;
  private readonly hemi: THREE.HemisphereLight;
  private composer: EffectComposer | null = null;
  private readonly sky: Sky;
  private env: THREE.WebGLRenderTarget | null = null;
  private pixelRatio: number;
  private size = { w: 1, h: 1 };
  private readonly timing = { last: 0, sum: 0, frames: 0, before: 0, settled: false };

  constructor(canvas: HTMLCanvasElement) {
    patchFog();
    this.quality = quality();
    this.pixelRatio = this.quality.pixelRatio;
    // The post stack multisamples its own target.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.quality.post, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.fog = new THREE.Fog(0xbfe3c8, 70, 300);
    this.sky = new Sky();
    this.scene.add(this.sky.mesh);

    this.hemi = new THREE.HemisphereLight(0xbcdcff, 0x7a7a45, 1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffe2b0, 3);
    this.sun.castShadow = this.quality.shadows;
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_HALF;
    sc.right = sc.top = SHADOW_HALF;
    sc.near = 1;
    sc.far = 260;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
  }

  /** Switch sky, haze, light and reflections to a track's look. */
  applyLook(look: TrackLook): void {
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set(look.fog);
    fog.near = look.fogNear;
    fog.far = look.fogFar;
    const up = THREE.MathUtils.degToRad(look.sunElevation);
    SHARED.uSunDir.value.set(0.809 * Math.cos(up), Math.sin(up), 0.587 * Math.cos(up));
    SHARED.uSunColor.value.set(look.sun).multiplyScalar(look.sunIntensity);
    this.sky.apply(look);
    this.hemi.color.set(look.hemiSky);
    this.hemi.groundColor.set(look.hemiGround);
    // Without reflections to fill the shadows, the sky light has to do it all.
    this.hemi.intensity = look.hemiIntensity * (this.quality.rich ? 1 : 2.6);
    this.sun.color.set(look.sun);
    this.sun.intensity = look.sunIntensity;
    if (this.quality.rich) {
      const old = this.env;
      this.env = this.sky.environment(this.renderer, look);
      this.scene.environment = this.env.texture;
      this.scene.environmentIntensity = look.envIntensity;
      old?.dispose();
    }
  }

  /**
   * Keep the shadow box over what the camera is looking at: centred ahead of
   * `target` along the view, and moved only in whole shadow texels, so the
   * edges of standing shadows do not crawl.
   */
  followSun(target: THREE.Vector3, camera?: THREE.Camera): void {
    const dir = SHARED.uSunDir.value;
    const at = target.clone();
    if (camera) {
      const ahead = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
      at.addScaledVector(ahead, SHADOW_AHEAD);
    }
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const up = dir.clone().cross(right);
    const texel = (SHADOW_HALF * 2) / SHADOW_MAP;
    for (const axis of [right, up]) {
      const d = at.dot(axis);
      at.addScaledVector(axis, Math.round(d / texel) * texel - d);
    }
    this.sun.position.copy(at).addScaledVector(dir, 130);
    this.sun.target.position.copy(at);
  }

  /** Draw another scene small, straight to the canvas, and take the picture away. The next frame covers it. */
  snap(scene: THREE.Scene, camera: THREE.Camera, w: number, h: number): string {
    const r = this.renderer;
    const view = r.getViewport(new THREE.Vector4());
    const k = 1 / r.getPixelRatio();
    r.setRenderTarget(null);
    r.setViewport(0, 0, w * k, h * k);
    r.setScissor(0, 0, w * k, h * k);
    r.setScissorTest(true);
    r.render(scene, camera);
    r.setScissorTest(false);
    r.setViewport(view);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(r.domElement, 0, r.domElement.height - h, w, h, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.86);
  }

  resize(w: number, h: number): void {
    this.size = { w, h };
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.pixelRatio);
    this.composer?.setSize(w, h);
  }

  /**
   * Trade resolution for frame rate on devices that cannot keep up. Judged
   * over a second and a half at a time; a step that does not help (the device
   * is capped at 30 fps, or something else is slow) is undone and that is that.
   */
  private pace(): void {
    const t = this.timing;
    const now = performance.now();
    const dt = now - t.last;
    t.last = now;
    // Tab switches and loading hitches say nothing about drawing speed.
    if (t.settled || dt > 200) return;
    t.sum += dt;
    if (++t.frames < 90) return;
    const mean = t.sum / t.frames;
    t.sum = t.frames = 0;
    if (t.before && mean > t.before * 0.93) {
      this.pixelRatio /= 0.82;
      t.settled = true;
    } else if (mean > 23 && this.pixelRatio * 0.82 > 0.7) {
      this.pixelRatio *= 0.82;
      t.before = mean;
    } else {
      t.before = 0;
      return;
    }
    this.resize(this.size.w, this.size.h);
  }

  /**
   * Draw a frame. On desktop it goes through a light post stack: bloom on
   * what is brighter than white (lava, sun, pickups, boosts), then a grade —
   * cool shadows, warm highlights, a touch of contrast — and a soft vignette.
   */
  render(camera: THREE.Camera): void {
    this.pace();
    if (!this.quality.post) {
      this.renderer.render(this.scene, camera);
      return;
    }
    if (!this.composer) {
      const { w, h } = this.size;
      this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }));
      this.composer.setPixelRatio(this.pixelRatio);
      this.composer.setSize(w, h);
      this.composer.addPass(new RenderPass(this.scene, camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.26, 0.5, 1.0));
      this.composer.addPass(new ShaderPass(GRADE));
      this.composer.addPass(new OutputPass());
    }
    (this.composer.passes[0] as RenderPass).camera = camera;
    this.composer.render();
  }
}

/** Split tone, saturation, contrast and a soft vignette, in linear space before output. */
const GRADE = {
  uniforms: { tDiffuse: { value: null }, saturation: { value: 1.08 }, contrast: { value: 1.05 }, vignette: { value: 0.22 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float saturation;
    uniform float contrast;
    uniform float vignette;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      vec3 col = mix(vec3(l), c.rgb, saturation);
      col = (col - 0.18) * contrast + 0.18;
      col *= mix(vec3(0.96, 0.99, 1.06), vec3(1.04, 1.01, 0.96), smoothstep(0.05, 0.7, l));
      float d = distance(vUv, vec2(0.5));
      col *= 1.0 - vignette * smoothstep(0.35, 0.85, d);
      gl_FragColor = vec4(max(col, 0.0), c.a);
    }`,
};
