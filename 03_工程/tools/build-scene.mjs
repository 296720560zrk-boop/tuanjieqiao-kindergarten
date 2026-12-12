/**
 * build-scene.mjs —— 把唯一真源 01_契约/scene.json 内联成浏览器可直接 import 的 ES 模块。
 *
 * 为什么内联：file:// 下 type="module" 会被 CORS 拦，且不想每次截图都依赖 fetch 时序。
 * 纪律：本脚本只做「搬运 + 声明版本」，不改任何数值。改尺寸永远改 scene.json。
 *
 * 用法：node tools/build-scene.mjs
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const here = import.meta.dirname;
const SRC = path.resolve(here, '../../01_契约/scene.json');
const OUT = path.resolve(here, '../src/scene.data.js');

const raw = fs.readFileSync(SRC, 'utf8');
const scene = JSON.parse(raw);

if (!scene.meta?.version) throw new Error('scene.json 缺 meta.version');
if (!Array.isArray(scene.cameras) || scene.cameras.length < 8) {
  throw new Error(`cameras 至少 8 个机位，实际 ${scene.cameras?.length}`);
}

/* 把契约原文的 sha1 印在头两行。
   起因：v7.7 改完契约直接出图，HUD 上还写着 v7.6 —— src/scene.data.js 是构建期
   内联的快照，改了 scene.json 不重跑这个脚本，跑的一直是旧数据。
   这一步没有编译错误、没有告警，只有「数字悄悄不对」。
   有了这行，validate 的 E38 能当场拦住。 */
const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 12);

const banner = [
  `// ⚠️ 自动生成，勿手改。`,
  `// 源：01_契约/scene.json　版本：v${scene.meta.version}　sha1 ${hash}`,
  `// 生成：node 03_工程/tools/build-scene.mjs`,
  ``,
].join('\n');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, banner + `export default ${JSON.stringify(scene, null, 2)};\n`, 'utf8');

const rooms = scene.rooms?.length ?? 0;
const zones = scene.zones?.length ?? 0;
console.log(`✓ scene.data.js 已生成　v${scene.meta.version}　rooms=${rooms} zones=${zones} cameras=${scene.cameras.length}`);
