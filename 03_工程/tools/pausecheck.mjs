/**
 * pausecheck.mjs —— 验收「页面不可见必须停」(item 2)
 *
 * 测三件事：
 *   1. 调 hide 之后，应用的真实渲染帧数不再增长（不是靠 rAF 被浏览器节流，是真的 cancel）
 *   2. 停了 3 s 再 show，恢复后的第一帧 dt 远小于隐藏时长（说明 lastT 被重置了，
 *      否则气候粒子会按 3 s 的 dt 瞬移一大段）
 *   3. 恢复后帧数继续增长
 *
 * Playwright 里改不了 document.visibilityState（CDP 也没有 setPageVisibilityOverride），
 * 所以页面暴露了 window.__VIS.{hide,show}，直接走同一对处理函数。
 *
 * 用法：node tools/pausecheck.mjs
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright-core';
const here = import.meta.dirname;
const PORT = 5251;
const CHROME = 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';
const server = spawn(process.execPath, [path.join(here, 'serve.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore','pipe','pipe'] });
await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), 12000); server.stdout.on('data', (b) => { if (String(b).includes('serving')) { clearTimeout(t); res(); } }); });
const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--hide-scrollbars'] });
const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[exception]', e.message));
const cdp = await ctx.newCDPSession(page);
await page.goto(`http://127.0.0.1:${PORT}/?cam=iso&w=900&h=600&q=mid&ui=1&season=autumn&weather=rain&hud=0&ui=0&credit=0`, { waitUntil: 'load' });
await page.waitForFunction('window.__READY === true', null, { timeout: 90000 });

/* 用应用自己的帧计数器，而不是另起一条 rAF（那样量到的是测试自己的循环） */
const frameCount = () => page.evaluate(() => window.__FRAME_N || 0);
await page.waitForTimeout(1500);
const before = await frameCount();

await page.evaluate(() => window.__VIS.hide());
await page.waitForTimeout(300);
await page.waitForTimeout(1500);
const during = await frameCount();
await page.waitForTimeout(1500);
const during2 = await frameCount();

await page.evaluate(() => { window.__LASTDT = -1; window.__VIS.show(); });
await page.waitForTimeout(1500);
const after = await frameCount();
const resumeDt = await page.evaluate(() => window.__LASTDT);

const okPause = during === before && during2 === before;
const okResume = after > during2;
const okDt = resumeDt >= 0 && resumeDt < 1.5;

console.log(`  隐藏前帧数 ${before}　隐藏 1.5s ${during}　隐藏 3.0s ${during2}　恢复 1.5s ${after}`);
console.log(`  恢复首帧 dt ${resumeDt.toFixed(3)} s（隐藏了 3 s；<1.5 才算没把空档算进去）`);
console.log(okPause ? '✓ 隐藏期间不再渲染' : '✗ 隐藏期间仍在渲染');
console.log(okResume ? '✓ 恢复后继续渲染' : '✗ 恢复后没有继续');
console.log(okDt ? '✓ 恢复首帧没有吃掉隐藏时长' : '✗ 恢复首帧 dt 过大（粒子会瞬移）');
await browser.close(); server.kill();
process.exit(okPause && okResume && okDt ? 0 : 1);
