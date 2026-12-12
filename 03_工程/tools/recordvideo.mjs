/**
 * recordvideo.mjs —— 自动录制展示视频（canvas 合成逐帧 + ffmpeg 合成）
 *
 * 关键：场景分两层渲染（layer-bg 主体 + layer-fg 天空），
 *       逐帧把两层 drawImage 合成到一张 offscreen canvas 再 toDataURL。
 *
 * v8.32：改用 ?clean=1 纯净模式（无 UI、自动 low 挡防假死、画面能动 + auto 环绕）。
 *        四季切换用 fadeClimate 的 URL 直接换 shot，不再依赖 ui=0 的静态帧。
 *
 * 用法：node tools/recordvideo.mjs [out.mp4]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ROOT = path.resolve(here, '..');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, '_shots', '展示视频.mp4');
const FRAME_DIR = path.join(ROOT, '_shots', 'frames');
try { fs.rmSync(FRAME_DIR, { recursive: true, force: true }); } catch { /* 可能被锁，忽略 */ }
fs.mkdirSync(FRAME_DIR, { recursive: true });

const PORT = 5188;
const CHROME = 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';
const FFMPEG = 'F:/JianyingPro/11.9.3.14945/ffmpeg.exe';   // 剪映 2026-12 更新到 11.9.3，旧版 11.9.1 的 ffmpeg 已被升级改名

const W = 1080, H = 1920, FPS = 24;

// 分镜：过道已变灰（统一地面），突出四季切换 + 雪景收尾
const SHOTS = [
  { cam: 'iso',          season: 'spring', weather: 'clear', dur: 5,   auto: 1, label: '轴测总览·环绕' },
  { cam: 'cam.01.gate',  season: 'spring', weather: 'clear', dur: 2.5, auto: 0, label: '大门' },
  { cam: 'cam.02.court', season: 'spring', weather: 'clear', dur: 2.5, auto: 0, label: '内院' },
  { cam: 'cam.08.tower', season: 'spring', weather: 'clear', dur: 2.5, auto: 0, label: '东端塔' },
  { cam: 'iso',          season: 'summer', weather: 'clear', dur: 2,   auto: 0, label: '夏' },
  { cam: 'iso',          season: 'autumn', weather: 'clear', dur: 2,   auto: 0, label: '秋' },
  { cam: 'iso',          season: 'winter', weather: 'snow',  dur: 4,   auto: 1, label: '冬·雪·环绕' },
];

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (e) => console.log('[exception]', e.message));

let frameIdx = 0;
for (const shot of SHOTS) {
  // clean=1 纯净模式（low 挡防假死）+ ui=0（关 RAF，只手动逐帧渲染，速度回到 ~100ms/帧）
  // auto=1 开环绕，靠 __ORBIT_UPDATE() 手动推进一步
  const url = `http://127.0.0.1:${PORT}/?cam=${shot.cam}&season=${shot.season}&weather=${shot.weather}&w=${W}&h=${H}&dpr=1&clean=1&ui=0&credit=0${shot.auto ? '&auto=1' : ''}`;
  console.log(`▶ ${shot.label}  (${shot.dur}s)  ${url}`);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });
  await page.waitForTimeout(2600);   // 等气候 fade 稳定

  const frames = Math.round(shot.dur * FPS);
  for (let f = 0; f < frames; f++) {
    const b64 = await page.evaluate(() => {
      if (window.__ORBIT_UPDATE) window.__ORBIT_UPDATE();
      window.__DRAW();
      const cvs = [...document.querySelectorAll('canvas')];
      const bg = cvs[0], fg = cvs[1];
      const c2 = document.createElement('canvas');
      c2.width = bg.width; c2.height = bg.height;
      const ctx = c2.getContext('2d');
      ctx.drawImage(bg, 0, 0);
      ctx.drawImage(fg, 0, 0);
      return c2.toDataURL('image/jpeg', 0.9).split(',')[1];   // JPEG 比 PNG 快 ~7 倍
    });
    fs.writeFileSync(path.join(FRAME_DIR, `f${String(frameIdx).padStart(5, '0')}.jpg`), Buffer.from(b64, 'base64'));
    frameIdx++;
  }
  console.log(`  ✓ ${frames} 帧`);
}

await browser.close();
console.log(`\n共 ${frameIdx} 帧，ffmpeg 合成...`);

const r = spawnSync(FFMPEG, [
  '-y', '-framerate', String(FPS),
  '-i', path.join(FRAME_DIR, 'f%05d.jpg'),
  '-c:v', 'h264_mf', '-pix_fmt', 'yuv420p', '-b:v', '8M',
  '-movflags', '+faststart',
  OUT,
], { stdio: 'inherit' });

if (r.status === 0) {
  const sz = (fs.statSync(OUT).size / 1024 / 1024).toFixed(1);
  console.log(`\n✅ 视频已生成：${OUT}  (${sz} MB, ${(frameIdx / FPS).toFixed(1)} 秒)`);
} else {
  console.error('\n❌ ffmpeg 合成失败，退出码', r.status);
  process.exit(1);
}
