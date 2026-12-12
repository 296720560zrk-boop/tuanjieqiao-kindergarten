/**
 * climate.js —— G8 气候：季节染色 ＋ 天气 ＋ 雨/雪/雾粒子
 *
 * 两条正交的轴（契约 climate.seasons / climate.weather）：
 *   季节只改「光与色」—— 太阳仰角与色温、叶色/草色/铺装整套替换、雾的远近、天空两色
 *   天气在季节之上再乘一层 —— 日照衰减、天空向中性灰混、雾收紧、雪覆盖、湿地、粒子
 *
 * 纪律：
 *  1. 本文件不含任何色值：颜色一律来自契约 climate / palette，白的用浮点 Color(1,1,1)。
 *  2. 染色只改**材质色**，不动几何、不拆合批 —— 整季换装是 0 个 DrawCall。
 *  3. 粒子三套各 1 个 InstancedMesh（雨 1 + 雪 1 + 雾 1），进场只加 3 个 DrawCall。
 *  4. 位置由固定种子生成：同 weather 两次进场，雨丝落点完全一致，出图可比对。
 */
import * as THREE from 'three';

const norm = (c) => String(c || '').replace('#', '').toUpperCase();
const WHITE = new THREE.Color(1, 1, 1);
const CLEAR = new THREE.Color();      // clearColor 的临时色，避免每帧 new

/** 固定种子随机（与 nature.js 同款，避免每帧抖动） */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── 天空球重绘：同一块画布改渐变，不新建纹理 ───────────────── */
let _skyPainted = '';
function repaintSky(sky, top, bottom) {
  const sig = top + '|' + bottom;
  if (sig === _skyPainted) return false;
  _skyPainted = sig;
  /* 默认 flattenSky=true 时穹顶根本不在场景里（背景交给 clearColor），
     这时候还去重画那张 2×512 的画布纯属白干 —— 昼夜是每帧变的，白干 60 次/秒。 */
  if (!sky?.parent) return false;
  const tex = sky?.material?.map;
  const cv = tex?.image;
  if (!cv || !cv.getContext) return false;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, cv.height);
  g.addColorStop(0, top);
  g.addColorStop(0.62, bottom);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cv.width, cv.height);
  tex.needsUpdate = true;
  return true;
}

/** 两色混合（hex 字符串进、hex 字符串出，调用方不碰 Color 对象） */
function mixHex(a, b, k) {
  const c = new THREE.Color(a).lerp(new THREE.Color(b), Math.max(0, Math.min(1, k)));
  return '#' + c.getHexString();
}

/* ── 粒子 ──────────────────────────────────────────────────── */
function buildParticles(spec, seed, center = [0, 0]) {
  if (!spec || !spec.count) return null;
  const { kind, count, box, size, opacity, color } = spec;
  const [bx, by, bz] = box;
  const [ox, oz] = center;
  let geo;
  if (kind === 'rain') geo = new THREE.BoxGeometry(size, spec.length ?? 0.5, size);
  else if (kind === 'mist') geo = new THREE.IcosahedronGeometry(size, 1);
  else geo = new THREE.IcosahedronGeometry(size, 0);

  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity: opacity ?? 1,
    depthWrite: false,
    // 粒子一律不吃雾：它们本来就是近场效果，被雾二次衰减就彻底看不见了
    // （雨天 fogFar 只有 128 m，相机在 92 m 外，吃了雾等于全部刷白）
    fog: false,
  });
  if (kind === 'mist') mat.blending = THREE.NormalBlending;

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'particles.' + kind;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  const rand = rng(seed);
  const P = [];
  for (let i = 0; i < count; i++) {
    P.push({
      x: ox + (rand() - 0.5) * bx,
      y: rand() * by,
      z: oz + (rand() - 0.5) * bz,
      // 每颗粒子一点点相位差：雪才会各自飘，不然整片同步上下像呼吸
      ph: rand() * Math.PI * 2,
      sp: 0.75 + rand() * 0.5,
      sc: 0.7 + rand() * 0.6,
    });
  }
  const dummy = new THREE.Object3D();
  // 雨丝倾斜角：落速 16、横移 2.4 → 约 8.5°。写在实例旋转里，比歪着整体转网格干净
  const tilt = kind === 'rain' ? Math.atan2(spec.drift ?? 0, spec.speed ?? 1) : 0;

  function write(t) {
    for (let i = 0; i < count; i++) {
      const p = P[i];
      dummy.position.set(p.x, p.y, p.z);
      if (kind === 'rain') dummy.rotation.set(0, 0, -tilt);
      else if (kind === 'snow') {
        dummy.rotation.set(p.ph, p.ph * 0.7, 0);
        dummy.position.x += Math.sin(t * 0.6 + p.ph) * (spec.sway ?? 0);
      } else {
        dummy.rotation.set(0, p.ph, 0);
      }
      dummy.scale.setScalar(p.sc);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    mesh, kind, P, box: [bx, by, bz], center, spec, write,
    /** dt 秒推进；t 为累计秒（雪的横摆用） */
    step(dt, t) {
      const sp = (spec.speed ?? 1) * dt;
      const drift = (spec.drift ?? 0) * dt;
      const x0 = ox - bx / 2;
      for (const p of P) {
        p.y -= sp * p.sp;
        if (kind === 'rain' || kind === 'mist') p.x += drift;
        if (p.y < -1) { p.y += by + 2; p.x = x0 + ((p.x - x0 + bx * 0.37) % bx); }
        if (p.x > ox + bx / 2) p.x -= bx;
      }
      write(t);
    },
  };
}

/* ── 主控制器 ──────────────────────────────────────────────── */
/**
 * @param {object} scene  契约
 * @param {object} view   { root, sun, hemi, ambient, fill, sky, fog, camera, renderer, sunDir, base }
 *   root     要染色的场景根（一般就是 THREE.Scene）
 *   camera   雾距的定标基准（换机位要调 refitFog）
 *   sunDir   (elev, az, dist) → [x,y,z]，由 main.js 提供，避免这里重复一份球面公式
 *   base     契约 style.lighting 的原始值快照（每季都在它之上算 delta）
 */
export function createClimate(scene, view) {
  const C = scene.climate;
  if (!C) throw new Error('契约缺 climate（v7.6 起必须）');
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const seasonById = Object.fromEntries(C.seasons.map((s) => [s.id, s]));
  const weatherById = Object.fromEntries(C.weather.map((w) => [w.id, w]));

  /* 材质索引：一次性扫好，按「原始色」归堆。之后换季只改颜色，不重扫场景。 */
  const meshes = [];
  const instances = [];              // 树冠这类用 instanceColor 分档的，改 material.color 无效
  view.root.traverse((o) => {
    if (o.isInstancedMesh && o.instanceColor) {
      instances.push({ mesh: o, base: Float32Array.from(o.instanceColor.array) });
      /* 不 return（批次 5 修的坑）：InstancedMesh 的最终颜色是「材质色 × 实例色」。
         以前只染实例色，材质色一直是原色的绿 —— 冬天里绿篱带纹丝不动，
         一圈墨绿围着一盘雪，特别扎眼。材质色这里只跟「覆雪/淋湿」走，
         不再叠季节 tint（否则会和实例色乘成双倍浓度）。 */
      o.userData.__coverOnly = true;
    }
    if (!o.isMesh || !o.material || o.material.isShaderMaterial) return;
    if (o.name === 'sky' || String(o.name).startsWith('particles.')) return;
    const m = o.material;
    if (!m.color) return;
    if (!m.userData.__base) m.userData.__base = norm(m.color.getHexString());
    meshes.push(o);
  });

  function tintTable(season) {
    const map = new Map();
    for (const [k, hex] of Object.entries(season.tint || {})) {
      const src = pal[k];
      if (!src) continue;                      // 契约里没有这个语义色 → 跳过，不猜
      map.set(norm(src), hex);
    }
    return map;
  }

  /* 雪的覆盖对象：地面/铺装/草/屋面/跑道各按自己的系数往白里压。
     树冠压得更狠（雪挂满枝），但不压人、不压家具。 */
  const COVER_KEYS = new Set([
    'turf', 'paving', 'grass', 'leafLight', 'leafMid', 'leafDeep', 'roofTile', 'annexRoof',
    'runwayBlue', 'runwayOrange', 'runwayGreen',
  ]);
  const WET_KEYS = new Set(['turf', 'paving', 'grass', 'rubber', 'runwayBlue', 'runwayOrange', 'runwayGreen']);

  let curSeason = null;
  let curWeather = null;
  /* 批次 5：昼夜剖面（daynight.js 给的）。为 null 时退回「只有季节」的老行为，
     季节矩阵（climatecheck）与出图基线因此不会因为多了这一层而崩掉。 */
  let curDay = null;
  /* 页面主题给的「同一条竖直渐变」（v8.29）：天空穹顶与雾色都用它，
     于是画布内外是同一组颜色。为 null 时退回「季节天空」的老路子。 */
  let skyTopOv = null, skyBottomOv = null;

  /* 场地中心与半对角：雾与粒子都要按「场地在哪」定标，不能按世界原点。 */
  const bd = scene.site?.boundary || { x: [-38, 38], z: [-27, 27] };
  const CENTER = [
    (Math.min(...bd.x) + Math.max(...bd.x)) / 2,
    (Math.min(...bd.z) + Math.max(...bd.z)) / 2,
  ];
  const RADIUS = 0.5 * Math.hypot(
    Math.max(...bd.x) - Math.min(...bd.x),
    Math.max(...bd.z) - Math.min(...bd.z),
  );

  /* 雾距定标（v7.7 修正）：
     契约给的 near/far 是「按 90 m 外看整盘」写死的世界距离，天气再乘一个系数；
     可缩到 0.12 时雾的远端（38 m）落在了场地中段，相机只要拉远，整盘就被雾吞成一张白纸
     —— 画面量化出来只剩 1 个色。雾本来是「离相机多远开始糊」，是相对视点的量：
       把雾距写成「相机到场地后缘的距离 L」的百分比：
         晴（k=1）→ 严格等于契约原值（加气候不许让历史基线漂移）；
         起雾（k<1）→ 前缘留 30% 清醒、后缘 100% 糊掉。
     这样 20 m 的门口机位与 120 m 的总览机位看到的是同一种「雾浓度语言」，
     也不需要按机位手调数字。 */
  const FOG_NEAR_FRAC = 0.30;        // 最浓的一档：场地可见纵深的前 30% 开始糊
  const FOG_FAR_FRAC = 1.00;         // 最浓的一档：场地后缘正好全糊
  // 最浓的一档 = 契约里 fogScale 最小的那个；其余按 k 线性插值，晴（k=1）落回契约原值
  const KMIN = Math.min(...C.weather.map((w) => w.fogScale ?? 1));
  /* 契约的 near/far 是按「iso 机位离场地 78 m」量出来的。相机一旦被推远
     （手机竖屏为了把整盘塞进窄画面，iso 要退到 200 m 开外），far=320
     就把整盘罩进雾里 —— 画面糊成一张灰纸，和雾天没区别。
     所以：相机比基准更远时雾距等比外推，更近时不动（基线一个像素都不变）。 */
  const DREF = view.fogRef ?? 92;
  function fitFog(base, k) {
    const p = view.camera?.position;
    if (!p) return { near: base.near * k, far: base.far * k };
    const d = Math.hypot(p.x - CENTER[0], p.z - CENTER[1]);   // 相机到场地中心
    // 用「这台机位真正看见的那段纵深」定标：前缘可能已经在相机背后（站在院里），夹到 0.5
    const front = Math.max(0.5, d - RADIUS);
    const back = d + RADIUS;
    const span = Math.max(1, back - front);
    const t = KMIN < 1 ? Math.min(1, (1 - k) / (1 - KMIN)) : 0;
    const scale = Math.max(1, d / DREF);                      // 只放宽，不收窄
    const near0 = base.near * scale;
    const far0 = base.far * scale;
    const near = near0 + ((front + span * FOG_NEAR_FRAC) - near0) * t;
    const far = far0 + ((front + span * FOG_FAR_FRAC) - far0) * t;
    return { near: Math.max(0.4, Math.min(near, far * 0.6)), far: Math.max(far, near + 1) };
  }

  function applyColors() {
    const s = curSeason;
    const w = curWeather;
    const tint = tintTable(s);
    const cover = w.cover || 0;
    const wet = w.wet || 0;
    const snowHex = C.snowColor;
    const darken = C.wetDarken ?? 0.82;

    // 反查：某个语义色 hex → 它属于哪些 key（可能有多个 key 同色）
    const keysOf = new Map();
    for (const [k, v] of Object.entries(pal)) {
      const n = norm(v);
      if (!keysOf.has(n)) keysOf.set(n, []);
      keysOf.get(n).push(k);
    }

    const memo = new Map();
    const resolve = (baseHex, coverOnly) => {
      const mk = (coverOnly ? 'c:' : 't:') + baseHex;
      if (memo.has(mk)) return memo.get(mk);
      let hex = coverOnly ? ('#' + baseHex) : (tint.get(baseHex) || ('#' + baseHex));
      const ks = keysOf.get(baseHex) || [];
      if (cover > 0 && ks.some((k) => COVER_KEYS.has(k))) {
        // 树冠比地面吃得更多：叶子被雪压住，读起来比「地面白、树叶绿」真
        const k = ks.some((x) => /^leaf/.test(x)) ? Math.min(1, cover * 1.2) : cover;
        hex = mixHex(hex, snowHex, k);
      } else if (cover > 0) {
        /* 兜底（批次 5）：不在上面这张名单里、但一看就是「绿」的东西
           （围墙外的绿篱带、灌木球、花坛里的宿根）—— 冬天的雪不会只落在名单上。
           判据是颜色本身（绿通道比红蓝都高），不是语义键，所以新加的绿植也自动被盖住。 */
        const c = new THREE.Color(hex);
        if (c.g > c.r * 1.05 && c.g > c.b * 1.05) hex = mixHex(hex, snowHex, cover * 0.85);
      }
      if (wet > 0 && ks.some((k) => WET_KEYS.has(k))) {
        const c = new THREE.Color(hex).multiplyScalar(1 - wet * (1 - darken));
        hex = '#' + c.getHexString();
      }
      memo.set(mk, hex);
      return hex;
    };

    for (const o of meshes) {
      const m = o.material;
      const next = resolve(m.userData.__base, o.userData.__coverOnly === true);
      const now = norm(m.color.getHexString());
      if (now !== norm(next)) m.color.set(next);
    }

    /* 实例色（树冠）：每个实例自带一档深浅，不能靠材质色整体换。
       从 base 副本逐个映射 —— 先落回原色再算新色，反复换季不会累积漂移。 */
    const tmp = new THREE.Color();
    const nc = new THREE.Color();
    for (const { mesh, base } of instances) {
      const arr = mesh.instanceColor.array;
      let dirty = false;
      for (let i = 0; i < base.length; i += 3) {
        tmp.setRGB(base[i], base[i + 1], base[i + 2]);
        const oldHex = norm(tmp.getHexString());
        const next = resolve(oldHex);
        if (norm(next) === oldHex) {
          if (arr[i] !== base[i] || arr[i + 1] !== base[i + 1] || arr[i + 2] !== base[i + 2]) {
            arr[i] = base[i]; arr[i + 1] = base[i + 1]; arr[i + 2] = base[i + 2];
            dirty = true;
          }
          continue;
        }
        nc.set(next);
        arr[i] = nc.r; arr[i + 1] = nc.g; arr[i + 2] = nc.b;
        dirty = true;
      }
      if (dirty) mesh.instanceColor.needsUpdate = true;
    }
  }

  /* ── 物候（v7.9）：花/果/落花是「几何显隐」，不是染色 ──────────
     染色改不出「有没有」—— 一棵树秋天该不该挂花，是实例在不在，不是色值。
     但也不值得为花/果各建一个网格：DrawCall 预算 300，整数已经用到 284。
     做法是 nature.js 把叶团(0)/花(1)/果(2)/落花(3) 混进**同一个** InstancedMesh，
     这里按季节给的三档可见度，把非叶实例矩阵的线性部分整体乘一个系数：
       1 → 原尺寸；0 → 缩到 0.0001（不写死 0：法线矩阵退化会在原地点出黑点）。
     12 个浮点 × 几百个实例，一次换季几十微秒；反复换季都从 base 副本重算，
     不累积漂移。叶团永远 role 0，直接跳过。

     两种语义分开用：
       花/果（role 1/2）→ want 当**缩放**：0.12 就是「只剩几朵残花」，
                         夏天石榴那点尾花该小，不该整朵留着。
       落花（role 3）  → want 当**保留比例**：petal 0.55 是「地上留五成」，
                         不是每片缩到 55%（那样只有 2 px，等于没落）。
                         保留靠和实例自带 order 比大小，尺寸永远原大。 */
  const ROLE_KEY = ['', 'flower', 'fruit', 'petal'];
  function applyPhenology(season) {
    const P = season?.phenology;
    for (const { mesh } of instances) {
      const ph = mesh.userData.pheno;
      if (!ph) continue;
      const arr = mesh.instanceMatrix.array;
      const base = ph.base;
      let dirty = false;
      for (let i = 0; i < ph.roles.length; i++) {
        const role = ph.roles[i];
        if (role === 0) continue;
        const name = ph.speciesNames[ph.species[i]];
        const want = P?.[name]?.[ROLE_KEY[role]];
        // 契约没给这个品种/季节 → 按「原样」处理，不让旧契约的花果凭空消失
        const v = want ?? 1;
        // 0 统一落到 1e-4（写死 0 会让法线矩阵退化，在原地点出黑点）
        const k = role === 3
          ? (v > (ph.order?.[i] ?? 0) ? 1 : 1e-4)
          : Math.max(1e-4, Math.min(1, v));
        const o = i * 16;
        for (let c = 0; c < 12; c++) arr[o + c] = base[o + c] * k;
        dirty = true;
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** 天空的两色：昼夜给底色，季节按 night 的余量掺一层色相。
   *  夜里不掺（掺了就不是夜色了），白天掺三成 —— 秋天的天因此偏琥珀、冬天偏蓝灰。 */
  const seasonSky = (dayHex, sHex, night) => mixHex(dayHex, sHex, 0.30 * (1 - (night || 0)));
  const skyTopHex = () => (skyTopOv
    ? mixHex(skyTopOv, C.skyGrey, curWeather.skyMix ?? 0)
    : mixHex(seasonSky(curDay ? curDay.skyTop : curSeason.sky.top, curSeason.sky.top, curDay?.night),
      C.skyGrey, curWeather.skyMix ?? 0));
  const skyBottomHex = () => mixHex(
    skyBottomOv || seasonSky(curDay ? curDay.skyBottom : curSeason.sky.bottom, curSeason.sky.bottom, curDay?.night),
    C.skyGrey, curWeather.skyMix ?? 0,
  );

  function applyFog() {
    if (!view.fog) return;
    const f = fitFog(curSeason.fog, curWeather.fogScale ?? 1);
    view.fog.near = f.near;
    view.fog.far = f.far;
    /* 雾色 = 天空色（v8.27，用户点名的「整盘泡在一种颜色里」）：
       远处被雾吃掉的那一层，必须和背景是同一个色，否则天与地之间会有一道灰边，
       整盘立刻读成「模型摆在灰纸上」而不是「雾里的园子」。 */
    view.fog.color.set(skyBottomHex());
  }

  function applyLights() {
    const s = curSeason;
    const w = curWeather;
    const B = view.base;
    const D = curDay;
    const sd = s.sunDelta || {};

    /* 太阳：昼夜余弦决定仰角与方位（早晨低、正午高、傍晚低），季节在它上面加偏移。
       季节的偏移乘 0.5 —— 冬天 −9° 是为了「斜阳长影」，但再叠一个正午 62° 的
       仰角仍是 53°，不会把太阳压到地平线以下。 */
    const elev = D
      ? Math.max(6, Math.min(86, D.elevDeg + (sd.elevationDeg || 0) * 0.5))
      : B.sun.elevationDeg + (sd.elevationDeg || 0);
    const az = D ? D.azDeg + (sd.azimuthDeg || 0) : B.sun.azimuthDeg + (sd.azimuthDeg || 0);
    view.sun.position.set(...view.sunDir(elev, az, B.sun.distance));
    /* 阴影相机的注视点 = 场地中心。原来这条在 main.js 的 sunByTime() 里，
       搬进气候层时漏了 —— target 留在原点，正交阴影框整体偏西，
       框进来/框出去的构件差 6 个 DrawCall（303 > 300，E34 直接红）。 */
    if (view.sun.target) view.sun.target.position.set(2, 0, -22);

    /* 太阳色：昼夜色 × 季节色。夜里不掺季节色 —— 月光变暖就不叫月光了。 */
    const sunHex = D
      ? mixHex(D.sun, sd.color || B.sun.color, 0.55 * (1 - D.night))
      : (sd.color || B.sun.color);
    view.sun.color.set(sunHex);
    view.sun.intensity = (D ? D.sunI : B.sun.intensity)
      * (sd.intensityScale ?? 1) * (w.sunScale ?? 1);

    view.hemi.intensity = B.hemi.intensity * (s.hemiScale ?? 1) * (w.hemiScale ?? 1) * (D ? D.hemiI : 1);
    view.ambient.intensity = B.ambient.intensity * (s.ambientScale ?? 1) * (w.ambientScale ?? 1) * (D ? D.ambI : 1);
    if (D) {
      /* 暗下来的时候，环境光必须转冷 —— 只降强度会得到一张「灰」的白天，
         把半球光的天色推向蓝、地面色推向近黑，才读成「夜」。 */
      view.hemi.color.set(D.hemiSky);
      view.hemi.groundColor.set(D.hemiGround);
      view.ambient.color.set(D.amb);
    }

    // 雾：按相机距离定标（见 fitFog），换机位时必须重算
    applyFog();

    // 天空：季节两色 → 向中性灰混
    const top = mixHex(skyTopHex(), C.skyGrey, w.skyMix ?? 0);
    const bottom = skyBottomHex();
    repaintSky(view.sky, top, bottom);

    /* 天空增益（v8.0）：clearColor 是直接写进 render target 的，不经过材质级
       tone mapping，但逃不过最后那道 OutputPass —— #F4F3EF 写进去，
       出来只剩 #F3F2EE，白底沙盘整幅旧三成。所以这里先乘一个 >1 的增益，
       让它在 tone curve 上落在「近白」而不是「浅灰」。
       上限压在 bloom 阈值之下，否则 UnrealBloom 会把整片天当高光炸成白雾。
       两处联动：tone.skyGain 要小于 bloom.threshold，改一个必须看另一个。 */
    const skyGain = view.tone?.skyGain ?? 1;
    CLEAR.set(bottom).multiplyScalar(skyGain);
    view.renderer.setClearColor(CLEAR, 1);
    view.bg?.set(bottom);
    return { top, bottom, elev, az };
  }

  /* 光照快照 / 回写（批次 5）：季节切换要「天空、雾、光」一起渐变，
     光靠改材质色做不到，所以把这一组标量也做成可插值的状态。 */
  function lightState() {
    return {
      sunPos: view.sun.position.toArray(),
      sunColor: '#' + view.sun.color.getHexString(),
      sunI: view.sun.intensity,
      hemiColor: '#' + view.hemi.color.getHexString(),
      hemiGround: '#' + view.hemi.groundColor.getHexString(),
      hemiI: view.hemi.intensity,
      ambColor: '#' + view.ambient.color.getHexString(),
      ambI: view.ambient.intensity,
      fogColor: view.fog ? '#' + view.fog.color.getHexString() : '#ffffff',
      fogNear: view.fog?.near, fogFar: view.fog?.far,
      bg: '#' + (view.bg ? view.bg.getHexString() : 'ffffff'),
    };
  }
  function applyLightState(st) {
    if (!st) return;
    view.sun.position.set(...st.sunPos);
    view.sun.color.set(st.sunColor);
    view.sun.intensity = st.sunI;
    view.hemi.color.set(st.hemiColor);
    view.hemi.groundColor.set(st.hemiGround);
    view.hemi.intensity = st.hemiI;
    view.ambient.color.set(st.ambColor);
    view.ambient.intensity = st.ambI;
    if (view.fog) {
      view.fog.color.set(st.fogColor);
      if (st.fogNear != null) view.fog.near = st.fogNear;
      if (st.fogFar != null) view.fog.far = st.fogFar;
    }
    CLEAR.set(st.bg).multiplyScalar(view.tone?.skyGain ?? 1);
    view.renderer.setClearColor(CLEAR, 1);
    view.bg?.set(st.bg);
  }

  /* ── 粒子池：只建两套（雨/雪），雾单独一套；切天气时重建 ── */
  let particle = null;
  let clock = 0;

  function disposeParticles() {
    if (!particle) return;
    view.root.remove(particle.mesh);
    particle.mesh.geometry.dispose();
    particle.mesh.material.dispose();
    particle = null;
  }

  /* 粒子盒以**场地中心**为心（CENTER 已在上面算过），不是世界原点：
     盒心放在原点的话雨全落在大门外，院子里一根都看不见。 */
  function rebuildParticles() {
    disposeParticles();
    const spec = curWeather.particles;
    if (!spec) return;
    // 种子按 kind 固定：同一场雨任何时候进场，落点一模一样
    const seed = spec.kind === 'rain' ? 20261201 : spec.kind === 'snow' ? 20261202 : 20261203;
    particle = buildParticles(spec, seed, CENTER);
    if (particle) {
      particle.write(0);
      /* 粒子淡入（v8.26）：雨/雪/落叶原来是「换天气就整批跳出来」，
         现在 0.9 秒从透明淡到不透明。旧粒子仍是瞬消（dispose 在前），
         但迎面来的这一批是渐显的，观感差别很大。 */
      const m = particle.mesh.material;
      if (m) {
        m.transparent = true;
        m.opacity = 0;
        m.userData.fadeFrom = clock;   // 与 update() 里的判据同一条时钟（秒）
      }
      view.root.add(particle.mesh);
    }
  }

  function set(seasonId, weatherId, { silent = false } = {}) {
    const s = seasonById[seasonId];
    const w = weatherById[weatherId];
    if (!s) throw new Error('未知季节：' + seasonId);
    if (!w) throw new Error('未知天气：' + weatherId);
    curSeason = s;
    curWeather = w;
    applyColors();
    applyPhenology(s);       // 花/果/落花随季节显隐（只改矩阵，不增 DrawCall）
    const sky = applyLights();
    rebuildParticles();
    return silent ? null : { season: s, weather: w, sky };
  }

  return {
    seasons: C.seasons,
    weathers: C.weather,
    seasonById,
    weatherById,
    set,
    /** 批次 5：把「几点」交给气候层，光与雾立刻按昼夜 × 季节重算（不重建任何几何） */
    setDay(d) {
      curDay = d || null;
      if (curSeason && curWeather) applyLights();
    },
    get day() { return curDay; },
    /** 页面主题把「这一档的顶/底色」交进来：天空穹顶、雾色、clearColor 一起跟着用 */
    /** 取色校正：把穹顶的输入往上顶一格（页面主题读画布像素后据此收敛） */
    nudgeSky(dx, dy) {   // dx/dy：[r,g,b] 的增量，来自页面主题的取色比对
      const up = (h, d) => {
        const n = parseInt(String(h).slice(1), 16);
        const c = [(n >> 16 & 255) + d[0], (n >> 8 & 255) + d[1], (n & 255) + d[2]]
          .map((v) => Math.max(0, Math.min(255, Math.round(v))));
        return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
      };
      skyTopOv = up(skyTopOv, dx);
      skyBottomOv = up(skyBottomOv, dy);
      _skyPainted = '';                       // 强制重画贴图
      if (curSeason && curWeather) applyLights();
    },
    setSky(top, bottom) {
      if (top === skyTopOv && bottom === skyBottomOv) return;
      skyTopOv = top; skyBottomOv = bottom;
      if (curSeason && curWeather) applyLights();
    },
    lightState,
    applyLightState,
    /** 换机位后调用：雾的远近是按相机距离算的（见 fitFog），不重算就会沿上一台机位的浓度 */
    refitFog: applyFog,
    get state() { return { season: curSeason?.id, weather: curWeather?.id, seasonLabel: curSeason?.label, weatherLabel: curWeather?.label }; },
    get particles() { return particle; },
    /** 渲染循环里调用：只有粒子要动 */
    update(dt) {
      if (!particle) return;
      clock += dt;
      particle.step(dt, clock);
      const m = particle.mesh.material;
      if (m && m.userData.fadeFrom != null) {
        /* 用**累计的仿真时钟**，不是 performance.now()：
           后者让出图结果取决于"页面加载到截屏过了多少毫秒"，同一命令两次出图会不一样。 */
        const k = Math.min(1, (clock - m.userData.fadeFrom) / 0.9);
        m.opacity = k;
        if (k >= 1) {
          m.transparent = false;          // 淡完恢复不透明，省掉排序开销
          m.opacity = 1;
          delete m.userData.fadeFrom;
        }
      }
    },
    dispose: disposeParticles,
  };
}
