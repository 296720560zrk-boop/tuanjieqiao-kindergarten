#!/usr/bin/env node
/**
 * deviceshots.mjs —— 同一套场景在几种真实屏幕上的样子
 *
 * 出图基线全是 1600×1000 横屏，那是「按桌面算的构图」。发布之后第一件事
 * 就是有人用手机打开 —— 而 main.js 的 W/H 默认写死 1600×1000 且没有 resize，
 * 手机上是必然坏的。这个脚本把那几种屏幕各拍一张，好坏一眼能看。
 *
 * 用法：node tools/deviceshots.mjs [--q "season=autumn&weather=fog"]
 * 输出：04_基线/shots/devices/<id>.png
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ROOT = path.resolve(here, '..');
const OUT = path.resolve(ROOT, '..', '04_基线', 'shots', 'devices');
const PORT = Number(process.env.PORT || 5217);
const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';

const argv = process.argv.slice(2);
const qi = argv.indexOf('--q');
const EXTRA = qi >= 0 ? argv[qi + 1] : 'season=spring&weather=clear';
/* --only ipad  只跑匹配的档（排查某一个尺寸时不用等八张） */
const oi = argv.indexOf('--only');
const ONLY = oi >= 0 ? argv[oi + 1] : '';

/* 真实设备比例 + 真实 deviceScaleFactor。
   dpr 不再由脚本压成 1 —— 像素比是这轮要验的东西（iPad Pro@2x 会赔掉帧率），
   压掉就测不到了。页面自己按像素预算倒推，这里读回来核对。 */
const DEVICES = [
  { id: 'iphone-se',   note: 'iPhone SE 竖屏',      width: 375,  height: 667,  dpr: 2 },
  { id: 'iphone-14',   note: 'iPhone 14 竖屏',      width: 390,  height: 844,  dpr: 3 },
  { id: 'iphone-14-l', note: 'iPhone 14 横屏',      width: 844,  height: 390,  dpr: 3 },
  { id: 'ipad',        note: 'iPad 10.9 竖屏',      width: 768,  height: 1024, dpr: 2 },
  { id: 'ipad-l',      note: 'iPad 10.9 横屏',      width: 1024, height: 768,  dpr: 2 },
  { id: 'ipad-pro',    note: 'iPad Pro 12.9 横屏',  width: 1366, height: 1024, dpr: 2 },
  { id: 'laptop',      note: '笔记本 1440×900',     width: 1440, height: 900,  dpr: 1.5 },
  { id: 'desktop',     note: '桌面 1600×1000',      width: 1600, height: 1000, dpr: 1.5 },
];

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

for (const d of (ONLY ? DEVICES.filter((x) => x.id.startsWith(ONLY)) : DEVICES)) {
  const page = await browser.newPage({ viewport: { width: d.width, height: d.height }, deviceScaleFactor: d.dpr });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  // 不带 w/h、不带 dpr：让页面按自己的真实窗口和设备像素比算（这才是用户看到的）
  const url = `http://127.0.0.1:${PORT}/?${EXTRA}`;
  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });
    await page.waitForTimeout(400);

    // 量一下真实布局：canvas 有没有超出视口、页面有没有横向滚动；顺带读回实际像素比与帧耗时
    const m = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      const r = c.getBoundingClientRect();
      return {
        cw: Math.round(r.width), ch: Math.round(r.height),
        bw: c.width, bh: c.height, pr: +(c.width / r.width).toFixed(2),
        vw: window.innerWidth, vh: window.innerHeight,
        sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
      };
    });
    const over = m.sw > m.vw + 1 || m.sh > m.vh + 1;
    const file = path.join(OUT, `${d.id}.png`);
    await page.screenshot({ path: file, fullPage: false });
    console.log(`✓ ${d.id.padEnd(12)} ${m.vw}×${m.vh}  canvas ${m.cw}×${m.ch} @${m.pr}x`
      + `  = ${(m.bw * m.bh / 1e6).toFixed(2)}M px`
      + `${over ? '  ✗ 溢出' : ''}${errs.length ? '  ✗ ' + errs[0] : ''}`);
  } catch (e) {
    console.log(`✗ ${d.id.padEnd(12)} ${d.note.padEnd(16)} ${e.message.split('\n')[0]}`);
  }
  await page.close();
}

await browser.close();
server.kill();
console.log(`\n图在 ${path.relative(ROOT, OUT)}/`);
