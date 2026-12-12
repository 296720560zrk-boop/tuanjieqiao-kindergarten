/**
 * flowjump.mjs —— 位置跳变扫描（G8）
 *
 * flowcheck 只看「某一时刻站得对不对」，看不到「两个相邻时刻之间人是不是瞬移」。
 * 这个工具沿一整天每 0.1 模拟分钟推一次 layoutAt，按人的稳定 id 配对，
 * 报出「位移超出人类腿速」的那些点，并分成两类：
 *
 *   ① **时段切换处的整体瞬移** —— 作息表换了一段，全班从场地走回教室/反过来。
 *      这是结构性的（换了场地就得换位置），一天 4 次大的（08:30 出门、
 *      09:20 回班、14:20 再出门、15:00 回班），每次 120 人左右、40 m。
 *      要消掉它得让「换场」也走一段路 —— 那是下一步的事，不在这里偷改。
 *   ② **时段内部的跳变** —— 同一段作息里、时间连续推进人却瞬移。这些是 bug。
 *      目前只剩一条：入园时孩子走到教室门口，从路径端点直接「坐」到座位上
 *      （约 8 m，发生在室内，外观机位看不见；剖切/室内机位能看到）。
 *
 * 用法：node tools/flowjump.mjs
 */
import { getFlow, toHHMM } from '../src/flow.js';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, '..', '01_契约', 'scene.json'), 'utf8'));
const F = getFlow(scene);

const STEP = 0.1;                     // 0.1 模拟分钟 ＝ 6 模拟秒（4 分/秒下 25 ms 一帧）
const LO = 7 * 60 + 10, HI = 16 * 60 + 50;
/* 走的人本来就该有位移：0.85 m/s × 6 s ≈ 5.1 m。阈值取 1.5 倍再加 0.2 m 余量，
   只有「超出人腿能跑的速度」才算跳变。 */
const SPEED = (scene.flow.walk?.speed || 0.85) * 60 * STEP * 1.5 + 0.2;

const rows = [];
let prev = null, prevSlot = null;
for (let t = LO; t <= HI; t += STEP) {
  const tt = +t.toFixed(2);
  const lay = F.layoutAt(tt);
  const cur = new Map(lay.people.filter((p) => p.id).map((p) => [p.id, p]));
  if (prev) {
    let maxD = 0, who = '', jumped = 0;
    for (const [id, p] of prev) {
      const q = cur.get(id);
      if (!q) continue;
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d > SPEED) { jumped++; if (d > maxD) { maxD = d; who = `${id} ${p.kind}→${q.kind}`; } }
    }
    rows.push({ t: tt, slotChanged: lay.slot.index !== prevSlot, maxD: +maxD.toFixed(2), jumped, who });
  }
  prev = cur;
  prevSlot = lay.slot.index;
}

const hard = rows.filter((r) => r.jumped);
const inner = hard.filter((r) => !r.slotChanged);
const edge = hard.filter((r) => r.slotChanged);

console.log(`阈值 ${SPEED.toFixed(1)} m / ${STEP} 分钟　采样 ${rows.length} 点`);
console.log(`时段内部跳变　${inner.length} 处（${(inner.length * STEP).toFixed(1)} 模拟分钟）`);
for (const r of inner.slice(0, 8)) console.log(`  ${toHHMM(r.t)}  ${r.maxD} m  ${r.jumped} 人  ${r.who}`);
if (inner.length > 8) console.log(`  …… 另有 ${inner.length - 8} 处`);
console.log(`时段切换处的整体瞬移　${edge.length ? new Set(edge.map((r) => toHHMM(r.t).slice(0, 5))).size : 0} 次`);
const seen = new Set();
for (const r of edge) {
  const k = toHHMM(r.t);
  if (seen.has(k)) continue;
  seen.add(k);
  console.log(`  ${k}  ${r.maxD} m  ${r.jumped} 人`);
}
