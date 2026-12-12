/**
 * crowdsim.mjs —— 人群仿真的离线验收（不开浏览器）
 *
 * crowd.js 是纯状态机，可以在 node 里 60 Hz 空跑一遍，逐帧量三件事：
 *   ① 单帧位移：任何一个人相邻两帧走了多远（应当 ≤ 屏幕步速 × dt + 余量）；
 *   ② 消失：哪些人在哪一帧从画面上没了，消失点在哪里（应当都在建筑内或大门外）；
 *   ③ 连续性：任取一个人，打印它一天的轨迹采样，肉眼看有没有跳。
 *
 * 用法：node tools/crowdsim.mjs [--speed 4] [--sec 60] [--who class.main.1F.xiaoyi#3]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCrowd } from '../src/crowd.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, '..', '01_契约', 'scene.json'), 'utf8'));

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const PER = Number(argOf('speed', scene.ui?.panels?.[1]?.timeline?.playSpeed ?? 2));   // 模拟分钟 / 真实秒
const SEC = Number(argOf('sec', 60));
const WHO = argOf('who', null);
const DT = 1 / 60;
const SPEED = scene.flow.walk.screenSpeed ?? 2.0;

const crowd = createCrowd(scene);
const FROM = argOf('from', '08:55');
const [fh, fm] = String(FROM).split(':').map(Number);
let minute = fh * 60 + (fm || 0);
crowd.snap(minute);

const ROOMS = scene.rooms.filter((r) => r.rect).map((r) => {
  const [a, b] = r.rect;
  return { id: r.id, x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]), z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]) };
});
const gate = scene.site?.gate?.center || [10, 0];
const inRoom = (x, z) => ROOMS.find((r) => x >= r.x1 - 0.2 && x <= r.x2 + 0.2 && z >= r.z1 - 0.2 && z <= r.z2 + 0.2);
const nearGate = (x, z) => Math.hypot(x - gate[0], z - gate[1]) < 3.5;

let prev = new Map();
let worstStep = 0, worstWho = '', worstAt = 0;
const vanish = [];                        // {t, id, x, z, where}
const track = new Map();                  // 给 --who 用

for (let f = 0; f * DT < SEC; f++) {
  crowd.update(DT, minute);
  const cur = new Map(crowd.list(null).map((p) => [p.id, p]));

  for (const [id, p] of cur) {
    const q = prev.get(id);
    if (q) {
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d > worstStep) { worstStep = d; worstWho = `${id} ${q.pose}→${p.pose}`; worstAt = f; }
    }
    if (WHO && id === WHO) {
      if (!track.has(id)) track.set(id, []);
      if (f % 60 === 0) track.get(id).push([minute.toFixed(1), +p.x.toFixed(2), +p.z.toFixed(2), p.pose]);
    }
  }
  for (const [id, q] of prev) {
    if (cur.has(id)) continue;
    const r = inRoom(q.x, q.z);
    vanish.push({ f, id, x: +q.x.toFixed(1), z: +q.z.toFixed(1), where: r ? r.id.split('.').slice(-1)[0] : (nearGate(q.x, q.z) ? '大门口' : '户外！') });
  }
  prev = cur;
  minute += DT * PER;
}

const limit = SPEED * DT * 1.35 + 0.02;
const badStep = worstStep > limit;
const outdoorVanish = vanish.filter((v) => v.where === '户外！');
const perFrame = new Map();
for (const v of vanish) perFrame.set(v.f, (perFrame.get(v.f) || 0) + 1);
const worstFrame = Math.max(0, ...perFrame.values());

console.log(`仿真 ${SEC}s（${PER} 分/秒），屏幕步速 ${SPEED} m/s，单帧上限 ${limit.toFixed(3)} m`);
console.log(`① 最大单帧位移 ${worstStep.toFixed(3)} m（第 ${worstAt} 帧 ${worstWho}）→ ${badStep ? '✗ 超了' : '✓ 在一步之内'}`);
console.log(`② 消失 ${vanish.length} 人次；同一帧最多 ${worstFrame} 人 → ${worstFrame > 1 ? '✗ 有集体消失' : '✓ 都是零散离开'}`);
console.log(`   消失位置：建筑内 ${vanish.filter((v) => v.where !== '户外！' && v.where !== '大门口').length}，大门口 ${vanish.filter((v) => v.where === '大门口').length}，户外 ${outdoorVanish.length}`);
if (outdoorVanish.length) {
  console.log('   ✗ 户外消失样例：', outdoorVanish.slice(0, 6).map((v) => `${v.id}@(${v.x},${v.z})`).join(' '));
}
if (WHO) {
  console.log(`③ ${WHO} 的轨迹（每 1 s 采样）：`);
  for (const r of (track.get(WHO) || []).slice(0, 40)) console.log('   ', r.join('  '));
}
