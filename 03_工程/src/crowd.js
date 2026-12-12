/**
 * crowd.js —— 人物「实际在哪」：由速度推进，不再由时刻直接赋值。
 *
 * 以前的做法是纯快照：`layoutAt(minute)` 直接算出每个人的坐标，换时刻 = 整组销毁重建。
 * 好处是「拖到哪个时刻就是哪一帧」，代价是**一大片人会在同一帧跳走**：
 * 08:30 户外结束，全园 120 人从院子瞬移到教室（40 m），看着就是集体消失。
 *
 * 这一层把「意图」和「位置」分开：
 *   · layoutAt(minute) 仍然只回答「谁应该在哪」——这是纯函数，flowcheck 照旧校它；
 *   · 本模块持有每个人的真实位置，用 dt 推进，永远不直接赋远处的坐标。
 *
 * 三条规矩：
 *   1. **位移靠速度**：每秒 2.0 m（契约 flow.walk.screenSpeed），与逻辑时间倍率无关。
 *      逻辑时间是加速的（2 分/秒），角色屏幕速度不跟着放大 —— 否则人就是飞过去的。
 *   2. **近处贴着走、远处走路径**：目标在 2.4 m 内（走道上的溜达、座位微调）直接
 *      按比例逼近，不会为了 5 cm 起步；超过 2.4 m 就向路点图要一条路线
 *      （出门—走廊—进另一个门），不从墙里穿过去。
 *   3. **错峰**：换场地时每个人各自延迟 0.2–1.5 s 才起步，速度再带 ±10% 浮动，
 *      不会整班同一帧一起转身。
 *
 * 朝向用角度插值（每帧约 12% 收敛），脚步相位按**走过的米数**累加，
 * 所以走得快脚就迈得快，不会出现「滑步」。
 */
import { getFlow } from './flow.js';

const NEAR = 2.4;          // 目标进了这个圈：不再规划路线，贴着走
const ARRIVE = 0.16;       // 到这个距离算到位

/** 稳定哈希 → [0,1)，用来给每个人一个固定的速度浮动与出发延迟 */
function hash01(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 2246822507);
  h ^= h >>> 13; h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 角度插值（走最短的那一边，禁止 180° 硬转） */
function turn(cur, want, k) {
  let d = want - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + d * k;
}

export function createCrowd(scene) {
  const F = getFlow(scene);
  const W = scene.flow?.walk || {};
  const SPEED = W.screenSpeed ?? 2.0;
  const STRIDE = W.screenStride ?? 0.55;
  const gate = scene.site?.gate?.center || [10, 0];

  const st = new Map();            // id -> 状态
  let lay = null, layT = -999;

  function ensure(p) {
    let s = st.get(p.id);
    if (!s) {
      const h = hash01(p.id);
      s = {
        id: p.id, cls: p.cls, adult: !!p.adult,
        x: p.x, z: p.z, y: p.y || 0, yaw: p.yaw || 0,
        path: null, seg: 0, delay: 0, phase: 0, trips: 0,
        speed: SPEED * (0.9 + h * 0.2),          // ±10%：队形不会像仪仗队
        out: 0,                                  // >0 表示正在离场（秒）
        want: null,
      };
      st.set(p.id, s);
    }
    return s;
  }

  /** 目标换了场地（不是走道上的小挪动）：重新起路 + 错峰 */
  function retarget(s, p, minute) {
    const jump = s.want ? Math.hypot(p.x - s.want.x, p.z - s.want.z) : 0;
    s.want = p;
    s.last = p;                       // 名单里消失之后还要靠它把「长什么样」画完
    if (jump > 6) {
      s.path = null;
      s.trips++;
      s.delay = 0.2 + hash01(`${s.id}|${s.trips}|${Math.round(minute)}`) * 1.3;
    }
  }

  /** 一步：按速度沿路点走，或贴着近处目标走 */
  function step(s, dt) {
    const w = s.want;
    if (!w) {
      /* 名单里没有这个人了：不放他在操场上凭空消失 —— 先走到大门口，
         走出门洞才移除。离大门太远（在楼里）就原地淡出，反正墙挡着。 */
      /* 名单里没有这个人了：不放他在操场上凭空消失 —— 沿路点图走到大门口，
         走出门洞才移除。离大门太远（深在楼里）走不出去就原地淡出，墙挡着看不见。 */
      if (s.out === 0) s.out = 1e-6, s.delay = 0.2 + hash01(s.id) * 1.5;   // 错峰走
      s.out += dt;
      const dg = Math.hypot(gate[0] - s.x, gate[1] - s.z);
      // 走不出去的（深在楼里）：各自等 0.6–1.4 s 再撤，绝不同一帧成片消失
      if (dg > 60) { if (s.out > 0.6 + hash01(s.id) * 0.8) s.gone = true; return; }
      if (!s.path) {
        if (s.delay > 0) { s.delay -= dt; return; }
        s.path = F.route(s.x, s.z, gate[0], gate[1]);
        s.seg = 0;
      }
    } else if (!s.path) {
      const dx = w.x - s.x, dz = w.z - s.z;
      const d = Math.hypot(dx, dz);
      if (d < ARRIVE) return;
      if (d > NEAR) {
        if (s.delay > 0) { s.delay -= dt; return; }
        s.path = F.route(s.x, s.z, w.x, w.z);
        if (!s.path || !s.path.length) { s.path = [{ x: w.x, z: w.z }]; }
        s.seg = 0;
      } else {
        /* 近处：贴过去，但一帧也只走 speed × dt —— 不能因为「反正很近」
           就一步迈 13 cm（那是速度驱动的口子，验收就是抓这个）。 */
        const take = Math.min(d, s.speed * dt);
        const sx = (dx / d) * take, sz = (dz / d) * take;
        s.x += sx; s.z += sz;
        s.phase += take / STRIDE * Math.PI;
        if (take > 1e-6) s.yaw = turn(s.yaw, Math.atan2(sx, sz), Math.min(1, dt * 12));
        return;
      }
    }

    /* 沿路点按速率前进：这一帧的位移永远 ≤ speed × dt，不会跳 */
    let budget = s.speed * dt;
    let mvx = 0, mvz = 0;
    while (budget > 0 && s.seg < s.path.length) {
      const q = s.path[s.seg];
      const qx = q.x - s.x, qz = q.z - s.z;
      const qd = Math.hypot(qx, qz);
      if (qd < 1e-4) { s.seg++; continue; }
      const take = Math.min(budget, qd);
      const nx = (qx / qd) * take, nz = (qz / qd) * take;
      s.x += nx; s.z += nz;
      mvx += nx; mvz += nz;
      budget -= take;
      if (qd - take < 1e-3) s.seg++;
    }
    const moved = Math.hypot(mvx, mvz);
    if (moved > 1e-5) {
      s.phase += moved / STRIDE * Math.PI;
      s.yaw = turn(s.yaw, Math.atan2(mvx, mvz), Math.min(1, dt * 12));
    }
    if (s.seg >= s.path.length) {
      s.path = null;
      if (!w) {
        /* 已经走到大门口：再各站 0.2–1.2 s 才移除。
           同一帧两个人一起走出门洞是可能的，但「同一帧成片消失」一定是 bug。 */
        s.hold = s.hold ?? (0.2 + hash01(s.id) * 1.0);
      }
    }
    if (s.hold != null) {
      s.hold -= dt;
      if (s.hold <= 0) s.gone = true;
    }
  }
  /** 推进一帧。dt 是**真实**秒；minute 是加速的逻辑时刻，只用来取意图。 */
  function update(dt, minute) {
    if (Math.abs(minute - layT) > 0.35 || !lay) { lay = F.layoutAt(minute); layT = minute; }
    const seen = new Set();
    for (const p of lay.people) {
      if (!p.id) continue;
      seen.add(p.id);
      const s = ensure(p);
      retarget(s, p, minute);
    }
    for (const [id, s] of st) {
      if (!seen.has(id)) s.want = null;
      step(s, dt);
      if (s.gone) st.delete(id);
    }
  }

  /** 当前该画什么：把每个人的真实位置与姿势交出去 */
  function list(filter) {
    const out = [];
    for (const s of st.values()) {
      const w = s.want || s.last;        // 离场途中也得画出来，不能用 null 直接跳过
      if (!w) continue;
      if (filter && !filter(w)) continue;
      const d = Math.hypot(w.x - s.x, w.z - s.z);
      const moving = !!s.path || w.pose === 'walk' || d > 0.35;
      out.push({
        ...w,
        x: s.x, z: s.z, y: w.y || 0, yaw: s.yaw,
        pose: moving ? 'walk' : (w.pose || 'stand'),
        stride: s.phase,
        moving,
      });
    }
    return out;
  }

  /** 直接把所有人对齐到某一时刻 —— 只给「用户拖了时间轴」用，不是时间流逝 */
  function snap(minute) {
    lay = F.layoutAt(minute); layT = minute;
    st.clear();
    for (const p of lay.people) {
      if (!p.id) continue;
      const s = ensure(p);
      s.want = p;
      s.path = null;
      s.delay = 0;
    }
  }

  return { update, list, snap, get size() { return st.size; } };
}
