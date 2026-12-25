// Contact shots of the roster on the menu's podium: every gorilla and kart, close up.
// Usage: npx tsx tools/portraits.ts [tag] [--mobile]   (needs `npm run dev`; CHROMIUM=path for another browser)
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';
const tag = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'portraits';
mkdirSync('shots', { recursive: true });
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(process.argv.includes('--mobile') ? { ...devices['iPhone 13 landscape'] } : { viewport: { width: 640, height: 480 }, screen: { width: 1920, height: 1080 } });
p.on('console', (m) => m.type() === 'error' && console.log(m.text().slice(0, 800)));
await p.goto('http://localhost:5174/');
await p.waitForFunction('window.__game');
const url = (await p.evaluate(`(() => {
  const g = window.__game;
  window.requestAnimationFrame = () => 0;
  const W = 400, H = 380;
  const sheet = document.createElement('canvas');
  sheet.width = W * 4; sheet.height = H * 2;
  const c = sheet.getContext('2d');
  const cam = g.cam.camera;
  for (let i = 0; i < 8; i++) {
    g.showPreview(i);
    g.menuCamera(0.016);
    const o = g.preview.object;
    o.rotation.y = i % 2 ? 3.9 : 0.05;
    const p = o.getWorldPosition(o.position.clone());
    cam.position.set(p.x + 2.3, p.y + 1.7, p.z + 3.3);
    cam.lookAt(p.x, p.y + 0.55, p.z);
    cam.fov = 38; cam.aspect = W / H; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    g.stage.resize(W, H);
    g.stage.render(cam);
    c.drawImage(g.stage.renderer.domElement, (i % 4) * W, (i >> 2) * H, W, H);
  }
  return sheet.toDataURL('image/png');
})()`)) as string;
writeFileSync(`shots/${tag}.png`, Buffer.from(url.split(',')[1]!, 'base64'));
await b.close();
