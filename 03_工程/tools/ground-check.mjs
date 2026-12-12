/**
 * ground-check.mjs —— 射线采样内院地面：弄清每个位置实际是哪个材质
 * 用法：node tools/ground-check.mjs [cam]
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const cam = process.argv[2] || 'cam.03.top';
const PORT = 5203;
const CHROME = 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';

const server = spawn(process.execPath, [path.join(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server timeout')), 10000);
  server.stdout.on('data', (b) => { if (String(b).includes('serving')) { clearTimeout(t); res(); } });
});

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on('pageerror', (e) => console.log('[exception]', e.message));
await page.goto(`http://127.0.0.1:${PORT}/?cam=${cam}&w=1600&h=1000&dpr=1&q=high&ui=0&credit=0`, { waitUntil: 'load' });
await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });

const res = await page.evaluate(() => {
  const T = window.__THREE;
  const cam = window.__CAMERA;
  const root = window.__BOXROOT;
  const rc = new T.Raycaster();
  const pts = [
    [10, -9], [10, -12], [10, -16], [10, -20], [10, -26],
    [16, -9], [16, -12], [16, -16], [16, -20], [22, -12], [22, -20],
    [4, -12], [4, -18], [4, -24],
  ];
  const out = [];
  for (const [x, z] of pts) {
    const v = new T.Vector3(x, 0.05, z);
    const sp = v.clone().project(cam);
    rc.setFromCamera(new T.Vector2(sp.x, sp.y), cam);
    const hits = rc.intersectObject(root, true).filter((h) => h.point.y > -0.4 && h.point.y < 0.35);
    const h = hits[0];
    // 同时把该世界点投到屏幕读像素，验证材质色 vs 屏幕色
    const cv = document.querySelector('canvas');
    const c2 = document.createElement('canvas');
    c2.width = cv.width; c2.height = cv.height;
    const ctx = c2.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(cv, 0, 0);
    const sx = Math.round((sp.x * 0.5 + 0.5) * cv.width);
    const sy = Math.round((-sp.y * 0.5 + 0.5) * cv.height);
    const d = ctx.getImageData(Math.min(sx, cv.width - 1), Math.min(sy, cv.height - 1), 1, 1).data;
    out.push({
      at: [x, z],
      y: h ? +h.point.y.toFixed(3) : null,
      color: h && h.object.material && h.object.material.color ? h.object.material.color.getHexString() : null,
      px: `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
      scr: [sx, sy],
    });
  }
  return out;
});
console.log(JSON.stringify(res, null, 1));

await browser.close();
server.kill();
