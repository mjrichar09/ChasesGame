/**
 * Title, gorilla select, pause and results screens.
 *
 * Plain DOM panels over the 3D view. Gorilla select keeps its words on
 * the right: the left is the stage, where the chosen gorilla turns on its
 * podium in the real scene with nothing drawn over it.
 */

import { faceBg, sightBg } from './faces.js';
import { GORILLAS, type Gorilla } from '../data/gorillas.js';
import { TRACKS } from '../data/tracks/index.js';
import type { Difficulty } from '../sim/driver.js';
import { MOVES, MOVE_INFO, MOVE_NAMES } from '../sim/swagger.js';
import { LOOKS } from '../data/tracks/looks.js';
import { escapeHtml } from './escape.js';
import { homeScreenHint } from './fullscreen.js';
import { formatTime, ordinal } from './hud.js';

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export interface ResultRow {
  gorilla: Gorilla;
  time: number | null;
  player: boolean;
  /** Caught by the lava. */
  dnf?: boolean;
  /** A human's name, online. */
  name?: string;
  /** Online, still racing (no time yet). */
  racing?: boolean;
}

/** Which buttons the results show: solo, an online host, or an online player. */
export type ResultsMode = 'solo' | 'host' | 'client';

const help = (rows: [string, string][]) => `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const KEY_HELP = `
  <div><h3>Keyboard</h3>${help([
    ['W S / ↑ ↓', 'Drive, brake'], ['A D / ← →', 'Steer'], ['Space', 'Banana or item'], ['Q / E', 'Whack or fling, left / right'],
    ['Hold F', 'Swagger move'], ['C', 'Look back'], ['Esc', 'Pause'],
  ])}</div>
  <div><h3>Controller</h3>${help([
    ['RT / LT', 'Drive, brake'], ['Left stick', 'Steer'], ['A', 'Banana or item'], ['LB / RB', 'Whack or fling, left / right'],
    ['Hold X', 'Swagger move'], ['Y', 'Look back'],
  ])}</div>`;
const TOUCH_HELP = `
  <div>${help([
    ['Left thumb', 'Slide anywhere on the left half to steer'], ['GAS / BRAKE', 'Pedals. Auto gas drives for you'],
    ['Big button', 'Use your banana or item'], ['Snake buttons', 'Whack or fling, left / right'], ['Hold ★', 'Swagger move, when it lights up'],
  ])}</div>`;

export class Menu {
  readonly root: HTMLDivElement;
  onStart: ((gorilla: number) => void) | null = null;
  onPreview: ((gorilla: number) => void) | null = null;
  onTrack: ((track: number) => void) | null = null;
  onDifficulty: ((d: Difficulty) => void) | null = null;
  difficulty: Difficulty = 'normal';
  onSwagger: ((on: boolean) => void) | null = null;
  swagger = true;
  /** Phone controls only: the auto-gas toggle shows when this is set. */
  touch = false;
  autoGas = false;
  onAutoGas: ((on: boolean) => void) | null = null;
  onResume: (() => void) | null = null;
  onRestart: (() => void) | null = null;
  onQuit: (() => void) | null = null;
  onMute: (() => boolean) | null = null;
  onGesture: (() => void) | null = null;
  onOnline: (() => void) | null = null;
  private chosen = 0;
  private track = 0;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'menu';
    parent.appendChild(this.root);
    this.root.addEventListener('pointerdown', () => this.onGesture?.());
    window.addEventListener('keydown', (e) => {
      if (this.root.dataset.screen !== 'select') return;
      if (e.code === 'ArrowRight' || e.code === 'KeyD') this.pick((this.chosen + 1) % GORILLAS.length);
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.pick((this.chosen + GORILLAS.length - 1) % GORILLAS.length);
      // On a switch or the Controls button, those keys press it.
      const onButton = e.target instanceof Element && e.target.closest('.switch, .controls');
      if (!onButton && (e.code === 'Enter' || e.code === 'Space')) {
        this.onGesture?.();
        this.onStart?.(this.chosen);
      }
    });
  }

  hide(): void {
    this.root.innerHTML = '';
    this.root.dataset.screen = '';
  }

  title(): void {
    const hint = homeScreenHint();
    this.root.dataset.screen = 'title';
    this.root.innerHTML = `
      <div class="panel title">
        <h1 class="logo"><span>JUNGLE</span><span>JALOPIES</span></h1>
        <p class="sub">Eight gorillas. Junk karts. Too many bananas.</p>
        <button class="big go">PLAY</button>
        <button class="big online">PLAY ONLINE</button>
        ${hint ? `<p class="hint">${escapeHtml(hint)}</p>` : ''}
      </div>`;
    this.root.querySelector('.go')!.addEventListener('click', () => {
      this.onGesture?.();
      this.select();
    });
    this.root.querySelector('.online')!.addEventListener('click', () => {
      this.onGesture?.();
      this.onOnline?.();
    });
  }

  select(initial = this.chosen, track = this.track): void {
    this.root.dataset.screen = 'select';
    const cards = GORILLAS.map(
      (g, i) => `
        <button class="card" data-i="${i}" style="--c:${hex(g.kartColor)};--a:${hex(g.accent)}">
          <span class="swatch" style="${faceBg(i, hex(g.fur))}"></span>
          <span class="name">${escapeHtml(g.name)}</span>
        </button>`,
    ).join('');
    this.root.innerHTML = `
      <div class="select">
        <h2>CHOOSE YOUR GORILLA</h2>
        <div class="tracks">${TRACKS.map(
          (t, i) => `<button class="track" data-t="${i}"><i style="${sightBg(i, hex(LOOKS[t.id]?.fog ?? 0))}"></i><b>${escapeHtml(t.name)}</b><span>${escapeHtml(LOOKS[t.id]?.blurb ?? '')}</span></button>`,
        ).join('')}</div>
        <div class="who"><div class="who-name"></div><div class="who-tag"></div><div class="who-move"><b></b><span></span></div></div>
        <div class="cards">${cards}</div>
        <div class="select-foot">
          <button class="controls" aria-expanded="false">Controls</button>
          ${this.touch ? this.toggle('autogas-toggle', 'Auto gas', this.autoGas) : ''}
          ${this.toggle('swagger-toggle', 'Swagger', this.swagger)}
          <div class="difficulty" role="radiogroup" aria-label="Opponents">
            <span>Rivals</span>
            ${(['chill', 'normal', 'wild'] as const)
              .map((d) => `<button data-d="${d}" class="${d === this.difficulty ? 'on' : ''}">${d[0]!.toUpperCase() + d.slice(1)}</button>`)
              .join('')}
          </div>
          <button class="big go">RACE!</button>
        </div>
        <div class="controls-sheet" hidden>${this.touch ? TOUCH_HELP : KEY_HELP}</div>
      </div>`;
    for (const card of this.root.querySelectorAll<HTMLButtonElement>('.card')) {
      card.addEventListener('click', () => {
        this.onGesture?.();
        this.pick(Number(card.dataset.i));
      });
    }
    this.root.querySelector('.go')!.addEventListener('click', () => {
      this.onGesture?.();
      this.onStart?.(this.chosen);
    });
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.track')) {
      b.addEventListener('click', () => {
        this.onGesture?.();
        this.pickTrack(Number(b.dataset.t));
      });
    }
    this.onToggle('.swagger-toggle', (on) => {
      this.swagger = on;
      this.onSwagger?.(on);
      this.showMove();
    });
    this.onToggle('.autogas-toggle', (on) => {
      this.autoGas = on;
      this.onAutoGas?.(on);
    });
    const help = this.root.querySelector<HTMLButtonElement>('.controls')!;
    const sheet = this.root.querySelector<HTMLElement>('.controls-sheet')!;
    const flip = () => {
      sheet.hidden = !sheet.hidden;
      help.setAttribute('aria-expanded', String(!sheet.hidden));
    };
    help.addEventListener('click', flip);
    sheet.addEventListener('click', flip);
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.difficulty[aria-label="Opponents"] button')) {
      b.addEventListener('click', () => {
        this.difficulty = b.dataset.d as Difficulty;
        for (const o of this.root.querySelectorAll('.difficulty[aria-label="Opponents"] button')) o.classList.toggle('on', o === b);
        this.onDifficulty?.(this.difficulty);
      });
    }
    this.pickTrack(track);
    this.pick(initial);
  }

  /** A labelled on/off switch: one button, so a row of them fits a phone. */
  private toggle(cls: string, label: string, on: boolean): string {
    return `<button class="switch ${cls} ${on ? 'on' : ''}" role="switch" aria-checked="${on}">${label}<i></i></button>`;
  }

  private onToggle(sel: string, change: (on: boolean) => void): void {
    const b = this.root.querySelector<HTMLButtonElement>(sel);
    b?.addEventListener('click', () => {
      const on = b.classList.toggle('on');
      b.setAttribute('aria-checked', String(on));
      change(on);
    });
  }

  private pickTrack(i: number): void {
    this.track = i;
    for (const b of this.root.querySelectorAll<HTMLElement>('.track')) b.classList.toggle('on', Number(b.dataset.t) === i);
    this.onTrack?.(i);
  }

  /** The chosen gorilla's swagger move — only while swagger is on. */
  private showMove(): void {
    const box = this.root.querySelector<HTMLElement>('.who-move');
    if (!box) return;
    const move = MOVES[this.chosen]!;
    box.style.display = this.swagger ? '' : 'none';
    box.querySelector('b')!.textContent = `★ ${MOVE_NAMES[move]}`;
    box.querySelector('span')!.textContent = MOVE_INFO[move];
  }

  private pick(i: number): void {
    this.chosen = i;
    const g = GORILLAS[i]!;
    for (const c of this.root.querySelectorAll('.card')) c.classList.toggle('on', Number((c as HTMLElement).dataset.i) === i);
    const name = this.root.querySelector('.who-name');
    const tag = this.root.querySelector('.who-tag');
    if (name) name.textContent = g.name;
    if (tag) tag.textContent = g.tagline;
    this.showMove();
    this.onPreview?.(i);
  }

  /** The pause menu. Online the race can't stop: the AI drives while it's open. */
  pause(muted: boolean, online = false): void {
    this.root.dataset.screen = 'pause';
    this.root.innerHTML = `
      <div class="panel pause">
        <h2>${online ? 'MENU' : 'PAUSED'}</h2>
        ${online ? '<p class="note">The race goes on — the AI is driving for you.</p>' : ''}
        <button class="big resume">${online ? 'BACK TO THE RACE' : 'RESUME'}</button>
        ${online ? '' : '<button class="restart">Restart race</button>'}
        <button class="mute">${muted ? 'Sound: off' : 'Sound: on'}</button>
        ${this.touch ? `<button class="autogas">${this.autoGas ? 'Auto gas: on' : 'Auto gas: off'}</button>` : ''}
        <button class="quit">${online ? 'Leave race' : 'Quit race'}</button>
      </div>`;
    this.root.querySelector('.resume')!.addEventListener('click', () => this.onResume?.());
    this.root.querySelector('.restart')?.addEventListener('click', () => this.onRestart?.());
    this.root.querySelector('.quit')!.addEventListener('click', () => this.onQuit?.());
    const mute = this.root.querySelector<HTMLButtonElement>('.mute')!;
    mute.addEventListener('click', () => {
      const m = this.onMute?.() ?? false;
      mute.textContent = m ? 'Sound: off' : 'Sound: on';
    });
    const ag = this.root.querySelector<HTMLButtonElement>('.autogas');
    ag?.addEventListener('click', () => {
      this.autoGas = !this.autoGas;
      ag.textContent = this.autoGas ? 'Auto gas: on' : 'Auto gas: off';
      this.onAutoGas?.(this.autoGas);
    });
  }

  results(rows: ResultRow[], mode: ResultsMode = 'solo'): void {
    this.root.dataset.screen = 'results';
    const me = rows.findIndex((r) => r.player) + 1;
    const lines = rows
      .map(
        (r, i) => `
        <tr class="${r.player ? 'me' : ''}">
          <td class="p">${ordinal(i + 1)}</td>
          <td><span class="swatch" style="${faceBg(GORILLAS.findIndex((g) => g.id === r.gorilla.id), hex(r.gorilla.accent))}"></span>${escapeHtml(r.name ?? r.gorilla.name)}</td>
          <td class="t">${r.dnf ? '🔥 TOASTED' : r.time === null ? (r.racing ? '🏁 racing…' : '—') : formatTime(r.time)}</td>
        </tr>`,
      )
      .join('');
    const toasted = rows.find((r) => r.player)?.dnf;
    const cheer = toasted ? 'TOASTED!' : me === 1 ? 'TOP BANANA!' : me <= 3 ? 'ON THE PODIUM!' : 'BANANA PEELED…';
    this.root.innerHTML = `
      <div class="panel results">
        <h2>${cheer}</h2>
        <table>${lines}</table>
        <div class="row">${
          mode === 'solo'
            ? '<button class="big again">RACE AGAIN</button><button class="choose">Choose gorilla</button>'
            : mode === 'host'
              ? '<button class="big again">BACK TO ROOM</button><button class="choose">Close room</button>'
              : '<p class="note">The host will take everyone back to the room.</p><button class="choose">Leave room</button>'
        }</div>
      </div>`;
    this.root.querySelector('.again')?.addEventListener('click', () => this.onRestart?.());
    this.root.querySelector('.choose')!.addEventListener('click', () => this.onQuit?.());
  }
}
