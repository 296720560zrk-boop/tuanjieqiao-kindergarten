/**
 * climatecheck.mjs —— G8 气候矩阵：4 季 × 5 天气逐组进场跑一遍
 *
 * 通过标准（WORKFLOW §G8）：20 组组合全部进场无报错、画面非空、
 * DrawCall 与三角面在预算内。结果写 04_基线/climate/report.json，供 E34 断言读。
 *
 * 用法：node tools/climatecheck.mjs [--w 1200] [--h 800]
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ROOT = path.resolve(here, '../..');
const SCENE = path.join(ROOT, '01_契约', 'scene.json');
const OUT = path.join(ROOT, '04_基线', 'climate');
const PORT = Number(process.env.PORT || 5203);

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const W = Number(argOf('w', 1200));
const H = Number(argOf('h', 800));

const scene = JSON.parse(fs.readFileSync(SCENE, 'utf8'));
const CL = scene.climate;
if (!CL) { console.error('契约缺 climate'); process.exit(1); }

const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';
const budget = scene.budget || {};

fs.mkdirSync(OUT, { recursive: true });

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
let errs = [];
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('exception: ' + e.message));

const rows = [];
const fails = [];
for (const s of CL.seasons) {
  for (const w of CL.weather) {
    errs = [];
    const url = `http://127.0.0.1:${PORT}/?cam=iso&w=${W}&h=${H}&dpr=1&q=high&ui=0&credit=0&season=${s.id}&weather=${w.id}`;
    try {
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });
    } catch (e) {
      fails.push(`${s.id}/${w.id} 未就绪：${e.message.split('\n')[0]}`);
      rows.push({ season: s.id, weather: w.id, ok: false });
      continue;
    }
    const info = await page.evaluate(() => {
      const st = window.__STATS || {};
      const cl = window.__CLIMATE?.state || {};
      // 画面非空：抽 400 个像素看是不是同一色
      const cv = document.querySelector('canvas');
      const c2 = document.createElement('canvas');
      c2.width = 40; c2.height = 25;
      const g = c2.getContext('2d');
      g.drawImage(cv, 0, 0, 40, 25);
      const d = g.getImageData(0, 0, 40, 25).data;
      const set = new Set();
      for (let i = 0; i < d.length; i += 4) set.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
      return { calls: st.calls, tris: st.tris, state: cl, colors: set.size };
    });
    const ok = errs.length === 0
      && info.calls > 0
      && info.calls <= (budget.drawCalls || 300)
      && info.tris <= (budget.triangles || 1500000)
      && info.colors >= 6;            // 画面不是一整片纯色
    if (!ok) {
      fails.push(`${s.id}/${w.id} ${errs[0] || `dc ${info.calls} tri ${info.tris} colors ${info.colors}`}`);
    }
    rows.push({
      season: s.id, weather: w.id, ok,
      calls: info.calls, tris: info.tris, colors: info.colors,
      label: `${info.state.seasonLabel}/${info.state.weatherLabel}`,
    });
    console.log(`${ok ? '✓' : '✗'} ${s.id.padEnd(7)}${w.id.padEnd(7)} dc ${String(info.calls).padStart(3)}  tri ${(info.tris / 1000).toFixed(0)}k  colors ${info.colors}`);
  }
}

const maxCalls = Math.max(...rows.map((r) => r.calls || 0));
const maxTris = Math.max(...rows.map((r) => r.tris || 0));
const report = {
  at: new Date().toISOString(),
  // 指纹：这一份报告是拿哪一版 climate 跑出来的。
  // E34 会对着契约重算一遍 —— 改了雾/雪的系数却不重跑，报告立刻失效（v7.7 加）。
  version: scene.meta?.version,
  climateHash: crypto.createHash('sha1').update(JSON.stringify(CL)).digest('hex').slice(0, 12),
  combos: rows.length,
  ok: rows.filter((r) => r.ok).length,
  fails,
  maxCalls,
  maxTris,
  rows,
};
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');

console.log(`\n共 ${report.ok}/${report.combos} 组通过　最大 DrawCall ${maxCalls}　最大三角 ${(maxTris / 1000).toFixed(0)}k`);
if (fails.length) { console.log('失败：\n  ' + fails.join('\n  ')); process.exitCode = 1; }

await browser.close();
server.kill();
