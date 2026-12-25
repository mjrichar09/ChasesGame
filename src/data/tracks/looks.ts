/**
 * How each circuit looks: sky, fog, light, and which set-pieces it has.
 *
 * Kept apart from the `TrackDef`s because none of this touches the sim — it
 * is read only by the renderer and the menu.
 */

import { CANOPY_STREAM } from './jungle2.js';

export interface TrackLook {
  /** Shown on the track-select button. */
  blurb: string;
  skyTop: number;
  /** The sky about 18° up; at the horizon it is the fog colour, so there is no seam. */
  skyMid: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sun: number;
  sunIntensity: number;
  /** Degrees above the horizon. */
  sunElevation: number;
  /** Strength of sky reflections and fill (desktop). */
  envIntensity: number;
  /** Distant hills painted on the sky: ranges all round, or islands out to sea. */
  hills?: 'ranges' | 'islands';
  /** Road surface and the turf along its edges. */
  roadBase: number;
  verge: number;
  /** Foliage, shaded and sunlit. */
  leafDark: number;
  leafLight: number;
  /** Barrier logs. */
  log: number;
  /** Water by depth. */
  waterShallow: number;
  waterDeep: number;
  /** Ground texture base colour. */
  ground: string;
  /** A closed roof of leaves over the whole course. */
  canopy: boolean;
  /** Vine arches over the road (open-sky tracks). */
  vineArches: boolean;
  /** A stream winding across the map, as a polyline on the ground. */
  stream?: { x: number; z: number }[];
  /** Multiplier on the scenery counts. */
  scenery: number;
  /** Road surface: packed dirt, or the bark deck of a branch. */
  road: 'dirt' | 'bark';
  /** Barriers: logs, or vine ropes on posts. */
  barrier: 'logs' | 'vines';
  /** Water under the road gaps (a river), or nothing (a long drop). */
  riverUnderGaps: boolean;
  /** Branches under the road, giant trees, and a sea of treetops below. */
  branches: boolean;
  /** Glowing lava down in the road gaps (a fissure) instead of water. */
  gapLava?: boolean;
  /** Cloud colour, for open skies (omit under a canopy). */
  clouds?: number;
  /** Grass tufts along the road's edges. */
  tufts?: boolean;
  /** Ground height below which nothing grows (the sea, on a coast). */
  shoreline?: number;
  /** Leaves drifting down around the camera, a second (0 or omitted: none). */
  leaves?: number;
  /** What the wind carries: two colours to mix, and the size of the biggest, m. */
  litter?: { colors: [number, number]; size: number };
  /** Glowing embers rising around the camera, a second. */
  embers?: number;
  /** Waves surging over the ford, throwing spray (a coast). */
  waveSpray?: boolean;
}

export const LOOKS: Record<string, TrackLook> = {
  'vine-valley': {
    blurb: 'Sunny, fast, a river gap to clear.',
    skyTop: 0x2f86d8,
    skyMid: 0x7cc4ee,
    fog: 0xd6ebdf,
    fogNear: 90,
    fogFar: 420,
    hemiSky: 0xbcdcff,
    hemiGround: 0x7a7a45,
    hemiIntensity: 0.8,
    sun: 0xffe2b0,
    sunIntensity: 4.6,
    sunElevation: 38,
    envIntensity: 0.6,
    hills: 'ranges',
    roadBase: 0xc98f58,
    verge: 0x789f42,
    leafDark: 0x2f6e34,
    leafLight: 0x86b84a,
    log: 0x8f6038,
    waterShallow: 0x6fd6cf,
    waterDeep: 0x1f7fa8,
    ground: '#6b9040',
    canopy: false,
    leaves: 3,
    litter: { colors: [0x5d7d3a, 0x8f8a4a], size: 0.36 },
    vineArches: true,
    scenery: 1,
    road: 'dirt',
    barrier: 'logs',
    riverUnderGaps: true,
    branches: false,
    clouds: 0xffffff,
    tufts: true,
  },
  'canopy-creek': {
    blurb: 'Deep under the canopy. Tight turns, a creek to ford.',
    skyTop: 0x1d4a36,
    skyMid: 0x4f8a5a,
    fog: 0x8fbf86,
    fogNear: 30,
    fogFar: 190,
    hemiSky: 0xc8e0d0,
    hemiGround: 0x3f5a2c,
    hemiIntensity: 1.6,
    sun: 0xfff0b8,
    sunIntensity: 3,
    sunElevation: 52,
    envIntensity: 0.9,
    roadBase: 0xa87a55,
    verge: 0x4f8a38,
    leafDark: 0x1f5634,
    leafLight: 0x6fb04a,
    log: 0x6e4e34,
    waterShallow: 0x86c4ae,
    waterDeep: 0x2a6e62,
    ground: '#3f6e30',
    canopy: true,
    leaves: 9,
    litter: { colors: [0x2f5a30, 0x5f7d3c], size: 0.45 },
    vineArches: false,
    stream: CANOPY_STREAM,
    scenery: 1.2,
    road: 'dirt',
    barrier: 'logs',
    riverUnderGaps: true,
    branches: false,
    tufts: true,
  },
  'treetop-tangle': {
    blurb: 'Thirty metres up, along the branches. Mind the drop.',
    skyTop: 0x3a7fd6,
    skyMid: 0x8cc3ee,
    fog: 0xf0e3cd,
    fogNear: 110,
    fogFar: 520,
    hemiSky: 0xc4d8ff,
    hemiGround: 0x6a7a3c,
    hemiIntensity: 1.35,
    sun: 0xffd59a,
    sunIntensity: 4.1,
    sunElevation: 38,
    envIntensity: 0.95,
    hills: 'ranges',
    roadBase: 0x94694a,
    verge: 0x6f9a40,
    leafDark: 0x2f6e38,
    leafLight: 0xa6c850,
    log: 0x7a5638,
    waterShallow: 0x6fd6cf,
    waterDeep: 0x1f7fa8,
    ground: '#3f7a30',
    canopy: false,
    leaves: 7,
    litter: { colors: [0x7a6a34, 0xa07a3c], size: 0.42 },
    vineArches: false,
    scenery: 0,
    road: 'bark',
    barrier: 'vines',
    riverUnderGaps: false,
    branches: true,
    clouds: 0xfff2e0,
  },
  'coconut-cove': {
    blurb: 'Up the ridge, down three treetops, round the beach.',
    skyTop: 0x1577d4,
    skyMid: 0x62bff0,
    fog: 0xcfeef2,
    fogNear: 110,
    fogFar: 560,
    hemiSky: 0xc4e8ff,
    hemiGround: 0xa89a68,
    hemiIntensity: 0.8,
    sun: 0xfff0d2,
    sunIntensity: 4.7,
    sunElevation: 38,
    envIntensity: 0.6,
    hills: 'islands',
    roadBase: 0xc9935c,
    verge: 0x84a84a,
    leafDark: 0x23784a,
    leafLight: 0x84bc4e,
    log: 0xa5794c,
    waterShallow: 0x6fe6dc,
    waterDeep: 0x1478b8,
    ground: '#6fa843',
    canopy: false,
    leaves: 3,
    litter: { colors: [0x9a8a5c, 0xb5a878], size: 0.28 },
    waveSpray: true,
    vineArches: false,
    scenery: 0.7,
    road: 'dirt',
    barrier: 'logs',
    riverUnderGaps: false,
    branches: false,
    clouds: 0xffffff,
    tufts: true,
    shoreline: 0.55,
  },
  'lava-run': {
    blurb: 'The volcano is erupting. Get down the mountain before the lava does.',
    skyTop: 0x241a30,
    skyMid: 0x8a4540,
    fog: 0xdb8d5e,
    fogNear: 80,
    fogFar: 460,
    hemiSky: 0x9a98cc,
    hemiGround: 0x6a4436,
    hemiIntensity: 2.3,
    sun: 0xffb890,
    sunIntensity: 3.3,
    sunElevation: 26,
    envIntensity: 0.9,
    roadBase: 0x9c7a58,
    verge: 0x7a7a3c,
    leafDark: 0x3a4a26,
    leafLight: 0x7e8436,
    log: 0x7d5a48,
    waterShallow: 0xa8604c,
    waterDeep: 0x4a2a34,
    ground: '#4e4a2c',
    canopy: false,
    embers: 24,
    vineArches: false,
    scenery: 0.45,
    road: 'dirt',
    barrier: 'logs',
    riverUnderGaps: false,
    branches: false,
    gapLava: true,
    clouds: 0x5a3438,
    tufts: true,
  },
};
