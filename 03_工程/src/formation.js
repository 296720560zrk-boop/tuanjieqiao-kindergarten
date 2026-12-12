/**
 * formation.js —— 通用编队器（v8.20）
 *
 * 一个队列 = 一条共享折线 + 一个总进度 s + 每人一个「落后多少米」的偏移。
 * 这样队形永远连贯：前面的人走到哪，后面的人就在他走过的路上 0.62 m 处，
 * 不会各走各的折线、也不会为了追目标点互相穿插。
 *
 * 之前开火车是用「尾迹采样」实现的（车头走过的点带时间戳，车厢按 0.42 s 取样）。
 * 那套能工作，但只能跟着一个移动的车头；入园、做操、回楼需要的是
 * 「一条固定路线 + 一群带序号的人」，所以这里把两者合成一套：
 *
 *   const q = new FormationFollower(points, { speed: 2.1, gap: 0.62 });
 *   q.advance(dt);                       // 全队前进
 *   q.at(0)  // 队首
 *   q.at(3)  // 第 4 个人（落后 1.86 m）
 *
 * 只做「算位置」，不碰渲染、不碰人物状态；谁上队、谁下队由 actors.js 决定。
 */

const EPS = 1e-6;

export class FormationFollower {
  /**
   * @param {Array<{x:number,z:number}>} points 路线折线（起点→终点）
   * @param {{speed?:number, gap?:number, lane?:number}} opts
   *        speed 全队速度 m/s；gap 前后间距 m；lane 整列横向偏移（两列纵队用）
   */
  constructor(points, opts = {}) {
    this.pts = points.map((p) => ({ x: p.x, z: p.z }));
    this.speed = opts.speed ?? 1.6;
    this.gap = opts.gap ?? 0.62;
    this.lane = opts.lane ?? 0;
    /* 每段的长度与累计弧长：采样用弧长，不用索引，转弯处才不会忽快忽慢 */
    this.seg = [];
    this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) {
      const d = Math.hypot(this.pts[i].x - this.pts[i - 1].x, this.pts[i].z - this.pts[i - 1].z);
      this.seg.push(d);
      this.cum.push(this.cum[i - 1] + d);
    }
    this.length = this.cum[this.cum.length - 1] || EPS;
    this.s = 0;               // 队首走过的弧长
    /* 队尾长度：队首要「走出去」比路线多走（人数 × 间距）这么多，
       最后一个人才会真的到终点。不设这个上限，队尾永远卡在楼里出不来。 */
    this.tail = (opts.tail ?? 16) * this.gap;
    this.done = false;
  }

  /** 全队前进 dt 秒；到终点就停住（done=true） */
  advance(dt) {
    this.s = Math.min(this.length + this.tail, this.s + this.speed * dt);
    if (this.s >= this.length + this.tail - EPS) this.done = true;
    return this.s;
  }

  /** 直接把队首放到某个进度（上下场开始时对齐用） */
  seek(s) { this.s = Math.max(0, Math.min(this.length + this.tail, s)); this.done = this.s >= this.length + this.tail - EPS; }

  /** 弧长 → 点＋朝向（朝向 = 该段方向） */
  pointAt(dist) {
    // NaN 兜底：算错一次就会把整队人的坐标写成 NaN（渲染层直接崩），宁可钳到 0
    let d = Number.isFinite(dist) ? dist : 0;
    /* 超出两端时**沿首/末段外推**，不是钳死。
       钳死的话「队列比路线长」时后半截人全被压到同一个点 ——
       远看就是一团肉球（用户说的「残影一长串」就是这么来的）。
       外推之后，整列在出发前就已经在楼里排好了，只是被墙挡着看不见。 */
    if (d < 0) {
      const a = this.pts[0], b = this.pts[1] || a;
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const k = d / L;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
    }
    if (d > this.length) {
      const n = this.pts.length;
      const a = this.pts[n - 2], b = this.pts[n - 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const k = (d - this.length) / L;
      return { x: b.x + (b.x - a.x) * k, z: b.z + (b.z - a.z) * k, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
    }
    d = Math.max(0, Math.min(this.length, d));
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < d) i++;
    const a = this.pts[i - 1], b = this.pts[i];
    const segLen = Math.max(EPS, this.cum[i] - this.cum[i - 1]);
    const k = Math.min(1, Math.max(0, (d - this.cum[i - 1]) / segLen));
    const x = a.x + (b.x - a.x) * k;
    const z = a.z + (b.z - a.z) * k;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    return { x, z, yaw };
  }

  /** 第 rank 个人（0 = 队首）在「落后 rank×gap」处的位置，带整列横向偏移 */
  at(rank) {
    const p = this.pointAt(this.s - rank * this.gap);
    if (!this.lane) return p;
    // 横向 = 朝向的右手方向；两列纵队就靠它错开 0.6 m
    const px = Math.cos(p.yaw), pz = -Math.sin(p.yaw);
    return { x: p.x + px * this.lane, z: p.z + pz * this.lane, yaw: p.yaw };
  }

  /** 某个人是否已经走到终点（用来判断「该进门了」） */
  arrived(rank) {
    return this.s - rank * this.gap >= this.length - EPS;
  }

  /** 某个人此刻在路线上的进度（0..1），给「过了集合点就散开」这类判断用 */
  progressOf(rank) {
    return Math.max(0, Math.min(1, (this.s - rank * this.gap) / this.length));
  }
}

/**
 * 一条折线的等距偏移版（两列纵队：左列 = 原线左移 w/2，右列 = 右移 w/2）。
 * 只做简单的法向平移，折线拐角处会略微缩短 —— 队列够用，不值得上真正的 offset 曲线。
 */
export function offsetPath(points, w) {
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z;
    const L = Math.hypot(dx, dz) || 1;
    return { x: p.x + (dz / L) * w, z: p.z - (dx / L) * w };
  });
}


/**
 * QueueLine —— 带「最小间距约束」的队列（v8.21）
 *
 * 上一版是「每人直接取 路径.at(队首进度 − 序号×间距)」，位置是**算出来的**，
 * 但每个人的实际移动没被约束：谁落后得远就追得快，追上了也无所谓 ——
 * 于是门口一挤就叠在一起（实测 0.00 m）。
 *
 * 现在反过来：每人有一个沿线的**标量进度 p**，逐帧按「跟车」推进：
 *     p[0] += speed·dt                                  （队首自由走）
 *     p[i] = min(p[i-1] − gap, p[i] + speed·dt)         （后车最多追到前车留一个身位）
 * 位置永远是 p 在路线上的采样点（+ 整列横向偏移）。
 * 好处：间距是**硬约束**（沿路线恒等于 gap），不会因为速度差叠在一起；
 * p 连续变化 ⇒ 位置连续变化，不会有跳变；全程只有加减法，不会产生 NaN。
 */
export class QueueLine {
  /**
   * @param {Array<{x:number,z:number}>} points 路线折线
   * @param {{speed?:number, gap?:number, lane?:number}} opts
   */
  constructor(points, opts = {}) {
    this.path = new FormationFollower(points, { speed: opts.speed ?? 1.8, gap: opts.gap ?? 0.62, lane: opts.lane ?? 0 });
    this.gap = opts.gap ?? 0.62;
    this.speed = opts.speed ?? 1.8;
    this.lane = opts.lane ?? 0;
    this.p = [];          // 每人的沿线进度，按 rank 排列（0 = 队首）
    this.running = false;
  }

  get length() { return this.path.length; }

  /** 排好队：第 i 个人初始在队首身后 i×gap 处（可以为负 → 在路线起点之外、沿首段外推） */
  reset(count, headAt = 0) {
    this.p = Array.from({ length: count }, (_, i) => headAt - i * this.gap);
    this.running = false;
  }

  /** 单独把某个人的进度设为指定值（回楼时「走到自己的格子」用） */
  setP(i, v) { this.p[i] = v; }

  /** 队首现在在哪（米） */
  get headP() { return this.p[0] ?? 0; }

  /** 是否整队都走进终点了 */
  allIn() { return this.p.length > 0 && this.p[this.p.length - 1] >= this.length - 1e-6; }

  /** 逐帧推进：队首自由走，后面按「不能比前车近于 gap」跟随 */
  step(dt, start = true) {
    if (!this.p.length) return;
    if (start) this.p[0] = Math.min(this.length + this.gap * this.p.length, this.p[0] + this.speed * dt);
    for (let i = 1; i < this.p.length; i++) {
      const maxByFront = this.p[i - 1] - this.gap;
      this.p[i] = Math.min(maxByFront, this.p[i] + this.speed * dt);
    }
  }

  /** 第 i 个人此刻的世界坐标（沿线采样 + 整列横向偏移）
   *  注意：偏移必须在这里加 —— FormationFollower 的 at() 才会加 lane，
   *  直接用 pointAt 会让两列叠在同一条线上（实测 0.00 m 重合）。 */
  at(i) {
    const q = this.path.pointAt(this.p[i] ?? 0);
    if (!this.lane) return q;
    const px = Math.cos(q.yaw), pz = -Math.sin(q.yaw);
    return { x: q.x + px * this.lane, z: q.z + pz * this.lane, yaw: q.yaw };
  }

  /** 第 i 个人是否已经走到路线终点（该进门 / 该脱队了） */
  arrived(i) { return (this.p[i] ?? 0) >= this.length - 1e-6; }

  /** 第 i 个人的进度（0..1），判断「出楼了没有」用 */
  progress(i) { return Math.max(0, Math.min(1, (this.p[i] ?? 0) / Math.max(1e-6, this.length))); }
}
