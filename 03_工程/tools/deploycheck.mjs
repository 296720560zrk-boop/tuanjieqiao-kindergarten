#!/usr/bin/env node
/**
 * deploycheck.mjs —— 发布前自检：这个目录真的能脱离本机跑起来吗？
 *
 * 出图脚本一直在「本机 + node_modules + 本地 http server」这个环境里跑，
 * 从没验证过「把目录整个搬到一台没有 node_modules 的机器」会怎样。
 * 上线前必须回答三个问题，这里逐条实测：
 *
 *   1. vendor/ 是否与 node_modules 一致（tools/vendorthree.mjs --check）
 *   2. 页面加载时有没有请求打到包外（node_modules、绝对路径、外网 CDN）—— 有一条就白屏
 *   3. 有没有 404 / 请求失败 / JS 异常
 *
 * 用法：node tools/deploycheck.mjs
 *   全通过 exit 0；有问题 exit 1 并逐条列出。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const ROOT = path.resolve(here, '..');
const PORT = Number(process.env.PORT || 5216);
const CHROME = process.env.CHROME_PATH
  || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';

const fail = [];
const ok = [];

/* ── 0. 发布包不能落后于源码（v8.6）─────────────────────────
   06_发布/ 是 makerelease 的产物，不会自己跟着 src/ 更新。
   v8.5 交付后它整整落后两版（连 roundTileCap 都搜不到），而 deploycheck 照样全绿 ——
   因为它只检查发布包「自己能不能跑」，不检查它是不是当前源码。
   这里逐文件比哈希：03_工程/{index.html,src} 与 06_发布/ 必须一致，差一个字节就红。 */
{
  const crypto = await import('node:crypto');
  const RELEASE = path.resolve(ROOT, '..', '06_发布');
  const PAIRS = [['index.html', 'index.html'], ['src', 'src']];
  const drift = [];
  let compared = 0;

  const walk = (dir, relBase) => {
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = relBase ? `${relBase}/${name}` : name;
      if (fs.statSync(full).isDirectory()) out.push(...walk(full, rel));
      else out.push(rel);
    }
    return out;
  };

  if (!fs.existsSync(RELEASE)) {
    fail.push('没有 06_发布/ —— 先跑 node tools/makerelease.mjs');
  } else {
    for (const [srcRel] of PAIRS) {
      const srcDir = path.join(ROOT, srcRel);
      const rels = fs.statSync(srcDir).isDirectory() ? walk(srcDir, '') : [''];
      for (const rel of rels) {
        const a = rel ? path.join(srcDir, rel) : srcDir;
        const b = path.join(RELEASE, srcRel, rel);
        if (!fs.existsSync(b)) { drift.push(`缺 ${srcRel}/${rel}`); continue; }
        const ha = crypto.createHash('sha1').update(fs.readFileSync(a)).digest('hex');
        const hb = crypto.createHash('sha1').update(fs.readFileSync(b)).digest('hex');
        compared++;
        if (ha !== hb) drift.push(`${srcRel}/${rel}`);
      }
    }
    if (drift.length) {
      fail.push(`06_发布/ 落后于源码（${drift.length} 个文件不同：${drift.slice(0, 3).join('、')}${drift.length > 3 ? ' …' : ''}）—— 先跑 node tools/makerelease.mjs`);
    } else {
      ok.push(`06_发布/ 与源码逐字节一致（${compared} 个文件）`);
    }
  }
}

/* ── 1. vendor/ 是否最新 ───────────────────────────────────── */
{
  const r = spawn(process.execPath, [path.join(here, 'vendorthree.mjs'), '--check'], { stdio: 'pipe' });
  let out = '';
  r.stdout.on('data', (b) => { out += b; });
  r.stderr.on('data', (b) => { out += b; });
  const code = await new Promise((res) => r.on('close', res));
  if (code === 0) ok.push('vendor/ 与 node_modules 一致');
  else fail.push('vendor/ 过期 —— ' + out.trim().split('\n')[0]);
}

/* ── 1.5 路径大小写 ─────────────────────────────────────────
   Windows 的文件系统不区分大小写，GitHub Pages 跑在 Linux 上区分。
   所以 `import './Three.module.js'` 在本机一切正常，传上去就是 404，
   而且报错只说「模块加载失败」，不会告诉你差一个字母。
   逐级比对真实目录里的文件名 —— 这是唯一能提前发现的办法。 */
{
  const MISMATCH = [];
  const MISSING = [];
  const SPEC = /['"]((?:\.\.?\/)[^'"\s]*)['"]/g;

  function verify(file, spec) {
    const target = path.resolve(path.dirname(file), spec);
    const rel = path.relative(ROOT, target);
    if (rel.startsWith('..')) return;                       // 指到包外，另有检查
    if (!fs.existsSync(target)) { MISSING.push(`${path.relative(ROOT, file)} → ${spec}`); return; }
    let cur = ROOT;
    for (const seg of rel.split(path.sep)) {
      if (!fs.readdirSync(cur).includes(seg)) {
        MISMATCH.push(`${path.relative(ROOT, file)} → ${spec}（磁盘上是 ${fs.readdirSync(cur).find((n) => n.toLowerCase() === seg.toLowerCase()) || '?'}）`);
        return;
      }
      cur = path.join(cur, seg);
    }
  }

  function scan(file) {
    const src = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = SPEC.exec(src))) verify(file, m[1]);
  }

  function walk(dir) {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js')) scan(p);
    }
  }

  scan(path.join(ROOT, 'index.html'));
  walk(path.join(ROOT, 'src'));
  walk(path.join(ROOT, 'vendor'));

  if (MISMATCH.length) fail.push(`大小写不匹配（本机跑得动、线上必 404）：${[...new Set(MISMATCH)].slice(0, 4).join(' , ')}`);
  else if (MISSING.length) fail.push(`引用了不存在的文件：${[...new Set(MISSING)].slice(0, 4).join(' , ')}`);
  else ok.push('全部 import 路径的大小写与磁盘一致（Linux 服务器上也点得开）');
}

/* ── 2/3. 真实加载 ─────────────────────────────────────────── */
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

const OUTSIDE = [];          // 打到包外的请求
const BAD = [];              // 4xx / 5xx
const ERRORS = [];           // JS 异常
let reqCount = 0;

/* 放行名单：空。
   v8.6 之前这里有一条 'cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-analytics' —— 
   那句「32 个请求全部落在包内（无外网）」其实是白名单换来的，检查在合规位上开了个洞。
   统计脚本已经从 index.html 删掉，这条名单必须是空的：任何跨域请求都算失败。 */
const ALLOWED = [];

const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => ERRORS.push(e.message));
page.on('request', (r) => {
  reqCount++;
  const u = r.url();
  if (ALLOWED.length && ALLOWED.some((a) => u.includes(a))) return;   // 名单为空时一律不放行
  // 本地服务器下的路径，只要不是 /node_modules 或 /src 之外的绝对路径就都在包内
  if (!u.startsWith(`http://127.0.0.1:${PORT}/`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    OUTSIDE.push(u);
  } else if (u.includes('/node_modules/')) {
    OUTSIDE.push(u);
  }
});
page.on('response', (r) => { if (r.status() >= 400) BAD.push(`${r.status()} ${r.url()}`); });

const url = `http://127.0.0.1:${PORT}/?w=1600&h=1000&dpr=1.5&q=high&ui=0&credit=0&season=spring&weather=clear&hud=0`;
try {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('window.__READY === true', null, { timeout: 60000 });
  ok.push('首屏加载并渲染完成（spring / clear）');
} catch (e) {
  fail.push('首屏没渲染出来：' + e.message.split('\n')[0]);
}

if (OUTSIDE.length) fail.push(`${OUTSIDE.length} 个请求打到包外：` + [...new Set(OUTSIDE)].slice(0, 5).join(' , '));
else ok.push(`${reqCount} 个请求全部落在包内（无 node_modules / 无外网）`);

if (BAD.length) fail.push(`${BAD.length} 个请求失败：` + BAD.slice(0, 5).join(' , '));
else ok.push('无 404 / 5xx');

if (ERRORS.length) fail.push(`${ERRORS.length} 个 JS 异常：` + ERRORS.slice(0, 3).join(' | '));
else ok.push('无 JS 异常');

/* 顺便记下首屏统计，和基线对得上说明没走偏 */
const st = (await page.evaluate(() => window.__STATS)) || { calls: 0, tris: 0 };
ok.push(`首屏 DrawCall ${st.calls}　三角 ${(st.tris / 1000).toFixed(0)}k`);

await browser.close();
server.kill();

/* ── 报告 ─────────────────────────────────────────────────── */
for (const s of ok) console.log('✓ ' + s);
for (const s of fail) console.log('✗ ' + s);
console.log(fail.length ? `\n${fail.length} 项不通过，先修再发。` : '\n发布自检通过。');
process.exit(fail.length ? 1 : 0);
