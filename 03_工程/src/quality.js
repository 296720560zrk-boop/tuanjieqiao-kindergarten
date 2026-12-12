/**
 * quality.js —— 画质挡位（v8.6）
 *
 * 一台希沃大屏（Windows + 核显）、一台 iPad、一台办公电脑，三者的像素填充率
 * 差一个数量级。原来只有「像素预算 4.2e6 + DPR 上限 2」一条线，跑不动就只能
 * 看着它掉帧，没有退路。这里把退路做成三挡，一次定死：
 *
 *             high      mid       low
 *   DPR 上限   2.0       1.5       1.0
 *   像素预算   4.2e6     2.6e6     1.4e6
 *   阴影贴图   2048      2048      1024
 *   MSAA       4×        2×        关
 *   Bloom      全分辨率   1/2       关
 *   DOF        开        开(1/2)   关
 *   LOD 距离   25 m      18 m      12 m
 *   三角上限   1500k     900k      500k
 *   DrawCall   300       200       120
 *
 * 这张表的**真源在契约**：01_契约/scene.json → style.render.quality.tiers。
 * 下面这份 TIERS 只是缺省值（契约缺失时的兜底），运行时以契约传入的为准。
 *
 * 用法：?q=high|mid|low 显式指定；不传 = auto。
 *
 * auto 的规则：**只降不升**。开局给 high，连续 2 s 的 90 帧均值低于 24 fps 就降一挡，
 * 降到底为止。不升是有意的 —— 「先糊一下再变清楚」比一直略糊更让人难受，
 * 而且升回去之后往往又掉下来，来回抖。
 *
 * v8.31 起，「开局给 high」改成**按设备能力选起始挡**（见 probeDevice / scoreOf）：
 * 只有**真实移动设备**才参与探测 —— 桌面显示器、笔记本照旧 high（不强降）；
 * 移动端能力评分到线就起始 mid，否则 high。判据是内存、核心数、像素比、画布面积、
 * GPU 渲染器字符串五项，任何一项都写进 why，出问题能一眼看出来为什么选了这挡。
 *
 * 出图/自检必须显式传 q=high：SwiftShader 软渲染本来就慢，auto 会在出图途中降挡，
 * 同一份源码两次出图就不是同一个画面了（E37 靠哈希比对，会立刻红）。
 * 另外 navigator.webdriver 为真时 auto 直接解析成 high、且**不探测设备**，双保险。
 */

export const TIERS = {
  high: {
    id: 'high', label: '高',
    dprCap: 2.0, pixelBudget: 4.2e6,
    shadow: 2048, msaa: 4, bloomScale: 1, dof: true, dofScale: 1,
    lod: 25, triCap: 1500e3, dcCap: 300, shadowMinTri: 0,
  },
  mid: {
    id: 'mid', label: '中',
    dprCap: 1.5, pixelBudget: 2.6e6,
    shadow: 2048, msaa: 2, bloomScale: 0.5, dof: true, dofScale: 0.5,
    lod: 18, triCap: 900e3, dcCap: 200, shadowMinTri: 0,
  },
  low: {
    id: 'low', label: '低',
    dprCap: 1.0, pixelBudget: 1.4e6,
    shadow: 1024, msaa: 0, bloomScale: 0, dof: false, dofScale: 0.5,
    lod: 12, triCap: 500e3, dcCap: 120, shadowMinTri: 2000,
  },
};

/** 从高到低：降挡只沿着这个方向走 */
export const ORDER = ['high', 'mid', 'low'];

/** 下一个更低的挡位；已经到底返回 null */
export function lowerThan(id) {
  const i = ORDER.indexOf(id);
  return i < 0 || i >= ORDER.length - 1 ? null : ORDER[i + 1];
}

/**
 * 读一次 GPU 渲染器字符串（用完立刻丢上下文，不留一个 WebGL context 在手上）。
 * 拿不到就返回空串 —— 空串不参与评分，不会因此误降挡。
 */
function gpuRenderer() {
  try {
    const cv = document.createElement('canvas');
    const gl = cv.getContext('webgl') || cv.getContext('experimental-webgl');
    if (!gl) return '';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const s = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return String(s || '');
  } catch { return ''; }
}

/** 是不是「真实移动设备」。iPadOS 13+ 的 UA 假装成 Macintosh，靠触点数补判。 */
function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.userAgentData?.mobile === true) return true;
  const ua = String(navigator.userAgent || '');
  if (/Android|iPhone|iPod|iPad|Mobile|HarmonyOS|MiuiBrowser/i.test(ua)) return true;
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
}

/**
 * 设备能力探测。只读、不改变任何状态；失败一律按「不弱」处理（宁可 high）。
 * 返回 { mobile, mem, cores, dpr, area, gpu, score, notes }
 */
export function probeDevice(win) {
  const W = win || (typeof window !== 'undefined' ? window : null);
  const nav = (W && W.navigator) || (typeof navigator !== 'undefined' ? navigator : {});
  const mem = Number(nav.deviceMemory) || 0;        // GB，Safari/Firefox 不给 → 0
  const cores = Number(nav.hardwareConcurrency) || 0;
  const dpr = Number((W && W.devicePixelRatio) || 1);
  const area = W ? (Number(W.innerWidth) || 0) * (Number(W.innerHeight) || 0) : 0;
  const gpu = W ? gpuRenderer() : '';
  const mobile = W ? isMobileDevice() : false;

  let score = 0;
  const notes = [];
  if (mem && mem <= 3) { score += 2; notes.push(`内存 ${mem}G(+2)`); }
  else if (mem === 4) { score += 1; notes.push(`内存 ${mem}G(+1)`); }
  if (cores && cores <= 4) { score += 2; notes.push(`核心 ${cores}(+2)`); }
  else if (cores && cores <= 6) { score += 1; notes.push(`核心 ${cores}(+1)`); }
  if (dpr >= 3) { score += 1; notes.push(`DPR ${dpr}(+1)`); }
  if (area > 2.6e6) { score += 1; notes.push(`画布 ${(area / 1e6).toFixed(2)}M(+1)`); }

  const g = gpu.toLowerCase();
  if (g) {
    if (/swiftshader|llvmpipe|software|mesa offscreen|angle \(google/.test(g)) {
      score += 2; notes.push('GPU 软渲染(+2)');
    } else if (/powervr|vivante|mali-[t4]|mali-4\d\d|adreno \(tm\) ?[3-5]\d\d|adreno [3-5]\d\d/.test(g)) {
      score += 2; notes.push('GPU 低端(+2)');
    } else if (/apple (a1[4-9]|m\d)|adreno \(tm\) ?[67]\d\d|adreno [67]\d\d|mali-g[7-9]\d/.test(g)) {
      score -= 1; notes.push('GPU 高端(-1)');
    }
    notes.push('GPU=' + gpu.slice(0, 48));
  }
  return { mobile, mem, cores, dpr, area: Math.round(area), gpu, score, notes };
}

/**
 * 解析 ?q=。返回 { requested, tier, auto, why, probe? }
 *   requested  'auto' | 'high' | 'mid' | 'low'
 *   tier       最终生效的挡位对象（TIERS 里的一项）
 */
export function readQuality(search, table) {
  const q = search instanceof URLSearchParams ? search : new URLSearchParams(search || '');
  const T = table || TIERS;                     // 契约 style.render.quality.tiers 优先
  const raw = String(q.get('q') || 'auto').toLowerCase();
  const requested = ORDER.includes(raw) ? raw : 'auto';
  const done = (res) => {
    // 探针（只读）：自检脚本从 window.__QUALITY_PROBE 读「为什么选了这挡」
    if (typeof window !== 'undefined') window.__QUALITY_PROBE = res;
    return res;
  };

  if (requested !== 'auto') {
    return done({ requested, tier: { ...T[requested], id: requested }, auto: false, why: '?q=' + requested });
  }
  // 无头浏览器（出图、自检）一律按 high 算且**不做设备探测**（少建一个 WebGL 上下文，
  // 出图基线一个字节都不受影响）。验收自适应本身时用 ?auto=1 放开降挡。
  // 注意这个短路必须带「且不是移动端」：Playwright 在**所有**上下文里都会把
  // navigator.webdriver 设成 true，不排除移动端的话，手机上的设备探测永远测不到。
  const forceAuto = q.get('auto') === '1';
  const mobileUA = isMobileDevice();
  if (typeof navigator !== 'undefined' && navigator.webdriver && !mobileUA) {
    return done({
      requested, tier: { ...T.high, id: 'high' }, auto: forceAuto,
      why: forceAuto ? 'webdriver → 起始 high（?auto=1 只放开自适应）' : 'webdriver → 固定 high',
    });
  }

  // 真实设备：只有移动端参与探测；桌面/笔记本照旧 high（不强降，交给 governor）
  const p = probeDevice();
  if (!p.mobile) {
    return done({ requested, tier: { ...T.high, id: 'high' }, auto: true, why: '非移动端 → 起始 high', probe: p });
  }
  const weak = p.score >= 2;
  const id = weak ? 'mid' : 'high';
  return done({
    requested, tier: { ...T[id], id }, auto: true,
    why: `${weak ? '能力不足' : '能力足够'} → 起始 ${id}（${p.notes.join('；') || '无扣分项'}，score ${p.score}）`,
    probe: p,
  });
}

/**
 * 帧率观察器：连续 2 s 的均值低于阈值 → 建议降挡。
 * 只做判断，不动渲染 —— 降挡要重建 renderTarget，由调用方决定何时切。
 */
export function createGovernor({ fpsFloor = 24, windowMs = 2000, cooldownMs = 4000 } = {}) {
  let lowMs = 0, cool = 0;
  return {
    /**
     * 每帧喂一次真实 dt（秒）；返回 true 表示该降挡了。
     *
     * 判据不是「平均帧率」，而是**连续低帧的累计时长**：
     *   一帧达标（≥ fpsFloor）就把累计清零，低帧才继续累加，累计满 windowMs 才降。
     * 这样做的好处是对「忽快忽慢」稳：偶尔一帧卡不会误降；
     * 而对「真卡」反应快 —— 2.5 s/帧的机器第一帧就累计够了，立刻降。
     * （上一版用「2 s 窗口均值 + 至少 6 帧」，在 2.5 s/帧的机器上要等 15 s 才降，
     *   而那种机器恰恰是最等不起的。）
     */
    sample(dt, now) {
      if (!(dt > 0) || dt > 10) return false;   // 10 s 以上一定是切走/最小化回来的空档
      if (now < cool) return false;
      if (1 / dt < fpsFloor) lowMs += Math.min(dt, 4) * 1000;
      else lowMs = 0;
      if (lowMs < windowMs) return false;
      lowMs = 0;
      cool = now + cooldownMs;
      return true;
    },
    reset() { lowMs = 0; cool = 0; },
    state() { return { lowMs: Math.round(lowMs), cool: Math.round(cool) }; },
  };
}

/** 按挡位算像素比：设备像素比、挡位上限、像素预算三者取小 */
export function pickDpr(w, h, tier, devicePixelRatio = 1) {
  const fit = Math.sqrt(tier.pixelBudget / Math.max(1, w * h));
  return Math.max(1, Math.min(devicePixelRatio || 1, tier.dprCap, fit));
}
