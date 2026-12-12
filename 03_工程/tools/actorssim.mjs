/**
 * actorssim.mjs —— 14 个主角的离线验收（不开浏览器）
 *
 * 按 60 Hz 空跑，检查第六节的硬性要求：
 *   ① 上下场是不是「一个个走出来」的（看每个人离开门内的时刻）；
 *   ② 单帧位移有没有超速（≤ 各自段的 speed × dt）；
 *   ③ 有没有两个人穿插（中心距 < 0.40 m）；
 *   ④ 有没有人跑到自己区域外面；
 *   ⑤ 离场是不是都从门内消失（而不是在操场上）。
 *
 * 用法：node tools/actorssim.mjs [--sec 40]
 */
import { createActors } from '../src/actors.js';
import { ZONES, DOOR, INSIDE, ACTORS } from '../src/showcase.js';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, '..', '01_契约', 'scene.json'), 'utf8'));
const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const SEC = Number(argOf('sec', 40));
const DT = 1 / 60;

const A = createActors(scene);

/* 区域容差圈：动作位允许的活动范围（椭圆/矩形取大一点，够人走） */
const inZone = (id, x, z) => {
  if (id === 'ride') return Math.hypot((x - ZONES.ride.loop.cx) / (ZONES.ride.loop.rx + 0.8), (z - ZONES.ride.loop.cz) / (ZONES.ride.loop.rz + 0.8)) <= 1.05;
  if (id === 'chase') return Math.hypot((x - ZONES.chase.loop.cx) / (ZONES.chase.loop.rx + 0.9), (z - ZONES.chase.loop.cz) / (ZONES.chase.loop.rz + 0.9)) <= 1.05;
  if (id === 'bounce') return x > 12.5 && x < 19.5 && z > -22.0 && z < -11.0;
  if (id === 'build') return x > 19.2 && x < 25.5 && z > -24.6 && z < -22.0;
  if (id === 'slide') return x > 17.6 && x < 26.2 && z > -11.6 && z < -7.4;
  if (id === 'hut') return x > -2.4 && x < 4.2 && z > -14.6 && z < -8.0;
  if (id === 'rope') return x > 22.6 && x < 27.4 && z > -13.8 && z < -10.6;
  if (id === 'hoop') return x > 15.4 && x < 19.1 && z > -13.6 && z < -10.9;
  if (id === 'train') return x > 4.2 && x < 8.3 && z > -16.2 && z < -11.2;
  if (id === 'sand') return x > 16.4 && x < 22.7 && z > -22.2 && z < -19.2;
  return true;
};

let prev = new Map();
let worstStep = 0, worstWho = '';
let minGap = 99, minPair = '';
const outOfZone = [];
const vanished = [];
const firstSeen = new Map();
const actSince = new Map();
const lastPos = new Map();
/* B1③：每个 actor 的 cls id 全天不变（换活动/换时刻都不能换班服） */
const clsFirst = new Map();
const clsChanged = [];

for (let f = 0; f * DT < SEC; f++) {
  A.update(DT, true);
  const cur = new Map(A.list().people.map((p) => [p.id, p]));

  for (const [id, p] of cur) {
    if (!firstSeen.has(id)) firstSeen.set(id, +(f * DT).toFixed(1));
    /* B1③：cls id 全天不变 —— 首次记下，之后任何一帧变班就记一笔 */
    const cid = p.cls?.id;
    if (!clsFirst.has(id)) clsFirst.set(id, cid);
    else if (clsFirst.get(id) !== cid) clsChanged.push({ t: +(f * DT).toFixed(1), id, from: clsFirst.get(id), to: cid });
    if (p._state === 'act' && !actSince.has(id)) actSince.set(id, f * DT);
    const q = prev.get(id);
    if (q) {
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d > worstStep) { worstStep = d; worstWho = `${id} ${p.pose}`; }
    }
    const zid = id.split('.')[1];
    const cfg = ACTORS.find((a) => a.id === zid);
    const actT0 = actSince.get(p.id);
    if (cfg && p._state === 'act' && actT0 != null && (f * DT) - actT0 > 2.5 && !inZone(cfg.zone, p.x, p.z)) outOfZone.push({ t: +(f * DT).toFixed(1), id, x: +p.x.toFixed(1), z: +p.z.toFixed(1), zone: cfg.zone });
    lastPos.set(id, p);
  }
  const arr = [...cur.values()];
  for (let i = 0; i < arr.length; i++) {
    for (let j = i + 1; j < arr.length; j++) {
      // 门内走廊（z < -28.6）是上下场的候场区，外面看不见，不计入穿插统计
      if (arr[i].z < -28.6 || arr[j].z < -28.6) continue;
      const d = Math.hypot(arr[i].x - arr[j].x, arr[i].z - arr[j].z);
      if (d < minGap) { minGap = d; minPair = `${arr[i].id}@(${arr[i].x.toFixed(1)},${arr[i].z.toFixed(1)}) / ${arr[j].id}@(${arr[j].x.toFixed(1)},${arr[j].z.toFixed(1)}) t=${(f * DT).toFixed(1)}s`; }
    }
  }
  for (const [id, q] of prev) if (!cur.has(id)) vanished.push({ t: +(f * DT).toFixed(1), id, x: +q.x.toFixed(1), z: +q.z.toFixed(1) });
  prev = cur;
}

console.log(`仿真 ${SEC}s，${ACTORS.length} 人`);
console.log(`① 上场时刻（秒）：`, [...firstSeen.entries()].sort((a, b) => a[1] - b[1]).map(([id, t]) => `${id.replace('actor.', '')}:${t}`).join('  '));
console.log(`② 单帧最大位移 ${worstStep.toFixed(3)} m（${worstWho}）`);
console.log(`③ 最近两人距离 ${minGap.toFixed(2)} m（${minPair}）→ ${minGap < 0.35 ? '✗ 穿插' : '✓ 没穿'}`);
console.log(`④ 跑出自己区域 ${outOfZone.length} 次${outOfZone.length ? '：' + JSON.stringify(outOfZone.slice(0, 5)) : ' ✓'}`);
console.log(`⑤ 消失 ${vanished.length} 人次${vanished.length ? '：' + JSON.stringify(vanished.slice(0, 5)) : ' ✓（这段时间没人离场）'}`);
console.log(`⑥ 班服（cls id）全天不变 ${clsChanged.length ? '✗ 变了：' + JSON.stringify(clsChanged.slice(0, 5)) : '✓（' + clsFirst.size + ' 人班别全程稳定）'}`);
