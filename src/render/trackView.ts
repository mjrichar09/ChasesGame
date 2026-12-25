/**
 * The circuit and the jungle around it.
 *
 * Built entirely from the sim's `Track` — the same samples the physics uses —
 * so the road you see is the road you drive on. The scenery is instanced in
 * chunks (`scatter.ts`): a few prototype props (`flora.ts`) placed a few
 * hundred times each, seeded so the jungle is the same every visit. Surface
 * shading lives in `ground.ts`; colours come from the track's `TrackLook`.
 */

import * as THREE from 'three';
import type { TrackLook } from '../data/tracks/looks.js';
import { Rng } from '../sim/rng.js';
import type { EventState } from '../sim/events.js';
import { TREE } from '../sim/events.js';
import { buildTerrain, terrainHeight } from '../sim/terrain.js';
import { type Placement, type Props, type SceneryKind, buildProps } from '../sim/props.js';
import { TREE_REACH } from '../sim/race.js';
import { type VolcanoView, buildVolcanoView, ocean, terrainMesh } from './volcanoView.js';
import { roadsideTufts } from './polish.js';
import { BRANCH_N, type Track, WALL_HEIGHT, WALL_SOLID_HEIGHT, WALL_STACK_HEIGHT, WALL_THICK, type Water, branchProfile } from '../sim/track.js';
import { type Detail, type Greens, LEAF, broadleaf, bush, fern, flower, giantTrunk, leafClump, palm, rock } from './flora.js';
import { ROAD_TILE, earthMaterial, lavaMaterial, plankMaterial, roadMaterial, turfMaterial, waterMaterial } from './ground.js';
import { type Landmark, buildLandmark } from './landmarks.js';
import { quality } from './quality.js';
import { type PropGeo, Scatter, simple } from './scatter.js';
import { GEO, PartBuilder, SHARED, keepUv, baked, lit, toon } from './toon.js';

export interface TrackView {
  group: THREE.Group;
  /**
   * Animated each frame (water, lava, mid-race events). `lavaFront` is −∞
   * without lava; `events` and `waters` are the live sim's, during a race.
   */
  update(time: number, lavaFront: number, events?: readonly EventState[], waters?: readonly Water[]): void;
  /** The crater, on volcano tracks (for eruption effects). */
  crater?: THREE.Vector3;
  /** Cull and pick levels of detail for where the camera is. */
  follow(camera: THREE.Vector3): void;
}

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Close-up detail for this device. */
const nearDetail = (): Detail => (quality().rich ? 2 : 1);
const greensOf = (look: TrackLook): Greens => ({ dark: look.leafDark, light: look.leafLight });

export function buildTrackView(track: Track, look: TrackLook): TrackView {
  const group = new THREE.Group();
  const scatter = new Scatter();
  group.add(scatter.group);
  if (!track.def.elevated) group.add(skirtMesh(track, look));
  // Shaped ground (a volcano) replaces the flat jungle floor.
  const terrain = buildTerrain(track);
  let volcano: VolcanoView | null = null;
  if (terrain && track.def.lava) {
    volcano = buildVolcanoView(track, terrain, look, scatter);
    group.add(volcano.group);
  } else if (terrain) {
    // A coast: sandy shores, jungle hills, the sea.
    group.add(terrainMesh(track, terrain, coastColour, 0x8d7a62, 'shore'), ocean(terrain, look));
  } else group.add(ground(look.ground));
  const heightAt = (x: number, z: number) => {
    if (!terrain) return -0.5;
    const h = terrainHeight(terrain, x, z);
    return Number.isNaN(h) ? -0.5 : h;
  };
  if (!look.branches) group.add(roadMesh(track, look, heightAt));
  else group.add(startLine(track));
  const landmark = buildLandmark(track.def.id, look, heightAt);
  if (landmark) group.add(landmark.group);
  // Tree placements are shared with the sim, which makes them solid.
  const props = thinned(buildProps(track, look, heightAt), track, landmark);
  const barriers = look.barrier === 'vines' ? vineRails(track, look) : walls(track, look, scatter);
  group.add(barriers);
  group.add(arrowBoards(track, scatter));
  for (const k of kickerMeshes(track)) group.add(k);
  if (look.branches) group.add(branchesAndTrees(track, props, look, scatter));
  if (track.terraces.length) group.add(treetops(track, heightAt, look, scatter));
  // Mid-race events: each builds its own pieces and animates from the sim's state.
  const eventViews = (track.def.events ?? []).map((def, i) => {
    if (def.kind === 'treefall') return fallingTree(track, def, look);
    if (def.kind === 'snap') return snappingBranch(track, i, barriers, look);
    return null;
  });
  for (const v of eventViews) if (v) group.add(v.group);
  if (look.riverUnderGaps) for (const w of river(track, look)) group.add(w);
  if (look.gapLava) for (const f of fissures(track)) group.add(f);
  const creek = look.stream ? stream(look.stream, look, scatter) : null;
  if (creek) group.add(creek.mesh);
  const fordViews = fords(track, look);
  for (const f of fordViews) group.add(f.mesh);
  group.add(startArch(track, track.startS, track.def.name.toUpperCase()));
  if (!track.closed) group.add(startArch(track, track.finishS, 'SAFE ZONE'));
  if (look.vineArches) group.add(vineArches(track, look));
  if (look.canopy) group.add(canopy(track, props.canopyTrunks, look, scatter, landmark));
  if (look.scenery > 0) scenery(props, look, scatter);
  if (look.tufts) roadsideTufts(track, look, scatter, heightAt);

  return {
    group,
    crater: volcano?.crater,
    follow(camera: THREE.Vector3) {
      scatter.update(camera);
    },
    update(time: number, lavaFront: number, events?: readonly EventState[], waters?: readonly Water[]) {
      SHARED.uTime.value = time;
      SHARED.uLava.value = Math.max(-1e6, lavaFront);
      volcano?.update(lavaFront, time);
      eventViews.forEach((v, i) => v?.update(events?.[i] ?? null, time));
      // Floods: fords follow the sim's widths; the creek swells and rises with them.
      const live = waters ?? track.waters.map((w) => ({ ...w, s0: w.base[0], s1: w.base[1] }));
      fordViews.forEach((f, i) => {
        const w = live[i];
        if (w) f.set(w.s0, w.s1);
      });
      if (creek) {
        const w = live[0];
        const grow = w ? (w.s1 - w.s0) / (w.base[1] - w.base[0]) : 1;
        creek.swell(grow);
      }
    },
  };
}

/**
 * The props to draw: all but those a landmark stands on and, on phones, a
 * third of the distant trees, which pays for it. Only ever ones out of
 * reach — the sim makes trees near the road solid, so those must be seen.
 */
function thinned(props: Props, track: Track, landmark: Landmark | null): Props {
  const reach = TREE_REACH + 1;
  const few = !quality().rich;
  const keep = (tree: boolean) => (p: Placement, i: number) => {
    const inside = landmark?.clears(p.x, p.z) ?? false;
    const spare = few && tree && i % 3 === 0;
    if (!inside && !spare) return true;
    const near = track.project({ x: p.x, y: p.y, z: p.z });
    return Math.abs(near.lateral) - track.at(near.s).halfWidth <= reach;
  };
  const scenery = { ...props.scenery };
  for (const kind of Object.keys(scenery) as SceneryKind[]) scenery[kind] = scenery[kind].filter(keep(kind === 'palm' || kind === 'tree'));
  return { ...props, scenery };
}

/** Giant leafy crowns, rich close up and simple far away. */
function giantCrown(look: TrackLook, variant: number, reachable = true): PropGeo {
  const g = greensOf(look);
  const rich = quality().rich;
  return simple(LEAF(), leafClump(variant, rich ? 260 : reachable ? 70 : 40, rich ? 0.24 : 0.32, g, 2), leafClump(variant, rich && reachable ? 40 : 0, 0.4, g, 1));
}

/** Giant trunks at the given places: `h` tall, `r` in radius. */
function giantTrunks(scatter: Scatter, list: { x: number; y: number; z: number; h: number; r: number }[], detail = nearDetail()): void {
  if (!list.length) return;
  const h = list.reduce((a, t) => a + t.h, 0) / list.length;
  const r = list.reduce((a, t) => a + t.r, 0) / list.length;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const at = list.map((t, i) => {
    q.setFromAxisAngle(up, i * 2.4);
    return m.compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(t.r, t.h, t.r)).clone();
  });
  scatter.add(simple(baked('bark'), giantTrunk(h, r, detail), giantTrunk(h, r, 0)), at, { cell: 90, cast: true, receive: true, lod: 130, vary: 0.08 });
}

/** Coast colours by height: wet sand, dry sand, jungle green, darker up the hills. */
function coastColour(y: number, c: THREE.Color): void {
  const wet = new THREE.Color(0xd9bd84);
  const sand = new THREE.Color(0xf0d9a2);
  const green = new THREE.Color(0x6f9a3e);
  const hill = new THREE.Color(0x4c7a3a);
  if (y < 0.4) c.copy(wet);
  else if (y < 2.2) c.copy(wet).lerp(sand, (y - 0.4) / 1.8);
  else if (y < 4) c.copy(sand).lerp(green, (y - 2.2) / 1.8);
  else c.copy(green).lerp(hill, Math.min(1, (y - 4) / 30));
}

/**
 * Terrace platforms as the tops of giant trees: a plank deck on each, set
 * into a dome of leaves with clumps bulging up along its edges, and a trunk
 * down to the valley floor. More giants stand around the valley, their
 * crowns at all heights, so the platforms read as the tallest of a forest.
 */
function treetops(track: Track, heightAt: (x: number, z: number) => number, look: TrackLook, scatter: Scatter): THREE.Group {
  const g = new THREE.Group();
  const rng = new Rng(43);
  const leaves: THREE.Matrix4[][] = [[], [], []];
  const trunks: { x: number; y: number; z: number; h: number; r: number }[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const leaf = (x: number, y: number, z: number, r: number, sy: number) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.range(0, Math.PI * 2));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(r, sy, r));
    leaves[Math.floor(rng.next() * 3)]!.push(m.clone());
  };
  const trunk = (x: number, z: number, top: number, r: number) => {
    const y0 = heightAt(x, z) - 1;
    trunks.push({ x, y: y0, z, h: Math.max(1, top - y0), r });
  };

  // Plank decks: boards across the road, overlaid on each platform.
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const run of track.terraces) {
    for (const [a, b] of run.platforms) {
      const len = track.wrap(b - a);
      const first = pos.length / 3;
      for (let d = 0; d <= len; d += 1) {
        const k = track.at(a + Math.min(d, len - 0.01));
        const hw = k.halfWidth + WALL_THICK;
        for (const side of [-1, 1]) {
          const p = add3(k.p, k.r, hw * side);
          pos.push(p.x, p.y + 0.04, p.z);
          uv.push(side < 0 ? 0 : hw / 2, d / 4);
        }
        if (d > 0) {
          const i0 = first + (d - 1) * 2;
          idx.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
        }
      }
      // The tree under it: a dome of leaves under the deck, clumps along the
      // edges, a fringe hanging off the ledge, and the trunk.
      const mid = track.at(a + len / 2);
      for (let d = 0; d <= len; d += 5) {
        const k = track.at(a + d);
        for (const f of [-0.6, 0, 0.6]) {
          const p = add3(k.p, k.r, k.halfWidth * f);
          leaf(p.x, p.y - 4.2, p.z, rng.range(6, 8), rng.range(3.2, 3.6));
        }
        for (const side of [-1, 1]) {
          const p = add3(k.p, k.r, side * (k.halfWidth + WALL_THICK + rng.range(3.2, 4.2)));
          leaf(p.x, p.y - rng.range(1.6, 2.4), p.z, rng.range(4, 5.2), rng.range(2.4, 3));
        }
      }
      for (const end of [a, b]) {
        const k = track.at(end);
        const p = add3(k.p, k.t, end === a ? 3 : -3);
        leaf(p.x, p.y - 6, p.z, rng.range(8, 10), 5);
      }
      trunk(mid.p.x, mid.p.z, mid.p.y - 6, rng.range(2.6, 3.2));
    }
  }
  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  deckGeo.setIndex(idx);
  deckGeo.computeVertexNormals();
  const deck = new THREE.Mesh(deckGeo, plankMaterial());
  deck.receiveShadow = true;
  g.add(deck);

  // The rest of the forest in the valley: giants with crowns at all heights,
  // kept clear of the road so nothing hangs over it.
  for (const run of track.terraces) {
    const span = track.wrap(run.s1 - run.s0);
    for (let i = 0; i < 40; i++) {
      const s = run.s0 + rng.range(-20, span + 20);
      const k = track.at(s);
      const side = rng.next() < 0.5 ? -1 : 1;
      const p = add3(k.p, k.r, side * (k.halfWidth + rng.range(16, 70)));
      const near = track.project({ x: p.x, y: p.y, z: p.z });
      if (Math.abs(near.lateral) < track.at(near.s).halfWidth + 14) continue;
      const top = k.p.y - rng.range(3, 14);
      trunk(p.x, p.z, top, rng.range(1.6, 2.6));
      for (let c = 0; c < 4; c++) {
        const a = rng.range(0, Math.PI * 2);
        const d = rng.range(0, 6);
        leaf(p.x + Math.cos(a) * d, top + rng.range(-1, 2.5), p.z + Math.sin(a) * d, rng.range(5, 8), rng.range(3, 4.5));
      }
    }
  }

  giantTrunks(scatter, trunks);
  leaves.forEach((list, i) => scatter.add(giantCrown(look, i), list, { cell: 60, cast: true, receive: true, lod: 70 }));
  return g;
}

/** p + dir * k, for building from track samples. */
function add3(p: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, k: number): THREE.Vector3 {
  return new THREE.Vector3(p.x + dir.x * k, p.y + dir.y * k, p.z + dir.z * k);
}

/** Strips across the road. Banking twists it: one wide quad per metre meets the sea and the ground in a row of teeth. */
const ROAD_STRIPS = 8;

/** Road surface with UVs in metres, and each point's place across it for the shader. */
function roadMesh(track: Track, look: TrackLook, heightAt: (x: number, z: number) => number): THREE.Mesh {
  const pos: number[] = [];
  const lane: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const n = track.samples.length;
  const cols = ROAD_STRIPS + 3;
  for (let i = 0; i <= n; i++) {
    const k = track.samples[i % n]!;
    const hw = k.halfWidth + WALL_THICK;
    for (let j = 0; j < cols; j++) {
      const side = Math.min(1, Math.max(-1, (2 * (j - 1)) / ROAD_STRIPS - 1));
      // The outermost columns hang down as an apron, where the ground is tucked under the edge.
      const drop = j === 0 || j === cols - 1 ? 1.4 : 0;
      const p = k.p;
      pos.push(p.x + k.r.x * hw * side, p.y + k.r.y * hw * side + 0.02 - drop, p.z + k.r.z * hw * side);
      uv.push((side * hw) / ROAD_TILE, (i / n) * Math.round(n / ROAD_TILE));
      lane.push(side * hw, hw, i, p.y + k.r.y * hw * side - heightAt(p.x + k.r.x * hw * side, p.z + k.r.z * hw * side));
    }
  }
  for (let i = 0; i < n; i++) {
    const a = track.samples[i]!;
    const b = track.samples[(i + 1) % n]!;
    if (!a.road || !b.road) continue;
    for (let j = 0; j < cols - 1; j++) {
      const p = i * cols + j;
      const q = p + cols;
      idx.push(p, p + 1, q, p + 1, q + 1, q);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('lane', new THREE.Float32BufferAttribute(lane, 4));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, roadMaterial(look));
  mesh.receiveShadow = true;
  mesh.add(startLine(track));
  return mesh;
}

/** Checkered start line, built straight from track points (following any crown). */
function startLine(track: Track): THREE.Mesh {

  const hw0 = track.samples[0]!.halfWidth;
  const corners = [
    [-1.2, -hw0],
    [-1.2, hw0],
    [1.2, -hw0],
    [1.2, hw0],
  ].map(([s, l]) => {
    const p = track.pointAt(s!, l!);
    p.y -= track.surfaceDrop(l!);
    return p;
  });
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(corners.flatMap((c) => [c.x, c.y + 0.05, c.z]), 3));
  lineGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  lineGeo.setIndex([0, 1, 2, 1, 3, 2]);
  lineGeo.computeVertexNormals();
  const line = new THREE.Mesh(
    lineGeo,
    lit({
      side: THREE.DoubleSide,
      map: canvasTexture(64, 16, (c) => {
        for (let x = 0; x < 16; x++)
          for (let y = 0; y < 4; y++) {
            c.fillStyle = (x + y) % 2 ? '#26211e' : '#f3ead8';
            c.fillRect(x * 4, y * 4, 4, 4);
          }
      }),
    }),
  );
  line.receiveShadow = true;
  return line;
}

/** Earth banks down to the jungle floor, plus end caps at gaps. */
function skirtMesh(track: Track, look: TrackLook): THREE.Mesh {
  const all = track.roadMesh();
  // Reuse the collision mesh's skirts, the only triangles that reach the
  // jungle floor; its road surface would fight with the one we draw.
  const banks: number[] = [];
  for (let i = 0; i < all.indices.length; i += 3) {
    const tri = [all.indices[i]!, all.indices[i + 1]!, all.indices[i + 2]!];
    if (tri.some((v) => all.vertices[v * 3 + 1] === -0.5)) banks.push(...tri);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(all.vertices, 3));
  geo.setIndex(banks);
  geo.computeVertexNormals();
  const mat = lit({ color: new THREE.Color(look.roadBase).lerp(new THREE.Color(look.leafDark), 0.35).multiplyScalar(0.62), side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  if (track.gaps.length) mesh.add(gapFaces(track, look));
  mesh.receiveShadow = true;
  return mesh;
}

/** The broken ends of the road at each gap: lumpy cut earth, turf hanging over the top, dark and damp below. */
function gapFaces(track: Track, look: TrackLook): THREE.Mesh {
  const ROWS = 6;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const rng = new Rng(77);
  const c = new THREE.Color();
  const earth = new THREE.Color(look.roadBase).multiplyScalar(1.5);
  const damp = new THREE.Color(look.roadBase).lerp(new THREE.Color(0x3a2a20), 0.6).multiplyScalar(0.7);
  const green = new THREE.Color(look.verge);
  for (const g of track.gaps) {
    for (const s of [g.s0, g.s1]) {
      const k = track.at(s);
      const hw = k.halfWidth + WALL_THICK;
      const cols = Math.ceil((hw * 2) / 1.4);
      // Hollows go in under the road, never out into the gap.
      const into = s === g.s0 ? -1 : 1;
      const first = pos.length / 3;
      for (let i = 0; i <= cols; i++) {
        const lat = -hw + (2 * hw * i) / cols;
        const top = add3(k.p, k.r, lat);
        for (let j = 0; j <= ROWS; j++) {
          const t = j / ROWS;
          const f = t * t * 0.7 + t * 0.3;
          const dent = j === 0 ? 0 : rng.range(0.05, 0.6) * into;
          pos.push(top.x + k.t.x * dent, top.y + (-0.5 - top.y) * f, top.z + k.t.z * dent);
          uv.push(lat / ROAD_TILE, (top.y * (1 - f)) / ROAD_TILE);
          c.copy(earth).lerp(damp, Math.min(1, f * 1.3)).multiplyScalar(rng.range(0.85, 1.1));
          if (j === 0) c.copy(green);
          col.push(c.r, c.g, c.b);
        }
      }
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < ROWS; j++) {
          const p = first + i * (ROWS + 1) + j;
          const q = p + ROWS + 1;
          idx.push(...(into < 0 ? [p, p + 1, q, q, p + 1, q + 1] : [p, q, p + 1, q, q + 1, p + 1]));
        }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, earthMaterial());
  mesh.receiveShadow = true;
  return mesh;
}

function ground(base: string): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(1400, 1400);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 233, uv.getY(i) * 233);
  const mesh = new THREE.Mesh(geo, turfMaterial(base));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(100, -0.5, -40);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * One barrier log, 1 m along Z and 1 m in radius: ten-sided bark with a
 * slight waist, and pale sawn ends with growth rings.
 */
function logGeometry(look: TrackLook, near = true): THREE.BufferGeometry {
  const bd = new PartBuilder();
  const node = new THREE.Object3D();
  const side = new THREE.CylinderGeometry(0.98, 1.02, 1, near ? 10 : 7, 1, true);
  const uv = side.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i));
  const mat = toon(look.log, { kind: 'wood' });
  bd.add(node, keepUv(side), mat, { rot: [Math.PI / 2, 0, 0] });
  const pale = new THREE.Color(0xe0b985).lerp(new THREE.Color(look.log), 0.12).getHex();
  const heart = new THREE.Color(0xb98a56).lerp(new THREE.Color(look.log), 0.2).getHex();
  for (const e of [-1, 1]) {
    const rot: [number, number, number] = [e < 0 ? Math.PI : 0, 0, 0];
    const rings = [[0.84, 1, look.log], [0.6, 0.84, pale], [0.5, 0.6, heart], [0.24, 0.5, pale], [0, 0.24, heart]] as const;
    for (const [r0, r1, tone] of near ? rings : ([[0, 1, pale]] as const))
      bd.add(node, r0 ? new THREE.RingGeometry(r0, r1, 10, 1) : new THREE.CircleGeometry(r1, near ? 10 : 7), toon(tone, { kind: 'wood' }), { pos: [0, 0, e * 0.5], rot });
  }
  return [...bd.geometries(node).values()][0]!;
}

/** Log barriers: a stack of logs per wall segment, pinned by a tall stake, lashed with rope. */
function walls(track: Track, look: TrackLook, scatter: Scatter): THREE.Group {
  const LOGS = 3;
  const R = WALL_HEIGHT * 0.435;
  const logs: THREE.Matrix4[] = [];
  const stakes: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const rng = new Rng(21);
  // The collider is taller than the logs (taller still up on terraces); sit
  // the stack at the bottom of it.
  const lift = WALL_SOLID_HEIGHT / 2 + 0.15 - (WALL_SOLID_HEIGHT - WALL_HEIGHT) / 2;
  const step = (WALL_STACK_HEIGHT - WALL_HEIGHT * 0.8) / (LOGS - 1);
  track.walls.forEach((w, i) => {
    // The colliders are level boxes; the logs drawn over them follow the slope.
    const [a, c] = [-1, 1].map((d) => {
      const o = track.walls[i + d];
      return o && Math.hypot(o.center.x - w.center.x, o.center.z - w.center.z) < 10 ? o : w;
    }) as [typeof w, typeof w];
    const run = Math.hypot(c.center.x - a.center.x, c.center.z - a.center.z);
    const pitch = run > 0.5 ? Math.atan2(c.center.y - c.half.y - a.center.y + a.half.y, run) : 0;
    q.setFromEuler(new THREE.Euler(-pitch, w.yaw, 0, 'YXZ'));
    const base = w.center.y - w.half.y + lift;
    for (let j = 0; j < LOGS; j++) {
      // Each log a little thinner than the one under it, every other one a
      // touch longer, so ends overlap and corners neither gap nor kink.
      const s = R * (0.92 + rng.next() * 0.18) * (1 - j * 0.08);
      roll.setFromAxisAngle(zAxis, rng.range(0, 6.28));
      m.compose(
        new THREE.Vector3(w.center.x, base - 0.1 + j * step, w.center.z),
        q.clone().multiply(roll),
        new THREE.Vector3(s, s, (w.half.z * 2) / Math.cos(pitch) + ((i + j) % 2 ? 0.42 : 0.14)),
      );
      logs.push(m.clone());
    }
    const off = new THREE.Vector3(0, 0, w.half.z).applyQuaternion(q);
    const tall = rng.range(0.92, 1.18);
    roll.setFromEuler(new THREE.Euler(rng.range(-0.07, 0.07), rng.range(0, 6), rng.range(-0.07, 0.07)));
    m.compose(new THREE.Vector3(w.center.x + off.x, base - 0.5 + off.y, w.center.z + off.z), roll, new THREE.Vector3(1, tall, 1));
    stakes.push(m.clone());
  });
  const bd = new PartBuilder();
  const node = new THREE.Object3D();
  const H = WALL_STACK_HEIGHT + 0.6;
  const post = new THREE.Color(look.log).multiplyScalar(0.8).getHex();
  bd.add(node, GEO.cylinder, toon(post, { kind: 'wood' }), { pos: [0, H / 2, 0], scale: [0.1, H, 0.1] });
  bd.add(node, GEO.cone, toon(0xe0b985, { kind: 'wood' }), { pos: [0, H + 0.08, 0], scale: [0.1, 0.18, 0.1] });
  // A few turns of rope near the top.
  for (const y of [H - 0.42, H - 0.34, H - 0.26]) bd.add(node, GEO.cylinder, toon(0xd8c08a, { kind: 'wood' }), { pos: [0, y, 0], scale: [0.135, 0.065, 0.135] });
  scatter.add(simple(baked('wood'), logGeometry(look), logGeometry(look, false)), logs, { cell: 45, lod: 25, cast: true, receive: true, vary: 0.12, tint: (i) => [0.92, 1, 1.22][i % LOGS]! });
  scatter.add({ near: bd.geometries(node) }, stakes, { cell: 70, cast: true, reach: 170 });
  return new THREE.Group();
}

/**
 * Arrow boards above the barriers round the outside of every big corner,
 * facing the karts coming in: the bend reads long before its road does.
 */
function arrowBoards(track: Track, scatter: Scatter): THREE.Group {
  const g = new THREE.Group();
  const places: { left: THREE.Matrix4[]; right: THREE.Matrix4[] } = { left: [], right: [] };
  const n = track.samples.length;
  let from = -1;
  let turn = 0;
  const end = (to: number) => {
    if (from >= 0 && Math.abs(turn) > 1.05) {
      const left = turn > 0;
      // Turning left, the outside is the right-hand side.
      const side = left ? 1 : -1;
      for (let s = from - 4; s < to - 6; s += 11) {
        const k = track.at(s);
        if (!k.road || track.inGap(s + 3) || track.inGap(s - 3)) continue;
        const at = track.pointAt(s, side * (k.halfWidth + WALL_THICK * 0.5));
        const p = new THREE.Vector3(at.x, at.y - track.surfaceDrop(side * k.halfWidth, k.halfWidth) + WALL_STACK_HEIGHT + 0.85, at.z);
        // Face back down the road and in toward its middle.
        const look = new THREE.Vector3(-k.t.x - side * k.r.x * 0.75, 0, -k.t.z - side * k.r.z * 0.75).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), look);
        (left ? places.left : places.right).push(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
      }
    }
    from = -1;
    turn = 0;
  };
  for (let i = 0; i < n; i++) {
    const c = track.samples[i]!.curvature;
    if (Math.abs(c) > 0.012 && (from < 0 || Math.sign(c) === Math.sign(turn))) {
      if (from < 0) from = i;
      turn += c;
    } else end(i);
  }
  end(n);
  for (const [dir, list] of [[-1, places.left], [1, places.right]] as const) {
    if (!list.length) continue;
    const bd = new PartBuilder();
    const node = new THREE.Object3D();
    bd.add(node, GEO.box, toon(0xfff3d0, { kind: 'paint' }), { scale: [2.5, 1.15, 0.12] });
    for (const x of [-0.9, 0.9]) bd.add(node, GEO.cylinder, toon(0x6b4a30, { kind: 'wood' }), { pos: [x, -0.75, -0.12], scale: [0.08, 1.4, 0.08] });
    // Two chevrons, pointing the way the road goes (seen from the front, +X is the viewer's right).
    for (const x of [-0.5, 0.5])
      for (const s of [-1, 1])
        bd.add(node, GEO.box, toon(0xe2432a, { kind: 'paint' }), { pos: [x, s * 0.21, 0.05], rot: [0, 0, dir * s * -0.86], scale: [0.66, 0.23, 0.08] });
    scatter.add({ near: bd.geometries(node) }, list, { cell: 90, cast: true, vary: 0 });
  }
  return g;
}

/** Plank ramps matching the kicker colliders. */
function kickerMeshes(track: Track): THREE.Mesh[] {
  const mat = plankMaterial();
  const side = lit({ color: 0x7a5232, side: THREE.DoubleSide });
  const lipMat = lit({
    side: THREE.DoubleSide,
    emissive: 0x3a2a00,
    kind: 'paint',
    // Hazard chevrons; yellow belongs to ramps and pickups.
    map: canvasTexture(128, 64, (c) => {
      c.fillStyle = '#ffc928';
      c.fillRect(0, 0, 128, 64);
      c.fillStyle = '#33241a';
      for (const x of [-64, 0, 64]) {
        c.beginPath();
        c.moveTo(x, 64), c.lineTo(x + 32, 0), c.lineTo(x + 64, 0), c.lineTo(x + 32, 64);
        c.fill();
      }
    }),
  });
  return track.kickers.map((k) => {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const steps = 6;
    const span = track.wrap(k.s1 - k.s0);
    for (let i = 0; i <= steps; i++) {
      const s = k.s0 + (span * i) / steps;
      const h = (k.height * i) / steps;
      const smp = track.at(s);
      const half = track.kickerHalf(k, s);
      for (const sd of [-1, 1]) {
        const lat = k.lateral + sd * half;
        const base = track.pointAt(s, lat);
        base.y -= track.surfaceDrop(lat, smp.halfWidth);
        pos.push(base.x + smp.n.x * h, base.y + smp.n.y * h + 0.03, base.z + smp.n.z * h);
        uv.push(sd < 0 ? 0 : (half * 2) / 4, (i * span) / steps / 4);
      }
    }
    for (let i = 0; i < steps; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const top = new THREE.Mesh(geo, mat);
    top.castShadow = true;
    top.receiveShadow = true;

    // Side triangles and the lip face.
    const sides: number[] = [];
    const lip = track.at(k.s1);
    const lo = (s: number, lat: number) => {
      const p = track.pointAt(s, lat);
      p.y -= track.surfaceDrop(lat, track.at(s).halfWidth);
      return p;
    };
    for (const sd of [-1, 1]) {
      const a = lo(k.s0, k.lateral + sd * track.kickerHalf(k, k.s0));
      const b = lo(k.s1, k.lateral + sd * track.kickerHalf(k, k.s1));
      sides.push(a.x, a.y, a.z, b.x, b.y, b.z, b.x + lip.n.x * k.height, b.y + lip.n.y * k.height, b.z + lip.n.z * k.height);
    }
    const l = lo(k.s1, k.lateral - track.kickerHalf(k, k.s1));
    const r = lo(k.s1, k.lateral + track.kickerHalf(k, k.s1));
    const h = k.height;
    sides.push(l.x, l.y, l.z, r.x, r.y, r.z, l.x, l.y + h, l.z, r.x, r.y, r.z, r.x, r.y + h, r.z, l.x, l.y + h, l.z);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sides, 3));
    sg.computeVertexNormals();
    const sm = new THREE.Mesh(sg, side);
    top.add(sm);
    // The painted lip: the last metre of the ramp, just proud of the boards.
    const strip: number[] = [];
    const wide = track.kickerHalf(k, k.s1) * 2;
    for (const f of [Math.max(0, 1 - 1.1 / span), 1]) {
      const s = k.s0 + span * f;
      const smp = track.at(s);
      for (const sd of [-1, 1]) {
        const p = lo(s, k.lateral + sd * track.kickerHalf(k, s));
        const up = k.height * f + 0.05;
        strip.push(p.x + smp.n.x * up, p.y + smp.n.y * up, p.z + smp.n.z * up);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(strip, 3));
    lg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, Math.round(wide / 2), 0, 0, 1, Math.round(wide / 2), 1], 2));
    lg.setIndex([0, 1, 2, 1, 3, 2]);
    lg.computeVertexNormals();
    const edge = new THREE.Mesh(lg, lipMat);
    edge.receiveShadow = true;
    top.add(edge);
    return top;
  });
}

/** A river running across the track under each gap. */
function river(track: Track, look: TrackLook): THREE.Mesh[] {
  const mat = waterMaterial({ shallow: look.waterShallow, deep: look.waterDeep, opacity: 1, flow: [1.4, 1] });
  return track.gaps.map((g) => {
    const mid = track.at((g.s0 + g.s1) / 2);
    const len = track.wrap(g.s1 - g.s0) + 6;
    const geo = new THREE.PlaneGeometry(len, 300);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    geo.setAttribute('across', new THREE.Float32BufferAttribute(Array.from({ length: uv.count }, (_, i) => uv.getX(i) * 2 - 1), 1));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = Math.atan2(mid.t.x, mid.t.z) + Math.PI / 2;
    mesh.position.set(mid.p.x, -0.42, mid.p.z);
    mesh.receiveShadow = true;
    return mesh;
  });
}

/** Bamboo arch with a banner over the start line. */
function startArch(
  track: Track,
  s: number,
  text: string,
): THREE.Group {
  const g = new THREE.Group();
  const k = track.at(s);
  const b = new PartBuilder();
  const bamboo = toon(0xc2c866, { kind: 'paint' });
  const hw = k.halfWidth + 1.5;
  for (const sd of [-1, 1]) {
    b.add(g, GEO.cylinder, bamboo, { pos: [sd * hw, 4, 0], scale: [0.3, 8, 0.3] });
    for (let y = 1; y < 8; y += 1.6) b.add(g, GEO.cylinder, toon(0x8c9a3c), { pos: [sd * hw, y, 0], scale: [0.34, 0.12, 0.34] });
    b.add(g, leafClump(sd + 1, quality().rich ? 90 : 24, 0.5, { dark: 0x2f6e34, light: 0x8cc64a }), LEAF(), { pos: [sd * hw, 8.4, 0], scale: [1.5, 1.0, 1.5] });
    // A thicker pole behind, lashed on, so the arch looks built to last.
    b.add(g, GEO.cylinder, bamboo, { pos: [sd * (hw + 0.45), 3.9, -0.35], rot: [0.05, 0, sd * -0.05], scale: [0.2, 7.8, 0.2] });
    for (const y of [2.4, 5.2, 7]) b.add(g, GEO.cylinder, toon(0xd8c08a, { kind: 'wood' }), { pos: [sd * (hw + 0.2), y, -0.16], scale: [0.52, 0.22, 0.42] });
  }
  b.add(g, GEO.cylinder, bamboo, { pos: [0, 7.4, 0], rot: [0, 0, Math.PI / 2], scale: [0.25, hw * 2, 0.25] });
  b.build();
  const banner = new THREE.Mesh(
    sagging(hw * 1.6, 1.6),
    lit({
      emissive: track.def.lava ? 0x4a3410 : 0,
      map: canvasTexture(512, 96, (c) => {
        c.fillStyle = '#ffd257';
        c.fillRect(0, 0, 512, 96);
        c.fillStyle = '#3a2412';
        c.font = 'bold 54px "Lilita One", "Arial Black", sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(text, 256, 50);
        for (let x = 0; x < 512; x += 16) {
          c.fillStyle = (x / 16) % 2 ? '#111' : '#fff';
          c.fillRect(x, 0, 16, 8);
          c.fillRect(x + 8 >= 512 ? x : x, 88, 16, 8);
        }
      }),
    }),
  );
  banner.castShadow = true;
  banner.position.set(0, 6.5, 0);
  g.add(banner);
  // Its own back, so the lettering never reads backwards.
  const back = banner.clone();
  back.position.z = -0.03;
  back.rotation.y = Math.PI;
  back.castShadow = false;
  g.add(back);
  g.position.set(k.p.x, k.p.y, k.p.z);
  g.rotation.y = Math.atan2(k.t.x, k.t.z) + Math.PI;
  return g;
}

/** A strip of cloth hung by its ends. */
function sagging(w: number, h: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, 16, 1);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - 0.28 * (1 - (p.getX(i) / (w / 2)) ** 2));
  return g;
}

/** Living arches over the road every so often: twisted vines, thick with leaves and flowers. */
function vineArches(track: Track, look: TrackLook): THREE.Group {
  const g = new THREE.Group();
  const b = new PartBuilder();
  const vine = toon(0x7a5a3a, { kind: 'bark' });
  const rich = quality().rich;
  const leaf = [0, 1, 2].map((v) => leafClump(v, rich ? 46 : 18, 0.6, greensOf(look)));
  const flowerCol = toon(0xff6f91);
  const rng = new Rng(44);
  for (let s = 90; s < track.length - 120; s += 130) {
    if (track.inGap(s) || track.kickerHeight(s, 0) > 0) continue;
    const k = track.at(s);
    const node = new THREE.Group();
    node.position.set(k.p.x, k.p.y, k.p.z);
    node.rotation.y = Math.atan2(k.t.x, k.t.z);
    g.add(node);
    const hw = k.halfWidth + 1.4;
    const H = Math.max(8.5, hw * 0.55);
    const at = (a: number) => new THREE.Vector3(Math.cos(a) * hw, Math.sin(a) * H - 0.6, 0);
    // Two stems wound round each other.
    for (const ph of [0, Math.PI]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 30; i++) {
        const a = (i / 30) * Math.PI;
        pts.push(at(a).add(new THREE.Vector3(Math.cos(a) * Math.cos(i * 0.9 + ph) * 0.3, Math.sin(a) * Math.cos(i * 0.9 + ph) * 0.3, Math.sin(i * 0.9 + ph) * 0.35)));
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), rich ? 60 : 30, 0.26, 7);
      const uv = tube.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i) * 18);
      b.add(node, keepUv(tube), vine);
    }
    const count = rich ? 34 : 22;
    for (let i = 0; i < count; i++) {
      const a = 0.12 + ((i + rng.next()) / count) * (Math.PI - 0.24);
      const p = at(a);
      const sc = rng.range(0.6, 1.15);
      b.add(node, leaf[i % 3]!, LEAF(), { pos: [p.x, p.y + 0.15, rng.range(-0.35, 0.35)], rot: [0, rng.range(0, 6), 0], scale: [sc, sc * 0.75, sc] });
      if (rng.next() < 0.3) b.add(node, GEO.sphereLo, flowerCol, { pos: [p.x + rng.range(-0.5, 0.5), p.y + sc * 0.5, 0.75], scale: [0.17, 0.17, 0.1] });
      // Dangling vines — well above kart height.
      if (p.y > 6.4 && rng.next() < 0.4) b.add(node, GEO.cylinder, toon(0x4f8a34), { pos: [p.x, p.y - 0.9, 0], scale: [0.04, 1.8, 0.04] });
    }
  }
  b.build();
  return g;
}

/** Instanced jungle: palms, broadleaf trees, ferns, bushes, rocks, flowers. */
function scenery(props: Props, look: TrackLook, scatter: Scatter): void {
  const greens = greensOf(look);
  const make = (draw: (b: PartBuilder, n: THREE.Object3D, d: Detail, g: Greens) => void): PropGeo => ({
    near: proto((b, n) => draw(b, n, nearDetail(), greens)),
    far: proto((b, n) => draw(b, n, 0, greens)),
  });
  const kinds: Record<SceneryKind, { prop: PropGeo; tree: boolean; lod: number; reach?: number }> = {
    palm: { prop: make(palm), tree: true, lod: 45 },
    tree: { prop: make(broadleaf), tree: true, lod: 45 },
    fern: { prop: make(fern), tree: false, lod: 45, reach: 130 },
    bush: { prop: make(bush), tree: false, lod: 50, reach: 200 },
    rock: { prop: make((b, n, d, g) => rock(b, n, d, g)), tree: false, lod: 50, reach: 220 },
    flower: { prop: make(flower), tree: false, lod: 200, reach: 100 },
  };
  for (const kind of Object.keys(kinds) as SceneryKind[]) {
    const k = kinds[kind];
    scatter.add(k.prop, props.scenery[kind].map(placementMatrix), { cell: k.tree ? 45 : 60, cast: k.tree || kind === 'rock', receive: true, lod: k.lod, reach: k.reach, vary: 0.13 });
  }
}

/** A prop's transform. */
function placementMatrix(p: Placement): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
  return new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.scale, p.scale * p.sy, p.scale));
}

/**
 * A creek winding across the map: a water ribbon along the polyline with
 * muddy banks, just above the jungle floor. Where it crosses the road (which
 * dips to the same level there) the water runs over the road surface.
 */
function stream(path: { x: number; z: number }[], look: TrackLook, scatter: Scatter): { mesh: THREE.Mesh; swell(grow: number): void } {
  const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(p.x, 0, p.z)));
  const n = 220;
  const pts = curve.getSpacedPoints(n);
  const WATER_Y = -0.36;
  const half = 7;
  const ribbon = (y: number, widen: number): THREE.BufferGeometry => {
    const pos: number[] = [];
    const across: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = pts[i]!;
      const t = new THREE.Vector3().subVectors(pts[Math.min(i + 1, n)]!, pts[Math.max(i - 1, 0)]!).normalize();
      const side = new THREE.Vector3(-t.z, 0, t.x);
      // A little width variation so it reads as a natural creek.
      const w = half * widen * (0.85 + 0.15 * Math.sin(i * 0.37));
      for (const s of [-1, 1]) {
        pos.push(p.x + side.x * w * s, y, p.z + side.z * w * s);
        across.push(s);
      }
    }
    for (let i = 0; i < n; i++) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('across', new THREE.Float32BufferAttribute(across, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  const water = new THREE.Mesh(
    ribbon(WATER_Y, 1),
    waterMaterial({ shallow: look.waterShallow, deep: look.waterDeep, opacity: 0.88 }),
  );
  water.renderOrder = 1;
  water.receiveShadow = true;
  // Muddy banks: a wider, darker ribbon just under the water.
  water.add(
    new THREE.Mesh(
      ribbon(-0.47, 1.35),
      lit({ color: 0x5a4126, side: THREE.DoubleSide }),
    ),
  );
  // Mossy stones along the edges.
  const stones: THREE.Matrix4[] = [];
  const rng = new Rng(31);
  const m = new THREE.Matrix4();
  for (let i = 0; i < 90; i++) {
    const p = curve.getPointAt(rng.next());
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(5.5, 8.5);
    const sc = rng.range(0.35, 0.9);
    m.compose(
      new THREE.Vector3(p.x + Math.cos(a) * r, -0.45, p.z + Math.sin(a) * r),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a * 3),
      new THREE.Vector3(sc * 1.2, sc * 0.9, sc),
    );
    stones.push(m.clone());
  }
  scatter.add({ near: proto((b, n) => rock(b, n, nearDetail(), greensOf(look))), far: proto((b, n) => rock(b, n, 0, greensOf(look))) }, stones, { lod: 40, cast: true, receive: true });
  let swollen = 1;
  return {
    mesh: water,
    swell(grow: number) {
      // Ease toward the flood's width; a little higher as it widens.
      const next = swollen + (grow - swollen) * 0.04;
      if (Math.abs(next - swollen) < 0.003) return;
      swollen = next;
      water.geometry.dispose();
      water.geometry = ribbon(WATER_Y + (swollen - 1) * 0.12, Math.min(2.4, 1 + (swollen - 1) * 0.7));
    },
  };
}

/**
 * Water over the road wherever the sim says the road is wet. The creek ribbon
 * is flat, but the road is banked, so on its own the high side of a crossing
 * would look dry while still dragging at the kart. This sheet follows the
 * road surface exactly over the wet stretch, overlapping the creek either side.
 */
function fords(track: Track, look: TrackLook): { mesh: THREE.Mesh; set(s0: number, s1: number): void }[] {
  const geometry = (s0: number, s1: number) => {
    const pos: number[] = [];
    const across: number[] = [];
    const idx: number[] = [];
    const span = track.wrap(s1 - s0);
    const steps = Math.ceil(span);
    for (let i = 0; i <= steps; i++) {
      const s = s0 + (span * i) / steps;
      const k = track.at(s);
      const hw = k.halfWidth + WALL_THICK + 1.5;
      for (const side of [-1, 1]) {
        const p = track.pointAt(s, side * hw);
        pos.push(p.x + k.n.x * 0.1, p.y + k.n.y * 0.1, p.z + k.n.z * 0.1);
        // Foam gathers where you drive in and out.
        across.push((i / steps) * 2 - 1);
      }
    }
    for (let i = 0; i < steps; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('across', new THREE.Float32BufferAttribute(across, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };
  return track.waters.map((w) => {
    const mesh = new THREE.Mesh(
      geometry(w.s0, w.s1),
      waterMaterial({ shallow: look.waterShallow, deep: look.waterDeep, opacity: 0.8 }),
    );
    mesh.renderOrder = 2;
    mesh.receiveShadow = true;
    let built = [w.s0, w.s1];
    return {
      mesh,
      set(s0: number, s1: number) {
        // The sim's water jumps a stage; ease the drawn water up to it.
        const t0 = built[0]! + (s0 - built[0]!) * 0.04;
        const t1 = built[1]! + (s1 - built[1]!) * 0.04;
        if (Math.abs(t0 - built[0]!) + Math.abs(t1 - built[1]!) < 0.02) return;
        built = [t0, t1];
        mesh.geometry.dispose();
        mesh.geometry = geometry(t0, t1);
      },
    };
  });
}

/**
 * The canopy: giant buttressed trunks lining the course, a closed roof of
 * leaves high overhead, hanging vines, and shafts of sunlight breaking
 * through. All instanced. The leaves cast no shadows — under a closed roof
 * that would black out the road — the light shafts do the dappling instead.
 */
function canopy(track: Track, trunks: Placement[], look: TrackLook, scatter: Scatter, landmark: Landmark | null): THREE.Group {
  const g = new THREE.Group();
  const rng = new Rng(57);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  // Leaf roof: clumps on a lattice along and across the course.
  const leaves: THREE.Matrix4[][] = [[], [], []];
  for (let s = 0; s < track.length; s += 6) {
    const k = track.at(s);
    for (let lat = -k.halfWidth - 26; lat <= k.halfWidth + 26; lat += 8.5) {
      const p = track.pointAt(s + rng.range(-2, 2), lat + rng.range(-2, 2));
      const sc = rng.range(5.5, 9);
      const open = landmark?.clears(p.x, p.z);
      q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
      m.compose(new THREE.Vector3(p.x, k.p.y + rng.range(13, 17), p.z), q, new THREE.Vector3(sc, sc * 0.45, sc));
      const list = leaves[Math.floor(rng.next() * 3)]!;
      // Open to the sky over the landmark.
      if (!open) list.push(m.clone());
    }
  }
  // Seen from below, so the roof is lit upside down: bright where it is thin.
  const roof: Greens = { dark: new THREE.Color(look.leafDark).lerp(new THREE.Color(look.leafLight), 0.4).getHex(), light: 0x9cc862 };
  const rich = quality().rich;
  leaves.forEach((list, i) =>
    scatter.add(simple(LEAF(), upsideDown(leafClump(i, rich ? 220 : 50, 0.27, roof, 1)), upsideDown(leafClump(i, rich ? 24 : 0, 0.5, roof, 1))), list, { cell: 60, lod: 55, vary: 0.2 }),
  );

  // Giant trunks holding it up, with buttress roots.
  const spots = trunks.map(placementMatrix);
  const tall = (d: Detail) => giantTrunk(16, 1, d, 0x6a5038, look.verge, 2.1).clone().scale(1, 16, 1);
  scatter.add(simple(baked('bark'), tall(nearDetail()), tall(0)), spots, { cell: 60, cast: true, receive: true, lod: 60, vary: 0.1 });

  // Hanging vines, well above kart height.
  const vineGeo = new THREE.CylinderGeometry(0.06, 0.04, 1, 5);
  vineGeo.translate(0, -0.5, 0);
  const vines: THREE.Matrix4[] = [];
  for (let i = 0; i < 420; i++) {
    const s = rng.range(0, track.length);
    const k = track.at(s);
    const p = track.pointAt(s, rng.range(-k.halfWidth - 8, k.halfWidth + 8));
    m.compose(new THREE.Vector3(p.x, k.p.y + 13, p.z), new THREE.Quaternion(), new THREE.Vector3(1, rng.range(4, 8), 1));
    vines.push(m.clone());
  }
  scatter.add(simple(toon(0x3a6a2c), vineGeo), vines, { cell: 80, reach: 120 });

  // Sunbeams: tall additive cones angled down through gaps in the roof.
  // They fade out toward their outline, so they read as light and not as glass.
  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFace;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vFace = max(0.0, dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vFace;
      void main() {
        float along = smoothstep(0.0, 0.4, vUv.y) * (1.0 - smoothstep(0.6, 1.0, vUv.y));
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.7) * 0.2 * along * vFace * vFace, 1.0);
      }`,
  });
  const beamGeo = new THREE.CylinderGeometry(1.2, 3.2, 16, 12, 1, true);
  for (let i = 0; i < 26; i++) {
    const s = rng.range(0, track.length);
    const k = track.at(s);
    // Off the racing line, where they never wash out what is ahead.
    const p = track.pointAt(s, (rng.next() < 0.5 ? -1 : 1) * k.halfWidth * rng.range(0.6, 1.3));
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(p.x + 2, k.p.y + 7, p.z + 1);
    beam.rotation.set(0.18, 0, -0.22);
    g.add(beam);
  }
  return g;
}

/** A copy with its shading flipped top to bottom. */
function upsideDown(g0: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = g0.clone();
  g.scale(1, -1, 1);
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  // Turned halfway back up, so sky light still finds it.
  for (let i = 0; i < nor.count; i++) nor.setY(i, Math.abs(nor.getY(i)) * 0.8 + 0.35);
  // Light soaks through a leaf roof: from below it is brighter than a crown's core.
  // (Desktop leaves already glow with the sun behind them.)
  const lift = quality().rich ? 0.62 : 1.7;
  const col = g.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * lift, col.getY(i) * lift, col.getZ(i) * lift * 0.76);
  return g;
}

/** Vine ropes strung between wooden posts, along every barrier segment. */
function vineRails(track: Track, look: TrackLook): THREE.Group {
  const g = new THREE.Group();
  const n = track.walls.length;
  // Twig stubs rather than posts: knobbly, tapering, a little off true.
  const postGeo = new THREE.CylinderGeometry(0.07, 0.19, WALL_STACK_HEIGHT + 0.3, 7);
  const ropeGeo = ropeGeometry(greensOf(look));
  const posts = new THREE.InstancedMesh(postGeo, toon(look.log, { kind: 'wood' }), n);
  const ROPES = 3;
  const ropes = new THREE.InstancedMesh(ropeGeo, LEAF(), n * ROPES);
  // One mesh each for the whole course (they snap off mid-race), so only the posts pay for shadows.
  posts.castShadow = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  track.walls.forEach((w, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.yaw);
    const base = w.center.y - w.half.y + 0.15;
    const off = new THREE.Vector3(0, 0, w.half.z).applyQuaternion(q);
    const lean = new THREE.Quaternion().setFromEuler(new THREE.Euler(((i * 37) % 7) * 0.04 - 0.12, 0, ((i * 53) % 5) * 0.05 - 0.1));
    m.compose(new THREE.Vector3(w.center.x + off.x, base - 0.1 + (WALL_STACK_HEIGHT + 0.3) / 2, w.center.z + off.z), q.clone().multiply(lean), new THREE.Vector3(1, 1, 1));
    posts.setMatrixAt(i, m);
    for (let k = 0; k < ROPES; k++) {
      const y = base + 0.55 + k * ((WALL_STACK_HEIGHT - 0.55) / (ROPES - 1));
      m.compose(new THREE.Vector3(w.center.x, y, w.center.z), q, new THREE.Vector3(1, 1, w.half.z * 2));
      ropes.setMatrixAt(i * ROPES + k, m);
    }
  });
  g.add(posts, ropes);
  return g;
}

/** One span of vine rope, 1 m along Z: sagging between its posts, sprouting leaves. */
function ropeGeometry(greens: Greens): THREE.BufferGeometry {
  const bd = new PartBuilder();
  const node = new THREE.Object3D();
  const pts = Array.from({ length: 7 }, (_, i) => new THREE.Vector3(0, -0.16 * (1 - (i / 3 - 1) ** 2), i / 6 - 0.5));
  bd.add(node, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 5, 0.085, 4), toon(0x6f8a3c, { kind: 'leaf' }));
  const leaf = leafClump(1, quality().rich ? 7 : 2, 0.95, greens, 0);
  for (const [z, s] of [[-0.3, 0.22], [0.2, 0.24]] as const) bd.add(node, leaf, LEAF(), { pos: [0, -0.12, z], scale: [s, s, s * 0.35] });
  return [...bd.geometries(node).values()][0]!;
}

/**
 * The treetop world: a round branch under every stretch of road (breaking at
 * the gaps, where it meets a trunk), giant trees with leafy crowns, and a
 * rolling sea of treetops far below that hides the ground.
 */
function branchesAndTrees(track: Track, props: Props, look: TrackLook, scatter: Scatter): THREE.Group {
  const g = new THREE.Group();
  const rng = new Rng(71);
  const bark = roadMaterial(look, THREE.DoubleSide);

  // Branches: the road's own cross-section, swept along every unbroken run.
  for (const run of roadRuns(track)) g.add(branchMesh(track, run, bark));
  branchDetails(track, rng, look, scatter);

  // Giant trees: a trunk at each end of every gap (the branches grow from
  // them) and at intervals along the course, off to the outside.
  const spots = props.giants;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const crowns: THREE.Matrix4[][] = [[], [], []];
  // The gap-end trunks stand right at the road's edge: no flare up there.
  giantTrunks(scatter, spots.map((t) => ({ x: t.x, y: -0.5, z: t.z, h: t.top + 0.5, r: t.r })));
  spots.forEach((t) =>
    t.crowns.forEach((c, j) => {
      m.compose(new THREE.Vector3(c.x, c.y, c.z), q, new THREE.Vector3(c.scale, c.scale * 0.6, c.scale));
      crowns[j % 3]!.push(m.clone());
    }),
  );
  crowns.forEach((list, i) => scatter.add(giantCrown(look, i), list, { cell: 70, cast: true, receive: true, lod: 110 }));

  // The sea of treetops below.
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let lowY = Infinity;
  for (const s of track.samples) {
    minX = Math.min(minX, s.p.x);
    maxX = Math.max(maxX, s.p.x);
    minZ = Math.min(minZ, s.p.z);
    maxZ = Math.max(maxZ, s.p.z);
    lowY = Math.min(lowY, s.p.y);
  }
  const sea: THREE.Matrix4[][] = [[], [], []];
  const pad = 260;
  for (let x = minX - pad; x < maxX + pad; x += 15) {
    for (let z = minZ - pad; z < maxZ + pad; z += 15) {
      const sc = rng.range(7, 12);
      m.compose(
        new THREE.Vector3(x + rng.range(-6, 6), lowY - rng.range(12, 18), z + rng.range(-6, 6)),
        q,
        new THREE.Vector3(sc, sc * 0.55, sc),
      );
      sea[Math.floor(rng.next() * 3)]!.push(m.clone());
    }
  }
  sea.forEach((list, i) => scatter.add(giantCrown(look, i, false), list, { cell: 140, receive: true, lod: 15, vary: 0.2 }));
  return g;
}

/** Unbroken runs of road as [firstSample, count] (a closed loop is one run). */
function roadRuns(track: Track): [number, number][] {
  const n = track.samples.length;
  // Pieces that will snap off are their own meshes, so the main runs skip them.
  const cuts = track.snapRanges();
  const road = (i: number) => track.samples[i]!.road && !cuts.some((c) => track.between(i, c.s0, c.s1));
  const startAt = track.samples.findIndex((_, i) => road(i) && !road((i - 1 + n) % n));
  if (startAt < 0) return [[0, n + 1]];
  const runs: [number, number][] = [];
  let first = -1;
  for (let k = 0; k <= n; k++) {
    const i = (startAt + k) % n;
    const on = road(i) && k < n;
    if (on && first < 0) first = k;
    if (!on && first >= 0) {
      runs.push([(startAt + first) % n, k - first]);
      first = -1;
    }
  }
  return runs;
}

/**
 * One branch: the superellipse cross-section from `track.surfaceDrop` swept
 * along the samples, so its top is exactly the road the karts drive on.
 * Rounded caps close the ends where the branch meets a gap.
 */
function branchMesh(track: Track, [first, count]: [number, number], bark: THREE.Material): THREE.Mesh {
  const SEG = 28;
  const n = track.samples.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < count; k++) {
    const smp = track.samples[(first + k) % n]!;
    const { a, b } = branchProfile(smp.halfWidth);
    for (let j = 0; j <= SEG; j++) {
      const th = (j / SEG) * Math.PI * 2;
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const x = a * Math.sign(c) * Math.pow(Math.abs(c), 2 / BRANCH_N);
      const y = b * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / BRANCH_N) - b;
      pos.push(smp.p.x + smp.r.x * x + smp.n.x * y, smp.p.y + smp.r.y * x + smp.n.y * y, smp.p.z + smp.r.z * x + smp.n.z * y);
      uv.push(x / ROAD_TILE + (y * Math.sign(c)) / ROAD_TILE, ((first + k) / n) * Math.round(n / ROAD_TILE));
      // Down the flanks, count the drop as distance past the edge.
      const hw = smp.halfWidth + WALL_THICK;
      lane.push(Math.sign(x) * (Math.abs(x) + (Math.abs(x) > hw ? 0 : -y)), hw, first + k, 10);
    }
  }
  const ring = SEG + 1;
  for (let k = 0; k < count - 1; k++) {
    for (let j = 0; j < SEG; j++) {
      const i0 = k * ring + j;
      idx.push(i0, i0 + ring, i0 + 1, i0 + 1, i0 + ring, i0 + ring + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('lane', new THREE.Float32BufferAttribute(lane, 4));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, bark);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Rounded ends where the branch meets a real gap (not where a piece is cut out to snap later).
  if (count < n) {
    for (const k of [0, count - 1]) {
      const smp = track.samples[(first + k) % n]!;
      const beyond = track.samples[(first + (k === 0 ? -1 : count) + n) % n]!;
      if (beyond.road) continue;
      const { a, b } = branchProfile(smp.halfWidth);
      const cap = new THREE.Mesh(GEO.sphere, toon(0x7a5638, { kind: 'bark' }));
      cap.scale.set(a, b, a * 0.5);
      cap.position.set(smp.p.x - smp.n.x * b, smp.p.y - smp.n.y * b, smp.p.z - smp.n.z * b);
      cap.lookAt(cap.position.x + smp.t.x, cap.position.y + smp.t.y, cap.position.z + smp.t.z);
      mesh.add(cap);
      cap.position.sub(mesh.position);
    }
  }
  return mesh;
}

/**
 * What makes a branch read as a branch: side shoots reaching out with leaf
 * clusters, moss along the top edges, shelf fungus and knots on the flanks.
 */
function branchDetails(track: Track, rng: Rng, look: TrackLook, scatter: Scatter): void {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const shoots: THREE.Matrix4[] = [];
  const leafSpots: THREE.Matrix4[][] = [[], [], []];
  const moss: THREE.Matrix4[] = [];
  const fungus: THREE.Matrix4[] = [];
  const knots: THREE.Matrix4[] = [];
  const at = (s: number, lat: number, down: number) => {
    const k = track.at(s);
    const p = track.pointAt(s, lat);
    return new THREE.Vector3(p.x - k.n.x * down, p.y - k.n.y * down, p.z - k.n.z * down);
  };
  for (let s = 6; s < track.length; s += 4) {
    if (track.inGap(s) || track.inGap(s + 6) || track.inGap(s - 6)) continue;
    const k = track.at(s);
    const { a, b } = branchProfile(k.halfWidth);
    const yaw = Math.atan2(k.t.x, k.t.z);
    // Side shoots every so often, alternating, angled out, up and forward.
    if (rng.next() < 0.28) {
      const side = rng.next() < 0.5 ? -1 : 1;
      const root = at(s, side * a * 0.92, b * 0.75);
      const len = rng.range(5, 11);
      e.set(0, yaw, 0);
      q.setFromEuler(e);
      const out = new THREE.Vector3(side * -1, 0, 0).applyQuaternion(q); // kart frame: +X is left
      const dir = out.clone().multiplyScalar(1).add(new THREE.Vector3(0, rng.range(0.25, 0.8), 0)).add(new THREE.Vector3(k.t.x, 0, k.t.z).multiplyScalar(rng.range(-0.3, 0.6))).normalize();
      const thick = rng.range(0.45, 0.85);
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      m.compose(root.clone().addScaledVector(dir, len / 2), q, new THREE.Vector3(thick, len, thick));
      shoots.push(m.clone());
      const tip = root.clone().addScaledVector(dir, len);
      for (let c = 0; c < 4; c++) {
        const sc = rng.range(1.4, 2.6);
        m.compose(tip.clone().add(new THREE.Vector3(rng.range(-1.5, 1.5), rng.range(-0.5, 1.5), rng.range(-1.5, 1.5))), q, new THREE.Vector3(sc, sc * 0.7, sc));
        leafSpots[c % 3]!.push(m.clone());
      }
    }
    // Moss along the top edges, outside the railing.
    for (const side of [-1, 1]) {
      if (rng.next() < 0.55) {
        const p = at(s + rng.range(-1.5, 1.5), side * (k.halfWidth + WALL_THICK + 0.3), track.surfaceDrop(k.halfWidth + WALL_THICK + 0.3, k.halfWidth) - 0.05);
        const sc = rng.range(0.7, 1.4);
        m.compose(p, new THREE.Quaternion(), new THREE.Vector3(sc * 1.4, sc * 0.25, sc));
        moss.push(m.clone());
      }
    }
    // Shelf fungus and knots on the flanks.
    if (rng.next() < 0.12) {
      const side = rng.next() < 0.5 ? -1 : 1;
      const p = at(s, side * a * 0.98, b * rng.range(0.6, 1.1));
      const sc = rng.range(0.6, 1.1);
      m.compose(p, new THREE.Quaternion(), new THREE.Vector3(sc * 1.2, sc * 0.22, sc * 1.2));
      fungus.push(m.clone());
    }
    if (rng.next() < 0.1) {
      const side = rng.next() < 0.5 ? -1 : 1;
      const p = at(s, side * a * 0.9, b * rng.range(0.4, 1.4));
      const sc = rng.range(0.8, 1.6);
      m.compose(p, new THREE.Quaternion(), new THREE.Vector3(sc, sc * 0.8, sc));
      knots.push(m.clone());
    }
  }
  const wood = (hex: number) => toon(hex, { kind: 'bark' });
  scatter.add(simple(wood(0x7a5638), new THREE.CylinderGeometry(0.5, 1, 1, 9)), shoots, { cell: 70, cast: true, receive: true });
  leafSpots.forEach((list, i) => scatter.add(giantCrown(look, i), list, { cell: 70, cast: true, receive: true, lod: 45 }));
  const rich = quality().rich;
  const mossy: Greens = { dark: look.leafDark, light: look.verge };
  scatter.add(simple(LEAF(), leafClump(0, rich ? 60 : 16, 0.3, mossy, 1), leafClump(0, 0, 0.3, mossy, 1)), moss, { cell: 60, lod: 40, reach: 160, receive: true });
  scatter.add(simple(toon(0xe2bd8a), GEO.sphere), fungus, { cell: 80, reach: 120 });
  scatter.add(simple(wood(0x5f4229), GEO.sphereLo), knots, { cell: 80, reach: 120 });
}

/** A glowing lava fissure under each road gap. */
function fissures(track: Track): THREE.Mesh[] {
  return track.gaps.map((gap) => {
    const mid = track.at((gap.s0 + gap.s1) / 2);
    const len = track.wrap(gap.s1 - gap.s0) + 4;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(mid.halfWidth * 2 + 30, 1, len),
      lavaMaterial(0.8),
    );
    mesh.position.set(mid.p.x, mid.p.y - 4.5, mid.p.z);
    mesh.rotation.y = Math.atan2(mid.t.x, mid.t.z);
    const glow = new THREE.PointLight(0xff5a10, 600, 40, 1.8);
    glow.position.set(0, 3, 0);
    mesh.add(glow);
    return mesh;
  });
}

/**
 * TIMBER! A giant tree by the road: creaks and sways while the event is a
 * warning, crashes across the road when it goes active, leaving its trunk
 * lying where the sim's bump is and its crown heaped over the blocked half.
 */
function fallingTree(track: Track, def: Extract<NonNullable<Track['def']['events']>[number], { kind: 'treefall' }>, look: TrackLook) {
  const g = new THREE.Group();
  const s = track.anchor(def);
  const k = track.at(s);
  const a = track.pointAt(s, -def.blocked * (k.halfWidth + 2));
  const b = track.pointAt(s + TREE.slant, def.blocked * (k.halfWidth + 2));
  // Pivot just above the road, so the fallen trunk lies on it where the sim's bump is.
  const base = new THREE.Vector3(a.x, a.y + 0.25, a.z).addScaledVector(
    new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize(),
    -2.5,
  );
  const lie = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
  const fall = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), lie);

  // The tree: trunk up +Y from the pivot, crown at the top.
  const tree = new THREE.Group();
  tree.position.copy(base);
  g.add(tree);
  const bd = new PartBuilder();
  const LEN = 26;
  bd.add(tree, keepUv(giantTrunk(LEN, 0.85, nearDetail(), 0x6b4e36, look.verge).clone().scale(0.85, LEN, 0.85)), baked('bark'));
  const rich = quality().rich;
  const crownOf = (v: number) => leafClump(v, rich ? 220 : 60, rich ? 0.24 : 0.36, greensOf(look), 2);
  ([[0, LEN, 0, 4.2], [2.6, LEN - 2.5, 1, 3.2], [-2.4, LEN - 2, -1, 3.4], [0.5, LEN + 2.4, -1.5, 3]] as const).forEach(([x, y, z, r], i) =>
    bd.add(tree, crownOf(i % 3), LEAF(), { pos: [x, y, z], scale: [r, r * 0.8, r] }),
  );
  bd.build();

  // What the crown leaves on the road: branches and leaves over the blocked half.
  const debris = new THREE.Group();
  g.add(debris);
  const dd = new PartBuilder();
  const rng = new Rng(123);
  for (let d = TREE.crownFrom; d < TREE.crownTo; d += 1.6) {
    for (let j = 0; j < 2; j++) {
      const lat = def.blocked * rng.range(-0.5, k.halfWidth + 1);
      const p = track.pointAt(s + d + rng.range(-0.6, 0.6), lat);
      const sc = rng.range(1.0, 1.9);
      dd.add(debris, leafClump(rng.next() < 0.5 ? 0 : 1, rich ? 60 : 24, 0.45, greensOf(look), 1), LEAF(), { pos: [p.x, p.y + sc * 0.35, p.z], scale: [sc * 1.2, sc * 0.6, sc] });
      if (rng.next() < 0.4) dd.add(debris, GEO.cylinder, toon(0x7a5638, { kind: 'bark' }), { pos: [p.x, p.y + 0.3, p.z], rot: [Math.PI / 2, rng.range(0, 3), 0.3], scale: [0.18, rng.range(2, 4), 0.18] });
    }
  }
  dd.build();
  debris.visible = false;

  return {
    group: g,
    update(e: EventState | null, time: number) {
      if (!e || e.phase === 'idle') {
        tree.quaternion.identity();
        debris.visible = false;
        return;
      }
      if (e.phase === 'warning') {
        // Creaking: an uneasy sway that grows.
        const sway = Math.sin(time * 1.6) * 0.012 + Math.sin(time * 4.3) * 0.006 * Math.min(1, e.t / 30);
        tree.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), sway);
        debris.visible = false;
        return;
      }
      // Falling: accelerating over about a second and a quarter, then a little bounce.
      const t = e.t;
      const f = Math.min(1, 0.65 * t * t);
      const bounce = f >= 1 ? Math.max(0, Math.sin((t - 1.24) * 9) * Math.exp(-(t - 1.24) * 4) * 0.04) : 0;
      tree.quaternion.slerpQuaternions(new THREE.Quaternion(), fall, f - bounce);
      debris.visible = f >= 1;
    },
  };
}

/**
 * SNAP! The stretch of branch that breaks mid-race, drawn as its own piece:
 * cracks open across it during the warning (and it sags), then it falls away.
 * The broken stub — a bark ramp — appears, and the barrier over the drop goes.
 */
function snappingBranch(track: Track, index: number, barriers: THREE.Object3D, look: TrackLook) {
  const g = new THREE.Group();
  const range = track.snapRanges()[0]!;
  const def = track.def.events![index] as { rampHeight: number };
  const n = track.samples.length;
  const i0 = Math.ceil(range.s0);
  const count = Math.max(2, Math.floor(range.s1) - i0 + 2);
  const bark = roadMaterial(look, THREE.DoubleSide);
  const piece = branchMesh(track, [i0 % n, count], bark);
  // Cracks: dark jagged slashes across the top, revealed during the warning.
  const cracks = new THREE.Group();
  const cb = new PartBuilder();
  for (const f of [0.15, 0.55, 0.9]) {
    const s = range.s0 + (range.s1 - range.s0) * f;
    const smp = track.at(s);
    for (let j = -2; j <= 2; j++) {
      const p = track.pointAt(s + (j % 2) * 0.4, j * smp.halfWidth * 0.32);
      cb.add(cracks, GEO.box, toon(0x1a1009), { pos: [p.x, p.y + 0.04, p.z], rot: [0, Math.atan2(smp.t.x, smp.t.z) + j * 0.5, 0], scale: [0.12, 0.06, 2.2] });
    }
  }
  cb.build(false);
  cracks.visible = false;
  piece.add(cracks);
  g.add(piece);
  // The stub ramp: a bark wedge that tips up where the branch broke.
  const ramp = new THREE.Group();
  const rb = new PartBuilder();
  const [r0, r1] = range.ramp;
  for (let s = r0; s < r1; s += 1) {
    const smp = track.at(s);
    const h = (def.rampHeight * (s - r0)) / (r1 - r0);
    const p = track.pointAt(s + 0.5, 0);
    rb.add(ramp, GEO.box, toon(0x94694a, { kind: 'bark' }), {
      pos: [p.x, p.y + h / 2 + 0.05, p.z],
      rot: [0, Math.atan2(smp.t.x, smp.t.z), 0],
      scale: [smp.halfWidth * 2, h + 0.1, 1.02],
    });
  }
  rb.build();
  ramp.visible = false;
  g.add(ramp);
  const mid = track.at((range.s0 + range.s1) / 2);
  const hideBarriers = () => {
    for (const inst of barriers.children) {
      if (!(inst instanceof THREE.InstancedMesh)) continue;
      const per = inst.count / track.walls.length;
      track.walls.forEach((w, wi) => {
        if (track.between(w.s, range.s0 - 2, range.s1 + 2) || track.between(w.s + 2, range.s0, range.s1)) {
          for (let k = 0; k < per; k++) inst.setMatrixAt(wi * per + k, new THREE.Matrix4().makeScale(0, 0, 0));
        }
      });
      inst.instanceMatrix.needsUpdate = true;
    }
  };
  let broken = false;
  return {
    group: g,
    update(e: EventState | null, time: number) {
      const phase = e?.phase ?? 'idle';
      cracks.visible = phase === 'warning';
      if (phase === 'idle') {
        piece.position.set(0, 0, 0);
        piece.rotation.set(0, 0, 0);
        piece.visible = true;
        ramp.visible = false;
        return;
      }
      if (phase === 'warning') {
        // Sagging, with a nervous shiver.
        piece.position.set(0, -0.12 - Math.sin(time * 9) * 0.015, 0);
        return;
      }
      if (!broken) {
        broken = true;
        hideBarriers();
      }
      ramp.visible = true;
      // Falling away: drop and tumble, gone after a few seconds.
      const t = e!.t;
      piece.position.set(0, -0.5 * 16 * t * t, 0);
      piece.visible = t < 3;
      piece.rotation.set(0, 0, 0);
      piece.rotateOnWorldAxis(new THREE.Vector3(mid.t.x, 0, mid.t.z).normalize(), t * 0.6);
    },
  };
}

function proto(draw: (b: PartBuilder, node: THREE.Object3D) => void): Map<THREE.Material, THREE.BufferGeometry> {
  const b = new PartBuilder();
  const node = new THREE.Object3D();
  draw(b, node);
  return b.geometries(node);
}
