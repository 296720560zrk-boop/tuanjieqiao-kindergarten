/* _shotcmp.mjs —— 临时：把 05_交付 里的 compare.html 拍成 PNG（整页） */
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(import.meta.dirname, '../..');
const html = process.argv[2];
const out = process.argv[3];
const W = Number(process.argv[4] || 2460);

const b = await chromium.launch({
  executablePath: 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe',
  args: ['--hide-scrollbars'],
});
const p = await b.newPage({ viewport: { width: W, height: 1200 }, deviceScaleFactor: 1 });
await p.goto('file:///' + path.join(ROOT, html).replace(/\\/g, '/'));
await p.waitForTimeout(1500);
const h = await p.evaluate(() => document.body.scrollHeight);
await p.setViewportSize({ width: W, height: h });
await p.waitForTimeout(700);
await p.screenshot({ path: path.join(ROOT, out) });
await b.close();
console.log(`→ ${out}　${W}×${h}`);
