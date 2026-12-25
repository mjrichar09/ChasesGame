// Before/after look check: fixed moments on each track, from the chase cam.
// Drives the game's own frame loop by hand with drawing switched off, so a shot
// takes seconds even on a software GPU, and the race is the same every run.
// Prints draw calls and triangles for each shot.
// Usage: npx tsx tools/looks.ts <tag> [--tracks=0,3] [--t=6,25] [--mobile] [--menu] [--idle: nobody drives you]   (needs `npm run dev`)
// CHROMIUM=path uses a browser other than Playwright's own.
import { mkdirSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];
const tag = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'look';
const tracks = (arg('tracks') ?? '0,1,2,3,4').split(',').map(Number);
const times = (arg('t') ?? '6').split(',').map(Number);
const mobile = process.argv.includes('--mobile');
mkdirSync('shots', { recursive: true });

const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;
const shootTrack = async (track: number) => {
  const ctx = await b.newContext(mobile ? { ...devices['iPhone 13 landscape'] } : { viewport: { width: 1280, height: 720 }, screen: { width: 1920, height: 1080 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(120000);
  p.on('pageerror', (e) => { failed = true; console.log(`track ${track} error`, String(e)); });
  // Shader compile failures only reach the console.
  p.on('console', (m) => { if (m.type() === 'error') { failed = true; console.log(`track ${track} console`, m.text().slice(0, 1500)); } });
  await p.goto(`http://localhost:5174/${process.argv.includes('--idle') ? '' : '?autopilot'}`);
  await p.waitForFunction('window.__game');
  // From here on only this script advances the game.
  await p.evaluate(`(() => {
    const g = window.__game;
    window.requestAnimationFrame = () => 0;
    const draw = g.stage.render.bind(g.stage);
    let now = performance.now() + 1000;
    g.stage.render = () => {};
    window.__tick = () => g.frame((now += 1000 / 60));
    window.__draw = () => {
      const r = g.stage.renderer;
      r.info.autoReset = false;
      r.info.reset();
      g.stage.render = draw;
      window.__tick();
      g.stage.render = () => {};
      return { calls: r.info.render.calls, triangles: r.info.render.triangles, canvas: r.domElement.toDataURL('image/png').length };
    };
  })()`);
  await p.locator('.go').first().dispatchEvent('click');
  await p.locator(`.track[data-t="${track}"]`).dispatchEvent('click');
  if (process.argv.includes('--menu')) {
    await p.evaluate('window.__tick(), window.__draw()');
    await p.screenshot({ path: `shots/${tag}-menu${track}.png` });
  }
  await p.locator('.select .go').dispatchEvent('click');
  await p.waitForFunction('window.__game.sim');
  for (const t of times) {
    await p.evaluate(`(() => { const g = window.__game; for (let i = 0; i < 20000 && g.sim.raceTime < ${t}; i++) window.__tick(); })()`);
    const info = await p.evaluate('window.__draw()');
    const path = `shots/${tag}-t${track}${times.length > 1 ? `-${t}s` : ''}.png`;
    await p.screenshot({ path });
    console.log(path, JSON.stringify(info));
  }
  await ctx.close();
};
// Two at a time: software rendering is CPU-bound.
const queue = [...tracks];
await Promise.all([0, 1].map(async () => {
  for (let t = queue.shift(); t !== undefined; t = queue.shift()) await shootTrack(t);
}));
await b.close();
if (failed) process.exitCode = 1;
