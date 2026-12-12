/**
 * g8shots.mjs —— G8 出图：四季 / 五天气 / 五节日 / Cinematic 帧
 *
 * 用法：
 *   node tools/g8shots.mjs --set seasons     # 4 季，同一机位 iso
 *   node tools/g8shots.mjs --set weather     # 5 天气，门内看跑道（07:45 无人）
 *   node tools/g8shots.mjs --set festivals   # 5 节日，门口正视
 *   node tools/g8shots.mjs --set cine        # Cinematic 黑边帧
 *
 * 输出：04_基线/shots/g8/<set>/*.png + stats.json
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ROOT = path.resolve(here, '../..');
const SCENE = path.join(ROOT, '01_契约', 'scene.json');
const scene = JSON.parse(fs.readFileSync(SCENE, 'utf8'));

/* 源码指纹：出图时把「这批图是哪版代码画的」记进 stats.json。
   踩过两次同一个坑——改了雾距/出图参数却没重出，仓库里的图与代码不一致，
   而且从图上完全看不出来（图看着挺好，只是不是现在这版画的）。
   指纹交给 validate 比对：源码变了而图没重出，断言直接红。 */
function sourceHash() {
  const h = createHash('sha1');
  const dir = path.join(ROOT, '03_工程', 'src');
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    h.update(f).update(fs.readFileSync(path.join(dir, f)));
  }
  h.update(fs.readFileSync(SCENE));
  return h.digest('hex').slice(0, 12);
}
const SRC_HASH = sourceHash();

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const SET = argOf('set', 'seasons');
const W = Number(argOf('w', 1600));
const H = Number(argOf('h', 1000));
const DPR = Number(argOf('dpr', 1.5));
const PORT = Number(argOf('port', 5205));
const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';
const OUT = path.join(ROOT, '04_基线', 'shots', 'g8', SET);
const HUD = '&hud=0';   // 交付图不叠调试文字
fs.mkdirSync(OUT, { recursive: true });

const CL = scene.climate;
const FEST = scene.festivals.items;

/* 每组：id / 名称 / URL 附加参数 / 可选 cinematic 字幕 */
/* 门口正视的契约机位（cam.01）是抬头看跑道的，门洞占满画面、两侧装饰全被墙挡。
   天气/节日两组改用「门外 9 m、视高 2.5 m、视线压到 1.4 m」的拍摄位 —— 见得到门洞、
   也见得到门内广场两侧的东西。坐标不写进契约，只在这个脚本里。 */
const GATE = 'cam=cam.01.gate&eye=10,3.1,8.5&look=10,2.1,-15&fov=52';

const JOBS = {
  seasons: CL.seasons.map((s) => ({
    id: `g8.season.${s.id}`, name: `${s.label}`,
    q: `cam=iso&season=${s.id}&weather=clear`,
  })),
  weather: CL.weather.map((w) => ({
    id: `g8.weather.${w.id}`, name: `${w.label}`,
    q: `${GATE}&t=07:45&weather=${w.id}&season=${w.id === 'snow' ? 'winter' : 'summer'}`,
  })),
  festivals: FEST.map((f) => ({
    id: `g8.fest.${f.id.split('.')[1]}`, name: f.label,
    q: `${GATE}&t=08:40&fest=${f.id}&season=${f.id === 'fest.newyear' ? 'winter' : 'autumn'}&weather=clear`,
  })),
  cine: [
    { id: 'g8.cine.1', name: '总览', q: 'ui=1&cam=iso&season=autumn&weather=clear&t=09:30', cap: '总览', sub: '秋 · 晴　09:30' },
    { id: 'g8.cine.2', name: '入口', q: 'ui=1&cam=cam.01.gate&season=winter&weather=snow&t=08:15', cap: '入口', sub: '冬 · 雪　08:15' },
    { id: 'g8.cine.3', name: '内院', q: 'ui=1&cam=cam.02.court&season=summer&weather=rain&t=10:10', cap: '内院', sub: '夏 · 雨　10:10' },
    { id: 'g8.cine.4', name: '细部', q: 'ui=1&cam=cam.04.deck&season=spring&weather=cloudy&t=11:30', cap: '露台', sub: '春 · 多云　11:30' },
  ],
}[SET];

if (!JOBS) { console.error('未知 --set：' + SET); process.exit(1); }

const server = spawn(process.execPath, [path.join(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server 启动超时')), 10000);
  server.stdout.on('data', (b) => { if (String(b).includes('serving')) { clearTimeout(t); res(); } });
});

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('  [exception]', e.message));

const perShot = [];
for (const j of JOBS) {
  const url = `http://127.0.0.1:${PORT}/?w=${W}&h=${H}&dpr=${DPR}&q=high&ui=0&credit=0&${j.q}${HUD}`;
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });
  if (j.cap) {
    // Cinematic 帧：黑边 + 字幕由 ui.js 的样式给，这里直接把状态点亮再截
    await page.evaluate(({ cap, sub, idx, total }) => {
      // 电影镜头里不该出现调试面板与 HUD：把两个都收掉，只留黑边与字幕
      const ui = document.getElementById('g8ui'); if (ui) ui.style.display = 'none';
      const hud = document.getElementById('hud'); if (hud) hud.style.display = 'none';
      const cin = document.getElementById('g8cine');
      if (!cin) return;
      cin.classList.add('on');
      cin.querySelector('.cap span').textContent = cap;
      cin.querySelector('.cap small').textContent = sub;
      cin.querySelector('.idle').textContent = `${idx}/${total}　${String(9).padStart(2, '0')}s`;
    }, { cap: j.cap, sub: j.sub, idx: perShot.length + 1, total: JOBS.length });
    await page.waitForTimeout(700);
  }
  const file = path.join(OUT, `${j.id}.png`);
  await page.screenshot({ path: file });
  const st = (await page.evaluate(() => window.__STATS)) || { calls: 0, tris: 0 };
  const kb = (fs.statSync(file).size / 1024).toFixed(0);
  perShot.push({ id: j.id, name: j.name, calls: st.calls, tris: st.tris });
  console.log(`✓ ${j.id.padEnd(20)} ${j.name.padEnd(8)} ${kb} KB  dc ${String(st.calls).padStart(3)}  tri ${(st.tris / 1000).toFixed(0)}k`);
}

const maxCalls = Math.max(...perShot.map((s) => s.calls));
const maxTris = Math.max(...perShot.map((s) => s.tris));
fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify({
  set: SET, shots: perShot.length, maxCalls, maxTris, source: SRC_HASH,
  at: new Date().toISOString(), perShot,
}, null, 2), 'utf8');
console.log(`共 ${perShot.length} 张 → ${path.relative(ROOT, OUT)}　DrawCall 峰值 ${maxCalls}　三角 ${(maxTris / 1000).toFixed(0)}k`);

await browser.close();
server.kill();
