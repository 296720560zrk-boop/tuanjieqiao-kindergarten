#!/usr/bin/env node
/**
 * 把 three 真正用到的文件搬进 vendor/，不装打包器。
 *
 * 为什么需要：index.html 的 importmap 原本指向 /node_modules/three/…，
 * 而发布时 node_modules 不随包上传 —— 线上必然 404 白屏。这不是「配错了路径」，
 * 是本地与线上走了两套路径。所以这里把依赖闭包**落成文件**，让两边同一条路。
 *
 * 做法：从 src/ 里扫出所有 three/addons 引用作为入口，递归解析 import，
 * 按 three 包的目录结构复制到 vendor/three/。只在文件变化时重写，可反复跑。
 *
 * 用法：node tools/vendorthree.mjs [--check]
 *   --check  只报告缺什么，不写文件（用于校验 vendor/ 是否过期）
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const THREE = join(ROOT, 'node_modules', 'three');
const OUT = join(ROOT, 'vendor', 'three');
const CHECK = process.argv.includes('--check');

// 抓 import / export / 动态 import 里的模块说明符
const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\bexport\s*\*\s*from\s*)['"]([^'"]+)['"]/g;

function specs(code) {
  const out = [];
  for (const m of code.matchAll(SPEC)) out.push(m[1]);
  return out;
}

/** three 包的说明符 → 磁盘绝对路径；非 three 的返回 null */
function resolveSpec(spec, fromFile) {
  if (spec === 'three') return join(THREE, 'build', 'three.module.js');
  if (spec.startsWith('three/addons/')) return join(THREE, 'examples', 'jsm', spec.slice('three/addons/'.length));
  if (spec.startsWith('three/')) return join(THREE, 'build', spec.slice('three/'.length));
  if (spec.startsWith('./') || spec.startsWith('../')) {
    // 只有 three 包内部的相对引用才要跟（src/ 自己的相对引用留在原地）
    if (!fromFile.startsWith(THREE)) return null;
    return resolve(dirname(fromFile), spec);
  }
  return null;   // 裸包名（项目里没有别的依赖）
}

/* 1. 入口：src/ 下所有文件里出现的 three 引用 */
const srcFiles = readdirSync(join(ROOT, 'src')).filter((f) => f.endsWith('.js'));
const seen = new Set();
const queue = [];

for (const f of srcFiles) {
  const p = join(ROOT, 'src', f);
  for (const s of specs(readFileSync(p, 'utf8'))) {
    if (s === 'three' || s.startsWith('three/')) {
      const r = resolveSpec(s, p);
      if (r && !seen.has(r)) { seen.add(r); queue.push(r); }
    }
  }
}

/* 2. 递归闭合 */
const missing = [];
while (queue.length) {
  const file = queue.pop();
  if (!existsSync(file)) { missing.push(file); continue; }
  // 三方库内部的注释/字符串里有说明符，扫到也不影响：解析不到的会被上面挡掉
  let code;
  try { code = readFileSync(file, 'utf8'); } catch { missing.push(file); continue; }
  for (const s of specs(code)) {
    const r = resolveSpec(s, file);
    if (r && !seen.has(r)) { seen.add(r); queue.push(r); }
  }
}

if (missing.length) {
  console.error('✗ 有 ' + missing.length + ' 个引用解析不到：');
  for (const m of missing.slice(0, 10)) console.error('   ' + relative(ROOT, m));
  process.exit(1);
}

/* 3. 复制，保持 three 包的目录结构 */
const files = [...seen].filter((f) => f.startsWith(THREE)).sort();
let total = 0;
const stale = [];

for (const f of files) {
  // three 包内部是 build/ 目录，但发布平台会忽略名为 build 的目录（同 node_modules/dist 一样被排除），
  // 导致 three.core.js / three.module.js 传不上去 → iPad/手机 404 白屏。输出时改名为 core/。
  const rel0 = relative(THREE, f);                // build/three.module.js 等
  const rel = rel0.startsWith('build' + sep) ? 'core' + sep + rel0.slice('build'.length + 1) : rel0;
  const dest = join(OUT, rel);
  const src = readFileSync(f);
  total += src.length;

  // mtime 只用来判断要不要重写；内容不同才是真过期
  const same = existsSync(dest) && statSync(dest).size === src.length
    && readFileSync(dest).equals(src);
  if (same) continue;
  stale.push(rel);
  if (!CHECK) {
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, src);
  }
}

/* 3.5 许可声明：MIT 要求「保留版权声明与许可全文」。
   three 的 LICENSE 在包根目录，不在我们复制的依赖闭包里 —— 不显式拷，
   发布包就只有 build/ 与 examples/，等于把许可弄丢了。 */
{
  const lic = join(THREE, 'LICENSE');
  if (existsSync(lic)) {
    const dest = join(OUT, 'LICENSE');
    const buf = readFileSync(lic);
    const same = existsSync(dest) && readFileSync(dest).equals(buf);
    if (!same) {
      if (!CHECK) writeFileSync(dest, buf);
      stale.push('LICENSE');
    } else if (CHECK) {
      // 已一致，什么都不做
    }
  } else {
    missing.push(lic);
  }
}

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
if (CHECK) {
  if (stale.length) {
    console.error(`✗ vendor/ 过期：${stale.length} 个文件与 node_modules 不一致`);
    for (const s of stale.slice(0, 10)) console.error('   ' + s);
    console.error('  → 跑 node tools/vendorthree.mjs 重新生成');
    process.exit(1);
  }
  console.log(`✓ vendor/ 是最新的（${files.length} 个文件，${kb(total)}）`);
} else {
  console.log(`✓ vendor/three：${files.length} 个文件，${kb(total)}`);
  console.log(`  本次写入 ${stale.length} 个${stale.length ? '：' : ''}`);
  for (const s of stale.slice(0, 20)) console.log('   ' + s);
  if (stale.length > 20) console.log(`   …另有 ${stale.length - 20} 个`);
}
