/**
 * Portraits of the gorillas and postcards of the tracks, for buttons and lists.
 *
 * Drawn by the game's own renderer from its own models, so they never go stale
 * and nothing has to be downloaded. One picture a frame while a menu is up:
 * none of them is worth a visible hitch.
 */

import * as THREE from 'three';
import { GORILLAS } from '../data/gorillas.js';
import { TRACKS } from '../data/tracks/index.js';
import { LOOKS } from '../data/tracks/looks.js';
import { buildGorilla } from './gorilla.js';
import { SIGHTS, buildLandmark } from './landmarks.js';
import { rimLight } from './polish.js';
import type { Stage } from './scene.js';

export class Thumbs {
  private next = 0;

  constructor(
    private readonly stage: Stage,
    private readonly ready: (kind: 'face' | 'sight', i: number, src: string) => void,
  ) {}

  /** Draw the next picture, if any are left. */
  step(): void {
    const n = this.next++;
    if (n < GORILLAS.length) this.face(n);
    else if (n < GORILLAS.length + TRACKS.length) this.sight(n - GORILLAS.length);
    else this.next--;
  }

  private face(i: number): void {
    const g = GORILLAS[i]!;
    const rig = buildGorilla(g);
    rimLight(rig.root);
    const scene = this.set(new THREE.Color(g.accent).lerp(new THREE.Color(0xfff0d0), 0.45));
    scene.add(rig.root);
    rig.root.updateMatrixWorld(true);
    const head = rig.head.getWorldPosition(new THREE.Vector3());
    const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
    cam.position.set(head.x + 0.75 * g.size, head.y + 0.12, head.z + 1.75 * g.size);
    cam.lookAt(head.x, head.y + 0.05 * g.size, head.z + 0.05);
    this.ready('face', i, this.stage.snap(scene, cam, 112, 112));
    tidy(rig.root);
  }

  private sight(i: number): void {
    const def = TRACKS[i]!;
    const look = LOOKS[def.id]!;
    const sight = SIGHTS[def.id];
    const mark = buildLandmark(def.id, look, (x, z) => def.terrain?.height(x, z) ?? 0);
    if (!sight || !mark) return;
    const scene = this.set(sky(look.skyMid, look.fog));
    const base = def.id === 'lava-run' ? def.terrain!.height(sight.at[0], sight.at[2]) : 0;
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(400, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(def.id === 'coconut-cove' ? 0x2fa9d6 : look.ground).lerp(new THREE.Color(look.fog), 0.3) }),
    );
    floor.position.set(sight.at[0], base, sight.at[2]);
    scene.add(mark.group, floor);
    const cam = new THREE.PerspectiveCamera(52, 16 / 10, 0.5, 900);
    cam.position.set(...sight.from);
    cam.lookAt(...sight.at);
    this.ready('sight', i, this.stage.snap(scene, cam, 240, 150));
    tidy(mark.group);
    tidy(floor);
  }

  /** An empty studio: soft sky, a warm key light over the camera's shoulder. */
  private set(background: THREE.Color | THREE.Texture): THREE.Scene {
    const scene = new THREE.Scene();
    scene.background = background;
    // Too far off to see, but the landmarks' shaders are written for a scene that has some.
    scene.fog = new THREE.Fog(0xffffff, 5000, 9000);
    scene.environment = this.stage.scene.environment;
    scene.environmentIntensity = 0.6;
    const key = new THREE.DirectionalLight(0xffeed0, 3.2);
    key.position.set(4, 6, 7);
    scene.add(new THREE.HemisphereLight(0xdcecff, 0x9a8060, this.stage.quality.rich ? 1.6 : 2.6), key);
    return scene;
  }
}

/** A plain sky, high colour to haze. */
function sky(top: number, haze: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 2;
  c.height = 64;
  const g = c.getContext('2d')!;
  const fill = g.createLinearGradient(0, 0, 0, 44);
  fill.addColorStop(0, `#${top.toString(16).padStart(6, '0')}`);
  fill.addColorStop(1, `#${haze.toString(16).padStart(6, '0')}`);
  g.fillStyle = fill;
  g.fillRect(0, 0, 2, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Free the meshes; materials are shared with the game. */
function tidy(o: THREE.Object3D): void {
  o.traverse((m) => (m as THREE.Mesh).geometry?.dispose());
}
