/**
 * Quality tiers, picked once from the device.
 *
 * Its own module because everything asks: the renderer (shadows, post), and
 * the material factory and model builders, which make cheaper materials and
 * coarser geometry for phones.
 */

export interface Quality {
  pixelRatio: number;
  shadows: boolean;
  particles: number;
  /** Bloom, grade and vignette passes. */
  post: boolean;
  /** Ink outlines on karts and gorillas. */
  ink: boolean;
  /** PBR materials with normal maps and sky reflections; phones get Lambert. */
  rich: boolean;
}

let picked: Quality | null = null;

export function quality(): Quality {
  if (picked) return picked;
  const touch = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height) < 820;
  picked =
    touch || small
      ? { pixelRatio: Math.min(devicePixelRatio, 1.5), shadows: false, particles: 0.5, post: false, ink: false, rich: false }
      : { pixelRatio: Math.min(devicePixelRatio, 2), shadows: true, particles: 1, post: true, ink: true, rich: true };
  return picked;
}
