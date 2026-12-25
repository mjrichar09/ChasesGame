/**
 * Little pictures in the DOM: gorilla heads and track landmarks.
 *
 * The game draws them itself (`render/thumbs.ts`) a frame or two after the
 * menu appears, so markup cannot hold their addresses: it names a CSS variable
 * with a plain colour to fall back on, and the picture shows up wherever that
 * variable is used once it exists.
 */

const url = (kind: string, i: number) => `--${kind}-${i}`;

/** CSS `background` for gorilla `i`'s head, or `colour` until it is drawn. */
export const faceBg = (i: number, colour: string): string => `background:var(${url('face', i)}, ${colour}) center / cover`;

/** CSS `background` for track `i`'s landmark, or `colour` until it is drawn. */
export const sightBg = (i: number, colour: string): string => `background:var(${url('sight', i)}, ${colour}) center / cover`;

/** A picture is ready. */
export function setPicture(kind: 'face' | 'sight', i: number, src: string): void {
  document.documentElement.style.setProperty(url(kind, i), `url("${src}")`);
}
