#!/usr/bin/env node
/**
 * ogshot.mjs —— 生成分享卡片缩略图 03_工程/og.jpg（1200×630，item 8）
 *
 * 为什么单独做一张、而不是把 iso.png 裁一裁：
 * og:image 的推荐比例是 1.91:1，而 iso 出图是 1.6:1。直接裁会切掉底座下沿
 * （模型在纵向 118–964 之间，裁到 630 高就没了）。这里按 1200×630 重新走一遍
 * 相机拟合（页面里的 fitAspect 会按新宽高比调 fov），构图是完整的。
 *
 * 用 JPEG 而不是 PNG：微信抓取对 >300 KB 的图经常放弃，JPEG 88 大约 120 KB。
 *
 * 用法：node tools/ogshot.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ENG = path.resolve(here, '..');
const OUT = path.join(ENG, 'og.jpg');
const PORT = Number(process.env.PORT || 5231);
const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';
const W = 1200;
const H = 630;

if (!fs.existsSync(CHROME)) throw new Error('找不到 chromium：' + CHROME);

const server = spawn(process.execPath, [path.join(here, 'serve.mjs')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server 启动超时')), 10000);
  server.stdout.on('data', (b) => {
    if (String(b).includes('serving')) { clearTimeout(t); resolve(); }
  });
});

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('  [exception]', e.message));

const url = `http://127.0.0.1:${PORT}/?cam=iso&w=${W}&h=${H}&dpr=1&q=high&hud=0&credit=0&season=spring&weather=clear`;
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction('window.__READY === true', null, { timeout: 90000 });
await page.screenshot({ path: OUT, type: 'jpeg', quality: 88 });

await browser.close();
server.kill();

const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`✓ og.jpg ${W}×${H}　${kb} KB`);
