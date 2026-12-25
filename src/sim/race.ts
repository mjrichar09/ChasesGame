/**
 * One race: the physics world, the track, eight karts and the rules.
 *
 * This is the whole simulation — no three.js, no DOM, no Math.random — so a
 * race can be run headless in Node from a seed and a stream of inputs. The
 * game layer feeds it inputs (from the keyboard, touch, or the AI) and the
 * renderer only reads from it.
 *
 * Progress is a single number per kart, `dist`: metres travelled along the
 * centreline since the start line, unwrapped. Laps, positions and the finish
 * all fall out of it, and because it only grows by driving the road in order,
 * there is no shortcut and no lap credit for driving backwards.
 */

import RAPIER from '@dimforge/rapier3d-compat';
import { KART, PARROT, RACE, SIM } from '../data/tuning.js';
import { type DriverInput, NEUTRAL_INPUT } from './input.js';
import { Items } from './items.js';
import { BARRIER_GROUPS, FENCE_GROUPS, GROUND_GROUPS, Kart, TREE_GROUPS, yawQuat } from './kart.js';
import { type EventState, TREE, stepEvents } from './events.js';
import { lavaFront } from './lava.js';
import { MOVES, type Move, type SwaggerTrack, newSwaggerTrack, shoves, stepSwagger } from './swagger.js';
import { buildTerrain, terrainHeight } from './terrain.js';
import { type Props, type Solid, buildProps, propSolids, solidsMesh } from './props.js';
import { LOOKS } from '../data/tracks/looks.js';
import { type Vec3, add, clamp, cross, dot, normalize, scale, sub, v3 } from './math.js';
import { Rng } from './rng.js';
import { Track, type TrackDef } from './track.js';

let rapierReady: Promise<void> | null = null;
/** Rapier's wasm has to be initialised once before any world exists. */
export function initPhysics(): Promise<void> {
  rapierReady ??= RAPIER.init();
  return rapierReady;
}

export type Phase = 'countdown' | 'racing' | 'done';

export interface Progress {
  /** Metres along the centreline since the start line, unwrapped. */
  dist: number;
  /** Last projected position on the centreline. */
  s: number;
  lateral: number;
  /** Completed laps (0 on the first lap). */
  lap: number;
  /** Race time when the kart crossed the line for the last time, or null. */
  finishTime: number | null;
  /** Last spot known to be safely on the road, for respawns. */
  safeS: number;
  offTrack: number;
  stuck: number;
  /** Seconds left of respawn grace. */
  grace: number;
  respawns: number;
  /** Caught by the lava: out of the race. */
  dnf: boolean;
  /** Lap distance when the current parrot flight began (null when not flying). */
  flightStart: number | null;
  /** Seconds before another wall bonk can register. */
  bonkCooldown: number;
  /** Why the last respawn happened — for tuning and tests. */
  lastRespawn: 'fell' | 'offTrack' | 'stuck' | null;
  /** Best and per-lap times. */
  lapTimes: number[];
}

export interface RaceOptions {
  seed?: number;
  karts?: number;
  laps?: number;
  /** Swagger meters and moves (default on). */
  swagger?: boolean;
  /** Each kart's signature move, by kart index (default: the roster's, in order). */
  moves?: Move[];
  /**
   * Online play (see net/). 'host' runs the official race, with other players'
   * karts as proxies that follow their reports. 'client' only drives its own
   * kart (`own`): everything shared — items, hits, laps, events, the lava —
   * arrives from the host. Default 'solo'.
   */
  role?: Role;
  /** The client's own kart. */
  own?: number;
}

export type Role = 'solo' | 'host' | 'client';

/** How far behind the lava front, m, a kart driven on another phone may be before it counts. */
const PROXY_LAVA_GRACE = 5;

/** Trees further than this beyond the road edge, m, are not solid. */
export const TREE_REACH = 18;

export class RaceSim {
  readonly track: Track;
  readonly world: RAPIER.World;
  readonly karts: Kart[] = [];
  readonly progress: Progress[] = [];
  readonly items: Items;
  readonly laps: number;
  readonly dt = 1 / SIM.hz;
  readonly rng: Rng;

  phase: Phase = 'countdown';
  /** Seconds since the countdown began. Racing starts at `RACE.countdown`. */
  clock = 0;
  /** Finishing order, by kart index. */
  readonly finishOrder: number[] = [];
  /** Swagger is on for this race. */
  readonly swaggerOn: boolean;
  /** Per-kart swagger bookkeeping. */
  readonly swaggerTrack: SwaggerTrack[] = [];
  /** Mid-race track events and their phases (read by the renderer). */
  readonly events: EventState[];
  /** The road collider, rebuilt when a branch snaps. */
  private roadCollider!: RAPIER.Collider;
  private ground!: RAPIER.RigidBody;
  private readonly wallColliders: RAPIER.Collider[] = [];
  /** The invisible fence over each barrier (null where something passes overhead). */
  private readonly fenceColliders: (RAPIER.Collider | null)[] = [];
  /** The trees along the course (solid: see sim/props.ts). */
  props!: Props;
  /** The trees that are solid (those within reach of the road). */
  solidTrees: Solid[] = [];
  /** Where each kart sits on the grid; held there until GO. */
  private readonly gridPos: Vec3[] = [];
  /** Kart indices that respawned this step (for effects). */
  respawned: number[] = [];
  readonly role: Role;
  /** The kart this device drives in a client race (-1 otherwise). */
  readonly own: number;
  /** Finishing order from the host, which a client race uses instead of its own. */
  order: number[] | null = null;
  /** Respawns and wall bonks that proxies' phones reported, for the next step. */
  private reportedRespawns: number[] = [];
  private reportedBonks: { kart: number; strength: number }[] = [];

  constructor(def: TrackDef, opts: RaceOptions = {}) {
    this.track = new Track(def);
    // A point-to-point track is one "lap", start line to finish line.
    this.laps = this.track.closed ? (opts.laps ?? RACE.laps) : 1;
    this.rng = new Rng(opts.seed ?? 1);
    this.role = opts.role ?? 'solo';
    this.own = this.role === 'client' ? (opts.own ?? 0) : -1;
    this.world = new RAPIER.World({ x: 0, y: -SIM.gravity, z: 0 });
    this.world.timestep = this.dt;
    this.buildTrack();
    this.items = new Items(this.track, this.rng);
    this.items.authority = this.role !== 'client';
    this.items.own = this.own;
    this.events = (def.events ?? []).map((d) => ({ def: d, phase: 'idle' as const, t: 0, stage: 0 }));
    this.swaggerOn = opts.swagger ?? true;

    const count = opts.karts ?? RACE.karts;
    for (let i = 0; i < count; i++) {
      const { pos, yaw } = this.gridSlot(i);
      const kart = new Kart(RAPIER, this.world, i, pos, yawQuat(yaw));
      kart.move = opts.moves?.[i] ?? MOVES[i % MOVES.length]!;
      this.karts.push(kart);
      this.gridPos.push(pos);
      const p = this.track.project(pos);
      this.swaggerTrack.push(newSwaggerTrack(count, i + 1));
      this.progress.push({
        dist: this.track.closed ? this.track.delta(0, p.s) : p.s - this.track.startS,
        s: p.s,
        lateral: p.lateral,
        lap: 0,
        finishTime: null,
        safeS: p.s,
        offTrack: 0,
        stuck: 0,
        grace: 0,
        respawns: 0,
        bonkCooldown: 0,
        dnf: false,
        flightStart: null,
        lastRespawn: null,
        lapTimes: [],
      });
    }
  }

  private buildTrack(): void {
    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.ground = ground;
    this.roadCollider = this.makeRoad();
    // The jungle floor around and under the track.
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(600, 0.5, 600)
        .setTranslation(100, -1, -40)
        .setFriction(0.8)
        .setCollisionGroups(GROUND_GROUPS),
      ground,
    );
    // A mountainside (or other shaped ground) under and around the road.
    const terrain = buildTerrain(this.track);
    if (terrain) {
      this.world.createCollider(
        RAPIER.ColliderDesc.trimesh(terrain.vertices, terrain.indices).setFriction(0.8).setCollisionGroups(GROUND_GROUPS),
        ground,
      );
    }
    // Trees: solid trunks and crowns, in the barrier group so wheels never
    // ride up them — a kart (flying or not) just thumps into the tree.
    const look = LOOKS[this.track.def.id];
    const heightAt = (x: number, z: number) => {
      const h = terrain ? terrainHeight(terrain, x, z) : NaN;
      return Number.isNaN(h) ? -0.5 : h;
    };
    this.props = buildProps(this.track, look ?? { scenery: 0 }, heightAt);
    // Only trees a kart can reach are solid — the deep forest stays scenery —
    // and they go in as one mesh: hundreds of separate colliders slowed every
    // physics step.
    const reachable = propSolids(this.props).filter((solid) => {
      const near = this.track.project({ x: solid.x, y: solid.kind === 'ball' ? solid.y : solid.y1, z: solid.z });
      return Math.abs(near.lateral) - this.track.at(near.s).halfWidth <= TREE_REACH;
    });
    this.solidTrees = reachable;
    if (reachable.length) {
      const trees = solidsMesh(reachable);
      this.world.createCollider(
        RAPIER.ColliderDesc.trimesh(trees.vertices, trees.indices).setFriction(0.5).setRestitution(0.2).setCollisionGroups(TREE_GROUPS),
        ground,
      );
    }
    for (const hull of this.track.kickerHulls()) {
      const desc = RAPIER.ColliderDesc.convexHull(hull);
      if (desc) this.world.createCollider(desc.setFriction(0.6).setCollisionGroups(GROUND_GROUPS), ground);
    }
    for (const w of this.track.walls) {
      const c = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(w.half.x, w.half.y, w.half.z)
          .setTranslation(w.center.x, w.center.y, w.center.z)
          .setRotation(yawQuat(w.yaw))
          // Grippy logs: scraping along the barrier costs real speed, so
          // overcooking a corner is slower than braking for it.
          .setFriction(0.7)
          .setRestitution(0.25)
          .setCollisionGroups(BARRIER_GROUPS),
        ground,
      );
      this.wallColliders.push(c);
      // The invisible fence from the top of the logs up: no jumping off the track.
      const top = w.center.y + w.half.y;
      const half = (w.fenceTop - top) / 2;
      this.fenceColliders.push(
        half > 0.25
          ? this.world.createCollider(
              RAPIER.ColliderDesc.cuboid(w.half.x, half, w.half.z)
                .setTranslation(w.center.x, top + half, w.center.z)
                .setRotation(yawQuat(w.yaw))
                .setFriction(0.3)
                .setRestitution(0.2)
                .setCollisionGroups(FENCE_GROUPS),
              ground,
            )
          : null,
      );
    }
  }

  private makeRoad(): RAPIER.Collider {
    const road = this.track.roadMesh();
    return this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(road.vertices, road.indices).setFriction(0.6).setCollisionGroups(GROUND_GROUPS),
      this.ground,
    );
  }

  /**
   * Where a parrot must carry the kart before it may let go, or null if it
   * would come down on the road. The kart and its predicted landing must both
   * be over solid road (no gap, not near an edge) close to where the lap says
   * the kart is — so
   * the parrot can't drop a kart off the side, into a gap, or onto some other
   * stretch of the course.
   */
  private parrotHome(kart: Kart, pr: Progress): Vec3 | null {
    const track = this.track;
    const pos = kart.position;
    const v = kart.velocity;
    const safe = (p: Vec3, margin: number): boolean => {
      const q = track.project(p, pr.s);
      const k = track.at(q.s);
      if (Math.abs(track.delta(pr.s, q.s)) > 60 || !k.road) return false;
      if (track.inGap(q.s - 4) || track.inGap(q.s) || track.inGap(q.s + 4)) return false;
      return Math.abs(q.lateral) < k.halfWidth - margin;
    };
    // Where it is now, and where it comes down: the drift through the sag and the fall.
    const t = Math.min(Math.max(0, kart.flyTime), PARROT.sag) * 0.6 + 0.4;
    const land = v3(pos.x + v.x * t, pos.y, pos.z + v.z * t);
    if (safe(pos, 2) && safe(land, 3)) return null;
    // Head for the middle half of the road a little way on.
    const s = pr.s + 15;
    const hw = track.at(s).halfWidth;
    return track.pointAt(s, clamp(pr.lateral, -hw * 0.5, hw * 0.5));
  }

  /** Laps completed by whoever is furthest round (DNFs excluded). */
  private get leaderLaps(): number {
    let best = 0;
    for (const p of this.progress) if (!p.dnf) best = Math.max(best, Math.floor(p.dist / this.lapLength));
    return Math.max(0, best);
  }

  /** Make an event's change to the track real (a client is told when by the host). */
  applyEvent(e: EventState): void {
    const d = e.def;
    const track = this.track;
    if (d.kind === 'treefall') {
      const s = track.anchor(d);
      const k = track.at(s);
      // The trunk: a low triangular bump lying diagonally across the road.
      const a = track.pointAt(s, -d.blocked * (k.halfWidth + 2));
      const b = track.pointAt(s + TREE.slant, d.blocked * (k.halfWidth + 2));
      const axis = normalize(sub(b, a));
      const perp = normalize(cross(axis, v3(0, 1, 0)));
      const pts: number[] = [];
      for (const end of [a, b]) {
        for (const [w, h] of [[-TREE.trunkWidth / 2, -0.2], [TREE.trunkWidth / 2, -0.2], [0, TREE.trunkHeight]] as const) {
          pts.push(end.x + perp.x * w, end.y + h, end.z + perp.z * w);
        }
      }
      const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(pts));
      if (hull) this.world.createCollider(hull.setFriction(0.6).setCollisionGroups(GROUND_GROUPS), this.ground);
      track.brush.push({ s0: s + TREE.crownFrom, s1: s + TREE.crownTo, side: d.blocked });
      this.items.events.push({ type: 'track', kind: 'treefall', pos: track.pointAt(s + 4, 0) });
    } else if (d.kind === 'flood') {
      for (const w of track.waters) {
        w.s0 = w.base[0] - (d.grow / 2) * e.stage;
        w.s1 = w.base[1] + (d.grow / 2) * e.stage;
      }
      this.items.events.push({ type: 'track', kind: 'flood', pos: track.pointAt(track.waters[0]?.s0 ?? 0, 0), stage: e.stage });
    } else if (d.kind === 'snap') {
      const s = track.anchor(d);
      const gap = { s0: s + d.rampLength, s1: s + d.rampLength + d.length };
      track.kickers.push({ s0: s, s1: gap.s0, height: d.rampHeight, lateral: 0, halfWidth: track.def.width / 2, full: true });
      track.gaps.push(gap);
      for (const smp of track.samples) if (track.inGap(smp.s)) smp.road = false;
      // New road (with the hole in it), the stub as a ramp, and no barrier over the drop.
      this.world.removeCollider(this.roadCollider, false);
      this.roadCollider = this.makeRoad();
      const hulls = track.kickerHulls();
      const ramp = RAPIER.ColliderDesc.convexHull(hulls[hulls.length - 1]!);
      if (ramp) this.world.createCollider(ramp.setFriction(0.6).setCollisionGroups(GROUND_GROUPS), this.ground);
      track.walls.forEach((w, i) => {
        if (track.between(w.s, gap.s0 - 2, gap.s1 + 2) || track.between(w.s + 2, gap.s0, gap.s1)) {
          this.wallColliders[i]?.setEnabled(false);
          this.fenceColliders[i]?.setEnabled(false);
        }
      });
      this.items.events.push({ type: 'track', kind: 'snap', pos: track.pointAt((gap.s0 + gap.s1) / 2, 0) });
    }
  }

  /** Two-wide staggered grid behind the start line. */
  gridSlot(i: number): { pos: Vec3; yaw: number } {
    const row = Math.floor(i / 2);
    const side = i % 2 === 0 ? -1 : 1;
    const s = this.track.startS - 6 - row * 7 - (side > 0 ? 3 : 0);
    const k = this.track.at(s);
    const pos = add(this.track.pointAt(s, side * 3.2), v3(0, 0.9, 0));
    return { pos, yaw: Math.atan2(k.t.x, k.t.z) };
  }

  get raceTime(): number {
    return Math.max(0, this.clock - RACE.countdown);
  }

  /** One lap: the loop, or start line to finish line on an open track. */
  get lapLength(): number {
    return this.track.closed ? this.track.length : this.track.finishS - this.track.startS;
  }

  get raceLength(): number {
    return this.laps * this.lapLength;
  }

  /** Where the lava front is (−∞ on tracks without lava). */
  get lavaS(): number {
    return this.phase === 'countdown' ? -Infinity : lavaFront(this.track.def, this.track.startS, this.raceTime);
  }

  /** Kart indices ordered first to last. */
  standings(): number[] {
    if (this.order) return [...this.order];
    const order = this.karts.map((k) => k.index);
    return order.sort((a, b) => {
      const fa = this.progress[a]!.finishTime;
      const fb = this.progress[b]!.finishTime;
      if (fa !== null && fb !== null) return fa - fb;
      if (fa !== null) return -1;
      if (fb !== null) return 1;
      // Still running ahead of anyone the lava has taken.
      const da = this.progress[a]!.dnf;
      const db = this.progress[b]!.dnf;
      if (da !== db) return da ? 1 : -1;
      return this.progress[b]!.dist - this.progress[a]!.dist;
    });
  }

  /** 1-based race position of a kart. */
  position(index: number): number {
    return this.standings().indexOf(index) + 1;
  }

  /** Advance one fixed step with each kart's held input. */
  step(inputs: readonly DriverInput[]): void {
    const dt = this.dt;
    this.clock += dt;
    this.respawned = this.reportedRespawns;
    this.reportedRespawns = [];
    if (this.phase === 'countdown' && this.clock >= RACE.countdown) this.phase = 'racing';
    const live = this.phase !== 'countdown';
    const held = this.karts.map((_, i) =>
      live && !this.progress[i]!.dnf ? (inputs[i] ?? NEUTRAL_INPUT) : NEUTRAL_INPUT,
    );

    const client = this.role === 'client';
    if (live && !client) for (const e of stepEvents(this.events, this.leaderLaps, dt)) this.applyEvent(e);
    const flood = this.events.find((e) => e.def.kind === 'flood');
    const stage = flood?.stage ?? 0;
    for (const kart of this.karts) {
      const pr = this.progress[kart.index]!;
      kart.wet = !kart.flying && this.track.inWater(pr.s) && Math.abs(pr.lateral) < this.track.at(pr.s).halfWidth + 4;
      kart.brush = !kart.flying && kart.grounded > 0 && this.track.inBrush(pr.s, pr.lateral);
      kart.waterDepth = 1 + 0.45 * stage;
      if (kart.wet && flood && flood.def.kind === 'flood') {
        // The creek runs across the road; the flood pushes karts downstream.
        const r = this.track.at(pr.s).r;
        kart.current = scale(v3(r.x, 0, r.z), flood.def.current * stage);
      } else kart.current = v3();
      // The parrot holds its height over the road below (never below take-off).
      if (kart.flying) {
        kart.flyTargetY = Math.max(kart.flyBaseY, this.track.at(pr.s).p.y) + PARROT.altitude;
        kart.flyHome = this.parrotHome(kart, pr);
      }
    }
    const eventsFrom = this.items.events.length;
    for (const b of this.reportedBonks) {
      this.items.events.push({ type: 'bonk', kart: b.kart, pos: this.karts[b.kart]!.position, strength: b.strength });
    }
    this.reportedBonks = [];
    this.items.step(dt, this.karts, held, live);
    for (const kart of this.karts) {
      if (kart.proxy) kart.stepProxy(dt, held[kart.index]!);
      else if (!this.progress[kart.index]!.dnf) kart.step(dt, held[kart.index]!);
    }
    this.bumpProxies();
    this.world.step();
    // Until GO every kart is held on its grid spot: free to settle on its
    // springs, but not to roll down a banked or sloping grid (Lava Run's grid
    // is downhill, and karts used to coast metres before the lights).
    if (this.phase === 'countdown') {
      for (const kart of this.karts) {
        if (kart.proxy) continue;
        const g = this.gridPos[kart.index]!;
        const t = kart.body.translation();
        const v = kart.body.linvel();
        const w = kart.body.angvel();
        kart.body.setTranslation({ x: g.x, y: t.y, z: g.z }, true);
        kart.body.setLinvel({ x: 0, y: v.y, z: 0 }, true);
        kart.body.setAngvel({ x: w.x, y: 0, z: w.z }, true);
      }
    }
    for (const kart of this.karts) {
      // A client follows everyone else's progress from the host.
      if (client && kart.index !== this.own) continue;
      if (!this.progress[kart.index]!.dnf) this.track1(kart, held[kart.index]!);
    }
    if (live) {
      stepSwagger(this, held, eventsFrom);
      shoves(this);
    }
  }

  /**
   * Karts driven here against proxies (karts driven on other phones): a soft
   * push apart, like a bump between two karts of equal mass — this kart takes
   * its half of the closing speed and is eased out of any overlap.
   */
  private bumpProxies(): void {
    const reach = 2 * KART.half.x + 0.5;
    for (const k of this.karts) {
      if (k.proxy || k.out || k.flying) continue;
      const pk = k.position;
      for (const o of this.karts) {
        if (!o.proxy || o.out || o.flying) continue;
        const rel = sub(pk, o.position);
        const d = Math.hypot(rel.x, rel.z);
        if (d >= reach + 0.6 || d < 1e-3 || Math.abs(rel.y) > 1.2) continue;
        // Narrow side to side, longer nose to tail.
        const f = o.forward;
        const along = Math.abs(rel.x * f.x + rel.z * f.z) / d;
        const touch = reach + along * (2 * KART.half.z - 2 * KART.half.x) * 0.5;
        if (d >= touch) continue;
        const n = v3(rel.x / d, 0, rel.z / d);
        const vk = k.velocity;
        const vo = o.velocity;
        const closing = (vk.x - vo.x) * n.x + (vk.z - vo.z) * n.z;
        let j = 0;
        if (closing < 0) j += -closing * 0.5 * 1.3;
        j += Math.min(4, (touch - d) * 6) * this.dt * 20;
        k.body.applyImpulse(scale(n, j * KART.mass), true);
      }
    }
  }

  /** Lap progress, finishing, and respawns for one kart. */
  private track1(kart: Kart, input: DriverInput): void {
    const pr = this.progress[kart.index]!;
    const pos = kart.position;
    let p = this.track.project(pos, pr.s);
    // In and just after a parrot flight the kart may be anywhere — that is
    // the point of it — so search the whole lap and accept a shortcut (a
    // forward jump of up to `maxSkip` of a lap; never a lap's worth).
    // One flight is worth at most `maxSkip` of a lap however it is flown.
    const airborne = kart.flying || kart.sinceFlight < PARROT.landGrace;
    if (kart.flying && pr.flightStart === null) pr.flightStart = pr.dist;
    if (!airborne) pr.flightStart = null;
    if (airborne) {
      const g = this.track.project(pos, -1);
      const jump = this.track.delta(pr.s, g.s);
      const cap = (pr.flightStart ?? pr.dist) + this.track.length * PARROT.maxSkip;
      const localOff = Math.abs(p.lateral) - this.track.at(p.s).halfWidth;
      const globalOff = Math.abs(g.lateral) - this.track.at(g.s).halfWidth;
      if (g.s !== p.s && globalOff < localOff - 1 && jump > -20 && pr.dist + jump <= cap) p = g;
    }
    const d = this.track.delta(pr.s, p.s);
    pr.dist += d;
    pr.s = p.s;
    pr.lateral = p.lateral;
    pr.grace = Math.max(0, pr.grace - this.dt);

    // Laps, the finish and the lava are the host's to call.
    const official = this.role !== 'client';
    const lap = Math.max(0, Math.floor(pr.dist / this.lapLength));
    if (official && lap > pr.lap && pr.finishTime === null) {
      const prevTotal = pr.lapTimes.reduce((a, b) => a + b, 0);
      pr.lapTimes.push(this.raceTime - prevTotal);
      pr.lap = lap;
      if (lap >= this.laps) {
        pr.finishTime = this.raceTime;
        this.finishOrder.push(kart.index);
      }
    }

    // Caught by the lava — unless the parrot has you up out of it.
    // A proxy is seen here a moment late, so its phone gets that moment back.
    const lavaGrace = kart.proxy ? PROXY_LAVA_GRACE : 0;
    if (official && pr.finishTime === null && !kart.flying && p.s < this.lavaS - lavaGrace) {
      this.toast(kart);
      return;
    }
    // A proxy's bonks and respawns happen on the phone driving it.
    if (kart.proxy) return;

    const sample = this.track.at(p.s);
    this.bonk(kart, pr, sample, p.lateral);
    const onRoad = sample.road && Math.abs(p.lateral) < sample.halfWidth + 1;
    if (onRoad && kart.grounded >= 2 && !this.nearGap(p.s)) pr.safeS = p.s;
    // While flying, the nearest road under the kart is where it would respawn
    // — a bad landing costs the landing, not the shortcut.
    if (kart.flying && sample.road && !this.nearGap(p.s) && Math.abs(p.lateral) < sample.halfWidth + 25) pr.safeS = p.s;
    if (kart.flying) {
      pr.offTrack = 0;
      pr.stuck = 0;
      return;
    }

    // Fell in the river, off an edge, or out of the world.
    const fell = pos.y < sample.p.y - (sample.road ? 4 : 2.5) || pos.y < -3;
    if (Math.abs(p.lateral) > sample.halfWidth + 2.5) pr.offTrack += this.dt;
    else pr.offTrack = 0;
    const speed = Math.hypot(kart.velocity.x, kart.velocity.z);
    // Stuck: trying to go (either pedal — the AI backs out on the brake) and
    // not moving, or hung up with no wheels on anything (beached on a barrier).
    const trying = input.throttle > 0.5 || input.brake > 0.5;
    const beached = kart.airTime > RACE.stuckTime;
    if (this.phase === 'racing' && ((trying && speed < 1 && !kart.spinning) || beached)) pr.stuck += this.dt;
    else pr.stuck = 0;

    const why = fell ? 'fell' : pr.offTrack > RACE.offTrackTime ? 'offTrack' : pr.stuck > RACE.stuckTime ? 'stuck' : null;
    if (why) {
      pr.lastRespawn = why;
      // Into a lava fissure is into the lava.
      if (why === 'fell' && this.track.def.lava && this.track.inGap(p.s)) this.toast(kart);
      else this.respawn(kart);
    }
  }

  /**
   * Arcade wall penalty. The kart's edge is at the barrier and it is closing on
   * it fast: take a big bite of speed, wobble it, and report it for effects.
   */
  private bonk(kart: Kart, pr: Progress, sample: ReturnType<Track['at']>, lateral: number): void {
    pr.bonkCooldown = Math.max(0, pr.bonkCooldown - this.dt);
    // Only a kart on its wheels can bonk — not one flying or jumping over the logs.
    if (pr.bonkCooldown > 0 || !sample.road || this.track.inWater(pr.s) || kart.grounded === 0 || kart.immune || kart.noBrakesTime > 0) return;
    const side = Math.sign(lateral);
    if (Math.abs(lateral) < sample.halfWidth - KART.half.x - 0.35) return;
    const v = kart.velocity;
    // Closing speed toward this side's barrier (sample.r points to the right).
    const closing = dot(v, sample.r) * side;
    if (closing < KART.bonkSpeed) return;
    kart.body.setLinvel(v3(v.x * KART.bonkKeep, v.y, v.z * KART.bonkKeep), true);
    kart.wobbleTime = Math.max(kart.wobbleTime, 0.4);
    // A banana boost ends at the logs, or it holds the kart pinned against them.
    kart.boostTime = 0;
    pr.bonkCooldown = 0.6;
    this.items.events.push({ type: 'bonk', kart: kart.index, pos: kart.position, strength: Math.min(1, closing / 12) });
  }

  /** True within the run-up to a gap, the gap itself, or just after it. */
  private nearGap(s: number): boolean {
    return this.track.gaps.some((g) => this.track.between(s, g.s0 - 25, g.s1 + 4));
  }

  /** Put a kart back on the road at its last safe spot, facing the right way. */
  respawn(kart: Kart): void {
    const pr = this.progress[kart.index]!;
    let s = pr.safeS - 3;
    // Never right at the far edge of a gap or a terrace ledge: a kart put down
    // there hangs its tail over the drop, tips back off and respawns there
    // again, forever.
    for (const g of this.track.gaps) if (this.track.between(s, g.s0 - 2, g.s1 + 5)) s = g.s1 + 5;
    // Nowhere safe left to put it: the lava already has the spot.
    if (s < this.lavaS + 6) {
      this.toast(kart);
      return;
    }
    const k = this.track.at(s);
    const lateral = Math.max(-k.halfWidth + 2, Math.min(k.halfWidth - 2, pr.lateral * 0.5));
    const pos = add(this.track.pointAt(s, lateral), add(scale(k.n, 1.0), v3(0, 0.2, 0)));
    kart.place(pos, yawQuat(Math.atan2(k.t.x, k.t.z)));
    pr.dist += this.track.delta(pr.s, s);
    pr.s = s = this.track.wrap(s);
    pr.offTrack = 0;
    pr.stuck = 0;
    pr.grace = RACE.respawnGrace;
    pr.respawns++;
    this.respawned.push(kart.index);
  }

  /** A proxy's phone put it back on the road (it has already moved there). */
  reportRespawn(kart: number): void {
    this.reportedRespawns.push(kart);
    this.progress[kart]!.respawns++;
  }

  /** A proxy's phone says it hit the logs. */
  reportBonk(kart: number, strength: number): void {
    this.reportedBonks.push({ kart, strength });
  }

  /** True once every kart has finished. */
  get allFinished(): boolean {
    return this.progress.every((p) => p.finishTime !== null || p.dnf);
  }

  /**
   * The lava takes a kart: it stops where it is, out of the race. In a client
   * race only the host can say so (`ruled`).
   */
  toast(kart: Kart, ruled = false): void {
    if (this.role === 'client' && !ruled) return;
    if (kart.coolTime > 0 && !ruled) return; // Too cool for lava.
    const pr = this.progress[kart.index]!;
    pr.dnf = true;
    kart.out = true;
    kart.body.setLinvel(v3(), false);
    kart.body.setAngvel(v3(), false);
    kart.body.setEnabled(false);
    this.items.events.push({ type: 'toasted', kart: kart.index, pos: kart.position });
  }

  free(): void {
    this.world.free();
  }
}
