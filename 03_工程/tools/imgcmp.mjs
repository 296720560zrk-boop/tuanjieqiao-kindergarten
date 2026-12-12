#!/usr/bin/env node
/**
 * imgcmp.mjs —— 把两张图按同一个裁剪框放大并排合成一张对比图
 *
 * 为什么要这个：Pixel 级的验收（抗锯齿、阴影锯齿、瓦沟有没有读出来）必须
 * 在 200%–400% 放大下看，而 step 里不能假设本机有 Pillow —— 这套工程的
 * 第三方依赖只有 Playwright，那就用 Playwright 自己裁。
 *
 * 用法：
 *   node tools/imgcmp.mjs --a x.png --b y.png --out out.png \
 *        --box 560,150,760,300 --scale 4 --labelA "high 4x" --labelB "low off"
 *
 * box=x1,y1,x2,y2（原图像素）；scale 为放大倍数，最近邻插值（不糊，锯齿看得清）
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 ? process.argv[i + 1] : d;
};
const A = arg('a');
const B = arg('b');
const OUT = arg('out', 'cmp.png');
const BOX = arg('box', '0,0,400,300').split(',').map(Number);
const SCALE = Number(arg('scale', 2));
const LA = arg('labelA', 'A');
const LB = arg('labelB', 'B');
if (!A || !B) throw new Error('需要 --a 与 --b');

const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';

/* 用 data: URL 而不是 file:// —— about:blank 页面加载 file:// 图片会被 Chromium 拦掉
   （需要 --allow-file-access-from-files，不值得为一个出图脚本开这个口子）。 */
const url = (p) => 'data:image/png;base64,' + fs.readFileSync(path.resolve(p)).toString('base64');
const [x1, y1, x2, y2] = BOX;
const w = (x2 - x1) * SCALE;
const h = (y2 - y1) * SCALE;
const PAD = 10;
const LABEL_H = 30;

const html = `<!doctype html><meta charset="utf-8">
<style>
  body { margin:0; background:#fff; font:14px system-ui,"Microsoft YaHei",sans-serif; }
  .row { display:flex; gap:${PAD}px; padding:${PAD}px; }
  .cell { display:flex; flex-direction:column; gap:6px; }
  canvas { width:${w}px; height:${h}px; display:block; image-rendering:pixelated; }
  .lb { color:#333; }
</style>
<div class="row">
  <div class="cell"><span class="lb">${LA}</span><canvas id="ca" width="${w}" height="${h}"></canvas></div>
  <div class="cell"><span class="lb">${LB}</span><canvas id="cb" width="${w}" height="${h}"></canvas></div>
</div>
<script type="module">
  const SRC = { a: ${JSON.stringify(url(A))}, b: ${JSON.stringify(url(B))} };
  const BOX = [${x1}, ${y1}, ${x2}, ${y2}], S = ${SCALE};
  async function paint(id, src) {
    const img = new Image();
    img.src = src;
    await img.decode();
    const cv = document.getElementById(id);
    const g = cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, BOX[0], BOX[1], BOX[2] - BOX[0], BOX[3] - BOX[1], 0, 0, cv.width, cv.height);
  }
  await Promise.all([paint('ca', SRC.a), paint('cb', SRC.b)]);
  document.title = 'ready';
</script>`;

const browser = await chromium.launch({ executablePath: CHROME, args: ['--hide-scrollbars'] });
const page = await browser.newPage({ viewport: { width: w * 2 + PAD * 3, height: h + LABEL_H + PAD * 2 } });
await page.setContent(html, { waitUntil: 'load' });
await page.waitForFunction(() => document.title === 'ready', null, { timeout: 30000 });
await page.screenshot({ path: OUT });
await browser.close();
console.log(`✓ ${OUT}　${w}×${h} ×2　box ${BOX.join(',')}　scale ${SCALE}`);
