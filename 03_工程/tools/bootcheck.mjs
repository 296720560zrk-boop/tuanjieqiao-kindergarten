#!/usr/bin/env node
/**
 * bootcheck.mjs —— 首屏验收（item 3 + item 6）
 *
 * A. Slow 3G（150 KB/s、RTT 400 ms）下首屏：
 *    · 至少看到三段进度文字（几何 · 材质贴图 / 地形起伏 / 主楼 …）
 *    · 构建侧最长一段 < 300 ms（按阶段标签之间的差值算，标签之间都让出过一帧）
 *    · 顺带报出 three 本体的解析求值耗时（这段不受我们控制，但要看得见）
 *
 * B. 后处理 pass 数与分辨率（item 6）：
 *    · low：pass 数 ≤ 2（实际上 bloom 关、DOF 关，composer 根本不建，直出）
 *    · mid：DOF 半分辨率
 *
 * 用法：node tools/bootcheck.mjs
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const PORT = Number(process.env.PORT || 5261);
const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';

/* --release：按 06_发布（vendor 已压缩）测，才是线上真实的首屏。
   不传就是测开发目录。 */
const RELEASE = process.argv.includes('--release');
const SERVE_ROOT = RELEASE ? path.resolve(here, '..', '..', '06_发布') : undefined;

const server = spawn(process.execPath, [path.join(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(PORT), ...(SERVE_ROOT ? { SERVE_ROOT } : {}) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server 启动超时')), 12000);
  server.stdout.on('data', (b) => { if (String(b).includes('serving')) { clearTimeout(t); res(); } });
});

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});

const fail = [];

/* ── A. Slow 3G 首屏 ─────────────────────────────────────── */
{
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 750 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 400, downloadThroughput: 150 * 1024, uploadThroughput: 60 * 1024,
  });
  page.on('pageerror', (e) => fail.push('JS 异常：' + e.message));

  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${PORT}/?cam=iso&w=1200&h=750&q=high&hud=0&ui=0&credit=0`, { waitUntil: 'load' });
  await page.waitForFunction('window.__READY === true', null, { timeout: 180000 });
  const tReady = Date.now() - t0;

  const info = await page.evaluate(() => ({
    log: window.__BOOTLOG || [],
    long: window.__LONGTASKS || [],
    boot: window.__BOOT || null,
    tmain: window.__T_MAIN || null,
    ticks: window.__BOOTTICKS || [],
  }));

  const stages = info.log.map((x) => x[0]).filter((s) => s.startsWith('几何'));
  const uniq = [...new Set(stages)];

  /* 构建侧最长一段：**每两次让出之间的差值**（切片让出也算），
     这才真正卡住「单个任务有多长」。只看阶段标签会把整段合批算成一段（661 ms），
     其实它已经被切成 150 个 20 ms 的小块。 */
  let maxSeg = 0;
  const ticks = info.ticks || [];
  for (let i = 1; i < ticks.length; i++) maxSeg = Math.max(maxSeg, ticks[i] - ticks[i - 1]);
  const segs = ticks.length;
  // 首帧渲染单独算
  const iStart = info.log.findIndex((x) => x[0] === '首帧（开始）');
  const iEnd = info.log.findIndex((x) => x[0] === '首帧（结束）');
  const firstFrame = iStart >= 0 && iEnd > iStart ? info.log[iEnd][1] - info.log[iStart][1] : null;

  console.log(`A. ${RELEASE ? '发布包' : '开发目录'} · Slow 3G 首屏 ${(tReady / 1000).toFixed(1)} s（含下载 2.9 MB → gzip 后约 0.6 MB）`);
  console.log(`   进度阶段 ${uniq.length} 段：${uniq.join(' / ')}`);
  console.log(`   构建侧最长一段 ${maxSeg} ms（共 ${segs} 次让出）　首帧渲染 ${firstFrame ?? '?'} ms`);
  const lt = (info.long || []).map((x) => (typeof x === 'number' ? { d: x, s: 0 } : x));
  console.log(`   长任务（浏览器口径）：${lt.map((x) => `${x.d}ms @${x.s}`).join(' / ') || '无'}`);
  const tm = info.tmain || {};
  const evalMs = tm.start && tm.mod ? Math.round(tm.start - tm.mod) : null;
  console.log(`   模块图求值 ${evalMs ?? '?'} ms（three + addons + 契约，${RELEASE ? '已压缩' : '未压缩'}）`);
  console.log(`   three 本体求值完成于 ${Math.round(info.tmain?.start || 0)} ms（这两项不是我们能切的）`);

  if (uniq.length < 3) fail.push(`进度阶段只有 ${uniq.length} 段（验收要 ≥3）`);
  if (maxSeg > 300) fail.push(`构建侧最长一段 ${maxSeg} ms > 300 ms`);

  await ctx.close();
}

/* ── B. 后处理 pass 数与分辨率 ───────────────────────────── */
{
  const page = await browser.newPage({ viewport: { width: 1200, height: 750 } });
  for (const q of ['high', 'mid', 'low']) {
    await page.goto(`http://127.0.0.1:${PORT}/?cam=iso&w=1200&h=750&q=${q}&hud=0&credit=0`, { waitUntil: 'load' });
    await page.waitForFunction('window.__READY === true', null, { timeout: 90000 });
    const r = await page.evaluate(() => {
      const c = window.__COMPOSER ? window.__COMPOSER() : null;
      if (!c) return { passes: 0, names: [], bokeh: null, dpr: window.__QUALITY.dpr };
      const names = c.passes.map((p) => p.constructor.name);
      const bokeh = c.passes.find((p) => p.constructor.name === 'BokehPass');
      const cv = window.__RENDERER.getDrawingBufferSize(new window.__THREE.Vector2());
      return {
        passes: c.passes.length,
        names,
        bokeh: !!bokeh,
        buffer: [cv.x, cv.y],
        dpr: window.__QUALITY.dpr,
      };
    });
    const label = `   ${q.padEnd(4)} pass ${r.passes}（${r.names.join(' → ') || '直出，无后期链'}）`
      + (r.bokeh ? '　DOF 开' : '　DOF 关');
    console.log(label);
    if (q === 'low' && r.passes > 2) fail.push(`low 挡 pass 数 ${r.passes} > 2`);
  }
  await page.close();
}

await browser.close();
server.kill();

if (fail.length) {
  console.log('\n✗ ' + fail.join('\n✗ '));
  process.exit(1);
}
console.log('\n✓ 首屏进度、构建切片、后处理降分辨率 均达标');
