/**
 * Instanced scenery in chunks.
 *
 * One InstancedMesh over a whole map is always in view, so every tree is
 * drawn every frame. Here instances are bucketed into square cells, each its
 * own mesh sharing one geometry: cells behind the camera are culled, far
 * cells swap to a coarser geometry, and small plants stop being drawn once
 * they are too far away to see.
 */

import * as THREE from 'three';
import { Rng } from '../sim/rng.js';
import { quality } from './quality.js';

/** One prop's geometry per material, near and (optionally) far away. */
export interface PropGeo {
  near: Map<THREE.Material, THREE.BufferGeometry>;
  far?: Map<THREE.Material, THREE.BufferGeometry>;
}

export interface ScatterOpts {
  /** Cell size, metres. */
  cell?: number;
  cast?: boolean;
  receive?: boolean;
  /** Not drawn beyond this distance. */
  reach?: number;
  /** Beyond this distance the far geometry is used. */
  lod?: number;
  /** How much brightness and hue vary between instances, 0..1. */
  vary?: number;
  /** Brightness of each instance, by its place in the list (default 1). */
  tint?: (i: number) => number;
}

interface Cell {
  mesh: THREE.InstancedMesh;
  centre: THREE.Vector3;
  radius: number;
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  reach: number;
  lod: number;
}

export class Scatter {
  readonly group = new THREE.Group();
  private readonly cells: Cell[] = [];

  /** Place a prop at every matrix. */
  add(prop: PropGeo, places: readonly THREE.Matrix4[], o: ScatterOpts = {}): void {
    // Phones choke on draw calls before triangles: fewer, bigger cells.
    const size = (o.cell ?? 60) * (quality().rich ? 1 : 2);
    const buckets = new Map<string, THREE.Matrix4[]>();
    const shade = o.tint && new Map(places.map((m, i) => [m, o.tint!(i)]));
    for (const m of places) {
      const key = `${Math.floor(m.elements[12]! / size)},${Math.floor(m.elements[14]! / size)}`;
      const list = buckets.get(key);
      if (list) list.push(m);
      else buckets.set(key, [m]);
    }
    const rng = new Rng(101);
    const vary = o.vary ?? 0.12;
    const c = new THREE.Color();
    for (const list of buckets.values()) {
      const tints = list.map((m) => {
        const v = (1 + rng.range(-vary, vary)) * (shade?.get(m) ?? 1);
        const warm = rng.range(-vary, vary) * 0.6;
        return [v * (1 + warm), v, v * (1 - warm)] as const;
      });
      for (const [mat, near] of prop.near) {
        const mesh = new THREE.InstancedMesh(near, mat, list.length);
        list.forEach((m, i) => {
          mesh.setMatrixAt(i, m);
          mesh.setColorAt(i, c.setRGB(...tints[i]!));
        });
        mesh.castShadow = o.cast ?? false;
        mesh.receiveShadow = o.receive ?? false;
        mesh.computeBoundingSphere();
        const ball = mesh.boundingSphere!;
        this.group.add(mesh);
        this.cells.push({
          mesh,
          centre: ball.center.clone(),
          radius: ball.radius,
          near,
          far: prop.far?.get(mat) ?? near,
          reach: o.reach ?? Infinity,
          lod: o.lod ?? Infinity,
        });
      }
    }
  }

  /** Hide what is out of reach and pick each cell's level of detail. */
  update(camera: THREE.Vector3): void {
    for (const c of this.cells) {
      const d = Math.max(0, c.centre.distanceTo(camera) - c.radius);
      c.mesh.visible = d < c.reach;
      c.mesh.geometry = d < c.lod ? c.near : c.far;
    }
  }
}

/** A prop with a single material. */
export function simple(mat: THREE.Material, near: THREE.BufferGeometry, far?: THREE.BufferGeometry): PropGeo {
  return { near: new Map([[mat, near]]), far: far ? new Map([[mat, far]]) : undefined };
}
