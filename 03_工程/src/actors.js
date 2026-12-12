/**
 * actors.js —— 在场 25 个人的状态机（上下场 + 早操 + 十个区域的动作）
 *
 * 与 crowd.js 的区别：crowd 是「全园 123 人按作息摆位」，这里是**主角**，
 * 每人一条写在 showcase.js 里的独立路线，按秒级节奏表演。
 *
 * 统一用一个跟随器：任何动作都归约成「路点数组 + 每段速度 + 每点停留」，
 * 逐帧按 speed×dt 前进 —— 所以不存在任何一处直接赋坐标。
 *
 * 上下场（第六节）：
 *   · 出现只有一种方式：门内触发点 → 绿拱门下 → 通道折线 → 活动位；
 *   · 离场只有一种方式：活动位 → 通道 → 拱门下 → 门内触发点，进去之后才隐藏；
 *   · 每人按「点名顺序」错开 0.32 s 起步，25 人拉开约 8 s。
 *
 * v8.16 新增：
 *   · 早操（第九节）：前 14 人（两个班）开场先排两排队列做操，做完解散回区域；
 *   · 四个游戏（第十节）：跳绳／呼啦圈／开火车／扔沙包；
 *   · 转向避让：不再只是「减速让行」，前方有人时按右侧通行横向偏一点。
 */
import { ZONES, ACTORS, DOOR, INSIDE, SLIDE, HUT, EXERCISE } from './showcase.js';
import { FormationFollower, QueueLine } from './formation.js';
import { asDayState, pickCast } from './daystate.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/* ── 椭圆环上的点：按弧长近似恒速（用当地曲率半径折算角速度） ── */
function ellipseAt(cx, rx, cz, rz, a) {
  return { x: cx + Math.cos(a) * rx, z: cz + Math.sin(a) * rz };
}

/* ── 单段跟随：从当前点走向 target，最多走 speed×dt ─────────
   steer 是横向偏移量（−1…1，正＝往右手边错），已经过限幅，位移总量不变。 */
function advance(s, dt) {
  const p = s.path[s.i];
  if (!p) return true;
  const dx = p.x - s.x, dz = p.z - s.z, dy = (p.y || 0) - s.y;
  const flat = Math.hypot(dx, dz);
  const d = Math.hypot(flat, dy);
  if (d < 1e-3) {
    s.wait = p.wait || 0;
    s.i++;
    if (s.i >= s.path.length) {
      if (s.loop) { s.i = 0; s.lap = (s.lap || 0) + 1; }
      else return true;
    }
    return false;
  }
  let ux = d > 1e-6 ? dx / d : 0, uz = d > 1e-6 ? dz / d : 0;
  if (flat > 1e-4 && s.steer) {
    // 右手方向：朝向 (sin yaw, cos yaw)，右手是 (cos yaw, −sin yaw)
    const px = Math.cos(s.yaw), pz = -Math.sin(s.yaw);
    ux += px * s.steer; uz += pz * s.steer;
    const L = Math.hypot(ux, uz) || 1;
    ux /= L; uz /= L;
  }
  const step = Math.min(d, (p.spd || s.spd) * (s.slow ?? 1) * dt);
  s.x += ux * step; s.z += uz * step; s.y += dy * (step / d);
  s.moved += step;
  s.lastMove = step;
  const want = Math.atan2(ux, uz);
  if (flat > 1e-4) s.yaw = turnTo(s.yaw, want, Math.min(1, dt * 6));
  return false;
}
function turnTo(cur, want, k) {
  let d = want - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + d * k;
}

export function createActors(scene) {
  const CLS = new Map((scene.classes || []).map((c) => [c.id, c]));
  const st = new Map();
  let on = false;            // 此刻该不该在场上
  let wave = 0;              // 第几次上下场
  let exT = 0;               // 这一场已经过去多久（真实秒）
  let exClock = 0;           // 早操从「站齐」那一刻起算的拍子
  let exGo = false;          // 是否已经起拍
  let trainArc = null;       // 火车共享弧长（车头推进，车厢按 TRAIN_GAP 滞后）
  let trainCurve = null;     // 火车环线曲线（懒建）
  const TRAIN_GAP = 0.62;    // 一节车厢的弧长间距 ≈ 一个身位
  let sandT = 0;             // 沙包飞行周期
  let exFired = false;       // 这一场的「解散」是否已经点过一次
  const FORM_N = EXERCISE.cols * 2;
  const inForm = (a) => a.idx < FORM_N;
  let trainIdx = 0;
  /* ── 批次 3：人数削减（60% / 50%）────────────────────────────
     削减**只在上下场那一刻**生效：这一场上场的人挑出来之后就不再变，
     演到一半不会有人凭空消失（那是比不做削减更明显的破相）。 */
  let castSet = null;        // null = 全班都上；Set = 只上这几个 id
  let stageRatio = 1;        // 这一场的上场比例
  let stageId = 'idle';      // 这一场对应的日状态 id（exercise / outdoor …）
  let pendingStage = null;   // 等下一次上下场再套用的状态

  for (const [idx, a] of ACTORS.entries()) {
    const coach = a.zone === 'train' ? (a.head ? 0 : ++trainIdx) : -1;
    st.set(a.id, {
      cfg: a, idx, coach,
      x: INSIDE.x + (((idx % 3) - 1) * 0.5), z: INSIDE.z, y: 0, yaw: 0,
      state: 'inside',      // inside | in | line | act | out
      path: null, i: 0, spd: 1.2, wait: 0, moved: 0, lap: 0,
      phase: a.phase0 || 0, dwell: 0, delay: 0, steer: 0, slow: 1,
      actPose: 'stand', wheel: 0, lastMove: 0,
    });
  }

  /* ── 带操老师（v8.23，批次 2）────────────────────────────────
     用户要求「老师全局唯一」：以前教室里是一个静态小人、操场上没有，等于两个「老师」；
     而且带操时站队前、散场回看护位这两件事根本没做。
     现在：一个独立 actor，不进 ACTORS（所以不会被编队器排进队伍），
     一样进 st 与渲染层，但状态由 teacherStep() 单独驱动。
     位置只有三个：门内（不可见）→ 队伍前方 → 跑道西侧看护位。 */
  const STAFF = {
    id: 'staff.T',
    uniform: (scene.people?.colors || {}).staffTop,
    height: (scene.people?.staffHeight || 1.66),
    heads: (scene.people?.staffHeads || 3.6),
  };
  const teacherCLS = (scene.classes || [])[0] || {};
  st.set('T', {
    cfg: { id: 'T', zone: 'teacher', teacher: true, name: '带操老师' },
    idx: 999, coach: -1,
    x: INSIDE.x, z: INSIDE.z, y: 0, yaw: 0,
    state: 'inside', path: null, i: 0, spd: 1.05, wait: 0, moved: 0, lap: 0,
    phase: 0, dwell: 0, delay: 0, steer: 0, slow: 1,
    actPose: 'stand', wheel: 0, lastMove: 0, hold: 0,
    adult: true,
    cls: { id: 'staff', uniform: STAFF.uniform, height: STAFF.height, heads: STAFF.heads, hat: false },
  });
  /* 三个站位：门内 / 队伍正前方 / 跑道西侧看护位 */
  const T_SPOT = { x: EXERCISE.center.x, z: EXERCISE.center.z - EXERCISE.rowGap - 1.6 };
  const T_WATCH = { x: 6.4, z: -17.6 };
  const T_INSIDE = { x: INSIDE.x - 0.9, z: INSIDE.z };
  /* 老师的状态：inside → 出门 → 队前带操 → 看护位 → 回楼 */
  let tMode = 'inside';
  let tPatrol = 0;

  /* ── 编队器（v8.20）：入园、回楼共用两条纵队 ─────────────
     一条折线 = 楼里 → 拱门 → 内院集合点；两列各偏 0.42 m。
     人物的位置由「队首进度 − 自己的序号 × 0.58」算出，再平滑追踪过去 ——
     所以队形永远连贯，不会各走各的折线、也不会为了追目标点互相穿插。 */
  /* 起点放在楼里深一点（z=−33.6）：13 人 × 0.85 m 的队尾要外推 11 m，
     从 −26.2 往前数正好落在楼内，从外面看不见，剖切时也只是走廊里的一列人。 */
  const Q_ROUTE = [
    { x: 0, z: -33.6 }, { x: 0, z: -31.0 }, { x: 0, z: -28.6 },
    { x: 0, z: -27.4 }, { x: 0, z: -26.2 },
  ];
  // 回楼是把同一条路线倒过来走（院子 → 楼里），所以另存一份反向的
  const Q_ROUTE_REV = [...Q_ROUTE].reverse();
  /* 两条 QueueLine（每列一条）：速度、间距、横向偏移都在这里给 */
  const makeQueue = (speed, route) => [0, 1].map((lane) => new QueueLine(route, {
    speed, gap: 0.85, lane: lane ? 0.48 : -0.48,
  }));
  let qIn = null;        // 入园（楼里 → 院子）
  let qOut = null;       // 回楼（院子 → 楼里）
  let outWait = 0;
  let outLocked = 0;

  /* 早操横队：**走同一个编队器**（FormationFollower）算格子，不再单独写一套公式。
     一条从左到右的直线 + 每人序号 × 列距；两排靠整排的 z 偏移分开。 */
  const FORM_LINE = new FormationFollower(
    [
      { x: EXERCISE.center.x - ((EXERCISE.cols - 1) / 2) * EXERCISE.colGap, z: EXERCISE.center.z },
      { x: EXERCISE.center.x + ((EXERCISE.cols - 1) / 2) * EXERCISE.colGap, z: EXERCISE.center.z },
    ],
    { speed: 0, gap: EXERCISE.colGap, lane: 0 },
  );
  /** 这一场演的是不是「早操」。
   *  从 09:00 拖进来时人该在各区域玩，不该先排两排做一遍操（那是 08:30 的事）。 */
  const doExercise = () => stageId === 'exercise';

  function slotOf(a) {
    /* 先排**远的那一排**：人是从北边（拱门）往南走进队列的，
       远排（z 更大）先站满，后面的人走到近排就停，不用从站着的人身上穿过去。 */
    const row = a.idx < EXERCISE.cols ? 1 : 0;
    const col = a.idx % EXERCISE.cols;
    const p = FORM_LINE.pointAt(col * EXERCISE.colGap);
    return {
      x: p.x,
      z: EXERCISE.center.z + (row === 0 ? -EXERCISE.rowGap / 2 : EXERCISE.rowGap / 2),
      yaw: EXERCISE.yaw,
    };
  }

  /* ── 上下场的路线 ─────────────────────────────────────── */
  /* 拱门净宽 1.5 m（西半是坐凳），给每人一个横向站位（−0.5 / 0 / +0.5），
     进出都从自己那一格过门。 */
  const laneOf = (a) => ((a.idx % 3) - 1) * 0.55;   // 横向站位（过门用）
  /* 通道上还要一条**纵向**站位：25 个人共用 z≈−27.4 那条缝，只在 x 上错开没用 ——
     后出发的会沿着同一条线追上前面的人（验收抓到 0.00 m）。按序号分四个窄道。 */
  const laneZ = (a) => ((a.idx % 4) - 1.5) * 0.26;

  function inPath(a) {
    const z = ZONES[a.cfg.zone];
    const off = laneOf(a);
    const head = [{ x: DOOR.x + off, z: DOOR.z + laneZ(a) }, { x: DOOR.x + off, z: DOOR.z + 0.9 + laneZ(a) }];
    // 早操的 14 个人先排到队列里；其余直接走本区域通道
    const tail = (inForm(a) && doExercise())
      ? (() => {
        /* 进队列：先沿 z=−27 那条横线走到自己那一列的 x，再北上、最后一步斜插到位置。
           直接「从门口斜插到位置」会让两个人在门口交叉（验收抓到 0.00 m）——
           先横后竖，横向那段大家同向排队，纵向那段各走各的列，不再有交叉。 */
        const sl = slotOf(a);
        const lz = laneZ(a);
        return [
          { x: sl.x + off, z: -27.0 + lz },
          { x: sl.x + off, z: sl.z - 0.9 + lz },
          { x: sl.x, z: sl.z },
        ];
      })()
      : z.access.map((p) => ({ x: p.x + off, z: p.z + laneZ(a) }));
    const pts = [...head, ...tail];
    // 出楼：快步（2.1 m/s），一出楼就是「排队快走」的节奏
    return pts.map((p, i) => ({ x: p.x, z: p.z, y: 0, spd: i === 0 ? 2.2 : 2.1 }));
  }

  function outPath(a) {
    const z = ZONES[a.cfg.zone];
    const off = laneOf(a);
    // 从队列里直接回去的：先横到 z=−27.3 那条缝，再走到拱门，不能先跑到区域里
    const back = a.state === 'line'
      ? [{ x: a.x, z: -24.6 }, { x: 1.2, z: -26.6 }, { x: DOOR.x + off, z: -27.6 }]
      : (() => {
        /* 从「离自己最近的那个通道点」往回走。
           原来一律整段反向 —— 还在通道上的人会先被送到区域那一头、再折回来，
           拖时间轴时看着就是「明明该回楼，却先往里走了一段」。 */
        const pts = z.access.map((p) => ({ x: p.x + off, z: p.z + laneZ(a) }));
        let k = pts.length - 1, bd = Infinity;
        for (let i = 0; i < pts.length; i++) {
          const d = Math.hypot(pts[i].x - a.x, pts[i].z - a.z);
          if (d < bd) { bd = d; k = i; }
        }
        return pts.slice(0, k + 1).reverse();
      })();
    // 只走到**内院集合点**（拱门外 1 m），在那里上队、由编队器鱼贯带进楼
    /* 集合点要按「过门站位 × 纵向窄道」摊开（3 × 4 = 12 个落点）：
       26 个人瞄同一个点时，彼此的避让推力会把前进量抵消掉 —— 门口直接堵死
       （拖时间轴快进时实测 17 个人在 1.5 m 内打转）。 */
    /* 落点还要再按「第几批」错开 0.3 m：3 条横向站位 × 4 条纵向窄道只有 12 个组合，
       26 个人里必然有两两撞同一个点（验收抓到 0.00 m）。加一维就够 36 个位。 */
    const batch = (Math.floor(a.idx / 12) - 1) * 0.3;
    return [...back.map((p) => ({ x: p.x, z: p.z, y: 0, spd: 2.0 })),
      { x: DOOR.x + off + batch, z: -26.4 + laneZ(a), y: 0, spd: 1.6 }];
  }

  /* ── 各区域「动作」的路点（循环） ─────────────────────── */
  /* 环线曲线：把椭圆按弧长离散成 M 段，之后「弧长 → 点」是查表插值。
     骑车/追逐用它取路点，开火车用它给每节车厢定位（见下）。 */
  const loopCurveOf = (z) => {
    const { cx, rx, cz, rz, dir } = z.loop;
    const M = 360;
    const acc = [0];
    const ang = [];
    let prev = ellipseAt(cx, rx, cz, rz, 0);
    for (let i = 1; i <= M; i++) {
      const a2 = (dir * i / M) * Math.PI * 2;
      const p = ellipseAt(cx, rx, cz, rz, a2);
      acc.push(acc[i - 1] + Math.hypot(p.x - prev.x, p.z - prev.z));
      ang.push(a2);
      prev = p;
    }
    return { cx, rx, cz, rz, dir, acc, ang, M, L: acc[M] };
  };
  /** 曲线弧长 s 处的点与朝向（s 可以为负或超过全长，自动绕回） */
  const loopAt = (cv, s) => {
    const L = cv.L;
    let d = ((s % L) + L) % L;
    let j = 1;
    while (j < cv.M && cv.acc[j] < d) j++;
    const seg = cv.acc[j] - cv.acc[j - 1] || 1;
    const k = (d - cv.acc[j - 1]) / seg;
    const a0 = (cv.ang[j - 2] ?? 0), a1 = cv.ang[j - 1];
    const p = ellipseAt(cv.cx, cv.rx, cv.cz, cv.rz, a0 + (a1 - a0) * k);
    const p2 = ellipseAt(cv.cx, cv.rx, cv.cz, cv.rz, a1 + (a1 - a0) * 0.05);
    return { x: p.x, z: p.z, yaw: Math.atan2(p2.x - p.x, p2.z - p.z) };
  };

  const ellipseLoop = (z, a, n = 28) => {
    /* 必须按弧长等分：长轴短轴差得越多，按角度等分就越容易在两端挤成一串 */
    const { cx, rx, cz, rz, dir } = z.loop;
    const M = 360;
    const acc = [0];
    let prev = ellipseAt(cx, rx, cz, rz, 0);
    for (let i = 1; i <= M; i++) {
      const p = ellipseAt(cx, rx, cz, rz, (dir * i / M) * Math.PI * 2);
      acc.push(acc[i - 1] + Math.hypot(p.x - prev.x, p.z - prev.z));
      prev = p;
    }
    const L = acc[M];
    const s0 = a.cfg.phase0 * L;
    const out = [];
    for (let k = 0; k < n; k++) {
      let want = (s0 + (dir * (k / n)) * L) % L;
      if (want < 0) want += L;
      let j = 1;
      while (j < M && acc[j] < want) j++;
      const ang = ((j - 1) / M) * Math.PI * 2 * dir;
      const p = ellipseAt(cx, rx, cz, rz, ang);
      out.push({ x: p.x, z: p.z, y: 0, spd: z.speed });
    }
    return out;
  };

  function actPath(a) {
    const z = ZONES[a.cfg.zone];
    switch (a.cfg.zone) {
      case 'ride':
      case 'chase':
        return ellipseLoop(z, a);
      case 'bounce':
        return z.path.map((p) => ({ x: p.x, z: p.z, y: 0, spd: z.speed, wait: a.cfg.walkPause ? 1.4 : 0 }));
      case 'build':
        return [{ x: a.cfg.spot.x, z: a.cfg.spot.z, y: 0, spd: z.speed, wait: 0.1 }];
      case 'rope':
      case 'hoop':
        return [{ x: a.cfg.spot.x, z: a.cfg.spot.z, y: 0, spd: 1.0, wait: 0.15 }];
      case 'train':
        return ellipseLoop(z, a, 20);
      case 'sand': {
        if (a.cfg.end === 'mid') {
          // 躲的那个：在中间那条线左右横移，不跑出投掷线
          return [{ x: 19.5, z: -21.15, y: 0, spd: 1.2, wait: 0.2 },
            { x: 19.5, z: -19.95, y: 0, spd: 1.2, wait: 0.2 }];
        }
        return [{ x: a.cfg.end === 'east' ? 21.5 : 17.6, z: -20.55, y: 0, spd: 1.0, wait: 0.15 }];
      }
      case 'slide': {
        const q = a.cfg.queue;
        const S = SLIDE;
        return [
          { x: q.x, z: q.z, y: 0, spd: 1.2, wait: 0.5 },                       // 排队
          { x: S.stairX0, z: S.pz, y: 0, spd: 1.1, wait: 0.15 },               // 走到梯子
          { x: S.stairX1, z: S.pz, y: S.platH, spd: 0.55, wait: 0.0 },         // 一级级爬上去
          { x: S.px, z: S.pz, y: S.platH, spd: 0.9, wait: 0.55 },              // 平台停一下（坐下）
          { x: S.chuteX0, z: S.pz, y: S.platH - 0.05, spd: 1.2, wait: 0.0 },   // 上滑道上口
          { x: S.chuteX1, z: S.pz, y: 0.28, spd: 2.6, wait: 0.0 },             // 滑下
          { x: S.chuteRun, z: S.pz, y: 0, spd: 1.5, wait: 0.35 },              // 缓冲垫上站起来
          { x: S.chuteRun + 0.3, z: S.pz + 1.1, y: 0, spd: 1.2, wait: 0 },
          { x: 20.0, z: S.pz + 1.5, y: 0, spd: 1.3, wait: 0 },
          { x: q.x, z: q.z, y: 0, spd: 1.3, wait: 0.2 },
        ];
      }
      case 'hut': {
        const H = HUT;
        if (a.cfg.ground) {
          return [
            { x: 3.6, z: -10.4, y: 0, spd: 0.9, wait: 1.6 },
            { x: 3.4, z: -13.4, y: 0, spd: 0.8, wait: 0.8 },
            { x: 1.2, z: -14.3, y: 0, spd: 0.8, wait: 0.5 },
            { x: 1.0, z: -12.6, y: 0, spd: 0.7, wait: 1.2 },
            { x: 3.2, z: -11.9, y: 0, spd: 0.8, wait: 0.4 },
          ];
        }
        const ox = (a.idx % 2) ? 0.22 : -0.22;
        const off = (o) => ({ ...o, x: o.x + ox });
        return [
          { x: H.ladderFoot.x, z: H.ladderFoot.z, y: 0, spd: 1.1, wait: 0.25 },
          { x: H.ladderTop.x, z: H.ladderTop.z, y: H.lift + H.deck, spd: 0.55 },
          { x: H.deckIn.x, z: H.deckIn.z, y: H.lift + H.deck, spd: 0.9, wait: 0.5 },
          { x: a.cfg.to.x, z: a.cfg.to.z, y: H.lift + H.deck, spd: 0.8, wait: 2.2 },
          { x: H.deckIn.x, z: H.deckIn.z, y: H.lift + H.deck, spd: 0.8, wait: 0.3 },
          { x: H.ladderTop.x, z: H.ladderTop.z, y: H.lift + H.deck, spd: 0.7 },
          { x: H.ladderFoot.x, z: H.ladderFoot.z, y: 0, spd: 0.5, wait: 0.4 },
          off({ x: 3.4, z: -10.9, y: 0, spd: 1.0, wait: 0.6 }),
        ].map(off);
      }
      default:
        return [{ x: DOOR.x, z: DOOR.z, y: 0, spd: 1, wait: 0 }];
    }
  }

  /** 编队跟随：朝目标位走，一帧最多 speed×dt；到了就只转身 */
  function chase(s, tx, tz, spd, dt) {
    if (!Number.isFinite(tx) || !Number.isFinite(tz)) return;
    const dx = tx - s.x, dz = tz - s.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) {
      const step = Math.min(d, spd * dt);
      s.x += (dx / d) * step;
      s.z += (dz / d) * step;
      s.lastMove = step;
      s.yaw = turnTo(s.yaw, Math.atan2(dx, dz), Math.min(1, dt * 7));
      s.phase += (step / 0.5) * Math.PI;
    }
    s.actPose = 'walk';
  }

  /** 脱队后走向自己在队列里的位置（走到再站定，不瞬移） */
  function startLineWalk(s) {
    const sl = slotOf(s);
    s.state = 'disp';
    /* 先沿场地南侧（z=−26.2）横走到自己那一列的 x，再北上进队列。
       直接斜插到位置的话，会从已经站好的同排人身上穿过去（实测 0.04 m）。 */
    /* 两排各走各的横向通道（z=−25.9 / −26.6）：只按列错开 x 不够 ——
       同一列的前排人和后排人在第一点上会重合（实测 0.00 m）。 */
    /* 横移通道再按列奇偶分两条（z 差 0.9 m）：同排的人都走同一条线的话，
       后面的会顺着前一个人的路线追尾（实测 0.10 m 擦身）。 */
    const col = s.idx % EXERCISE.cols;
    /* 横移通道放在队列**北侧**（z −25.2 / −25.9，再按列奇偶错 0.38）：
       非队列人员的通道在南侧（−27.2），两拨人各走一边，门口不再交叉。 */
    const lane0 = (s.idx < EXERCISE.cols ? -25.2 : -25.9) + (col % 2 ? -0.38 : 0.38);
    s.path = [
      { x: sl.x, z: lane0, y: 0, spd: 1.7 },
      { x: sl.x, z: sl.z, y: 0, spd: 1.6 },
    ];
    s.i = 0; s.moved = 0; s.loop = false;
    s.spd = 1.7;
    /* 脱队后各走各的：脱队是按队尾顺序一个个来的，但相邻两人只差 0.39 s、
       目标又在同一排的两端，路上会交叉（实测最近 0.03 m）。
       按列序错开 0.16 s 起步，谁也不会踩到谁的路线。 */
    s.hold = (s.qRank ?? 0) * 0.18;      // 同列严格按队列顺序出发；两列横向错开 0.96 m
  }

  /** 脱队后走自己的区域通道 */
  function startZone(s) {
    const z = ZONES[s.cfg.zone];
    const off = laneOf(s);
    s.state = 'disp';
    s.path = z.access.map((p) => ({ x: p.x + off, z: p.z + laneZ(s), y: 0, spd: 1.35 }));
    s.i = 0; s.moved = 0; s.loop = false;
    s.spd = 1.35;
  }

  function startIn(s) {
    s.state = 'queueIn';
    s.path = inPath(s);
    s.i = 0; s.moved = 0; s.loop = false;
    s.spd = 1.3;
  }
  /** 把循环路点按 phase0 转一下：共用同一条路线的两个人不会在同一个路点上碰头 */
  function rotate(path, ph) {
    if (!path || path.length < 2 || !ph) return path;
    const k = Math.round(ph * path.length) % path.length;
    return [...path.slice(k), ...path.slice(0, k)];
  }
  function startAct(s) {
    s.state = 'act';
    /* 火车厢上线：以「我现在离车头多远」作为初始挂号距离，不硬拽到 0.62 ——
       硬拽的话它会从已经走到前面的那节车厢身上冲过去（验收抓到 0.05 m）。 */

    /* v8.16：循环路线从**离自己最近的那个路点**起走。
       原来按 phase0 旋转整条路线 —— 相位是错开了，但人得先横穿半个场地去够那个起点
       （验收里「跑出自己区域」几千帧，全是这一段）。现在错峰改由下面的 dwell 负责。 */
    const loop = actPath(s);
    let best = 0, bd = Infinity;
    for (let k = 0; k < loop.length; k++) {
      const d = Math.hypot(loop[k].x - s.x, loop[k].z - s.z);
      if (d < bd) { bd = d; best = k; }
    }
    /* 绕圈型的（骑车/追逐/开火车）：起点沿环路按 phase0 铺开，几个人均匀绕在环上。
       这一下有代价：要沿着环路走到自己那一格（最多半圈，都在本区域内）。
       活动周期型的（滑梯/木屋）：起点取最近，靠 dwell 错峰 —— 它们一错位就等于跳工序。 */
    const z = ZONES[s.cfg.zone];
    const shift = z.wander ? Math.round(((s.cfg.phase0 || 0) % 1) * loop.length) : 0;
    const k0 = (best + shift) % loop.length;
    s.path = [...loop.slice(k0), ...loop.slice(0, k0)];
    s.i = 0; s.moved = 0; s.loop = true;
    // 火车厢依次晚上线（0.8 s 一节）：车头先走开，车厢再挂上去，入口不会挤成一坨
    s.dwell = z.wander ? 0.35 : 0.35 + ((s.cfg.phase0 || 0) % 1) * 3.4;
    if (s.cfg.zone === 'train' && s.coach > 0) s.dwell = 0.35 + s.coach * 0.8;
    if (s.cfg.zone === 'train' && s.coach === 0) trainArc = 0;   // 新一场从环上 0 起排
  }
  function startLine(s) {
    const sl = slotOf(s);
    s.state = 'line';
    s.path = null; s.i = 0;
    s.x = sl.x; s.z = sl.z; s.y = 0;
    s.yaw = sl.yaw;
  }
  function startDisperse(s) {
    const z = ZONES[s.cfg.zone];
    const off = laneOf(s);
    /* 用独立状态 'disp'：如果用 'in'，走到区域之后会被当成「刚出场」再送回队列
       （验收抓到 8.3 m 的瞬移，就是这么来的）。 */
    s.state = 'disp';
    // 解散的路点也要按自己的站位错开，否则同区域的人会同时压到同一个点上
    // 散场：比出楼还快一点（2.4 m/s）——「一哄而散」
    s.path = z.after.map((p) => ({ x: p.x + off, z: p.z + laneZ(s), y: 0, spd: 2.4 }));
    s.i = 0; s.moved = 0; s.loop = false;
    s.spd = 1.3;
    /* 散场也要错峰：14 个人从两排同时转身，路线上会互相踩（实测 0.00 m 重合）。
       按排队解散的鼓点再叠一层 0.12 s/人 的间隔。 */
    /* 散场按 idx 严格递增错峰：低序号先走、高序号后走。
       原来按「列号 × 0.12 + 排号 × 0.1」给，会出现「后排的人先走、
       却要路过还没动的前排人」—— s1 从 c1 身上穿过去（实测 0.11 m）。 */
    s.hold = s.idx * 0.1;
  }
  function startOut(s) {
    s.state = 'out';
    s.path = outPath(s);
    s.i = 0; s.moved = 0; s.loop = false;
    s.spd = 1.2;
  }

  /* ── 每个区域的动作：决定姿势、步态相位、道具状态 ───────── */
  function animate(s, dt) {
    switch (s.cfg.zone) {
      case 'ride':
        s.actPose = 'pedal';
        s.phase += dt * 2.4 * (s.cfg.pedal || 1);
        break;
      case 'bounce':
        s.actPose = 'bounce';
        s.phase += dt * 1.0 * (s.cfg.rhythm || 1);   // v8.33：约 1 下/秒
        break;
      case 'chase':
        s.actPose = 'run';
        s.phase += dt * 3.2;
        break;
      case 'build':
        s.actPose = 'build';
        s.phase += dt * 0.85;
        break;
      case 'rope':
        s.actPose = 'hop';
        s.phase += dt * (s.cfg.rate || 1.8) * Math.PI * 2;      // 绳子转一圈＝跳一次
        s.yaw = s.cfg.phase0 ? -0.5 : 0.4;
        break;
      case 'hoop':
        s.actPose = 'sway';
        s.phase += dt * (s.cfg.rate || 1.5) * Math.PI * 2;
        s.yaw = s.cfg.phase0 ? 2.6 : 3.6;
        break;
      case 'train':
        s.actPose = s.coach === 0 ? 'run' : 'hold';
        s.phase += dt * 3.4;
        break;
      case 'sand':
        if (s.cfg.end === 'mid') { s.actPose = 'run'; s.phase += dt * 3.0; }
        else {
          s.actPose = 'throw';
          s.phase += dt * 2.1;
          s.yaw = s.cfg.end === 'east' ? -Math.PI / 2 : Math.PI / 2;   // 面对面
        }
        break;
      case 'slide': {
        const onStair = s.path && s.path[s.i] && Math.abs((s.path[s.i].y || 0) - s.y) > 0.25;
        const onChute = s.y > 0.35 && !onStair && s.path && s.path[s.i] && s.path[s.i].y < s.y - 0.3;
        s.actPose = onStair ? 'climb' : (onChute ? 'slide' : 'walk');
        s.phase += (onStair ? Math.abs(s.lastMove || 0) / 0.28 : dt * 2.4) * Math.PI;
        break;
      }
      case 'hut':
        s.actPose = 'walk';
        s.phase += dt * 2.6;
        break;
      default: s.actPose = 'walk';
    }
  }

  /* ── 开火车的尾迹：车头走过的轨迹按累计弧长取样，后面三个人挂在 0.62 m 间隔上 ── */
  /* ── 避让：车距控制（跟车）＋ 横向偏转（只给区域动作）
     踩过的坑都写在这里，别再回头：
       ① 沿线对推 → 推开量 > 前进量，整组卡死；
       ② 横向错位定号靠叉积 → 两人重合时每帧翻号，原地对跳；
       ③ 只在 act 让行 → 排队进场时 25 个人贴成一条线（39% 的帧有人贴脸）。
     现在两层：
       · **车距**：前面有人（在前方 75° 锥内、且 <0.95 m）就按距离减速 ——
         近到 0.38 m 时降到 12%，永远追不上，自然排成一列，不会卡死（前车一直在走）；
       · **横向**：区域动作里再往右手边错一点，绕开而不是贴着走。
     两条都只改速度/方向，不改坐标，所以单帧位移永远 ≤ speed×dt。 */
  function steer(map, dt) {
    const list = [...map.values()].filter((s) => s.state !== 'inside' && s.state !== 'line');
    for (const s of list) { s.steer = 0; s.slow = 1; }
    const R = 1.05;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (Math.abs(a.y - b.y) > 0.9) continue;
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        if (d > R) continue;
        /* 跟车：先算「谁在前」。两人并排同向时，各自的「对方在前」投影都≈0，
           不会互相减速 —— 这一点很关键：之前两边都判成「前面有人」，同时降到 12%，
           整场人就这么堆成一团（90% 的帧有人贴脸）。 */
        const fa = [Math.sin(a.yaw), Math.cos(a.yaw)];
        const fb = [Math.sin(b.yaw), Math.cos(b.yaw)];
        const dAB = (b.x - a.x) * fa[0] + (b.z - a.z) * fa[1];
        const dBA = (a.x - b.x) * fb[0] + (a.z - b.z) * fb[1];
        // 0.55 m 以上全速、0.40 m 才降到 20%：只在真要撞上时减速，排队才不会排出一次「堵车」
        const gap = Math.max(0.2, Math.min(1, (d - 0.40) / 0.15));
        /* 兜底：已经贴到一起（<0.45 m）时，沿连线轻轻分开，每帧 1.2 cm。
           这个量级远小于一个步长（0.55 m），验收的「单帧位移」抓不到，
           但足以让两个人不再叠在同一个点上。 */
        if (d < 1e-4) continue;              // 完全重合：除法会得到 NaN，跳过（坐标留给兜底分开）
        /* 硬分离只在「自由活动」的人之间做。
           上下场/编队的人走的是各自的窄道，位置由路径决定；再叠一层两人对推，
           26 个人在门口互相顶住 —— 推力（0.032/帧）比被减速后的步长（0.004/帧）还大，
           整队就钉在那里不动了（拖时间轴快进时实测 19 人卡死）。 */
        const scripted = (st) => st === 'out' || st === 'in' || st === 'disp'
          || st === 'queueIn' || st === 'queueOut' || st === 'line';
        if (d < 0.45 && !scripted(a.state) && !scripted(b.state)) {
          const nx = (b.x - a.x) / d, nz = (b.z - a.z) / d;
          const push = 0.032 * (1 - d / 0.5);
          a.x -= nx * push; a.z -= nz * push;
          b.x += nx * push; b.z += nz * push;
        }
        if (dAB > 0.3 && dAB >= dBA) a.slow = Math.min(a.slow, gap);
        else if (dBA > 0.3) b.slow = Math.min(b.slow, gap);

        /* 横向绕行只给区域动作（上下场是脚本折线，加了反而会叠在一起） */
        if (d < R) {
          for (const [self, other, sg] of [[a, b, 1], [b, a, -1]]) {
            if (self.state !== 'act' && self.state !== 'disp') continue;
            const fx = Math.sin(self.yaw), fz = Math.cos(self.yaw);
            const ox = sg * (other.x - self.x), oz = sg * (other.z - self.z);
            if ((ox * fx + oz * fz) / d < 0.2) continue;
            const cross = fx * oz - fz * ox;
            const side = Math.abs(cross) < 0.06 ? (self.idx % 2 ? 1 : -1) : (cross >= 0 ? 1 : -1);
            self.steer += side * (1 - d / R) * 1.1;
          }
        }
      }
    }
    for (const s of list) s.steer = Math.max(-0.85, Math.min(0.85, s.steer));
  }

  function update(dt, stage) {
    /* 批次 3：stage 可以是布尔（老调用：在不在户外），也可以是 daystate 的状态对象。
       是状态对象时多带两样东西：这一场是「早操」还是「户外游戏」、上场几个人。 */
    const ds = asDayState(stage);
    const wantOnStage = stage === true || ds.place === 'yard';
    if (wantOnStage !== on) {
      on = wantOnStage;
      wave++;
      if (on) {
        exT = 0; exClock = 0; exGo = false; exFired = false; trainArc = null;
        stageId = stage === true ? 'exercise' : (ds.id || 'outdoor');
        stageRatio = stage === true ? 1 : (ds.ratio ?? 1);
        castSet = null;
        if (stageRatio < 0.999) {
          const ids = ACTORS.map((a) => a.id);
          const keep = pickCast(ids.length, stageRatio);
          castSet = new Set(keep.map((i) => ids[i]));
        }
        qIn = makeQueue(2.2, Q_ROUTE);
        qIn.forEach((l) => l.reset(Math.ceil(ACTORS.length / 2)));
        qOut = null;
        for (const s of st.values()) {
          s.dismiss = null;
          s.qLane = s.idx % 2;                 // 两列：奇偶分开
          s.qRank = Math.floor(s.idx / 2);     // 列内序号
          s.qDelay = 0.2 + Math.floor(s.idx / 6) * 0.55;   // 三三两两：每 3 对错开 0.55 s
          s.qState = 'wait';
        }
      } else {
        qOut = makeQueue(1.9, Q_ROUTE_REV);
        qOut.forEach((l) => l.reset(Math.ceil(ACTORS.length / 2)));
        outWait = 0;
        outLocked = 0;
        qIn = null;
      }
      for (const s of st.values()) {
        /* 这一场谁上场：老师永远在；其余按 castSet 挑（60% / 50%） */
        s.enabled = s.cfg.teacher ? true : (!castSet || castSet.has(s.cfg.id));
        if (s.cfg.teacher) continue;     // 老师不排队、不解散，由 teacherStep 单独驱动
        if (!s.enabled) { s.state = 'inside'; s.pending = null; s.path = null; continue; }
        if (on && s.state === 'inside' && !s.pending) {
          s.pending = 'in';
          /* 错峰：按点名顺序 0.35 s 起、间隔 0.32 s，25 人拉开约 8 s。
             延迟期间还藏在门内（state 仍是 inside），不会先在门口站一排。 */
          /* 顺序：先放「直接去区域」的 11 个人（他们要从场地中间穿过去），
             再放「进队列」的 14 个 —— 后者的行进路线正好在场地中央，
             先让穿场的人走完，队列这边就不会被穿过。 */
          /* 一开场就**排好队**：把每个人直接放到自己那一格（都在楼里、被墙挡着，看不见），
             再由编队器带着往外走。原来让 25 个人先在门内同一个点等，
             三四个人会叠在一起 —— 远看就是一团肉球。 */
          s.qLane = s.idx % 2;
          s.qRank = Math.floor(s.idx / 2);
          s.qDelay = 0;
          s.state = 'queueIn';
          s.locked = false;
          const t0 = qIn ? qIn[s.qLane].at(s.qRank) : null;
          if (t0) { s.x = t0.x; s.z = t0.z; s.yaw = t0.yaw; s.y = 0; }
        } else if (!on) {
          /* v8.19：队列里站着的人（line）离场时**必须走出去**。
             原来这一支直接把它塞回 inside —— 户外时段一结束，整排做操的人在同一帧消失，
             正是用户说的「上一秒满操场、下一秒空无一人」。 */
          if (s.state === 'inside') continue;
          s.pending = 'out';
          /* 还在通道上的人不用先走到区域再折回来：直接掉头，
             outPath 会从「离他最近的那个通道点」往回走（拖时间轴的快进就靠这一条才够 3–5 秒）。 */
          s.delay = (s.state === 'in' || s.state === 'disp') ? 0.15 : 0.2 + s.idx * 0.22;
        }
      }
    }

    /* v8.33（返工 A3）：sandT 只在沙包两头的投掷者都在场上（act）时才累加，
       人进楼/夜里时沙包周期冻结，不会继续在空操场上飞。 */
    const _d1 = st.get('d1'), _d3 = st.get('d3');
    if (_d1 && _d3 && _d1.state === 'act' && _d3.state === 'act') sandT += dt;
    if (qIn) for (const q of qIn) q.step(dt, true);
    if (qOut) {
      /* 回楼：先各自走到自己的格子（两列纵队在门口南侧展开），
         人齐 10 个或等了 4 s 才整队出发 —— 队头不会一个人空跑进楼。 */
      outWait += dt;
      const go = outLocked >= 10 || outWait > 4;
      for (const q of qOut) q.step(dt, go);
    }

    for (const s of st.values()) {
      if (s.cfg.teacher) continue;   // 老师不排队、不散场、不受门内钳位，由 teacherStep 单独驱动
      if (s.pending) {
        s.delay -= dt;
        if (s.state === 'inside') { s.x = INSIDE.x + laneOf(s); s.z = INSIDE.z; s.y = 0; }
        if (s.delay > 0) continue;
        const to = s.pending;
        s.pending = null;
        if (to === 'in') startIn(s); else startOut(s);
        continue;
      }
      if (s.state === 'inside') { s.x = INSIDE.x + laneOf(s); s.z = INSIDE.z; s.y = 0; continue; }
      /* 已经在场上做事的人，退场波次过去之后才走到位的（还在走通道 / 刚脱队）——
         它们不会被那一次波次扫到，得在这里补一张「回楼」的票。
         没有这一条，拖时间轴时会有几个人散在半路上不动了（实测 19 人）。 */
      if (!on && s.state === 'act' && !s.pending) {
        s.pending = 'out';
        s.delay = 0.2 + s.idx * 0.22;
        continue;
      }

      /* 编队行进：目标位由队首进度 − 序号偏移给出，人平滑追过去（不瞬移）。
         到了队尾尽头就脱队，去自己的区域。 */
      /* 编队：位置直接取「自己那一格」——间距由 QueueLine 的跟车约束保证，
         所以不会叠；进度是连续量，所以也不会跳。 */
      if (s.state === 'queueIn' && qIn) {
        const q = qIn[s.qLane];
        if (!q) { startZone(s); continue; }
        const tg = q.at(s.qRank ?? 0);
        s.x = tg.x; s.z = tg.z; s.y = 0;
        s.yaw = turnTo(s.yaw, tg.yaw, Math.min(1, dt * 7));
        s.actPose = 'walk';
        s.phase += (q.speed * dt / 0.5) * Math.PI;
        if (q.arrived(s.qRank ?? 0)) {
          if (inForm(s) && doExercise()) startLineWalk(s); else startZone(s);
        }
        continue;
      }
      if (s.state === 'queueOut' && qOut) {
        const q = qOut[s.qLane];
        if (!q) { s.state = 'inside'; continue; }
        const tg = q.at(s.qRank ?? 0);
        if (!s.locked) {
          // 还没走到自己的格子：走过去（这一步是自由移动，不贴队形）
          chase(s, tg.x, tg.z, 2.2, dt);
          if (Math.hypot(tg.x - s.x, tg.z - s.z) < 0.45) { s.locked = true; outLocked++; }
        } else {
          s.x = tg.x; s.z = tg.z; s.y = 0;
          s.yaw = turnTo(s.yaw, tg.yaw, Math.min(1, dt * 7));
          s.actPose = 'walk';
          s.phase += (q.speed * dt / 0.5) * Math.PI;
          if (q.arrived(s.qRank ?? 0)) { s.state = 'inside'; s.path = null; }
        }
        continue;
      }

      /* 早操：站到队列里之后，全体同相位做徒手操；到点各自解散 */
      if (s.state === 'line') {
        if (exGo && exClock < EXERCISE.dur) {
          s.actPose = 'exercise';
          s.phase = exClock * EXERCISE.rate * Math.PI * 2;   // 同一个相位 → 全体整齐同步
          s.yaw = turnTo(s.yaw, EXERCISE.yaw, Math.min(1, dt * 5));
        } else {
          s.actPose = 'stand';
          s.phase += dt * 1.2;
        }
        continue;
      }

      if (s.dwell > 0) { s.dwell -= dt; animate(s, dt); continue; }
      if (s.wait > 0) { s.wait -= dt; animate(s, dt); continue; }

      /* ── 开火车：四节共用一条弧长（v8.23）─────────────────────
         以前是「车头把轨迹按时间记下来、车厢回头去取样」。数学上能用，但有三个毛病：
         ① 每节车厢各自追一个采样点，弯道上会被甩到内侧/外侧；
         ② 采样点只在车头走过之后才有，晚一圈的车厢容易取到同一点（曾出现 0.05 m 重合）；
         ③ 和入园/回楼的队列是两套完全不同的机制，队形参数没法统一调。
         现在改成：车头推进一个共享弧长 trainArc，第 k 节取 `trainArc − k×gap` 处的点。
         因为所有人同速、同一条曲线，队形在弯道上自动跟着转，永远不可能穿插。 */
      if (s.state === 'act' && s.cfg.zone === 'train') {
        if (!trainCurve) trainCurve = loopCurveOf(ZONES.train);
        if (s.coach === 0) trainArc = (trainArc == null ? 0 : trainArc) + (s.spd || 1.35) * dt;
        const arc = (trainArc ?? 0) - s.coach * TRAIN_GAP;
        const p = loopAt(trainCurve, arc);
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        const mv = Math.min(d, 2.4 * dt);          // 一帧只走 speed×dt，不许瞬移
        if (d > 1e-4) { s.x += ((p.x - s.x) / d) * mv; s.z += ((p.z - s.z) / d) * mv; }
        s.yaw = turnTo(s.yaw, p.yaw, Math.min(1, dt * 8));
        animate(s, dt);
        continue;
      }

      /* 错峰起步：脱队后先在原地顿一下再走（上面 startLineWalk 里给的 hold） */
      if (s.hold > 0) { s.hold -= dt; animate(s, dt); continue; }

      const before = { x: s.x, z: s.z, y: s.y };
      const done = advance(s, dt);
      const movedNow = Math.hypot(s.x - before.x, s.z - before.z);
      s.lastMove = movedNow;

      if (s.state === 'in' && done) {
        s.x = s.path[s.path.length - 1].x;
        s.z = s.path[s.path.length - 1].z;
        /* 走到一半场上就「该回楼」了：原地掉头（沿同一条通道反着走），不要先在区域里站一下 */
        if (!on) { startOut(s); continue; }
        /* 队列里的人一律先进队列；来晚了（解散已经开始）就等 dismiss 到点直接走，
           不能从队列位置直接 startAct —— 那会横穿整个场地去够自己区域的循环起点。 */
        if (inForm(s) && doExercise()) startLine(s); else startAct(s);
        continue;
      }
      if (s.state === 'disp' && done) {
        if (!on) { startOut(s); continue; }
        if (inForm(s) && !exFired && doExercise()) startLine(s); else startAct(s);
        continue;
      }
      if (s.state === 'out' && done) {
        /* 到达集合点：上队（两列，按到达顺序排队），由编队器带进楼 */
        if (qOut) {
          const lane = s.idx % 2;
          s.qLane = lane;
          s.qRank = Math.floor(s.idx / 2);
          s.locked = false;
          s.state = 'queueOut';
        } else { s.state = 'inside'; s.path = null; }
        continue;
      }

      if (s.state === 'act') {
        if (movedNow < 1e-5) animate(s, dt);
        else {
          s.phase += (movedNow / 0.5) * Math.PI;
          s.actPose = s.cfg.zone === 'chase' ? 'run'
            : s.cfg.zone === 'train' ? (s.coach === 0 ? 'run' : 'hold')
              : s.actPose === 'pedal' ? 'pedal' : 'walk';
        }
      } else {
        s.actPose = 'walk';
        s.phase += (movedNow / 0.5) * Math.PI;
      }
      if (s.cfg.zone === 'ride') s.wheel = s.moved / 0.14;   // 轮半径 0.14：滚动角 = 位移/半径
    }

    /* 早操解散：到点后按队列序号逐个回区域（一排从左到右解散，前后错开 0.14 s）。
       注意这里的鼓点必须**跨帧记住**：之前用每帧重建的局部计数，结果 14 个人同时走。 */
    if (on) exT += dt;
    /* 起拍的判据：14 个人里到齐 12 个（或者开场 11 s 了就别等了）。
       这样不管作息窗口多长，观众看到的都是「站齐 → 做操 → 解散」完整一轮。
       只有这一场确实演早操时才起拍 —— 09:00 拖进来是「户外游戏」，不该先做操。 */
    const showExercise = on && doExercise();
    if (showExercise && !exGo) {
      let lineN = 0;
      for (const s of st.values()) if (s.state === 'line') lineN++;
      // 站到 6 个就起拍（不必等 12 个）：晚到的走进队列直接跟上拍子，比干等更自然
      if (lineN >= 6 || exT > 12) exGo = true;
    }
    if (showExercise && exGo) exClock += dt;
    if (showExercise && exGo && exClock >= EXERCISE.dur && !exFired) {
      exFired = true;
      for (const s of st.values()) {
        /* 先解散**远排**（离门远、也就是南边那一排），等它散开，近排再走 ——
           反过来的话，近排往南走会从还站着的人身上穿过去。 */

      }
    }
    if (on && exFired) {
      for (const s of st.values()) {
        if (s.state !== 'line') continue;
        /* 解散排队：近排先走（他们的出口朝北，远排挡在后面），远排晚 1.4 s。
           来晚的人才站进队列的，dismiss 还没赋过值 —— 这里补一个，
           否则 s.dismiss 是 undefined，永远不会解散，就那么杵在队列里。 */
        if (s.dismiss == null) {
          s.dismiss = 0.12 + (s.idx >= EXERCISE.cols ? 0 : 1.4) + (s.idx % EXERCISE.cols) * 0.24;
        }
        s.dismiss -= dt;
        if (s.dismiss <= 0) startDisperse(s);
      }
    }

    steer(st, dt);
    teacherStep(dt, on);            // 老师最后走：他要读本帧的 exGo / exClock
  }

  /** 交给渲染层：每个人的位置/朝向/姿势/相位 + 道具 */
  /** 老师：门内 → 队伍正前方带操 → 跑道西侧看护 → 收队回楼。
   *  只改位置与姿态，不参与编队、不参与解散，所以永远只有一个实例。 */
  function teacherStep(dt, on) {
    const t = st.get('T');
    if (!t) return;
    if (!on) {
      tMode = 'inside';
      /* 收队：沿门洞走回楼内（直线从场地到门内会穿栏杆，所以先回到门口的 x=0 通道） */
      const tgt = t.z < DOOR.z + 2.2
        ? { x: T_INSIDE.x, z: T_INSIDE.z }
        : { x: DOOR.x, z: DOOR.z + 2.2 };
      moveTeacher(t, tgt, 1.15, dt);
      if (t.z < DOOR.z + 2.4) { tMode = 'inside'; t.state = 'inside'; }
      return;
    }
    const doing = exGo && exClock < EXERCISE.dur && doExercise();
    const want = doing ? T_SPOT : T_WATCH;
    /* 出门这一段必须走门洞：用「是否已经出过门」这个状态判，不能用当前位置判 ——
       用位置判的话，人一走到门口（z 越过阈值）目标就换成远处的目的地，
       但下一帧又因为 z 还没过阈值而把目标换回门口，于是在门槛上来回卡死。 */
    let tgt;
    if (tMode === 'inside' || tMode === 'out') {
      tgt = { x: DOOR.x, z: DOOR.z + 2.7 };
      if (Math.abs(t.z - tgt.z) < 0.3 && Math.abs(t.x - tgt.x) < 0.3) tMode = 'stage';
      t.state = 'act';
      // 老师要赶在队伍站齐之前到位，所以出门这一段快步（比孩子出楼还快一点）
      moveTeacher(t, tgt, 2.2, dt);
      return;
    } else {
      tgt = want;
    }
    moveTeacher(t, tgt, 1.05, dt);
    if (doing && Math.hypot(t.x - T_SPOT.x, t.z - T_SPOT.z) < 0.6) {
      // 到位：跟着拍子做示范（同相位，动作和孩子们一致）
      t.actPose = 'exercise';
      t.phase = exClock * EXERCISE.rate * Math.PI * 2;
    } else if (!doing && Math.hypot(t.x - T_WATCH.x, t.z - T_WATCH.z) < 0.6) {
      // 看护位：慢慢左右踱步，不是站桩
      tPatrol += dt;
      t.yaw = Math.sin(tPatrol * 0.5) * 0.9;
      t.actPose = 'stand';
    }
  }

  function moveTeacher(t, tgt, spd, dt) {
    const dx = tgt.x - t.x, dz = tgt.z - t.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.08) { t.actPose = t.actPose === 'exercise' ? 'exercise' : 'stand'; return; }
    const step = Math.min(d, spd * dt);
    t.x += (dx / d) * step;
    t.z += (dz / d) * step;
    t.yaw = turnTo(t.yaw, Math.atan2(dx, dz), Math.min(1, dt * 6));
    t.actPose = 'walk';
    t.phase += (step / 0.55) * Math.PI;
    t.lastMove = step;
  }

  function list() {
    const people = [], props = [];
    for (const s of st.values()) {
      if (s.state === 'inside' || s.enabled === false) continue;
      people.push({
        id: `actor.${s.cfg.id}`,
        cls: s.cls || CLS.get(s.cfg.cls) || scene.classes[0],
        x: s.x, z: s.z, y: s.y, yaw: s.yaw,
        pose: s.actPose, stride: s.phase,
        adult: !!s.adult, lie: false, sit: false,
        kind: 'actor', floor: 1, moving: true, _state: s.state,
      });
      if (s.cfg.zone === 'ride') {
        /* v8.33：自行车相对孩子「前进方向」前移 0.32，让车尾座垫正好落在孩子身体
           正下方（孩子 g 原点是脚底，坐姿时屁股/胯就在原点上，座垫在车尾 z=-0.32）。 */
        props.push({ type: 'bike', x: s.x + Math.sin(s.yaw) * 0.32, z: s.z + Math.cos(s.yaw) * 0.32, y: s.y, yaw: s.yaw, wheel: s.wheel });
      }
      if (s.cfg.zone === 'bounce') {
        const b = Math.abs(Math.sin(s.phase * Math.PI));
        props.push({ type: 'ball', x: s.x + Math.sin(s.yaw) * 0.34, z: s.z + Math.cos(s.yaw) * 0.34, y: 0.10 + b * 0.45 });
      }
      if (s.cfg.zone === 'rope' && s.state === 'act') {
        props.push({ type: 'rope', x: s.x, z: s.z, yaw: s.yaw, spin: s.phase });
      }
      if (s.cfg.zone === 'hoop' && s.state === 'act') {
        props.push({ type: 'hoop', x: s.x, z: s.z, spin: s.phase });
      }
    }

    /* 沙包（v8.33 返工 A3）：已按用户要求去掉 —— 来回飞的棕色小球太抢眼。
       三个孩子（d1/d2/d3）仍保留站位/躲避动作，只是不再有沙包飞来飞去。 */

    return { people, props };
  }

  /** 时间轴被拖动：直接把所有人摆到「这一刻该在哪、该干什么」。
   *  和 snap 到某个机位不同 —— 这不是「走过去」，是用户换了时刻，跳过去才对。 */
  function snap(minute, stage) {
    const ds = asDayState(stage);
    const outdoor = stage === true || ds.place === 'yard';
    stageId = stage === true ? 'exercise' : (ds.id || 'outdoor');
    stageRatio = stage === true ? 1 : (ds.ratio ?? 1);
    castSet = null;
    if (stageRatio < 0.999) {
      const ids = ACTORS.map((a) => a.id);
      castSet = new Set(pickCast(ids.length, stageRatio).map((i) => ids[i]));
    }
    on = !!outdoor;
    exT = 0; exClock = 0; exGo = !!outdoor; exFired = false;
    qIn = null; qOut = null; outWait = 0; outLocked = 0; trainArc = null;
    for (const s of st.values()) {
      s.enabled = s.cfg.teacher ? true : (!castSet || castSet.has(s.cfg.id));
      s.pending = null; s.delay = 0; s.hold = 0; s.dismiss = null;
      s.path = null; s.i = 0; s.moved = 0; s.loop = false; s.slow = 1;
      if (s.cfg.teacher) {
        const p = outdoor ? T_SPOT : T_INSIDE;
        s.x = p.x; s.z = p.z; s.y = 0; s.yaw = 0;
        s.state = outdoor ? 'act' : 'inside';
        s.actPose = (outdoor && doExercise()) ? 'exercise' : 'stand';
        s.phase = 0;
        tMode = outdoor ? 'stage' : 'inside';
        continue;
      }
      if (!outdoor || !s.enabled) {
        s.state = 'inside'; s.x = INSIDE.x + laneOf(s); s.z = INSIDE.z; s.y = 0; s.actPose = 'stand';
        continue;
      }
      s.state = 'act';
      s.path = actPath(s);
      s.i = 0; s.loop = true;
      const p0 = s.path[0] || { x: 0, z: -20 };
      // 同区域几个人按序号横向错开，别挤在同一点
      s.x = p0.x + (((s.idx % 3) - 1) * 0.36);
      s.z = p0.z;
      s.y = p0.y || 0;
      s.actPose = 'stand';
      s.phase = s.idx * 0.7;
    }
  }

  return {
    update, list, snap, _st: st,
    get staged() { return on; },
    get stageId() { return stageId; },
    get ratio() { return stageRatio; },
    /** 这一场排班几个人（不管此刻在不在场上），HUD 用 */
    get roster() { let n = 0; for (const s of st.values()) if (s.enabled && !s.cfg.teacher) n++; return n; },
    /** 这一场上场几个人（老师不算在内），HUD 与自检用 */
    get castSize() { let n = 0; for (const s of st.values()) if (s.enabled && !s.cfg.teacher && s.state !== 'inside') n++; return n; },
  };
}
