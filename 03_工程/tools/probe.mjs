/**
 * probe.mjs —— 渲染现场探针：开班、截图、读 window.__DIAG
 * 用法：node tools/probe.mjs [cam]
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ENGINE = path.resolve(here, '..');
const cam = process.argv[2] || 'iso';
const PORT = 5201;
const CHROME = 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';

const server = spawn(process.execPath, [path.join(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server timeout')), 10000);
  server.stdout.on('data', (b) => { if (String(b).includes('serving')) { clearTimeout(t); res(); } });
});
void ENGINE;

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 750 } });
page.on('pageerror', (e) => console.log('[exception]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text()); });

const extra = process.argv[3] || '';
await page.goto(`http://127.0.0.1:${PORT}/?cam=${cam}&w=1200&h=750&dpr=1&q=high&ui=0&credit=0${extra}`, { waitUntil: 'load' });
await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });
const diag = await page.evaluate(() => window.__DIAG());
console.log(JSON.stringify(diag, null, 2));

const px = await page.evaluate(() => {
  const cv = document.querySelector('canvas');
  const c2 = document.createElement('canvas');
  c2.width = 120; c2.height = 75;
  const ctx = c2.getContext('2d');
  ctx.drawImage(cv, 0, 0, 120, 75);
  const d = ctx.getImageData(0, 0, 120, 75).data;
  let sum = 0, mx = 0, mn = 255;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
    sum += l; if (l > mx) mx = l; if (l < mn) mn = l;
  }
  const at = (x, y) => {
    const i = (y * 120 + x) * 4;
    return `#${[d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  return { mean: +(sum / (d.length / 4)).toFixed(1), max: +mx.toFixed(1), min: +mn.toFixed(1),
    sample: { wall_up: at(45, 40), wall_right: at(70, 45), ground: at(30, 65), sky: at(100, 10) } };
});
console.log(JSON.stringify(px, null, 2));

const cs = await page.evaluate(() => {
  const r = window.__RENDERER;
  const THREE = window.__THREE;
  return {
    outputColorSpace: r.outputColorSpace,
    toneMapping: r.toneMapping,
    cmEnabled: THREE ? THREE.ColorManagement.enabled : 'no-three',
    rVersion: THREE ? THREE.REVISION : '?',
  };
});
console.log('色彩管线:', JSON.stringify(cs));

const exp = await page.evaluate(() => {
  const S = window.__SCENE;
  const lights = S.children.filter((o) => o.isLight);
  const base = lights.map((l) => l.intensity);
  const cv = document.querySelector('canvas');
  const c2 = document.createElement('canvas');
  c2.width = 120; c2.height = 75;
  const ctx = c2.getContext('2d', { willReadFrequently: true });
  const at = (x, y) => {
    window.__DRAW();
    ctx.drawImage(cv, 0, 0, 120, 75);
    const d = ctx.getImageData(x, y, 1, 1).data;
    return `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  const only = (keep) => {
    lights.forEach((l, i) => { l.intensity = keep.includes(i) ? base[i] : 0; });
  };
  const out = {};
  lights.forEach((l, i) => { only([i]); out[l.type + i] = at(45, 40); });
  lights.forEach((l, i) => { l.intensity = base[i]; });
  out.all = at(45, 40);
  const sun = lights.find((l) => l.isDirectionalLight && l.castShadow);
  sun.castShadow = false;
  out.all_noShadow = at(45, 40);
  sun.castShadow = true;
  return out;
});
console.log('消元实验（同一点 wall_up）:', JSON.stringify(exp, null, 2));

const shadowTest = await page.evaluate(() => {
  const r = window.__RENDERER;
  const root = window.__BOXROOT;
  const cv = document.querySelector('canvas');
  const c2 = document.createElement('canvas');
  c2.width = 120; c2.height = 75;
  const ctx = c2.getContext('2d', { willReadFrequently: true });
  const at = (x, y) => {
    window.__DRAW();
    ctx.drawImage(cv, 0, 0, 120, 75);
    const d = ctx.getImageData(x, y, 1, 1).data;
    return `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  const before = at(45, 40);
  r.shadowMap.enabled = false;
  root.traverse((o) => { if (o.isMesh && o.material) { o.material.needsUpdate = true; } });
  const off = at(45, 40);
  r.shadowMap.enabled = true;
  root.traverse((o) => { if (o.isMesh && o.material) { o.material.needsUpdate = true; } });
  const back = at(45, 40);
  return { before, shadowOff: off, back };
});
console.log('阴影开关对照:', JSON.stringify(shadowTest));

const calib = await page.evaluate(() => {
  const THREE = window.__THREE;
  const S = window.__SCENE;
  const cam = window.__CAMERA;
  const cv = document.querySelector('canvas');
  const c2 = document.createElement('canvas');
  c2.width = 120; c2.height = 75;
  const ctx = c2.getContext('2d', { willReadFrequently: true });
  const dir = cam.getWorldDirection(new THREE.Vector3());
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
  const mk = (hex, x) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), new THREE.MeshBasicMaterial({ color: hex }));
    p.position.copy(cam.position).add(dir.clone().multiplyScalar(2)).add(right.clone().multiplyScalar(x));
    p.lookAt(cam.position);
    S.add(p);
    return p;
  };
  const a = mk(0xffffff, -0.75);
  const b = mk(0x808080, 0.75);
  window.__DRAW();
  ctx.drawImage(cv, 0, 0, 120, 75);
  const rd = (x, y) => { const d = ctx.getImageData(x, y, 1, 1).data; return d[0]; };
  const res = { white: rd(35, 37), gray: rd(85, 37) };
  S.remove(a); S.remove(b);
  return res;
});
console.log('标定（应 white≈255 gray≈128）:', JSON.stringify(calib));

await browser.close();
server.kill();
