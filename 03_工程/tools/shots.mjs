/**
 * shots.mjs —— 按 scene.cameras 批量出灰盒图
 *
 * 用法：
 *   node tools/shots.mjs                  # 8 个 Photo Match 机位 + 轴测
 *   node tools/shots.mjs --only cam.01.gate
 *   node tools/shots.mjs --w 1800 --h 1120 --dpr 2
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ENGINE = path.resolve(here, '..');
const ROOT = path.resolve(here, '../..');
const SCENE = path.join(ROOT, '01_契约', 'scene.json');
const OUT_DIR = path.join(ROOT, '04_基线', 'shots', (() => {
  const a = process.argv.slice(2);
  const i = a.indexOf('--out');
  return i >= 0 ? a[i + 1] : 'g4';
})());

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 ? argv[i + 1] : d;
};
const W = Number(argOf('w', 1600));
const H = Number(argOf('h', 1000));
const DPR = Number(argOf('dpr', 1.5));
const ONLY = argOf('only', null);
const NOSHADOW = argv.includes('--noshadow');
const EXTRA = (() => { const i = argv.indexOf('--extra'); return i >= 0 ? '&' + argv[i + 1] : ''; })();   // 附加 URL 参数，如 --extra fat=0.35
const PORT = Number(argOf('port', 5188));

const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';

const scene = JSON.parse(fs.readFileSync(SCENE, 'utf8'));
/* 挡位：出图默认 high（基线必须可复现）；Q=low / Q=mid 用来验收低挡的预算与观感 */
const QPARAM = process.env.Q || 'high';
const SET = argOf('set', 'cams');   // cams＝11 台 photo match＋iso；g6＝契约里的剖切机位表
const cutQuery = (s) =>
  `&cut=${s.cut || 'none'}`
  + (s.floor ? `&cutFloor=${s.floor}` : '')
  + (s.room ? `&cutRoom=${encodeURIComponent(s.room)}` : '')
  + (s.eye ? `&eye=${s.eye.join(',')}` : '')
  + (s.look ? `&look=${s.look.join(',')}` : '')
  + (s.fov ? `&fov=${s.fov}` : '')
  + (s.bloom === 0 ? '&bloom=0' : '')   // 剖切图关 bloom：大片白墙顶会起光斑
  + (s.t ? `&t=${encodeURIComponent(s.t)}` : '');   // G7：机位绑时刻（无 t 走默认 09:15）
const shots = (SET === 'g6'
  ? (scene.interior?.shots || []).map((s) => ({ id: s.id, name: s.name, cam: s.cam || 'g6', extra: cutQuery(s) }))
  : SET === 'g7'
    ? (scene.flow?.shots || []).map((s) => ({ id: s.id, name: s.name, cam: 'g7', extra: cutQuery(s) }))
    : [...scene.cameras.map((c) => ({ id: c.id, name: c.name })), { id: 'iso', name: '轴测总览' }]
).filter((c) => !ONLY || c.id === ONLY);

if (!fs.existsSync(CHROME)) throw new Error('找不到 chromium：' + CHROME);
fs.mkdirSync(OUT_DIR, { recursive: true });

/* 起静态服务器 */
const server = spawn(process.execPath, [path.join(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server 启动超时')), 10000);
  server.stdout.on('data', (b) => {
    if (String(b).includes('serving')) { clearTimeout(t); resolve(); }
  });
  server.stderr.on('data', (b) => process.stderr.write(b));
});

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});

const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error') console.log('  [page error]', m.text()); });
page.on('pageerror', (e) => console.log('  [page exception]', e.message));

const t0 = Date.now();
const perShot = [];
for (const shot of shots) {
  const url = `http://127.0.0.1:${PORT}/?cam=${encodeURIComponent(shot.cam || shot.id)}&w=${W}&h=${H}&dpr=${DPR}&q=${QPARAM}&ui=0&credit=0${NOSHADOW ? "&shadow=0" : ""}${shot.extra || ''}${EXTRA}`;
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });
  const file = path.join(OUT_DIR, `${shot.id}.png`);
  await page.screenshot({ path: file });

  const stats = (await page.evaluate(() => window.__STATS)) || { calls: 0, tris: 0 };
  // 画布取色：缩到 320×200，按 16 级量化后统计主色（preserveDrawingBuffer=true，drawImage 拿得到）
  const top = await page.evaluate(() => {
    const cv = document.querySelector('canvas');
    const c2 = document.createElement('canvas');
    c2.width = 320;
    c2.height = 200;
    const ctx = c2.getContext('2d');
    ctx.drawImage(cv, 0, 0, c2.width, c2.height);
    const d = ctx.getImageData(0, 0, c2.width, c2.height).data;
    const m = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] & 0xf0, g = d[i + 1] & 0xf0, b = d[i + 2] & 0xf0;   // 量化，避免同一块面被拆成上千个近似色
      const k = ((r << 16) | (g << 8) | b) >>> 0;
      m.set(k, (m.get(k) || 0) + 1);
    }
    const hex = (v) => '#' + v.toString(16).padStart(6, '0');
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([k, n]) => ({ rgb: k, hex: hex(k), n }));
  });

  const kb = (fs.statSync(file).size / 1024).toFixed(0);
  perShot.push({ id: shot.id, name: shot.name, calls: stats.calls, tris: stats.tris, top });
  console.log(`✓ ${shot.id.padEnd(16)} ${shot.name.padEnd(10)} ${W * DPR}×${H * DPR}  ${kb} KB  dc ${String(stats.calls).padStart(3)}  tri ${(stats.tris / 1000).toFixed(0)}k`);
}

/* ── 预算统计 ── */
const maxCalls = Math.max(...perShot.map((s) => s.calls));
const maxTris = Math.max(...perShot.map((s) => s.tris));
const worst = perShot.find((s) => s.calls === maxCalls)?.id || '';
fs.writeFileSync(
  path.join(OUT_DIR, 'stats.json'),
  JSON.stringify({ shots: perShot.length, maxCalls, maxTris, worst, at: new Date().toISOString(), perShot: perShot.map(({ id, calls, tris }) => ({ id, calls, tris })) }, null, 2),
  'utf8'
);

/* ── 取色核对：把主色映射到色板（用色度方向比对，抗明暗变化） ── */
const rgbOf = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const chroma = (rgb) => {
  const s = rgb[0] + rgb[1] + rgb[2] || 1;
  return [rgb[0] / s, rgb[1] / s, rgb[2] / s];
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const palRaw = [
  ...Object.entries(scene.palette || {}).map(([k, v]) => ({ k: 'palette.' + k, v })),
  ...Object.entries(scene.paletteDerived || {}).map(([k, v]) => ({ k: 'derived.' + k, v })),
].filter((x) => typeof x.v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(x.v));
const PAL = palRaw.map((p) => ({ ...p, c: chroma(rgbOf(p.v)) }));
const THRESH = 0.09;
const colorShots = perShot.map((s) => {
  let hit = 0, all = 0, worstD = 0, worstHex = '';
  const rows = s.top.map((t) => {
    const rgb = [(t.rgb >> 16) & 255, (t.rgb >> 8) & 255, t.rgb & 255];
    const sum = rgb[0] + rgb[1] + rgb[2];
    all += t.n;
    // 近黑（含窗玻璃暗部）：量化后色度不稳定，不做色度比对，按 frame 计
    if (Math.max(...rgb) < 56) {
      hit += t.n;
      return { hex: t.hex, n: t.n, nearest: 'near-black', d: 0 };
    }
    const cb = chroma(rgb);
    const best = PAL.map((p) => ({ ...p, d: dist(cb, p.c) })).sort((a, b) => a.d - b.d)[0];
    if (best.d <= THRESH) hit += t.n;
    if (best.d > worstD) { worstD = best.d; worstHex = t.hex; }
    return { hex: t.hex, n: t.n, nearest: best.k + ' ' + best.v, d: +best.d.toFixed(3) };
  });
  return { id: s.id, share: +(hit / (all || 1)).toFixed(3), worstD: +worstD.toFixed(3), worstHex, top: rows };
});
const minShare = Math.min(...colorShots.map((c) => c.share));
fs.writeFileSync(
  path.join(OUT_DIR, 'colors.json'),
  JSON.stringify({ threshold: THRESH, minShare, palette: palRaw, shots: colorShots }, null, 2),
  'utf8'
);
console.log(`\n取色：主色落在色板色度阈值 ${THRESH} 内的像素占比最低 ${(minShare * 100).toFixed(1)}%（colors.json）`);

await browser.close();
server.kill();
console.log(`\n共 ${shots.length} 张 → ${path.relative(ROOT, OUT_DIR)}　DrawCall 峰值 ${maxCalls}　用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
