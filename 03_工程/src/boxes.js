/**
 * boxes.js —— G3 灰盒体量构建器
 *
 * 纪律（G2 门禁）：本文件不出现任何以米为单位的字面量尺寸。
 * 一切 x/z/高 都从 scene（= 01_契约/scene.json）里读，或由读取值推算。
 * 允许的字面量只有：材质灰度、出挑/板厚这类「做法常量」（且集中在 CONST）。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildProps } from './props.js';
import { buildPeople, addGuard } from './people.js';
import { buildNature } from './nature.js';
import { buildTerrain } from './terrain.js';
import { buildPlayground } from './playground.js';
import { makeRamp, makeGrainNormal, makeStripeNormal, worldUV, roundedBox, roundedPost, roundCfg } from './materials.js';

/* ── 做法常量（与场地尺寸无关的构造厚度） ─────────────────── */
const CONST = {
  overhang: 0.55,      // 檐口出挑
  eaveThick: 0.16,     // 檐板厚
  eaveBevel: 0.05,     // 檐口倒角（bevel）半径：檐板 16 cm 厚，倒 5 cm 才有"圆唇"感
  wallThick: 0.26,     // 围墙厚
  parapet: 0.42,       // 平屋顶女儿墙高
  canopyTop: 2.65,     // 连廊顶板底标高
  canopyThick: 0.14,
  post: 0.14,          // 柱截面
  winSill: 0.92,       // 窗台高（自本层楼面）
  winHeight: 1.62,     // 窗高
  winThick: 0.07,
  slabThick: 0.18,     // 楼板厚（露台面）
  railH: 1.05,         // 露台栏板高
  roofRiseRatio: 0.215,// 坡屋顶起坡率（rise = 跨度 × 该值）
  deckCanopyH: 3.0,    // 三楼活动场钢棚柱高
  deckCanopyThick: 0.16,
  treeHouseLift: 2.2,  // 小木屋架高（底标高）
};

/* ── 色板：一切颜色只从契约来（G4 纪律；E19 会扫源码里的字面色值） ── */
function colorSet(scene) {
  const p = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const need = (k) => {
    const v = p[k];
    if (!v) throw new Error('契约缺色板键：' + k);
    return new THREE.Color(v).getHex();
  };
  return {
    wall: need('wall'),
    wallAlt: need('wallAlt'),
    roof: need('roofTile'),
    roofAnnex: need('annexRoof'),
    deckRed: need('deckRed'),
    frame: need('frame'),
    white: need('white'),
    wood: need('wood'),
    woodLight: need('woodLight'),
    rubber: need('rubber'),
    paving: need('paving'),
    glass: need('glass'),
    vine: need('vine'),
    soil: need('soil'),
    gateCanopy: need('gateCanopy'),
    grilleBase: need('grilleBase'),
    metal: need('metal'),
  };
}

/* ── 小工具 ─────────────────────────────────────────────── */
const R = (rect) => {
  const [a, b] = rect;
  return {
    x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]),
    z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]),
  };
};

function makeMats(scene) {
  const C = colorSet(scene);
  const RD = scene.style?.render || {};
  const ramp = makeRamp(RD.toon?.ramp || [0.46, 0.74, 1.0]);

  // 颗粒贴图：一个周期 = grain 米（契约 style.render.rubber.grain，默认 0.008×16 = 0.128）
  const grainCfg = RD.rubber || {};
  const grainTile = (grainCfg.grain ?? 0.008) * (grainCfg.grainsPerTile ?? 16);
  const grainMap = grainCfg.enabled === false ? null : makeGrainNormal({
    size: 256, grains: grainCfg.grainsPerTile ?? 16, strength: grainCfg.strength ?? 1.1,
  });

  // 瓦垄贴图：一个周期 = ribGap × stripesPerTile（默认 0.36×4 = 1.44）
  const ribCfg = RD.roof || {};
  const ribMap = ribCfg.enabled === false ? null : makeStripeNormal({
    size: 128, stripes: ribCfg.stripesPerTile ?? 4, strength: ribCfg.strength ?? 0.9,
  });

  /** 大面积：toon 三档，明暗断阶 */
  const t = (c, extra = {}) => new THREE.MeshToonMaterial({
    color: c, gradientMap: ramp, side: THREE.DoubleSide, ...extra,
  });
  /** 需要高光的小面积：玻璃、塑料、伞布 —— 保留 standard 的柔高光 */
  const s = (c, rough = 0.5, extra = {}) => new THREE.MeshStandardMaterial({
    color: c, roughness: rough, metalness: 0, side: THREE.DoubleSide, ...extra,
  });
  /** 金属（钢板/钢管）：metalness 可调，默认 0 */
  const m = (c, rough = 0.42, metalness = 0.55) => new THREE.MeshStandardMaterial({
    color: c, roughness: rough, metalness, side: THREE.DoubleSide,
  });
  /** 带颗粒的地面材质：挂法线并把世界 UV 的周期写进 userData */
  const grain = (c, scale = 0.35) => {
    const m = t(c, grainMap ? { normalMap: grainMap, normalScale: new THREE.Vector2(scale, scale) } : {});
    m.userData.tile = grainTile;
    return m;
  };

  const roofMat = t(C.roof, {
    normalMap: ribMap, normalScale: new THREE.Vector2(ribCfg.normalScale ?? 0.7, ribCfg.normalScale ?? 0.7),
    /* v8.8：顶点色。整片瓦顶共用同一个材质（合批 1 个 DrawCall），
       「一片片」的明度差只能走顶点色 —— 换材质就多一个 DrawCall。
       没写 color 的几何（圆脊、瓦垄、塔帽）由 mergeByMaterial 补白，等于原色。 */
    vertexColors: true,
  });
  roofMat.userData.tile = (F_RIB_GAP(scene) || 0.36) * (ribCfg.stripesPerTile ?? 4);

  /* 按色值取 toon 材质并缓存：道具与人物件数多，同色必须共用同一 material.uuid，
     mergeByMaterial 才合得起来（否则 60 人各建一套材质 = 几百个 DrawCall）。 */
  const hexCache = new Map();
  const byHex = (hex, mode = 'toon', rough = 0.5, metalness = 0) => {
    const key = mode + hex + (mode === 'std' ? ':' + rough : '') + (metalness ? ':m' + metalness : '');
    if (hexCache.has(key)) return hexCache.get(key);
    const mm = mode === 'std' ? s(hex, rough) : mode === 'metal' ? m(hex, rough, metalness) : t(hex);
    hexCache.set(key, mm);
    return mm;
  };

  /* 铺装类共用一套颗粒材质：场地、园内、露台、园路原本各建一个（同色同贴图却四个 uuid），
     mergeByMaterial 合不起来 = 4 个 DrawCall×2 遍（颜色＋阴影）。v7.2 起全部走同一个实例。 */
  const paveGrain = grain(C.paving);

  const out = {
    C,
    byHex,
    ground: paveGrain,
    groundIn: paveGrain,
    rubber: grain(C.rubber),
    wall: byHex(C.wall),
    wallSide: byHex(C.wallAlt),
    roof: roofMat,
    roofAnnex: byHex(C.roofAnnex),
    roofDeck: paveGrain,
    deckRed: byHex(C.deckRed),
    win: s(C.glass, 0.42),
    fence: byHex(C.wall),
    canopy: byHex(C.gateCanopy),
    rail: byHex(C.white),
    white: byHex(C.white),
    path: paveGrain,
    frame: byHex(C.frame),
    vine: byHex(C.vine),
    seat: byHex(C.wood),
    seatTop: byHex(C.woodLight),
    soil: byHex(C.soil),
    pale: byHex(C.white),
    grilleBase: byHex(C.grilleBase),
    metal: byHex(C.metal),
    parasol: (hex) => s(hex, 0.55),
    ramp,
  };
  /* G6 剖切只切建筑：把这套材质打上标记，main.js 按标记克隆带 clippingPlanes 的副本。
     场地／铺装／橡胶／园路不参与——否则一剖就把半个园子削掉；屋顶露台地面也不切。 */
  const SITE_KEYS = new Set(['ground', 'groundIn', 'rubber', 'path', 'roofDeck']);
  for (const [k, v] of Object.entries(out)) {
    if (SITE_KEYS.has(k)) continue;
    if (v && v.isMaterial && v.userData) v.userData.clipBuilding = true;
  }
  return out;
}

/** 瓦垄间距从契约取（façade.roof.ribGap），取不到给 0.36 兜底 */
function F_RIB_GAP(scene) {
  return scene.facade?.roof?.ribGap;
}

/** 三色跑道材质：颜色全部来自契约 courtyard.runway.strips（绿·橙·蓝，自西向东） */
function runwayMats(scene, mats) {
  const strips = scene.courtyard?.runway?.strips || [];
  const nm = mats.ground.normalMap || null;
  const ns = (mats.ground.normalScale || new THREE.Vector2(0.35, 0.35)).clone();
  const tile = mats.ground.userData.tile;
  return strips.map((hex) => {
    const m = new THREE.MeshToonMaterial({
      color: new THREE.Color(hex), gradientMap: mats.ramp, side: THREE.DoubleSide,
      normalMap: nm, normalScale: ns,
    });
    m.userData.tile = tile;   // 跑道与橡胶地同一套颗粒，平齐
    return m;
  });
}

/**
 * 轴对齐长方体：以矩形 + 底标高 + 高度定位
 * radius 给了就按它圆（墙体体量走 round.massingRadius），没给按短边 11% 自动算。
 * 薄板半径过小时 roundedBox 会自己退回普通方块，UV 依旧按真实边长铺。
 */
function slab(r, y0, h, material, radius) {
  const w = Math.max(r.x2 - r.x1, 1e-4);
  const d = Math.max(r.z2 - r.z1, 1e-4);
  const g = roundedBox(w, h, d, radius);
  if (material.userData && material.userData.tile) worldUV(g, w, h, d, material.userData.tile);
  const m = new THREE.Mesh(g, material);
  m.position.set((r.x1 + r.x2) / 2, y0 + h / 2, (r.z1 + r.z2) / 2);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 建筑体量：圆角单独走 massingRadius（墙、塔、门房），一眼能看出"胖" */
function mass(r, y0, h, material) {
  return slab(r, y0, h, material, roundCfg().massingRadius);
}

/* ── 切糕底座（v7.8）──────────────────────────────────────────
   做「从桌上切下来的一块地」：边缘垂直切到底，侧面露出层理，顶面就是场地。
   旧做法是 0.44 m 三层薄板垫在下面（另加一块外挑 6 m 的铺装台），
   只占场地宽度的 0.7% —— 看上去是贴在桌上的一张纸，不是一块地。
   现在按契约 site.base 逐层往下堆，总厚 2.10 m（3.5%），落在参考图 3–8% 的区间。

   三条硬约束：
   1. 顶面必须停在 base.topY（−0.02）：场地板压在上面，所以建筑、人流、
      阴影、雾距一格都不用动 —— 这是「换底座不换模型」的前提；
   2. 外沿＝围墙外沿 + lip（0.35 m），墙脚不悬空；
   3. 每层按 inset 微收，侧边才有「一层叠一层」的层次，而不是一整块方糕。 */
export function plinthDepth(scene) {
  const B = scene.site?.base;
  if (!B || B.enabled === false) return 0;
  return (B.layers || []).reduce((s, l) => s + (l.thick || 0), 0);
}

/**
 * 切角矩形路径（v8.4 底座切削层）。
 * chamfer = [西南, 东南, 东北, 西北] 四个角沿两条边各切掉的长度，直接连成 45° 斜边 ——
 * 「正多边形稍微切一下」要的是**直线切面**，用圆弧只会读成「圆角」，看不出被削过。
 * Shape 平面取 (x, −z)，挤出后 rotateX(−90°) 正好落成 (x, y, z)。
 */
function chamferShape(r, chamfer) {
  const { x1, x2, z1, z2 } = r;
  const lim = Math.min(x2 - x1, z2 - z1) * 0.3;
  const [sw, se, ne, nw] = chamfer.map((c) => Math.max(0, Math.min(c, lim)));
  const yA = -z2, yB = -z1;
  const s = new THREE.Shape();
  s.moveTo(x1 + sw, yA);
  s.lineTo(x2 - se, yA);
  s.lineTo(x2, yA + se);
  s.lineTo(x2, yB - ne);
  s.lineTo(x2 - ne, yB);
  s.lineTo(x1 + nw, yB);
  s.lineTo(x1, yB - nw);
  s.lineTo(x1, yA + sw);
  s.closePath();
  return s;
}

function buildPlinth(scene, mats, site) {
  const B = scene.site?.base;
  if (!B || B.enabled === false || !Array.isArray(B.layers) || !B.layers.length) return null;
  const lip = B.lip ?? 0;
  const g = new THREE.Group();
  g.name = 'plinth';
  let y = B.topY ?? -0.02;
  for (const L of B.layers) {
    const t = L.thick || 0;
    if (t <= 0) continue;
    const i = L.inset ?? 0;
    const r = { x1: site.x1 - lip + i, x2: site.x2 + lip - i, z1: site.z1 - lip + i, z2: site.z2 + lip - i };
    // 顶层复用铺装材质：季节 tint 与雪覆盖能跟着走，裙边不会在冬天孤零零一条干边
    const m = L.material === 'ground' ? mats.ground : mats.byHex(L.color);
    if (Array.isArray(L.chamfer)) {
      // 切削层：八边形挤出（顶层不能切角 —— 围墙就站在它的外沿上）
      // 注意 ExtrudeGeometry 的总高是 depth + 2×bevelThickness，两端的倒角是额外长出来的
      const bv = Math.min(0.16, t * 0.3);
      const geo = new THREE.ExtrudeGeometry(chamferShape(r, L.chamfer), {
        depth: t, bevelEnabled: true, bevelSize: bv, bevelThickness: bv,
        bevelOffset: -bv, bevelSegments: 2,
      });
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, y - t - bv, 0);
      const mesh = new THREE.Mesh(geo, m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    } else {
      g.add(slab(r, y - t, t, m, L.radius ?? B.bevel ?? 0.08));
    }
    y -= t;
  }
  return g;
}

/* ── 实心坡面（G5.2）──────────────────────────────────────────
   旧做法是 4 张零厚度 quad/tri 拼出屋面：从山墙端看过去就是一条刀刃，
   光怎么打都不像木头。现在每坡一块厚 t 的圆角板，绕脊轴斜置、顶面正好
   落在原屋面上；两坡在脊部互相搭接 lap 把缝吃掉，脊瓦再压一道。
   山墙三角形退回墙平面、改用墙色做成实体 —— 山墙是墙，不是瓦。 */

let ROOF = {
  thickness: 0.32, bevel: 0.12, ridgeOverlap: 0.16, gableThickness: 0.18, gableBevel: 0.06,
  taper: [0.85, 1.25], curve: 1.55, eaveLip: 0.075, gableRound: 0.62, eaveThick: 0.26, eaveBevel: 0.12,
  slopeSegs: 12, waleGap: 0.36, waleRadius: 0,
};
export function setRoofSolid(cfg) { Object.assign(ROOF, cfg || {}); return ROOF; }
export function roofCfg() { return { ...ROOF }; }

/** 圆角矩形截面环（在 side × normal 平面内逆时针），返回 [sx, sy] 点列；点数 = 4×(seg+1) */
function roundedRing(a, b, r, seg = 3) {
  const ring = [];
  const arc = (cx, cy, rad, a0) => {
    for (let i = 0; i <= seg; i++) {
      const th = a0 + (Math.PI / 2) * (i / seg);
      ring.push([cx + rad * Math.cos(th), cy + rad * Math.sin(th)]);
    }
  };
  arc(a - r, b - r, r, 0);
  arc(-(a - r), b - r, r, Math.PI / 2);
  arc(-(a - r), -(b - r), r, Math.PI);
  arc(a - r, -(b - r), r, Math.PI * 1.5);
  return ring;
}

/**
 * 曲面厚瓦片（v8.4）—— 替换 v7.2 的「斜置圆角板」。
 *
 * 旧做法是两块 0.14 m 厚的平板绕脊斜置：从外面看就是两张纸搭成一个尖角，
 * 坡度是直的、脊是硬折线、板薄得在 92 m 视野下不足 2 px。
 *
 * 现在沿坡长扫掠一块圆角矩形截面：
 *   · 顶面曲线 y(s) = rise·(1−u)^curve + eaveLip·u^2.2 —— 近脊陡、近檐缓，末端上翘做卷边；
 *   · 板厚沿坡长按 taper 渐变，檐口更肥（奶油唇）；
 *   · 截面圆角 bevel、端面封口，所以从任何角度看都是有厚度的一块翻糖，不是两个相交的平面。
 *
 * origin＝脊线的水平位置 + **檐口标高**（不是脊标高：yOf 已经含 rise），
 * dir＝水平方向（脊→檐）、side＝沿脊方向。
 */
function creamSlope(half, rise, width, origin, dir, side, material, endDrop = null) {
  const t = ROOF.thickness;
  const bevel = Math.min(ROOF.bevel, t * 0.45);
  const curve = ROOF.curve ?? 1.55;
  const lip = ROOF.eaveLip ?? 0;
  const [tap0, tap1] = ROOF.taper || [1, 1];
  const lap = ROOF.ridgeOverlap;
  const N = Math.max(4, ROOF.slopeSegs ?? 10);
  const up = new THREE.Vector3(0, 1, 0);

  // 顶面高度（s 为离脊的水平距离，s<0 是往脊另一侧搭接的那一小截）
  const yOf = (s) => {
    if (s <= 0) return rise + (-s) * ((rise * curve) / half);        // 脊处切线外推
    const u = Math.min(1, s / half);
    return rise * Math.pow(1 - u, curve) + lip * Math.pow(u, 2.2);
  };

  const pos = [], uvs = [], cols = [], idx = [];
  /* 每块瓦板一个 ±2.5% 的明度微差（item 14）。种子取板的世界位置 —— 
     同一块板无论重建多少次都是同一个色，出图才可复现。
     整块板只有一个色（不再分顶点）：远看是一片片的「瓦」，不是脏斑。 */
  const tint = (() => {
    const sx = Math.round(origin.x * 100), sz = Math.round(origin.z * 100);
    let h = 2166136261 ^ (sx * 374761393) ^ (sz * 668265263) ^ (dir.x > 0.5 ? 1 : 2);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const r = ((h ^ (h >>> 16)) >>> 0) / 4294967295;          // 0..1
    const k = 1 + (r - 0.5) * 0.05;                            // ±2.5%
    return [k, k * (1 + (r - 0.5) * 0.012), k];                 // 色相略偏一点点，避免纯灰阶
  })();
  const eps = half * 1e-3;
  const R = [];
  let arcLen = 0;
  let prevC = null;

  for (let i = 0; i <= N; i++) {
    const s = -lap + ((half + lap) * i) / N;
    const y = yOf(s);
    const dy = (yOf(s + eps) - yOf(s - eps)) / (2 * eps);            // 坡度（负值向下）
    const C = origin.clone().addScaledVector(dir, s).setY(origin.y + y);
    if (prevC) arcLen += C.distanceTo(prevC);
    prevC = C;

    // 坡面法向：切向 = dir + up·dy，法向取与之垂直且朝上的一支
    const tg = dir.clone().multiplyScalar(1).addScaledVector(up, dy).normalize();
    const nn = up.clone().addScaledVector(dir, -dy).normalize();      // tg·nn = −dy + dy = 0

    const u = Math.max(0, Math.min(1, s / half));
    const tt = t * (tap0 + (tap1 - tap0) * u);
    const a = width / 2;
    const b = tt / 2;
    // 圆角从脊部 0.62b 渐大到檐口 0.95b：檐口截面接近椭圆，读出来是一个肥厚的圆唇
    const ring = roundedRing(a, b, Math.min(bevel, b * (0.62 + 0.33 * u)));
    R.push({ C, nn, tt, side, u });

    for (const [sx, sy] of ring) {
      const p = C.clone().addScaledVector(side, sx).addScaledVector(nn, sy - b);
      // 端部下沉：T 形交接时，被压在下面的那片屋面必须从端头往下沉，
      // 否则它会从上面那片屋面里钻出来（短翼与长翼交角那块「打结」就是这么来的）
      if (endDrop) {
        const k = Math.max(0, Math.min(1, (sx - (-width / 2)) / endDrop.len));
        if (k < 1) p.y -= endDrop.amount * (1 - k);
      }
      pos.push(p.x, p.y, p.z);
      cols.push(tint[0], tint[1], tint[2]);
      uvs.push((sx + a) / ((material.userData && material.userData.tile) || 1), arcLen / ((material.userData && material.userData.tile) || 1));
    }
  }

  const K = 4 * 4;   // roundedRing(a, b, r, 3) 的点数
  // 绕序：side×dir 的手性决定「(i,j)→(i,j+1)→(i+1,j+1)」是朝外还是朝里
  const flip = side.clone().cross(dir).y < 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < K; j++) {
      const j2 = (j + 1) % K;
      const A = i * K + j, B = i * K + j2, Cc = (i + 1) * K + j2, D = (i + 1) * K + j;
      if (flip) idx.push(A, B, Cc, A, Cc, D);
      else idx.push(A, Cc, B, A, D, Cc);
    }
  }
  // 两端封口（截面是凸多边形，扇形即可）
  for (const [i, positive] of [[0, false], [N, true]]) {
    let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < K; j++) {
      cx += pos[(i * K + j) * 3]; cy += pos[(i * K + j) * 3 + 1]; cz += pos[(i * K + j) * 3 + 2];
    }
    const ci = pos.length / 3;
    pos.push(cx / K, cy / K, cz / K);
    cols.push(tint[0], tint[1], tint[2]);
    uvs.push(0.5, 0.5);
    const order = positive === flip;
    for (let j = 0; j < K; j++) {
      const j2 = (j + 1) % K;
      const A = i * K + j, B = i * K + j2;
      if (order) idx.push(ci, A, B);
      else idx.push(ci, B, A);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 任意两点之间的圆棒（垂脊用）：半径固定、两端不封球，接缝靠相邻段重叠 */
function rodBetween(a, b, radius, material) {
  const len = a.distanceTo(b) * 1.06;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 10, 1), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  const axis = b.clone().sub(a).normalize();
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 圆脊：半圆截面的挤条 + 两端球头（v8.4，替换原 0.24 厚的硬脊瓦板） */
function ridgeBar(from, to, y, radius, material) {
  const g = new THREE.Group();
  const len = from.distanceTo(to);
  const mid = from.clone().add(to).multiplyScalar(0.5);
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 14, 1), material);
  cyl.position.copy(mid).setY(y);
  const axis = to.clone().sub(from).normalize();
  cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  cyl.castShadow = true;
  cyl.receiveShadow = true;
  g.add(cyl);
  for (const p of [from, to]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(radius, 14, 10), material);
    cap.position.copy(p).setY(y);
    cap.castShadow = true;
    cap.receiveShadow = true;
    g.add(cap);
  }
  return g;
}

/**
 * 圆形瓦帽（攒尖穹顶）：v8.5 给东端圆弧楼梯塔盖顶。
 *
 * 之前塔顶是一圈 0.62 m 高的白女儿墙＋一块平盖板：一块米色圆盘直接搁在长翼南坡上，
 * 一半插进瓦面、一半露在檐外，看起来像屋顶上贴了一张奶油饼。
 *
 * 现在换成一顶真瓦帽：
 *   · 剖面 y = yb + rise·(1−u^p)（u = r/Rb）：顶点斜率 0、越靠檐口越陡，
 *     读成一个圆润的穹顶而不是尖锥（尖顶在 Q 版里就是「纸折的」）；
 *   · 檐口立面走深瓦（0.46 m 厚檐，唇口外卷），白色只留在檐底 —— 
 *     檐口立面给奶白会变成一圈很宽的奶油脖套，把塔脖子吃掉；
 *   · UV 按「切向弧长 / 径向距离」铺：屋顶那张瓦垄法线贴图会自动变成**放射状瓦沟**，
 *     一条瓦沟从檐口收到宝顶，跟方屋面的瓦垄是同一套贴图、不新增贴图与 DrawCall。
 */
function roundTileCap(cx, cz, Rb, yb, rise, material, opts = {}) {
  const SEG = opts.seg ?? 96;
  const p = opts.p ?? 1.9;
  const thick = opts.thick ?? 0.46;
  const lip = opts.lip ?? 0.10;
  const N = opts.slopeSegs ?? 14;
  const soffitMat = opts.soffitMat ?? material;
  const clipX = opts.clipX ?? null;                // 被墙切掉的裁剪面（世界 x）
  const tile = (material.userData && material.userData.tile) || 1;

  const top = [];                                  // 宝顶 → 檐口
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    top.push([Rb * u, yb + rise * (1 - Math.pow(u, p))]);
  }
  const rim = [                                    // 檐口圆唇 → 檐底（深瓦）
    [Rb, yb],
    [Rb + lip, yb - thick * 0.22],
    [Rb + lip * 0.95, yb - thick * 0.66],
    [Rb + 0.03, yb - thick],
  ];
  const soffit = [                                 // 檐底（奶白）
    [Rb + 0.03, yb - thick],
    [0, yb - thick],
  ];

  const revolve = (prof, mat) => {
    const M = prof.length;
    const pos = [], uvs = [], idx = [];
    for (let i = 0; i <= SEG; i++) {
      const th = (i / SEG) * Math.PI * 2;
      const cs = Math.cos(th), sn = Math.sin(th);
      const arc = th * Rb;
      // 塔心与东外墙相切（x=16），帽檐挑出 0.5 m 会穿过山墙 —— 山墙就从帽子里戳出来一块。
      // 越过墙面的那一段不裁掉，而是把半径压到「刚好触到墙面」，帽檐在东侧自然死进墙里，
      // 檐口线在平面上的投影变成「一段圆弧 + 一段弦」，不会留下断面与缝隙。
      let sc = 1;
      if (clipX !== null && cs > 0.02) {
        const dmax = clipX - cx;
        const reach = Rb * cs;
        if (reach > dmax) sc = Math.max(0.35, dmax / reach);
      }
      for (let j = 0; j < M; j++) {
        const [r0, y] = prof[j];
        const r = r0 * sc;
        pos.push(cx + r * cs, y, cz + r * sn);
        uvs.push(arc / tile, (Rb - r) / tile);     // u 走切向（瓦沟沿径向）、v 走径向
      }
    }
    for (let i = 0; i < SEG; i++) {
      for (let j = 0; j < M - 1; j++) {
        const A = i * M + j, B = i * M + j + 1, Cc = (i + 1) * M + j + 1, D = (i + 1) * M + j;
        idx.push(A, Cc, B, A, D, Cc);              // 绕序使法线朝外：剖面 a>0（向外）取反
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  const g = new THREE.Group();
  g.name = 'towerCap';
  g.add(revolve(top, material));
  g.add(revolve(rim, material));
  g.add(revolve(soffit, soffitMat));
  return g;
}

/**
 * 山墙填充：三角形做成带 bevel 的实体，从可见平面 plane 往里挤 thick。
 * inward = +1 表示实体往坐标轴正方向长，−1 反之。
 * ridge='x' 时三角形铺在 X 平面（from/to 是 z），'z' 时铺在 Z 平面（from/to 是 x）。
 *
 * v8.4 修正：山墙的上缘必须**跟着屋面的下垂曲线**走。原来是一条从檐口到脊的直线，
 * 而屋面 y=rise·(1−u)^curve 是往下凹的（curve>1 时恒低于直线），
 * 于是直边从瓦面里戳出来，转角处露出一块米色三角，读起来像屋顶破了个洞。
 * 现在按同一条 profile 采样，再整体缩进 INSET，让瓦板把它压住。
 */
function gableFill(ridge, plane, inward, from, to, yEave, yTop, thick, bevel, material, oh = 0, capMat = null) {
  const s = new THREE.Shape();
  const cx = (from + to) / 2;
  const halfW = (to - from) / 2;
  const halfRoof = halfW + oh;                 // 与 creamSlope 同一个 half
  const rise = yTop - yEave;
  const curve = ROOF.curve ?? 1.55;
  const lip = ROOF.eaveLip ?? 0;
  const INSET = Math.min(0.1, thick * 0.6);    // 缩进瓦板顶面之下
  const yAt = (dx) => {
    const u = Math.min(1, dx / halfRoof);
    return yEave + rise * Math.pow(1 - u, curve) + lip * Math.pow(u, 2.2) - INSET;
  };
  // 顶端抹圆的切除长度：沿 profile 从脊往两侧量 gableRound
  const rc = Math.min(ROOF.gableRound ?? 0, halfW * 0.6);
  const N = 8;
  const pts = [];
  for (let i = 0; i <= N; i++) pts.push([halfW * (i / N), yAt(halfW * (i / N))]);  // dx: 0 → halfW
  let arc = 0, dxc = rc;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (arc + d >= rc) {
      const k = (rc - arc) / d;
      dxc = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k;
      break;
    }
    arc += d;
  }
  dxc = Math.min(dxc, halfW * 0.9);

  s.moveTo(from, yEave);
  s.lineTo(to, yEave);
  // 右坡上行：dx 由 halfW 收到 dxc
  for (const [dx, y] of pts) { if (dx > dxc) s.lineTo(cx + dx, y); }
  s.lineTo(cx + dxc, yAt(dxc));
  s.quadraticCurveTo(cx, yAt(0), cx - dxc, yAt(dxc));      // 顶点二次曲线抹圆
  for (let i = pts.length - 1; i >= 0; i--) { const [dx, y] = pts[i]; if (dx > dxc) s.lineTo(cx - dx, y); }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: thick, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
    bevelOffset: -bevel, bevelSegments: 2, curveSegments: 5,
  });
  const m = new THREE.Mesh(geo, material);
  if (ridge === 'x') {
    geo.rotateY(-Math.PI / 2);          // Shape 的 x 当世界 z 用，挤出方向变成 −X
    m.position.x = inward > 0 ? plane + thick : plane;
  } else {
    m.position.z = inward > 0 ? plane : plane - thick;
  }
  m.castShadow = true;
  m.receiveShadow = true;

  // 垂脊（v8.4.1）：沿山墙上缘压一道深色圆条。
  // 垂脊是中式瓦顶在山墙上的收头，缺了它，薄薄一片山墙从屋面上立起来就是一根「白鳍」；
  // 压上圆条之后读成「有压顶的山墙」，转角与主体屋顶才是同一套语言。
  const g = new THREE.Group();
  g.add(m);
  if (capMat) {
    const mid = plane + (inward * thick) / 2;
    const cr = Math.max(0.09, thick * 0.62);
    const lift = thick * 0.08;             // 圆条略高于山墙上缘，才看得见
    const P = (dx, y) => (ridge === 'x'
      ? new THREE.Vector3(mid, y, cx + dx)
      : new THREE.Vector3(cx + dx, y, mid));
    for (const sgn of [1, -1]) {
      let prev = null;
      for (let i = 0; i <= N; i++) {
        const cur = P(sgn * pts[i][0], pts[i][1] + lift);
        if (prev) g.add(rodBetween(prev, cur, cr, capMat));
        prev = cur;
      }
    }
  }
  return g;
}

/**
 * 双坡屋面（实心）。ridge='x' 表示屋脊沿 X（跨度在 Z 向），'z' 则反之。
 * yEave = 檐口标高（墙顶），rise = 脊相对檐口的高差。
 * gableMat 是山墙填充色（跟随该体块的墙色，不是瓦色）。
 */
function gableRoof(r, yEave, rise, material, ridge = 'x', oh = CONST.overhang, eaveMat = material, gableMat = material, waleSkip = 0, endDrop = null, gableSkip = 0) {
  const g = new THREE.Group();
  const { x1, x2, z1, z2 } = r;
  const yTop = yEave + rise;

  // 山墙端（沿脊方向）只出挑 oh 的一半：0.6 m 的悬山出梢配上 0.44 厚的瓦板，
  // 从侧面看就是一块悬空的方块伸出去（俗称鸭嘴）。檐口方向仍保留 0.6 m 遮雨。
  const og = oh * 0.22;
  if (ridge === 'x') {
    const zc = (z1 + z2) / 2;
    const half = (z2 - z1) / 2 + oh;                       // 脊→檐的水平投影
    const width = x2 - x1 + 2 * og;
    // origin 的 y 取檐口标高：yOf(s) 本身就是「离檐口的高度」，脊处 = rise。
    // v8.4 最初误传 yTop，整片屋面因此比檐口高出一整个 rise——
    // 主楼浮起 1.8 m、分楼浮起 2.9 m，屋檐下能直接看见山墙的尖，
    // 分楼的屋脊圆条悬在屋顶与墙顶之间的空档里，像一根伸出来的棍子。
    const origin = new THREE.Vector3((x1 + x2) / 2, yEave, zc);
    const side = new THREE.Vector3(1, 0, 0);
    for (const s of [1, -1]) {
      const dir = new THREE.Vector3(0, 0, s);
      g.add(creamSlope(half, rise, width, origin, dir, side, material, endDrop));
      if (ROOF.waleRadius > 0) pushWales(origin, dir, side, half, rise, width, ROOF.waleGap ?? 0.36, ROOF.waleRadius, material, waleSkip);
    }
    if (gableSkip !== 1) g.add(gableFill('x', x1, +1, z1, z2, yEave, yTop, ROOF.gableThickness, ROOF.gableBevel, gableMat, oh, material));
    if (gableSkip !== 2) g.add(gableFill('x', x2, -1, z1, z2, yEave, yTop, ROOF.gableThickness, ROOF.gableBevel, gableMat, oh, material));
  } else {
    const xc = (x1 + x2) / 2;
    const half = (x2 - x1) / 2 + oh;
    const width = z2 - z1 + 2 * og;
    const origin = new THREE.Vector3(xc, yEave, (z1 + z2) / 2);
    const side = new THREE.Vector3(0, 0, 1);
    for (const s of [1, -1]) {
      const dir = new THREE.Vector3(s, 0, 0);
      g.add(creamSlope(half, rise, width, origin, dir, side, material, endDrop));
      if (ROOF.waleRadius > 0) pushWales(origin, dir, side, half, rise, width, ROOF.waleGap ?? 0.36, ROOF.waleRadius, material, waleSkip);
    }
    if (gableSkip !== 1) g.add(gableFill('z', z1, +1, x1, x2, yEave, yTop, ROOF.gableThickness, ROOF.gableBevel, gableMat, oh, material));
    if (gableSkip !== 2) g.add(gableFill('z', z2, -1, x1, x2, yEave, yTop, ROOF.gableThickness, ROOF.gableBevel, gableMat, oh, material));
  }
  // 檐板：压住墙顶并给檐口一道白边（檐底是奶白，不是深灰）；v8.4 加厚，
  // 让瓦板有一个能承接的白唇，而不是一条 6 cm 的细线
  const et = ROOF.eaveThick ?? CONST.eaveThick;
  // 檐口方向要收进 EI：瓦板的端面就在 s=half 这个平面上，檐板若铺到同一个平面，
  // 两个面完全共面，从外面看就是一条抖动的白刀片从瓦下戳出来。
  // 收进 EI 之后瓦板把白唇盖住，只从下方看见一道奶白，这才是「白唇」。
  const EI = 0.16;
  const er = ridge === 'x'
    ? { x1: x1 - og, x2: x2 + og, z1: z1 - oh + EI, z2: z2 + oh - EI }
    : { x1: x1 - oh + EI, x2: x2 + oh - EI, z1: z1 - og, z2: z2 + og };
  g.add(slab(er, yEave - et, et, eaveMat, ROOF.eaveBevel ?? CONST.eaveBevel));
  return g;
}

/** 平屋顶 + 一圈女儿墙 */
function flatRoof(r, yTop, material, parapet = CONST.parapet) {
  const g = new THREE.Group();
  g.add(slab(r, yTop - 0.05, 0.16, material));
  const t = CONST.wallThick;
  const segs = [
    { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + t },
    { x1: r.x1, x2: r.x2, z1: r.z2 - t, z2: r.z2 },
    { x1: r.x1, x2: r.x1 + t, z1: r.z1, z2: r.z2 },
    { x1: r.x2 - t, x2: r.x2, z1: r.z1, z2: r.z2 },
  ];
  for (const s of segs) g.add(slab(s, yTop, parapet, material));
  return g;
}

/** 立面开窗：给定墙面朝向与开间区间，均匀布置 1~2 扇 */
function addWindows(group, opts, material) {
  const { face, fixed, from, to, yBase, span } = opts;
  const width = to - from;
  if (width < 1.2) return;
  const n = width > 7.2 ? 2 : 1;
  const ww = Math.min(2.3, (width / n) * 0.56);
  const wh = Math.min(CONST.winHeight, span - CONST.winSill - 0.35);
  if (wh < 0.6) return;
  const y = yBase + CONST.winSill + wh / 2;

  for (let i = 0; i < n; i++) {
    const c = from + (width / n) * (i + 0.5);
    let m;
    if (face === 's' || face === 'n') {
      const z = fixed + (face === 's' ? CONST.winThick : -CONST.winThick);
      m = new THREE.Mesh(roundedBox(ww, wh, CONST.winThick * 2), material);
      m.position.set(c, y, z);
    } else {
      const x = fixed + (face === 'e' ? CONST.winThick : -CONST.winThick);
      m = new THREE.Mesh(roundedBox(CONST.winThick * 2, wh, ww), material);
      m.position.set(x, y, c);
    }
    m.castShadow = false;
    m.receiveShadow = false;
    group.add(m);
  }
}

/**
 * 短翼（三层实墙段）：东北角被圆弧楼梯塔切掉一块，
 * 轮廓按「矩形 − 1/4 圆」走，这样塔的弧面才露得出来。
 * 形参 z1 为北端（更小的 z），z2 为南端。
 */
function shortWingShape(r, tower) {
  const { x1, x2, z1, z2 } = r;
  const [cx, cz] = tower.center;
  const rad = tower.radius;
  const dxx = x2 - cx;                                   // 东墙到圆心的东西距
  const dzA = Math.sqrt(Math.max(rad * rad - dxx * dxx, 0));
  const zA = cz + dzA;                                    // 圆与东墙 x2 的南交点
  if (zA <= z1) return null;                              // 圆够不到，退回矩形
  const dxB = Math.sqrt(Math.max(rad * rad - (z1 - cz) ** 2, 0));
  const xB = cx - dxB;                                    // 圆与北墙 z1 的西交点

  const s = new THREE.Shape();                            // shape 平面 y = -z
  s.moveTo(x1, -z2);
  s.lineTo(x2, -z2);
  s.lineTo(x2, -zA);
  s.absarc(cx, -cz, rad, Math.atan2(cz - zA, dxx), -Math.PI, true);
  s.lineTo(xB, -z1);
  s.lineTo(x1, -z1);
  s.lineTo(x1, -z2);
  return s;
}

/** 把俯视轮廓挤出成立体（y0 起，高 h） */
function extrudeShape(shape, y0, h, material) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h, bevelEnabled: true, bevelSize: CONST.eaveBevel, bevelThickness: CONST.eaveBevel,
    bevelOffset: -CONST.eaveBevel, bevelSegments: 2, curveSegments: 32,
  });
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, material);
  m.position.y = y0;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/* ── G4 表皮构件（窗、栏板、半圆外凸段、瓦垄）───────────────── */

/** 批量实例化同一个单位盒：items = [{pos:[x,y,z], scale:[sx,sy,sz], rot?:[rx,ry,rz]}] */
/**
 * 批量同材质小件：窗框、玻璃、栏板竖杆、木格栅、瓦垄。
 *
 * G5.1 起改为**逐个建圆角盒**而不是 InstancedMesh：单位盒按实例缩放会把圆角
 * 非等比拉成椭球（2.5 m 长的窗框端头会鼓成球），做不出正确的圆角。
 * 逐个建完交给末尾 mergeByMaterial 按材质合批，合并后同样是一人一个 DrawCall，
 * 代价只是三角面（每件约 300 面，全场合计仍在预算内）。
 */
function instanced(root, items, material, cast = false) {
  if (!items || !items.length) return null;
  for (const it of items) {
    const [sx, sy, sz] = it.scale;
    const m = new THREE.Mesh(roundedBox(sx, sy, sz), material);
    m.position.set(it.pos[0], it.pos[1], it.pos[2]);
    m.rotation.set(...(it.rot || [0, 0, 0]));
    m.castShadow = cast;
    m.receiveShadow = true;
    root.add(m);
  }
  return null;
}

/** 立面坐标系：u 沿墙、v 竖直、n 出墙 → 世界位置与尺寸 */
function faceFrame(face, fixed, sgn) {
  return (u, v, n, su, sv, sn) =>
    face === 's' || face === 'n'
      ? { pos: [u, v, fixed + sgn * n], scale: [su, sv, sn] }
      : { pos: [fixed + sgn * n, v, u], scale: [sn, sv, su] };
}

/** 一扇横向长窗：近黑粗框＋竖梃＋横档＋玻璃（框料外凸半个框厚） */
function pushWindow(out, face, fixed, c, yc, W) {
  const sgn = face === 's' || face === 'e' ? 1 : -1;
  const put = faceFrame(face, fixed, sgn);
  const fw = W.frameWidth, dep = W.frameDepth, ww = W.width, wh = W.height;
  const n = dep * 0.5;
  const bar = (u, v, su, sv, off = n) => out.frame.push(put(u, v, off, su, sv, dep));
  bar(c, yc - wh / 2 + fw / 2, ww, fw);          // 下框
  bar(c, yc + wh / 2 - fw / 2, ww, fw);          // 上框
  bar(c - ww / 2 + fw / 2, yc, fw, wh);          // 左框
  bar(c + ww / 2 - fw / 2, yc, fw, wh);          // 右框
  for (let i = 1; i <= W.mullions; i++) {
    bar(c - ww / 2 + (ww * i) / (W.mullions + 1), yc, fw * 0.78, wh - 2 * fw, n - 0.004);
  }
  for (let j = 1; j <= W.transoms; j++) {
    bar(c, yc - wh / 2 + (wh * j) / (W.transoms + 1), ww - 2 * fw, fw * 0.78, n - 0.004);
  }
  out.glass.push(put(c, yc, dep * 0.1, ww - 2 * fw, wh - 2 * fw, dep * 0.24));
}

/** 一段栏板：下沿实板＋竖向密栏杆＋扶手。axis='x' 沿 x 走（fixed 是 z），'z' 反之 */
function pushBalustrade(out, B, run) {
  const { axis, fixed, from, to, y0 } = run;
  const len = to - from;
  if (len <= 0.2) return;
  const mid = (from + to) / 2;
  const put = (u, v, su, sv) =>
    axis === 'x'
      ? { pos: [u, v, fixed], scale: [su, sv, B.thickness] }
      : { pos: [fixed, v, u], scale: [B.thickness, sv, su] };
  out.rail.push(put(mid, y0 + B.panel / 2, len, B.panel));
  out.rail.push(put(mid, y0 + B.height - B.rail / 2, len, B.rail));
  const hBar = B.height - B.panel - B.rail;
  for (let u = from + B.gap; u <= to - B.gap * 0.5; u += B.gap) {
    out.rail.push(put(u, y0 + B.panel + hBar / 2, B.baluster, hBar));
  }
}

/** 半圆形白色外凸段：半圆楼板＋下沿实板＋扶手＋沿弧竖杆（向南外凸一个半径） */
function addPod(root, mats, B, pod, cx, cz, y0, out) {
  const r = pod.radius;
  const shell = (radius, h, y, mat) => {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, h, 40, 1, true, -Math.PI / 2, Math.PI),
      mat
    );
    m.position.set(cx, y, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  };
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(r + 0.03, r + 0.03, 0.2, 40, 1, false, -Math.PI / 2, Math.PI),
    mats.wallSide
  );
  disc.position.set(cx, y0 - 0.1, cz);
  disc.receiveShadow = true;
  root.add(disc);
  shell(r, B.panel, y0 + B.panel / 2, mats.white);
  shell(r, B.rail, y0 + B.height - B.rail / 2, mats.white);
  const hBar = B.height - B.panel - B.rail;
  for (let a = -Math.PI / 2 + 0.07; a <= Math.PI / 2 - 0.02; a += B.gap / r) {
    out.rail.push({
      pos: [cx + r * Math.sin(a), y0 + B.panel + hBar / 2, cz + r * Math.cos(a)],
      scale: [B.baluster, hBar, B.baluster],
    });
  }
}

/** 坡屋面瓦垄：沿坡向铺细棱，屋面看起来是中式小瓦而不是一块平板 */
/**
 * 屋面瓦垄（v8.4 重写）：沿**曲面**分段摆放的圆条，而不是按直线坡长算的长方棒。
 * 旧写法用 atan2(rise, half) 的定角、按 hypot(half, rise) 的定长，屋面一旦做成曲面，
 * 棒的两头就会从瓦面里穿出来（v8.3 的图上能看到一条条白线穿过屋面）。
 * 现在每垄拆成 SEG 段，每段起点终点都取在曲面上，用圆柱连接 —— 2000 多段合并成
 * 同一个 InstancedMesh，仍然只花 1 个 DrawCall。
 */
let WALES = [];
function pushWales(origin, dir, side, half, rise, width, gap, radius, mat, skip = 0) {
  const curve = ROOF.curve ?? 1.55, lip = ROOF.eaveLip ?? 0, lap = ROOF.ridgeOverlap;
  const yOf = (s) => (s <= 0
    ? rise + (-s) * ((rise * curve) / half)
    : rise * Math.pow(1 - Math.min(1, s / half), curve) + lip * Math.pow(Math.min(1, s / half), 2.2));
  const SEG = 3;
  const at = (s, sx) => origin.clone().addScaledVector(dir, s).addScaledVector(side, sx).addScaledVector(new THREE.Vector3(0, 1, 0), yOf(s) + 0.012);
  for (let sx = -width / 2 + gap * 0.5 + skip; sx <= width / 2; sx += gap) {
    for (let i = 0; i < SEG; i++) {
      const end = half - radius * 1.6;
      const s0 = -lap + ((end + lap) * i) / SEG;
      const s1 = -lap + ((end + lap) * (i + 1)) / SEG;
      WALES.push({ a: at(s0, sx), b: at(s1, sx), r: radius, mat });
    }
  }
}

/**
 * 把所有瓦垄焊成一块 BufferGeometry，同材质合批 —— 瓦垄是静态的，没必要为此多花 DrawCall。
 * 每段是一个 8 边开口圆柱 + 两个端盖，端点都取在曲面上。
 */
function waleGeometry(items) {
  const RM = 6, TAU2 = Math.PI * 2;
  const pos = [], nor = [], uv = [], idx = [], cols = [];
  const up0 = new THREE.Vector3(0, 1, 0);
  const d = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  let base = 0;
  for (const it of items) {
    d.copy(it.b).sub(it.a).normalize();
    u.crossVectors(d, up0);
    if (u.lengthSq() < 1e-6) u.set(1, 0, 0);
    u.normalize();
    v.crossVectors(u, d).normalize();
    const len = it.a.distanceTo(it.b) * 1.02;
    const mid = it.a.clone().add(it.b).multiplyScalar(0.5);
    for (const t of [-1, 1]) {
      const c = mid.clone().addScaledVector(d, (len / 2) * t);
      for (let k = 0; k < RM; k++) {
        const th = (k / RM) * TAU2, nx = Math.cos(th), ny = Math.sin(th);
        const p = c.clone().addScaledVector(u, nx * it.r).addScaledVector(v, ny * it.r);
        pos.push(p.x, p.y, p.z);
        nor.push(u.x * nx + v.x * ny, u.y * nx + v.y * ny, u.z * nx + v.z * ny);
        uv.push(k / RM, (t + 1) / 2);
        /* 分件线（v8.8 item 15）：瓦垄根部（最下面 2 个顶点）压到 0.62 ——
           一条沿垄走的深色压线，把「垄」和「瓦面」分开。零几何、零 DrawCall，
           只是顶点色。根部那一圈本来就在阴影里，压暗后读作瓦口搭接的缝。 */
        const down = Math.min(1, Math.max(0, -ny));          // 1 = 正下方
        const kk = 1 - 0.38 * Math.pow(down, 2.2);
        cols.push(kk, kk, kk);
      }
    }
    for (let k = 0; k < RM; k++) {
      const k2 = (k + 1) % RM;
      const a0 = base + k, a1 = base + k2, b0 = base + RM + k, b1 = base + RM + k2;
      idx.push(a0, b1, b0, a0, a1, b1);
    }
    // 两端封口（扇形）
    for (const t of [-1, 1]) {
      const c = mid.clone().addScaledVector(d, (len / 2) * t);
      const ci = pos.length / 3;
      pos.push(c.x, c.y, c.z);
      nor.push(d.x * t, d.y * t, d.z * t);
      cols.push(1, 1, 1);
      uv.push(0.5, 0.5);
      const ring = base + (t < 0 ? 0 : RM);
      for (let k = 0; k < RM; k++) {
        const k2 = (k + 1) % RM;
        if (t < 0) idx.push(ci, ring + k2, ring + k);
        else idx.push(ci, ring + k, ring + k2);
      }
    }
    base += RM * 2 + 2;             // 环点 2×RM ＋ 两端盖中心各 1
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  return g;
}

/** 把收集到的瓦垄按材质分组、焊成实体并交给 mergeByMaterial 合批 */
function flushWales(root) {
  if (!WALES.length) return;
  const groups = new Map();
  for (const w of WALES) {
    if (!groups.has(w.mat.uuid)) groups.set(w.mat.uuid, { mat: w.mat, list: [] });
    groups.get(w.mat.uuid).list.push(w);
  }
  for (const { mat, list } of groups.values()) {
    const mesh = new THREE.Mesh(waleGeometry(list), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'roofWales';
    root.add(mesh);
  }
  WALES = [];
}

/**
 * G4 性能：静态盒子按材质合批。
 * 场景里有上千个小盒子（窗框、栏板竖杆、围墙竖板都是实例化的，但墙体/屋面/道具仍是独立 Mesh），
 * 全部按材质并成一个 BufferGeometry，DrawCall 从 450+ 压到材质数量级。
 * InstancedMesh 原样保留。
 */
/**
 * 按材质合批。**v8.7 起是 async**：这一步是首屏最长的一个任务（实测 650 ms），
 * 因为它要把 300 多个网格逐个 clone → 应用世界矩阵 → 转非索引 → 合并。
 * 现在把它按网格切片，每 40 个让出一次帧，长任务降到 100 ms 量级。
 * stage 不传就是同步语义（内部仍然 await，但 resolve 立刻发生）。
 */
async function mergeByMaterial(root, stage = null) {
  root.updateMatrixWorld(true);

  /* 先把要处理的网格收集出来（traverse 本身很轻），再分块烘焙 —— 
     不能在 traverse 里 await，那样闭包里拿着半个 groups 反而更乱。 */
  const targets = [];
  const keep = [];
  root.traverse((o) => {
    if (o.isInstancedMesh) keep.push(o);
    else if (o.isMesh && o.geometry) targets.push(o);
  });

  const groups = new Map();
  /* 按**时间预算**让出（不是按下标取模）：每段干满 12 ms 才交还一次控制权。
     按下标切（比如每 40 个）在 6144 个网格上会让出 150 次，而每次让出本身
     要等一帧 —— 实测反而把构建从 1.3 s 拖到 2.0 s。按时间切，快的地方一次跑完，
     慢的地方自然切得碎。 */
  const BUDGET = 12;
  let sliceStart = performance.now();
  for (let i = 0; i < targets.length; i++) {
    const o = targets[i];
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    // uv 必须留下：G4.2 的颗粒/瓦垄法线全挂在 UV 上，删了就全白
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const n = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    /* 材质开了顶点色，几何就必须都有 color —— 否则合批后同一份着色器里
       有的顶点带色有的不带，three 会按「没有」处理（整块变黑）。
       圆脊、瓦垄、塔帽这些没有色差的几何补白，等于原色。 */
    if (o.material && o.material.vertexColors && !g.attributes.color) {
      const n = g.attributes.position.count;
      const arr = new Float32Array(n * 3).fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    const key = o.material.uuid;
    if (!groups.has(key)) groups.set(key, { mat: o.material, geos: [] });
    groups.get(key).geos.push(g);
    if (stage && performance.now() - sliceStart > BUDGET) {
      await stage(null, 80 + (i + 1) / targets.length * 5);   // 只推进度条，不刷文字
      sliceStart = performance.now();
    }
  }

  const out = new THREE.Group();
  out.name = 'greybox';
  const list = [...groups.values()];
  for (let i = 0; i < list.length; i++) {
    const { mat, geos } = list[i];
    const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!g) continue;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    out.add(m);
    if (stage && performance.now() - sliceStart > BUDGET) {
      await stage(null, 85 + (i + 1) / list.length * 3);
      sliceStart = performance.now();
    }
  }
  for (const o of keep) out.add(o);
  return out;
}

/* ── 主构建 ─────────────────────────────────────────────── */
/**
 * 构建整个灰盒。**v8.7 起是 async**：内部分成 6 段，每段之间 `await stage()`，
 * 让主线程把控制权交回浏览器 —— 否则「构建 + 合批」是一个 600 ms 的长任务，
 * 首屏进度条会在这 600 ms 里冻住，反而像卡死。
 * stage 由调用方给（main.js 里是「更新进度 → requestIdleCallback」），
 * 不传就是同步语义，行为与以前完全一致。
 */
export async function buildGreyBox(scene, opts = {}) {
  const stage = opts.onStage || (() => {});
  await stage('几何 · 材质贴图', 58);
  const mats = makeMats(scene);
  // 实心屋面参数全部来自 style.render.roofSolid；瓦垄间距与条径沿用 facade.roof
  // ?wale=0 关瓦垄（debug）：排查「瓦垄 vs 瓦面」的 z-fighting 时用
  /* 低挡不出瓦垄：瓦垄是「沿坡扫掠的 6 边小圆柱」，整盘加起来 4 万多面，
     而低挡本来就在 1/3 像素密度下看，垄也糊成一片。opts.wales === false 时归零。 */
  const waleUrl = (() => { try { return new URLSearchParams(location.search).get('wale') === '0' ? 0 : 1; } catch { return 1; } })();
  const waleMul = opts.wales === false ? 0 : waleUrl;
  setRoofSolid({
    ...(scene.style?.render?.roofSolid || {}),
    waleGap: scene.facade?.roof?.ribGap ?? 0.36,
    waleRadius: (scene.facade?.roof?.ribSize ?? 0.034) * 1.5 * waleMul,
  });
  const F = scene.facade;                       // G4 表皮做法（尺寸与色值全部来自契约）
  const B = F.balustrade;                       // 白色栏板＋半圆外凸段
  const skin = { frame: [], glass: [], rail: [], wood: [] };  // 实例化缓存，末尾一次性提交
  const root = new THREE.Group();
  root.name = 'greybox';

  const bd = scene.site.boundary;                 // { x:[..], z:[..] }
  const site = { x1: Math.min(...bd.x), x2: Math.max(...bd.x), z1: Math.min(...bd.z), z2: Math.max(...bd.z) };
  const main = scene.buildings.find((b) => b.id === 'building.main');
  const annex = scene.buildings.find((b) => b.id === 'building.annex');

  /* 地面：园内浅灰混凝土，内院铺灰色橡胶颗粒 */
  // 底座（v7.8）：围墙外沿即底座外沿，往下 5 层地质剖面 —— 见 buildPlinth()
  const plinth = buildPlinth(scene, mats, site);
  if (plinth) root.add(plinth);
  root.add(slab(site, -0.02, 0.02, mats.groundIn));
  {
    const cz = scene.zones.find((z) => z.id === 'zone.courtyard');
    if (cz) root.add(slab(R(cz.rect), 0.004, 0.014, mats.rubber));   // 橡胶地面浮在混凝土之上
  }

  /* 地形（v8.3）：**必须在铺装之后、一切绿化之前**建。
     草地台只长在活动场地之外（scene.terrain.pads），台面在场地边缘处高度归零，
     所以内院、前庭、园路、车棚一毫米没抬；台高 0.2–0.4 m 读出来的是「下沉的活动场」。
     后面所有人（乔木、池沿、转角绿篱、地被）都用 terrain.yAt 落位。
     opts.noLawn（?lawn=0）只给出对比图用：整体退回 v8.2 的平地状态。 */
  await stage('几何 · 底座与铺装', 64);
  const terrain = opts.noLawn
    ? { yAt: () => 0, pads: [], mesh: null }
    : buildTerrain(root, scene, mats);
  await stage('几何 · 地形起伏', 68);
  /* 层高推算（全部来自契约） */
  const fh = main.floorHeight;
  const floorY = (lv) =>
    lv <= 1 ? 0 : Array.from({ length: lv - 1 }, (_, i) => fh[Math.min(i, fh.length - 1)]).reduce((a, b) => a + b, 0);
  const mainTop = floorY(main.floors + 1);        // 墙顶 / 檐口

  /* ── 主楼：长翼 + 短翼（短翼三层南段是露台） ── */
  const wings = Object.fromEntries(main.wings.map((w) => [w.id, R(w.rect)]));
  const long = wings['wing.long'];
  const short = wings['wing.short'];

  // 长翼：北侧房间实体 + 南侧 2.2 m 开敞外廊（实景是有进深的外廊，不是实墙）
  const COR = main.corridor.width;
  const stairHall = R(scene.rooms.find((r) => r.id === 'room.main.1F.stair').rect);
  const towerHall = R(scene.rooms.find((r) => r.id === 'room.main.1F.tower').rect);
  const longSolid = { ...long, z2: long.z2 - COR };
  root.add(mass(longSolid, 0, mainTop, mats.wall));
  root.add(mass({ x1: long.x1, x2: stairHall.x2, z1: longSolid.z2, z2: long.z2 }, 0, mainTop, mats.wall)); // 西北楼梯厅，实体到南墙
  root.add(mass({ x1: towerHall.x1, x2: long.x2, z1: longSolid.z2, z2: long.z2 }, 0, mainTop, mats.wall)); // 东端塔厅

  // 短翼：西侧房间实体 + 东侧 2.2 m 开敞外廊；3F 只有北段有房（大一班），南段是露台
  const deck = R(scene.rooms.find((r) => r.id === 'deck.play3f').rect);
  const shortSolid = { ...short, z2: deck.z1 };
  const deckY = floorY(3);
  const shortWallX2 = short.x2 - COR;
  root.add(mass({ ...short, x2: shortWallX2 }, 0, deckY, mats.wall));
  root.add(mass({ ...shortSolid, x2: shortWallX2 }, 0, mainTop, mats.wall));

  // 勒脚：墙面下 0.42 m 压一道米黄，比墙面出 20 mm（白墙的分层感全靠这一道）
  {
    const p = F.wall.plinth;
    const bodies = [
      longSolid,
      { x1: long.x1, x2: stairHall.x2, z1: longSolid.z2, z2: long.z2 },
      { x1: towerHall.x1, x2: long.x2, z1: longSolid.z2, z2: long.z2 },
      { x1: short.x1, x2: shortWallX2, z1: short.z1, z2: shortSolid.z2 },
      { x1: short.x1, x2: shortWallX2, z1: shortSolid.z2, z2: short.z2 },
    ];
    for (const r of bodies) {
      // 勒脚跟着体量一起圆（半径被短边一半自动封顶到 21 cm），否则 35 cm 的墙会从 4.6 cm 的勒脚上"胖"出来
      root.add(slab({ x1: r.x1 - 0.02, x2: r.x2 + 0.02, z1: r.z1 - 0.02, z2: r.z2 + 0.02 }, 0, p, mats.wallSide, roundCfg().massingRadius));
    }
  }

  // 外廊楼板（2F / 3F；1F 走廊直接落地）
  for (const lv of [2, 3]) {
    root.add(slab({ x1: stairHall.x2, x2: towerHall.x1, z1: longSolid.z2, z2: long.z2 }, floorY(lv) - 0.2, 0.22, mats.wallSide));
    root.add(slab({ x1: shortWallX2, x2: short.x2, z1: short.z1, z2: lv === 3 ? deck.z1 : deck.z2 }, floorY(lv) - 0.2, 0.22, mats.wallSide));
  }
  // 露台面比 2F 顶板高 12 mm，避开共面 z-fighting
  root.add(slab(deck, deckY - CONST.slabThick + 0.012, CONST.slabThick, mats.roofDeck)); // 露台地面

  // 露台栏板（三面，北侧接大一班墙）——与外廊同做法：实板＋竖杆＋扶手
  {
    const e = 0.05;
    pushBalustrade(skin, B, { axis: 'x', fixed: deck.z2 - e, from: deck.x1, to: deck.x2, y0: deckY });
    pushBalustrade(skin, B, { axis: 'z', fixed: deck.x2 - e, from: deck.z1, to: deck.z2, y0: deckY });
    pushBalustrade(skin, B, { axis: 'z', fixed: deck.x1 + e, from: deck.z1, to: deck.z2, y0: deckY });
  }
  // 三楼活动场钢棚：整面红瓦楞金属压型板＋近黑外露钢梁与四角钢柱
  {
    const D = F.deckCanopy;
    const c = { x1: deck.x1, x2: deck.x2, z1: deck.z1, z2: deck.z2 };
    const y = deckY + CONST.deckCanopyH;
    root.add(slab(c, y, CONST.deckCanopyThick, mats.deckRed));
    // 瓦楞垄：沿 x 向铺板，垄距 0.28，压型板的筋
    const ribs = [];
    for (let z = c.z1 + D.ribGap; z < c.z2; z += D.ribGap) {
      ribs.push({ pos: [(c.x1 + c.x2) / 2, y + CONST.deckCanopyThick, z], scale: [c.x2 - c.x1, D.ribDepth, D.ribDepth] });
    }
    instanced(root, ribs, mats.deckRed, false);
    // 外露钢桁架：四周圈梁＋三道横梁
    const bm = D.beam;
    for (const zz of [c.z1 + bm / 2, c.z2 - bm / 2]) {
      root.add(slab({ x1: c.x1, x2: c.x2, z1: zz - bm / 2, z2: zz + bm / 2 }, y - bm, bm, mats.frame));
    }
    for (let i = 1; i <= 2; i++) {
      const xx = c.x1 + ((c.x2 - c.x1) * i) / 3;
      root.add(slab({ x1: xx - bm / 2, x2: xx + bm / 2, z1: c.z1, z2: c.z2 }, y - bm, bm, mats.frame));
    }
    // 四角钢柱（近黑）
    const ps = [[c.x1 + 0.35, c.z1 + 0.35], [c.x2 - 0.35, c.z1 + 0.35], [c.x1 + 0.35, c.z2 - 0.35], [c.x2 - 0.35, c.z2 - 0.35]];
    for (const [px, pz] of ps) {
      const m = new THREE.Mesh(roundedPost(D.postSize, CONST.deckCanopyH), mats.frame);
      m.position.set(px, deckY + CONST.deckCanopyH / 2, pz);
      m.castShadow = true;
      root.add(m);
    }
  }

  // 屋面（长翼脊沿 X、短翼脊沿 Z；坡度取自契约 roofs.pitch，rise = 半跨 × pitch）
  const pitchOf = (wid) => (main.roofs || []).find((x) => x.wing === wid)?.pitch ?? 0.43;
  const ohOf = (wid) => (main.roofs || []).find((x) => x.wing === wid)?.overhang ?? CONST.overhang;
  const longRise = ((long.z2 - long.z1) / 2) * pitchOf('wing.long');
  const shortRise = ((shortSolid.x2 - shortSolid.x1) / 2) * pitchOf('wing.short');
  const longOh = ohOf('wing.long'), shortOh = ohOf('wing.short');
  root.add(gableRoof(long, mainTop, longRise, mats.roof, 'x', longOh, mats.white, mats.wall));
  // 短翼屋面北端停在长翼檐口内侧 0.4 m：原来一路伸到长翼屋脊（z=-33.5）做成 T 形相交，
  // 平板时代两片平面相交只是一条直线，看不出问题；v8.4 瓦板变成 0.44 m 厚的曲面之后，
  // 短翼在这一段比长翼高出 1 m 多，从俯视看就是一大块「灰布」压在长翼屋面上。
  // 现在让短翼在长翼檐口处收山墙 —— L 形建筑两个独立坡屋顶相交，本来就是这样。
  const shortRoofR = { ...shortSolid, z1: long.z2 + 0.4 };
  // 北端不做山墙填充（gableSkip=1）：那里的山墙会变成一块 12 m 长、1.9 m 高、
  // 立在长翼瓦面上的空白米色墙面，从任何角度看都是一片「白鳍」。
  // 去掉之后露出的是瓦板自己的圆头端面，深色的，读作「这片屋顶到此为止」。
  root.add(gableRoof(shortRoofR, mainTop, shortRise, mats.roof, 'z', shortOh, mats.white, mats.wall,
    0, null, 1));
  // 瓦垄＋脊瓦：中式小瓦的做法，俯视时屋面才不是一块平板
  {
    const rr = (F.roof.ridgeWidth ?? 0.34) / 2;     // 脊径取脊瓦宽度：一根圆条，不是一个方块
    // 端头往里收 rr*2：圆脊的球头如果顶在屋面端面上，会从山墙外侧凸出一截像鱼鳍
    const set = rr * 2;
    const zc = (long.z1 + long.z2) / 2;
    root.add(ridgeBar(
      new THREE.Vector3(long.x1 - longOh + set, 0, zc), new THREE.Vector3(long.x2 + longOh - set, 0, zc),
      mainTop + longRise + rr * 0.06, rr, mats.roof));
    const xc = (shortRoofR.x1 + shortRoofR.x2) / 2;
    root.add(ridgeBar(
      new THREE.Vector3(xc, 0, shortRoofR.z1 - shortOh + set), new THREE.Vector3(xc, 0, shortRoofR.z2 + shortOh - set),
      mainTop + shortRise + rr * 0.06, rr, mats.roof));
  }

  /* 外廊栏板：白色实板＋竖向密栏杆＋扶手；2F/3F 各两个半圆形白色外凸段（识别特征，逐层重复）
     v8.16：一层要**让门**。原来三条栏杆一路拉通，把楼梯厅南入口门头（x −4.9…−2.3）、
     爬藤拱门（x −2.0…0.6）、朝跑道的南门（x 10）和短翼走廊东门（z −17）全封住了 ——
     人从走廊出来是直接穿过栏杆的。现在按洞口切段，其余各段照旧。 */
  const gaps = (lv) => (lv === 1
    ? {
      s: [{ a: -4.95, b: -2.25 }, { a: -2.02, b: 0.62 }, { a: 9.25, b: 10.75 }],   // 南行栏杆上的三个口
      e: [{ a: -17.78, b: -16.22 }],                                                // 东行栏杆上的口（短翼东门）
    }
    : { s: [], e: [] });
  const runWithGaps = (axis, fixed, from, to, y0, holes) => {
    let cur = from;
    for (const h of [...holes].sort((x, y) => x.a - y.a)) {
      if (h.b <= cur) continue;
      if (h.a > cur) pushBalustrade(skin, B, { axis, fixed, from: cur, to: Math.min(h.a, to), y0 });
      cur = Math.max(cur, h.b);
      if (cur >= to) return;
    }
    if (cur < to) pushBalustrade(skin, B, { axis, fixed, from: cur, to, y0 });
  };
  for (const lv of [1, 2, 3]) {
    const y0 = floorY(lv);
    const G = gaps(lv);
    runWithGaps('x', long.z2 - B.thickness / 2, stairHall.x2 + 0.02, towerHall.x1, y0, G.s);
    runWithGaps('z', short.x2 - B.thickness / 2, short.z1, lv === 3 ? deck.z1 : deck.z2, y0, G.e);
  }
  for (const lv of B.pod.floors) {
    for (const ax of B.pod.at) addPod(root, mats, B, B.pod, ax, long.z2 - B.thickness / 2, floorY(lv), skin);
  }
  // 2F/3F 外廊栏杆外侧的白色圆柱形外凸构架（空调/管井外包，立面很显眼）
  {
    const op = main.facade?.ovalPods;
    if (op) {
      const r = op.diameter / 2;
      const mat = new THREE.MeshToonMaterial({ color: new THREE.Color(op.color || scene.paletteDerived.white), gradientMap: mats.ramp, side: THREE.DoubleSide });
      mat.userData.clipBuilding = true;   // 白色圆柱构架也是体量的一部分（G6 剖切要跟着切）
      for (const lv of op.floor) {
        for (const ax of op.at) {
          const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, op.height, 24, 1, false), mat);
          m.position.set(ax, floorY(lv) + op.height / 2, long.z2 - B.thickness / 2 + r * 0.8);
          m.castShadow = true;
          m.receiveShadow = true;
          root.add(m);
        }
      }
    }
  }

  // 圆弧楼梯塔（3 层通高，立在长翼东端、朝南外凸）
  {
    const st = main.stairTower;
    const g = new THREE.CylinderGeometry(st.radius, st.radius, mainTop, 48, 1, false);
    const m = new THREE.Mesh(g, mats.wallSide);
    m.position.set(st.center[0], mainTop / 2, st.center[1]);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
    // 弧形玻璃带：每层一段，深色、略凸出塔面（照片里是最显眼的特征）
    for (const lv of [1, 2, 3]) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(st.radius + 0.03, st.radius + 0.03, 1.5, 48, 1, true),
        mats.win
      );
      ring.position.set(st.center[0], floorY(lv) + 1.15 + 0.75, st.center[1]);
      root.add(ring);
      // 黑色分格框：环向每 15° 一根竖梃（塔面「整面弧形玻璃＋黑色分格框」）
      const mull = [];
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
        mull.push({
          pos: [st.center[0] + (st.radius + 0.05) * Math.sin(a), floorY(lv) + 1.9, st.center[1] + (st.radius + 0.05) * Math.cos(a)],
          scale: [0.07, 1.5, 0.07],
          rot: [0, a, 0],
        });
      }
      instanced(root, mull, mats.frame, false);
    }
    // 塔顶：v8.5 由「白色女儿墙＋平盖板」换成圆瓦帽 —— 原来那块米色圆盘一半插进长翼南坡、
    // 一半露在檐外，读起来像屋顶上贴了一张奶油饼。现在瓦真正盖住塔身。
    const CP = st.cap || {};
    const capThick = CP.thick ?? 0.46;
    const capBase = mainTop + 0.04 + capThick;          // 檐底比墙顶高 4 cm，躲开圆柱顶盖的共面
    const capR = st.radius + (CP.overhang ?? 0.52);     // 檐口半径
    const capRise = CP.rise ?? 1.20;
    // 檐底走深瓦：檐底圆盘在 10.54 m，而长翼屋面在塔的位置是 9.98→11.74 —— 一块浅色檐底
    // 会横穿瓦面，在屋面上留下一对米色楔形（看起来像山墙从瓦里戳出来）。深瓦切深瓦看不出来。
    root.add(roundTileCap(st.center[0], st.center[1], capR, capBase, capRise, mats.roof, {
      thick: capThick, lip: CP.lip ?? 0.10, p: CP.slopeExponent ?? 1.9,
      seg: CP.segs ?? 96, soffitMat: mats.roof, clipX: long.x2 + 0.08,
    }));
    // 宝顶：奶白短颈 + 奶白圆珠，圆攒尖的收头（深色球会和深色圆顶粘成一块，读不出是宝顶）
    // 帽高降到 1.3 m 之后，原来 0.6 m 的宝顶占了帽高的一半，像根天线 —— 整体缩到 0.48 m
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.108, 0.22, 16), mats.white);
    neck.position.set(st.center[0], capBase + capRise + 0.08, st.center[1]);
    neck.castShadow = true;
    root.add(neck);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), mats.white);
    knob.position.set(st.center[0], capBase + capRise + 0.28, st.center[1]);
    knob.castShadow = true;
    knob.receiveShadow = true;
    root.add(knob);
  }

  await stage('几何 · 主楼（两翼＋瓦顶＋圆塔）');
  /* ── 分楼（近黑双坡屋面，脊南北向；南端一层彩钢大挑檐） ── */
  {
    const a = R(annex.rect);
    const ah = annex.floorHeight ?? fh[0];
    const aTop = ah * annex.floors;
    root.add(mass(a, 0, aTop, mats.wallSide));
    root.add(slab({ x1: a.x1 - 0.02, x2: a.x2 + 0.02, z1: a.z1 - 0.02, z2: a.z2 + 0.02 }, 0, F.wall.plinth, mats.wall));
    const aPitch = (annex.roofs || [])[0]?.pitch ?? 0.75;
    const aOh = (annex.roofs || [])[0]?.overhang ?? CONST.overhang;
    const aRise = ((a.x2 - a.x1) / 2) * aPitch;
    root.add(gableRoof(a, aTop, aRise, mats.roofAnnex, 'z', aOh, mats.white, mats.wallSide));
    const xc = (a.x1 + a.x2) / 2;
    const arr = F.roof.ridgeWidth / 2;
    root.add(ridgeBar(
      new THREE.Vector3(xc, 0, a.z1 - aOh + arr * 2), new THREE.Vector3(xc, 0, a.z2 + aOh - arr * 2),
      aTop + aRise + arr * 0.06, arr, mats.roofAnnex));
    // 一层后勤口的彩钢大挑檐（浅灰板＋深灰骨架）
    const ac = F.annexCanopy;
    const y = ac.height;
    root.add(slab({ x1: a.x1, x2: a.x2, z1: a.z2, z2: a.z2 + ac.depth }, y, 0.12, mats.canopy));
    root.add(slab({ x1: a.x1, x2: a.x2, z1: a.z2 + ac.depth - 0.1, z2: a.z2 + ac.depth }, y - 0.12, 0.12, mats.frame));
    for (const px of [a.x1 + 0.4, a.x2 - 0.4]) {
      const m = new THREE.Mesh(roundedPost(F.deckCanopy.postSize, y, roundCfg().massingRadius), mats.frame);
      m.position.set(px, y / 2, a.z2 + ac.depth - 0.24);
      m.castShadow = true;
      root.add(m);
    }
  }

  /* ── 门卫室（v8.2：四面墙＋室内地坪＋门窗＋办公桌／电脑／警卫） ──
     原来是 mass() 一整块砌到 3.2 m 的实心白块，一栋 30 ㎡ 的门卫室在总览里就是个白盒子。
     改成墙片拼出来的空腔之后，从大门进来透过东墙的窗能看见里面坐着值班的人。 */
  {
    const gh = R(scene.gatehouse.rect);
    const G = scene.gatehouse;
    const OP = G.opening;
    const T = G.wall;                                  // 墙厚
    const Hh = G.height;
    const fy = G.floor;                                // 室内地坪（比室外高一阶）
    const inner = { x1: gh.x1 + T, x2: gh.x2 - T, z1: gh.z1 + T, z2: gh.z2 - T };
    const RB = 0.05;                                   // 墙片倒角：洞口边缘带圆唇，不出硬边

    // 勒脚：外圈薄板，房子「长在地上」而不是「摆在上面」
    root.add(slab({ x1: gh.x1 - 0.02, x2: gh.x2 + 0.02, z1: gh.z1 - 0.02, z2: gh.z2 + 0.02 },
      0, F.wall.plinth, mats.wallSide));
    // 室内地坪
    root.add(slab(inner, 0, fy, mats.wallSide, RB));

    /* 四面墙按洞口拆片：沿走向切竖条，洞口处只留「窗下墙」与「过梁」。
       east/west 沿 z 走、north/south 沿 x 走；转角让给南北墙，东西墙在 z 向内缩一个墙厚。 */
    const strip = (face, u1, u2, holes) => {
      const alongZ = face === 'e' || face === 'w';
      const band = alongZ
        ? (face === 'e' ? { x1: gh.x2 - T, x2: gh.x2 } : { x1: gh.x1, x2: gh.x1 + T })
        : (face === 'n' ? { z1: gh.z1, z2: gh.z1 + T } : { z1: gh.z2 - T, z2: gh.z2 });
      const put = (a, b, yb, yt) => {
        if (b - a <= 1e-4 || yt - yb <= 1e-4) return;
        const r = alongZ
          ? { x1: band.x1, x2: band.x2, z1: a, z2: b }
          : { x1: a, x2: b, z1: band.z1, z2: band.z2 };
        root.add(slab(r, yb, yt - yb, mats.wall, RB));
      };
      let cur = u1;
      for (const h of (holes || []).slice().sort((p, q) => p.from - q.from)) {
        put(cur, h.from, 0, Hh);
        put(h.from, h.to, 0, h.yb);        // 窗下墙（门洞 yb=0，自动跳过）
        put(h.from, h.to, h.yt, Hh);       // 过梁
        cur = h.to;
      }
      put(cur, u2, 0, Hh);
    };
    const half = (o) => [o.at - o.w / 2, o.at + o.w / 2];
    const [edA, edB] = half(OP.east.door);
    const [ewA, ewB] = half(OP.east.window);
    const [ndA, ndB] = half(OP.north.window);
    const [wdA, wdB] = half(OP.west.door);
    const ewTop = OP.east.window.sill + OP.east.window.h;
    const nwTop = OP.north.window.sill + OP.north.window.h;

    strip('e', inner.z1, inner.z2, [
      { from: ewA, to: ewB, yb: OP.east.window.sill, yt: ewTop },
      { from: edA, to: edB, yb: 0, yt: OP.east.door.h },
    ]);
    strip('w', inner.z1, inner.z2, [{ from: wdA, to: wdB, yb: 0, yt: OP.west.door.h }]);
    strip('n', gh.x1, gh.x2, [{ from: ndA, to: ndB, yb: OP.north.window.sill, yt: nwTop }]);
    strip('s', gh.x1, gh.x2, []);

    /* 窗：北墙复用立面那套窗框（进 skin，跟主楼一起合批）；
       东墙是门卫室的「服务窗口」，得能看见里面坐在桌后的人 —— 主楼那套不透明玻璃
       （mats.win）背后是教室，看不看进去无所谓，这一扇是「有人值守」的唯一证据。
       所以东窗单独做一遍框，玻璃换成半透明，代价是 1 个材质、1 个 DrawCall。 */
    const Wg = { ...F.window, frameWidth: 0.07, frameDepth: 0.12 };
    pushWindow(skin, 'n', gh.z1, OP.north.window.at, fy + OP.north.window.sill + OP.north.window.h / 2,
      { ...Wg, width: OP.north.window.w, height: OP.north.window.h, mullions: 1, transoms: 0 });
    {
      const w = OP.east.window;
      const c = w.at, yc = fy + w.sill + w.h / 2;
      const fw = Wg.frameWidth, dep = Wg.frameDepth;
      const xa = gh.x2 - dep * 0.5, xb = gh.x2 + dep * 0.5;
      const bar = (z1, z2, y0, hh) => root.add(slab({ x1: xa, x2: xb, z1, z2 }, y0, hh, mats.frame, 0.008));
      bar(c - w.w / 2, c + w.w / 2, yc - w.h / 2, fw);                       // 下框
      bar(c - w.w / 2, c + w.w / 2, yc + w.h / 2 - fw, fw);                  // 上框
      bar(c - w.w / 2, c - w.w / 2 + fw, yc - w.h / 2, w.h);                 // 左框
      bar(c + w.w / 2 - fw, c + w.w / 2, yc - w.h / 2, w.h);                 // 右框
      bar(c + fw * 0.11, c + fw * 1.11, yc - w.h / 2 + fw, w.h - 2 * fw);    // 竖梃
      const ghGlass = new THREE.MeshStandardMaterial({
        color: new THREE.Color(F.window.glass), roughness: 0.24, metalness: 0,
        transparent: true, opacity: 0.22, depthWrite: false,
      });
      ghGlass.userData.clipBuilding = true;
      root.add(slab({ x1: gh.x2 - 0.012, x2: gh.x2 + 0.012,
        z1: c - w.w / 2 + fw, z2: c + w.w / 2 - fw },
        yc - w.h / 2 + fw, w.h - 2 * fw, ghGlass, 0.004));
    }

    /* 门：木套口＋内凹门扇＋把手。门扇比洞口内缩一圈、再往里退 20 mm，
       才读得出「一扇门嵌在框里」；一块深色板齐平嵌在白墙洞里，读起来只是个洞。 */
    const JM = OP.jamb, LF = OP.leaf;
    const doorAt = (face, at, wd, ht, leafMat) => {
      const alongZ = face === 'e' || face === 'w';
      const sgn = face === 'e' || face === 's' ? 1 : -1;
      const fixed = alongZ ? (face === 'e' ? gh.x2 : gh.x1) : (face === 'n' ? gh.z1 : gh.z2);
      const put = (u1, u2, yb, yt, dep, out, mat) => {
        const a = fixed + sgn * out;
        const b = fixed + sgn * (out + dep);
        const r = alongZ
          ? { x1: Math.min(a, b), x2: Math.max(a, b), z1: u1, z2: u2 }
          : { x1: u1, x2: u2, z1: Math.min(a, b), z2: Math.max(a, b) };
        root.add(slab(r, yb, yt - yb, mat, 0.02));
      };
      put(at - wd / 2, at - wd / 2 + JM, 0, ht, 0.03, -0.035, mats.seat);        // 左框
      put(at + wd / 2 - JM, at + wd / 2, 0, ht, 0.03, -0.035, mats.seat);        // 右框
      put(at - wd / 2 + JM, at + wd / 2 - JM, ht - JM, ht, 0.03, -0.035, mats.seat); // 上槛
      put(at - wd / 2 + JM, at + wd / 2 - JM, 0, ht - JM, LF, -0.02, leafMat);   // 门扇
      const hz = at + wd / 2 - JM - 0.10;
      const hy = Math.min(1.02, ht * 0.48);
      const ha = fixed + sgn * 0.02, hb = fixed + sgn * 0.10;
      const hr = alongZ
        ? { x1: Math.min(ha, hb), x2: Math.max(ha, hb), z1: hz - 0.03, z2: hz + 0.03 }
        : { x1: hz - 0.03, x2: hz + 0.03, z1: Math.min(ha, hb), z2: Math.max(ha, hb) };
      root.add(slab(hr, hy, 0.05, mats.metal, 0.02));                            // 把手
    };
    doorAt('e', OP.east.door.at, OP.east.door.w, OP.east.door.h, mats.frame);    // 正门
    doorAt('w', OP.west.door.at, OP.west.door.w, OP.west.door.h, mats.seat);     // 连廊后门
    // 门牌：门洞上方一块深色小牌（契约 gatehouse.plate「门牌 6」），assets 都是同材质，不涨 DrawCall
    root.add(slab({ x1: gh.x2 - 0.02, x2: gh.x2 + 0.05,
      z1: OP.east.door.at - 0.24, z2: OP.east.door.at + 0.24 },
      OP.east.door.h + 0.12, 0.17, mats.frame, 0.02));
    // 门口一级踏步：室内地坪比室外高一个 floor，没有踏步人从门口出来会「悬」在半空
    root.add(slab({ x1: gh.x2, x2: gh.x2 + 0.38, z1: edA - 0.12, z2: edB + 0.12 },
      0, fy * 0.55, mats.wallSide, 0.03));

    /* 室内：全部贴墙，中间留走道；不挡东门、也不挡西后门 */
    const IN = G.interior;
    if (IN) {
      const dk = IN.desk;
      const [dx, dz] = dk.pos;
      const [dw, dl] = dk.size;
      const topY = fy + dk.top;
      root.add(slab({ x1: dx - dw / 2, x2: dx + dw / 2, z1: dz - dl / 2, z2: dz + dl / 2 },
        topY, dk.thick, mats.seatTop, 0.02));
      const ap = dk.apron;
      for (const r of [
        { x1: dx + dw / 2 - ap, x2: dx + dw / 2, z1: dz - dl / 2, z2: dz + dl / 2 },   // 靠墙侧围板
        { x1: dx - dw / 2, x2: dx + dw / 2, z1: dz - dl / 2, z2: dz - dl / 2 + ap },   // 北端
        { x1: dx - dw / 2, x2: dx + dw / 2, z1: dz + dl / 2 - ap, z2: dz + dl / 2 },   // 南端
      ]) root.add(slab(r, fy, dk.top, mats.seat, 0.02));

      const ch = IN.chair;
      const [cx2, cz2] = ch.pos;
      const cw = ch.width;
      root.add(slab({ x1: cx2 - cw / 2, x2: cx2 + cw / 2, z1: cz2 - cw / 2, z2: cz2 + cw / 2 },
        fy + ch.seat, ch.thick, mats.seat, 0.03));
      root.add(slab({ x1: cx2 - cw / 2, x2: cx2 - cw / 2 + ch.thick, z1: cz2 - cw / 2, z2: cz2 + cw / 2 },
        fy + ch.seat, ch.back, mats.seat, 0.03));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const lx = cx2 + sx * (cw / 2 - 0.05), lz = cz2 + sz * (cw / 2 - 0.05);
        root.add(slab({ x1: lx - 0.03, x2: lx + 0.03, z1: lz - 0.03, z2: lz + 0.03 },
          fy, ch.seat, mats.metal, 0.01));
      }

      const pc = IN.pc;
      const [px2, pz2] = pc.pos;
      const [sw, sh, sd] = pc.screen;
      const sy0 = topY + dk.thick;
      root.add(slab({ x1: px2 - pc.stand[0] / 2, x2: px2 + pc.stand[0] / 2,
        z1: pz2 - pc.stand[2] / 2, z2: pz2 + pc.stand[2] / 2 }, sy0, pc.stand[1], mats.metal, 0.02));
      root.add(slab({ x1: px2 - sw / 2, x2: px2 + sw / 2, z1: pz2 - sd / 2, z2: pz2 + sd / 2 },
        sy0 + pc.stand[1], sh, mats.frame, 0.02));                                   // 显示器外壳
      root.add(slab({ x1: px2 - sw / 2 - 0.012, x2: px2 - sw / 2, z1: pz2 - sd / 2 + 0.03,
        z2: pz2 + sd / 2 - 0.03 }, sy0 + pc.stand[1] + 0.03, sh - 0.06, mats.win, 0.005)); // 亮屏朝西
      const kb = pc.keyboard;
      const kx = px2 - 0.24;
      root.add(slab({ x1: kx - kb[0] / 2, x2: kx + kb[0] / 2, z1: pz2 - kb[2] / 2, z2: pz2 + kb[2] / 2 },
        sy0, kb[1], mats.frame, 0.01));
      const tw = pc.tower, ta = pc.towerAt;
      root.add(slab({ x1: ta[0] - tw[0] / 2, x2: ta[0] + tw[0] / 2, z1: ta[1] - tw[2] / 2, z2: ta[1] + tw[2] / 2 },
        fy, tw[1], mats.frame, 0.02));                                               // 主机箱（桌下）

      const cb = IN.cabinet;
      root.add(slab({ x1: cb.pos[0] - cb.size[0] / 2, x2: cb.pos[0] + cb.size[0] / 2,
        z1: cb.pos[1] - cb.size[1] / 2, z2: cb.pos[1] + cb.size[1] / 2 }, fy, cb.height, mats.seatTop, 0.03));
    }

    /* 雨棚（浅灰彩钢）：只朝东（门口那侧）出挑，南北收窄到 0.5/贴墙。
       原来四周各外扩 depth 0.9，5×6 的房子顶着一块 6.8×7.8 的板，
       在总览里读成「压在屋顶的水泥板」，房子的形体全被这块板吃掉。 */
    const d = F.gateCanopy.depth;
    const eave = { x1: gh.x1 - 0.28, x2: gh.x2 + d, z1: gh.z1 - 0.5, z2: gh.z2 };
    const Hh2 = scene.gatehouse.height;
    const EB = 0.16;                              // 檐口宽度
    // 外圈檐板（深一档）＋顶板抬高 7 cm：从上看有一圈明确的边线才读成「屋顶」，
    // 同色同高的平板永远只是一块板 —— 原来那两条压条放在板底（height−0.12），
    // 在总览机位被顶板整个盖住，等于没做。
    root.add(slab(eave, Hh2, 0.07, mats.metal));
    root.add(slab({ x1: eave.x1 + EB, x2: eave.x2 - EB, z1: eave.z1 + EB, z2: eave.z2 }, Hh2 + 0.07, 0.07, mats.canopy));

    // 警卫：门外站岗 + 桌后值班（静态，不走 flow、不计入班额）
    addGuard(root, mats, scene);
  }

  await stage('几何 · 附属（门卫室＋连廊）');
  /* ── 入园连廊（L 形两段：顶板 + 柱 + 走道栏杆 + 长凳） ──
     v8.16（用户：「走廊加上地上的一长条的栏杆和座位，遮阳棚下面左右两边围起来的过道，
     可以坐人，也把走廊和别的地方区别开来」）：
     原来只有一块顶板浮在两根柱子上，底下是光地，读不出「这是过道」。
     现在补三件：① 铺装条（比顶板窄 0.3、抬 2 cm）；② 两侧 0.62 m 低栏杆（白，
     与外廊栏杆同一套实例化缓存，0 DrawCall）；③ 靠外一侧的连续长凳（木色，同缓存）。
     长凳凳面 0.40 深、高 0.42，两个人并排坐；换掉的是原来「空地一片」。 */
  {
    /* 低栏杆：扶手＋下横档＋密立杆＋两端立柱，全部进 skin.rail（白色实例化） */
    const lowRail = (axis, fixed, from, to, h = 0.62) => {
      const len = to - from;
      if (len <= 0.35) return;
      const put = (u, v, su, sv, sn) => (axis === 'x'
        ? { pos: [u, v, fixed], scale: [su, sv, sn] }
        : { pos: [fixed, v, u], scale: [sn, sv, su] });
      skin.rail.push(put((from + to) / 2, h - 0.035, len, 0.07, 0.08));      // 扶手
      skin.rail.push(put((from + to) / 2, 0.11, len, 0.045, 0.05));          // 下横档
      for (let u = from + 0.10; u <= to - 0.09; u += 0.115) {
        skin.rail.push(put(u, (h + 0.13) / 2, 0.026, h - 0.16, 0.026));      // 立杆
      }
      for (const u of [from + 0.045, to - 0.045]) {
        skin.rail.push(put(u, h / 2, 0.075, h, 0.075));                      // 端柱
      }
    };
    /* 长凳：凳面 + 三条凳腿，进 skin.wood（木色实例化） */
    const bench = (axis, fixed, from, to, seatY = 0.42) => {
      const len = to - from;
      if (len <= 0.6) return;
      const put = (u, v, su, sv, sn) => (axis === 'x'
        ? { pos: [u, v, fixed], scale: [su, sv, sn] }
        : { pos: [fixed, v, u], scale: [sn, sv, su] });
      skin.wood.push(put((from + to) / 2, seatY, len, 0.075, 0.40));         // 凳面
      for (const u of [from + 0.22, (from + to) / 2, to - 0.22]) {
        skin.wood.push(put(u, (seatY - 0.04) / 2, 0.09, seatY - 0.04, 0.34)); // 凳腿
      }
    };

    for (const leg of scene.linkCanopy.legs) {
      const r = R(leg.rect);
      const top = { x1: r.x1 - 0.15, x2: r.x2 + 0.15, z1: r.z1 - 0.15, z2: r.z2 + 0.15 };
      root.add(slab(top, CONST.canopyTop, CONST.canopyThick, mats.canopy));
      // 走道铺装：窄 0.3、抬 2 cm，和场地铺装分得开
      root.add(slab({ x1: r.x1 + 0.15, x2: r.x2 - 0.15, z1: r.z1 + 0.15, z2: r.z2 - 0.15 }, 0, 0.02, mats.path, 0.02));
      const cx = (r.x1 + r.x2) / 2, cz = (r.z1 + r.z2) / 2;
      const pts = leg.dir === 'N-S'
        ? [[cx, r.z1 + 0.3], [cx, r.z2 - 0.3]]
        : [[r.x1 + 0.3, cz], [r.x2 - 0.3, cz]];
      for (const [px, pz] of pts) {
        const m = new THREE.Mesh(roundedPost(CONST.post, CONST.canopyTop, 0.02), mats.wallSide);
        m.position.set(px, CONST.canopyTop / 2, pz);
        m.castShadow = true;
        root.add(m);
      }

      if (leg.dir === 'N-S') {
        // 竖段：两侧低栏杆，西侧（外侧）一条长凳；两端各留 0.5 m 不封口
        const z1 = r.z1 + 0.18, z2 = r.z2 - 0.18;
        lowRail('z', r.x1 + 0.12, z1, z2);
        lowRail('z', r.x2 - 0.12, z1, z2);
        bench('z', r.x1 + 0.42, z1 + 0.25, z2 - 0.25);
      } else {
        // 横段：北侧（外侧）栏杆＋长凳，南侧栏杆，东端让开门卫室后门
        const x1 = r.x1 + 0.18, x2 = r.x2 - 0.55;
        lowRail('x', r.z1 + 0.12, x1, x2);
        lowRail('x', r.z2 - 0.12, x1, x2);
        bench('x', r.z1 + 0.44, x1 + 0.3, x2 - 0.2);
      }
    }
  }

  /* ── 小木屋（架在桂花树上：四柱托起） ──
     v8.12：原来是一个 4×4 的实心木盒子扣在树上，只有屋顶和四根柱子 ——
     没有晒台、没有栏杆、没有上去的路，读起来是「一间小棚子吊在半空」。
     现在按树屋的做法补齐三件东西：比屋身大一圈的木平台、平台边上的栏杆、
     东侧一架真正能爬的木梯，屋身也只留东面开门（对着梯子的落脚处）。 */
  {
    const th = scene.courtyard.treehouse;
    const s = th.size;
    const cx = th.position[0], cz = th.position[1];
    const r = { x1: cx - s[0] / 2, x2: cx + s[0] / 2, z1: cz - s[1] / 2, z2: cz + s[1] / 2 };
    const lift = CONST.treeHouseLift;         // 2.2：架高（树下能过人）
    const deckT = 0.16;
    const deckY = lift + deckT;
    const WT = 0.12;                          // 墙厚
    const put = (x1, x2, z1, z2, y0, h, mat, rad) => root.add(slab({ x1, x2, z1, z2 }, y0, h, mat, rad));
    const bar = (x1, x2, z1, z2, y0, h, mat) => root.add(slab({ x1, x2, z1, z2 }, y0, h, mat, 0.02));

    // 木平台：整块 4×4，屋身让出东侧 1 m 做晒台
    put(r.x1, r.x2, r.z1, r.z2, lift, deckT, mats.seat, 0.03);
    for (const [px, pz] of [[r.x1 + 0.32, r.z1 + 0.32], [r.x2 - 0.32, r.z1 + 0.32], [r.x1 + 0.32, r.z2 - 0.32], [r.x2 - 0.32, r.z2 - 0.32]]) {
      const m = new THREE.Mesh(roundedPost(0.2, lift, 0.024), mats.seat);
      m.position.set(px, lift / 2, pz);
      m.castShadow = true;
      root.add(m);
    }

    /* 屋身：三面实墙，东面开一个 0.95 m 的门洞（对着木梯），上面留过梁 */
    const c = { x1: r.x1 + 0.45, x2: r.x2 - 1.05, z1: r.z1 + 0.45, z2: r.z2 - 0.45 };
    const wallH = 2.0;
    const zd1 = (c.z1 + c.z2) / 2 - 0.48, zd2 = zd1 + 0.95;
    put(c.x1, c.x1 + WT, c.z1, c.z2, deckY, wallH, mats.seat, 0.02);            // 西墙
    put(c.x1, c.x2, c.z1, c.z1 + WT, deckY, wallH, mats.seat, 0.02);            // 北墙
    put(c.x1, c.x2, c.z2 - WT, c.z2, deckY, wallH, mats.seat, 0.02);            // 南墙
    put(c.x2 - WT, c.x2, c.z1, zd1, deckY, wallH, mats.seat, 0.02);             // 东墙（门北）
    put(c.x2 - WT, c.x2, zd2, c.z2, deckY, wallH, mats.seat, 0.02);             // 东墙（门南）
    put(c.x2 - WT, c.x2, zd1, zd2, deckY + 1.62, wallH - 1.62, mats.seat, 0.02); // 门楣
    // 南墙一扇小窗（玻璃贴片，不真开洞 —— 结构上省掉一段墙，视觉上一样）
    put(c.x1 + 0.55, c.x2 - 0.55, c.z2 - 0.012, c.z2 + 0.006, deckY + 1.05, 0.72, mats.win, 0.01);

    root.add(gableRoof(c, deckY + wallH, Math.min(c.x2 - c.x1, c.z2 - c.z1) * 0.30, mats.roof, 'x', 0.35, mats.white, mats.seat));

    /* 平台栏杆：沿平台四边一圈，东边给木梯让出 0.95 m 的口子。
       立柱＋上下两道横杆，高 0.62 —— 少了这个，平台读成「一块搁在树上的板」。 */
    const railH = 0.62;
    const railMat = mats.seat;
    const railLine = (ax, az, bx, bz) => {
      const L = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(L / 0.8));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        bar(x - 0.035, x + 0.035, z - 0.035, z + 0.035, deckY, railH, railMat);
      }
      const x1 = Math.min(ax, bx) - 0.03, x2 = Math.max(ax, bx) + 0.03;
      const z1 = Math.min(az, bz) - 0.03, z2 = Math.max(az, bz) + 0.03;
      bar(x1, x2, z1, z2, deckY + railH - 0.06, 0.06, railMat);      // 扶手
      bar(x1, x2, z1, z2, deckY + railH * 0.5, 0.04, railMat);       // 中横杆
    };
    const inx = 0.05;                                    // 栏杆贴着平台边里侧一点
    const rz1 = (c.z1 + c.z2) / 2 - 0.48, rz2 = rz1 + 0.95;
    railLine(r.x1 + inx, r.z1 + inx, r.x2 - inx, r.z1 + inx);          // 北
    railLine(r.x1 + inx, r.z2 - inx, r.x2 - inx, r.z2 - inx);          // 南
    railLine(r.x1 + inx, r.z1 + inx, r.x1 + inx, r.z2 - inx);          // 西
    railLine(r.x2 - inx, r.z1 + inx, r.x2 - inx, rz1);                 // 东（梯口以北）
    railLine(r.x2 - inx, rz2, r.x2 - inx, r.z2 - inx);                 // 东（梯口以南）

    /* 木梯：东侧一架 2.5 m 长的斜梯，双梁＋六根横档，梯顶接平台、梯脚落地 */
    {
      const zc = (rz1 + rz2) / 2;
      const run = 0.85, rise = deckY;
      const ang = Math.atan2(rise, run);
      const bx0 = r.x2 + run, bx1 = r.x2;
      const lx = (bx0 + bx1) / 2;
      for (const sgn of [-1, 1]) {
        const rail = new THREE.Mesh(roundedBox(Math.hypot(run, rise), 0.1, 0.06, 0.02), mats.seat);
        rail.position.set(lx, rise / 2, zc + sgn * 0.27);
        rail.rotation.z = -ang;           // +X 那头（梯脚）低，−X 那头（平台）高
        rail.castShadow = true;
        root.add(rail);
      }
      for (let i = 0; i < 6; i++) {
        const t = (i + 0.5) / 6;
        bar(bx0 + (bx1 - bx0) * t - 0.035, bx0 + (bx1 - bx0) * t + 0.035, zc - 0.27, zc + 0.27, rise * t, 0.05, mats.woodLight || mats.seat);
      }
      // 梯顶两根小立柱：手扶上来有个着落
      for (const sgn of [-1, 1]) {
        const m = new THREE.Mesh(roundedPost(0.06, 0.55, 0.015), mats.seat);
        m.position.set(r.x2 - 0.05, deckY + 0.275, zc + sgn * 0.27);
        m.castShadow = true;
        root.add(m);
      }
    }
  }

  /* ── 围墙：下段木格栅＋上段白墙＋深灰瓦压顶＋方柱（南墙留大门洞口） ── */
  {
    const H = scene.site.wallHeight, t = CONST.wallThick;
    const P = F.perimeter;
    const gate = scene.site.gate;
    const gx1 = gate.center[0] - gate.width / 2;
    const gx2 = gate.center[0] + gate.width / 2;
    /* 四角断开（v8.1 Q 化）：原来四段墙首尾相接拼成一个完整方框，
       是画面里最硬的一条连续直线——参考图里没有这种长直边。
       现在每段两端各缩进 CORNER，转角空出来露出底座的大圆角，
       围墙读成「四道独立的段」而不是「一个框」。 */
    const CORNER = 3.0;
    const segs = [
      { x1: site.x1 + CORNER, x2: site.x2 - CORNER, z1: site.z2 - t, z2: site.z2, skip: [gx1, gx2], axis: 'x' }, // 南
      { x1: site.x1 + CORNER, x2: site.x2 - CORNER, z1: site.z1, z2: site.z1 + t, axis: 'x' },                   // 北
      { x1: site.x1, x2: site.x1 + t, z1: site.z1 + CORNER, z2: site.z2 - CORNER, axis: 'z' },                   // 西
      { x1: site.x2 - t, x2: site.x2, z1: site.z1 + CORNER, z2: site.z2 - CORNER, axis: 'z' },                   // 东
    ];
    const one = (r, axis) => {
      root.add(slab(r, 0, P.grilleH, mats.grilleBase));                 // 木格栅衬底
      root.add(slab(r, P.grilleH, H - P.grilleH, mats.wall));           // 上段白墙
      root.add(slab({ x1: r.x1 - P.capOut, x2: r.x2 + P.capOut, z1: r.z1 - P.capOut, z2: r.z2 + P.capOut }, H, P.capH, mats.roof)); // 深灰瓦压顶
      // 胡桃木竖板：两面各贴一道，格栅才有「密」的读感
      const from = axis === 'x' ? r.x1 : r.z1;
      const to = axis === 'x' ? r.x2 : r.z2;
      for (let u = from + P.grilleGap * 0.5; u < to; u += P.grilleGap) {
        const faces = axis === 'x' ? [[u, r.z1 - 0.02], [u, r.z2 + 0.02]] : [[r.x1 - 0.02, u], [r.x2 + 0.02, u]];
        for (const [fx, fz] of faces) {
          skin.wood.push({ pos: [fx, P.grilleH / 2, fz], scale: [0.05, P.grilleH, 0.05] });
        }
      }
      // 柱：每 3.6 m 一根，柱顶到压顶同高。
      // v8.1 方柱改圆柱（半径取半个柱宽）：截面 0.24×0.24 的方柱在近景是一根四方木条，
      // 圆柱只要把圆角半径顶到短边一半就行，不多一个 DrawCall，轮廓立刻「胖」起来。
      const n = Math.max(1, Math.round((to - from) / P.postGap));
      for (let i = 0; i <= n; i++) {
        const u = from + ((to - from) * i) / n;
        const p = axis === 'x'
          ? { x1: u - P.postSize / 2, x2: u + P.postSize / 2, z1: r.z1 - 0.03, z2: r.z2 + 0.03 }
          : { x1: r.x1 - 0.03, x2: r.x2 + 0.03, z1: u - P.postSize / 2, z2: u + P.postSize / 2 };
        root.add(slab(p, 0, H + P.capH, mats.wall, P.postSize * 0.5));
      }
    };
    for (const s of segs) {
      if (s.skip) {
        one({ ...s, x1: s.x1, x2: s.skip[0] }, s.axis);
        one({ ...s, x1: s.skip[1], x2: s.x2 }, s.axis);
      } else {
        one(s, s.axis);
      }
    }

    /* ── 转角绿篱（v8.1）：围墙四角断开之后，断口露出的是整块铺装，
       读起来像「墙没修完」，而不是「转角留了绿地」。
       补一组圆团灌木把断口收住：Q 版模型里转角本来就是植被过渡，不是直角收头。
       四角共 28 团，一个 InstancedMesh —— 一个 DrawCall。 */
    {
      const per = 7;
      const pts = [];
      const spots = [
        [site.x1 + 1.8, site.z1 + 1.8], [site.x2 - 1.8, site.z1 + 1.8],
        [site.x1 + 1.8, site.z2 - 1.8], [site.x2 - 1.8, site.z2 - 1.8],
      ];
      // 固定序列，不用随机数 —— 出图基线必须逐字节可复现
      /* 半径整体放大到 1.6–2.4 m：原来 1.0–1.5 只够遮住断口一半，
         放大之后才读成「转角的一片绿地」，而不是「墙断在了一丛草里」。 */
      const off = [[0, 0, 2.35], [2.2, 0.9, 1.85], [-2.1, 1.35, 1.75], [1.05, -2.25, 1.9],
        [-1.35, -2.1, 1.6], [2.85, -1.05, 1.45], [-2.85, -0.6, 1.5]];
      for (const [cx, cz] of spots) {
        off.slice(0, per).forEach(([dx, dz, r], i) => {
          pts.push({ x: cx + dx, z: cz + dz, r, i });
        });
      }
      const geo = new THREE.IcosahedronGeometry(1, 1);
      const leafHex = scene.paletteDerived?.leafMid || scene.palette?.leafMid || '#7FA643';
      const leafHex2 = scene.paletteDerived?.leafDeep || scene.palette?.leafDeep || '#557A33';
      const inst = new THREE.InstancedMesh(geo, mats.byHex(leafHex), pts.length);
      inst.name = 'hedges';
      const m4 = new THREE.Matrix4();
      const qq = new THREE.Quaternion();
      const vv = new THREE.Vector3();
      const ss = new THREE.Vector3();
      pts.forEach((p, k) => {
        vv.set(p.x, terrain.yAt(p.x, p.z) + p.r * 0.62, p.z);
        qq.setFromEuler(new THREE.Euler(0, k * 0.7, 0));
        ss.set(p.r, p.r * 0.82, p.r);
        m4.compose(vv, qq, ss);
        inst.setMatrixAt(k, m4);
        // 三团一深：全同色会读成一块塑料，深浅交错才有团簇感
        inst.setColorAt(k, new THREE.Color(k % 3 === 0 ? leafHex2 : leafHex));
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.castShadow = true;
      inst.receiveShadow = true;
      root.add(inst);
    }
  }

  await stage('几何 · 围墙与跑道');
  /* ── 三色跑道：颜色取自契约（照片实测 西绿·中橙·东蓝） ── */
  {
    const rw = scene.courtyard.runway;
    const r = R(rw.rect);
    const rm = runwayMats(scene, mats);
    const n = rm.length || rw.strips.length;
    const w = (r.x2 - r.x1) / n;
    for (let i = 0; i < n; i++) {
      const x1 = r.x1 + w * i;
      root.add(slab({ x1, x2: x1 + w, z1: r.z1, z2: r.z2 }, 0.01, 0.02, rm[i]));
    }
  }

  /* ── 园内道路：塔东侧主通道 + 棚前支路（契约 paths） ── */
  for (const p of scene.paths || []) {
    const r = R(p.rect);
    root.add(slab(r, 0.004, 0.016, mats.path));
  }

  /* ── 自行车棚：沿北围墙东西向长棚（契约 northStrip.bikeShed，30×7）── */
  {
    const bs = scene.northStrip?.bikeShed;
    if (bs) {
      const r = R(bs.rect);
      const hPost = 2.55;
      root.add(slab(r, 0.002, 0.014, mats.path));           // 棚下水泥地坪
      const cols = Math.max(2, Math.round((r.x2 - r.x1) / 3));
      for (let i = 0; i <= cols; i++) {
        const px = r.x1 + ((r.x2 - r.x1) * i) / cols;
        for (const pz of [r.z1 + 0.3, r.z2 - 0.3]) {        // 南北两排柱
          const m = new THREE.Mesh(roundedPost(CONST.post, hPost, 0.016), mats.metal);
          m.position.set(px, hPost / 2, pz);
          m.castShadow = true;
          root.add(m);
        }
      }
      // 顶棚：北贴围墙、南檐出挑 0.45 m 遮住棚前通道的一半
      const top = slab({ x1: r.x1 - 0.45, x2: r.x2 + 0.45, z1: r.z1 - 0.02, z2: r.z2 + 0.45 }, hPost, 0.12, mats.canopy);
      root.add(top);
      // 檐口压条
      root.add(slab({ x1: r.x1 - 0.45, x2: r.x2 + 0.45, z1: r.z2 + 0.28, z2: r.z2 + 0.45 }, hPost - 0.16, 0.1, mats.roofDeck));
    }
  }

  /* ── 入口爬藤拱门＋两排座（契约 landscape.trellis / courtyard.seats）── */
  {
    const tr = scene.landscape?.trellis;
    const se = scene.courtyard?.seats;
    if (tr?.type === 'arch') {
      const w = tr.width, d = tr.depth || 0.8, h = tr.heightTo || 2.4;
      const cx = tr.at[0], cz = tr.at[1];
      const post = 0.14;
      for (const px of [cx - w / 2 + post / 2, cx + w / 2 - post / 2]) {
        for (const pz of [cz - d / 2 + post / 2, cz + d / 2 - post / 2]) {
          const m = new THREE.Mesh(roundedPost(post, h, 0.02), mats.frame);
          m.position.set(px, h / 2, pz);
          m.castShadow = true;
          root.add(m);
        }
      }
      // 顶架：横梁＋顺深短梁
      root.add(slab({ x1: cx - w / 2, x2: cx + w / 2, z1: cz - d / 2, z2: cz + d / 2 }, h, 0.07, mats.frame));
      // 爬藤：顶面绿冠＋两侧立柱绿片＋门洞上方垂藤（低视角也看得出是"绿门"）
      root.add(slab({ x1: cx - w / 2 - 0.08, x2: cx + w / 2 + 0.08, z1: cz - d / 2 - 0.08, z2: cz + d / 2 + 0.08 }, h + 0.02, 0.42, mats.vine));
      for (const px of [cx - w / 2, cx + w / 2]) {
        root.add(slab({ x1: px - 0.09, x2: px + 0.09, z1: cz - d / 2, z2: cz + d / 2 }, 0.08, h - 0.02, mats.vine));
      }
      for (const sgn of [-1, 1]) {
        const px = cx + sgn * (w / 2 - 0.28);
        root.add(slab({ x1: px - 0.28, x2: px + 0.28, z1: cz - d / 2 + 0.02, z2: cz + d / 2 - 0.02 }, h - 0.78, 0.78, mats.vine));
      }
    }
    if (se) {
      const [sw, sd] = se.size || [2.2, 0.42];
      const sg = se.gap ?? 0.08;
      const n = se.rows || 2;
      const z0 = se.position[1] - (sd * n + sg * (n - 1)) / 2;
      for (let i = 0; i < n; i++) {
        const zz = z0 + i * (sd + sg);
        const r = { x1: se.position[0] - sw / 2, x2: se.position[0] + sw / 2, z1: zz, z2: zz + sd };
        root.add(slab(r, 0.024, 0.42, mats.seat));            // 凳面
        root.add(slab({ x1: r.x1 + 0.06, x2: r.x2 - 0.06, z1: r.z1 + 0.06, z2: r.z2 - 0.06 }, 0.014, 0.01, mats.seatTop));
      }
    }
  }

  /* ── 拱门旁四件小件（契约 courtyard.furniture v5.4）──
     两把红紫遮阳伞、白色收玩具柜、拱门东侧花坛、小型攀爬构架 */
  {
    const fu = scene.courtyard?.furniture;
    const matOf = (hex) => new THREE.MeshToonMaterial({ color: new THREE.Color(hex), gradientMap: mats.ramp, side: THREE.DoubleSide });
    if (fu) {
      /* 花坛：混凝土沿 ＋ 土面 ＋ 矮灌木 */
      if (fu.flowerBed) {
        const r = R(fu.flowerBed.rect);
        const curb = fu.flowerBed.curb ?? 0.28;
        const t = curb * 0.34;
        root.add(slab(r, 0.002, curb, mats.path));
        root.add(slab({ x1: r.x1 + t, x2: r.x2 - t, z1: r.z1 + t, z2: r.z2 - t }, 0.01, curb * 0.84, mats.soil));
        const n = 5;
        for (let i = 0; i < n; i++) {
          const px = r.x1 + t + ((r.x2 - r.x1 - 2 * t) * (i + 0.5)) / n;
          const pz = (r.z1 + r.z2) / 2 + (i % 2 ? 0.12 : -0.12);
          const g = new THREE.SphereGeometry(curb * 0.86, 10, 8);
          const m = new THREE.Mesh(g, mats.vine);
          m.position.set(px, curb * 0.95, pz);
          m.castShadow = true;
          root.add(m);
        }
      }
      /* 白色收玩具柜：柜体＋三只彩色筐（柜门朝南，对内院） */
      if (fu.toyCabinet) {
        const r = R(fu.toyCabinet.rect);
        const h = fu.toyCabinet.height || 1.15;
        const cm = matOf(fu.toyCabinet.color || '#F1F2EE');
        root.add(slab(r, 0.012, h, cm));
        // 柜顶一排小绿植（契约 topPlants）
        const tp = fu.toyCabinet.topPlants || 0;
        for (let i = 0; i < tp; i++) {
          const tx = r.x1 + ((r.x2 - r.x1) * (i + 0.5)) / tp;
          const tz = (r.z1 + r.z2) / 2;
          const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.055, 0.12, 8), mats.byHex((scene.palette || {}).propPlanter));
          pot.position.set(tx, h + 0.06, tz);
          root.add(pot);
          const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), mats.vine);
          leaf.position.set(tx, h + 0.2, tz);
          leaf.scale.y = 1.15;
          root.add(leaf);
        }
        const bins = fu.toyCabinet.bins || [];
        const bw = (r.x2 - r.x1 - 0.2) / Math.max(bins.length, 1);
        bins.forEach((c, i) => {
          const bm = matOf(c);
          const bx1 = r.x1 + 0.1 + bw * i + bw * 0.1;
          root.add(slab({ x1: bx1, x2: bx1 + bw * 0.8, z1: r.z2 - 0.015, z2: r.z2 + 0.05 }, h * 0.34, h * 0.42, bm));
        });
      }
      /* 小型攀爬构架：原木立柱＋顶梁＋横梯＋绳网 */
      if (fu.climbFrame) {
        const r = R(fu.climbFrame.rect);
        const h = fu.climbFrame.height || 1.5;
        const p = 0.09;
        for (const px of [r.x1 + p, r.x2 - p]) {
          for (const pz of [r.z1 + p, r.z2 - p]) {
            const m = new THREE.Mesh(roundedPost(p, h, 0.02), mats.seat);
            m.position.set(px, h / 2, pz);
            m.castShadow = true;
            root.add(m);
          }
        }
        root.add(slab({ x1: r.x1 + p, x2: r.x2 - p, z1: r.z1 + p - 0.03, z2: r.z1 + p + 0.03 }, h - 0.09, 0.09, mats.seat));
        root.add(slab({ x1: r.x1 + p, x2: r.x2 - p, z1: r.z2 - p - 0.03, z2: r.z2 - p + 0.03 }, h - 0.09, 0.09, mats.seat));
        const rungs = 3;
        for (let i = 1; i <= rungs; i++) {
          root.add(slab({ x1: r.x1 + p, x2: r.x2 - p, z1: (r.z1 + r.z2) / 2 - 0.03, z2: (r.z1 + r.z2) / 2 + 0.03 }, (h * i) / (rungs + 1), 0.07, mats.seatTop));
        }
        // 中部踏板＋两道斜撑（读起来是攀爬架而不是围栏）
        root.add(slab({ x1: r.x1 + p, x2: (r.x1 + r.x2) / 2, z1: r.z1 + p, z2: r.z2 - p }, h * 0.42, 0.06, mats.seatTop));
        for (const sgn of [-1, 1]) {
          const zz = (r.z1 + r.z2) / 2 + sgn * (r.z2 - r.z1) * 0.32;
          const dx = (r.x2 - r.x1) - 2 * p;
          const dy = h * 0.62;
          const len = Math.hypot(dx, dy);
          const m = new THREE.Mesh(roundedBox(len, 0.07, 0.07, 0.02), mats.seat);
          m.position.set((r.x1 + r.x2) / 2, h * 0.5, zz);
          m.rotation.z = sgn * Math.atan2(dy, dx);
          m.castShadow = true;
          root.add(m);
        }
      }
      /* 收起的那把红紫遮阳伞：石座＋收拢的伞骨锥＋伞尖 */
      if (fu.foldedParasol) {
        const fp = fu.foldedParasol;
        const [px, pz] = fp.at;
        const h = fp.height || 2.3;
        const fm = matOf(fp.color || '#8E2B45');
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.12, 12), mats.path);
        base.position.set(px, 0.06, pz);
        base.receiveShadow = true;
        root.add(base);
        const cloth = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.14, h * 0.62, 8), fm);
        cloth.position.set(px, 0.12 + (h * 0.62) / 2, pz);
        cloth.castShadow = true;
        root.add(cloth);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, h * 0.2, 8), mats.frame);
        pole.position.set(px, 0.12 + h * 0.62 + (h * 0.1), pz);
        root.add(pole);
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 8), fm);
        tip.position.set(px, 0.12 + h * 0.82 + 0.08, pz);
        root.add(tip);
      }

      /* 矮圆桌＋坐垫：折叠伞边那一组（v7.0 补建，契约 furniture.lowTable / cushions） */
      if (fu.lowTable) {
        const lt = fu.lowTable;
        const [lx, lz] = lt.at;
        const lh = lt.height || 0.42;
        const lr = (lt.dia || 0.62) / 2;
        const legMat = mats.byHex((scene.palette || {}).frame);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, lh - 0.04, 8), legMat);
        stem.position.set(lx, (lh - 0.04) / 2, lz);
        root.add(stem);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(lr, lr, 0.05, 16), mats.byHex(lt.color));
        top.position.set(lx, lh - 0.025, lz);
        root.add(top);
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(lr * 0.55, lr * 0.6, 0.03, 12), legMat);
        foot.position.set(lx, 0.015, lz);
        root.add(foot);
      }
      for (const cu of fu.cushions || []) {
        const [cx2, cz2] = cu.at;
        const c = new THREE.Mesh(new THREE.CylinderGeometry((cu.dia || 0.42) / 2, (cu.dia || 0.42) / 2 * 0.92, 0.09, 12), mats.byHex(cu.color));
        c.position.set(cx2, 0.045, cz2);
        root.add(c);
      }

      /* 红紫遮阳伞：伞杆＋八棱伞面 */
      for (const pa of fu.parasols || []) {
        const [px, pz] = pa.at;
        const dia = pa.dia || 2.6;
        const pm = matOf(pa.color || '#C2416A');
        const poleH = 2.32;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, poleH, 8), mats.frame);
        pole.position.set(px, poleH / 2, pz);
        pole.castShadow = true;
        root.add(pole);
        const cone = new THREE.Mesh(new THREE.ConeGeometry(dia / 2, 0.46, 8), pm);
        cone.position.set(px, poleH + 0.2, pz);
        cone.castShadow = true;
        root.add(cone);
      }
    }
  }

  await stage('几何 · 立面开窗与道具');
  /* ── 立面开窗：窗宽、框料、分格全取自 facade.window ────────────
     v8.18：改成**按立面统一取格**，不再按房间宽度分。
     原来每个房间各自算「能放几扇窗」再居中，同一面墙上三层房间宽度不同
     （1F 文印室 2.5 m、3F 阅览室 6 m），窗就一排齐、一排错，用户一眼看出「贴得不齐」。
     现在先按整面墙的跨度定一组 x 中心，三层共用同一组 —— 上下必然对齐，
     契约里那句「窗洞逐层上下对齐」才真的成立。 */
  const W = F.window;
  const longZ = long.z2 - COR;      // 长翼南立面（外廊内皮）
  const shortX = short.x2 - COR;    // 短翼东立面（外廊内皮）
  const eastX = long.x2;            // 长翼东端山墙
  /** 一面墙上等距的窗中心（含两端留边） */
  const centers = (from, to, pitch = 3.4, margin = 1.15) => {
    const span = to - from - margin * 2;
    if (span <= W.width * 1.15) return [(from + to) / 2];
    const n = Math.max(2, Math.round(span / pitch) + 1);
    return Array.from({ length: n }, (_, i) => from + margin + (span * i) / (n - 1));
  };
  const run = (face, fixed, list, lv) => {
    const yc = floorY(lv) + W.sill + W.height / 2;
    for (const c of list) pushWindow(skin, face, fixed, c, yc, W);
  };

  /* 长翼：南北两面用同一组 x，东端山墙自带一组 z。
     东端山墙窗户只在圆弧楼梯塔北侧开 —— 塔（center z=-29.9、r=2.2）占据东墙南段
     z∈[-32.1,-27.7]，若窗户开进这段会穿塔、贴在圆柱面上（用户看到「圆柱楼上多出
     三个方形铁窗」）。所以山墙窗的 z 上限压到塔北界 -32.1。 */
  const longXs = centers(long.x1, eastX);
  const towerNorth = (main.stairTower.center[1] - main.stairTower.radius) + 0.3;  // 塔北界再让 0.3 m
  const shortZs = centers(long.z1, Math.min(long.z2, towerNorth));
  for (const lv of [1, 2, 3]) {
    run('s', longZ, longXs, lv);        // 南立面（朝外廊）
    run('n', long.z1, longXs, lv);      // 北立面（朝后场）—— v8.16 补的三层北墙
    run('e', eastX, shortZs, lv);       // 东端山墙（避开圆弧塔）
  }
  /* 短翼：东立面朝外廊、西立面朝西院；三层南段是露台，z 只到 deck.z1 */
  const deckR = R(scene.rooms.find((x) => x.id === 'deck.play3f').rect);
  const shortZs2 = centers(short.z1, deck.z1);   // 3F：南段是露台，东/西墙窗只排到露台北界 -20
  const shortZs1 = centers(short.z1, short.z2);  // 1F/2F：东/西墙全段到 -11（南段也是教室墙，须有窗）
  const shortXs = centers(short.x1, short.x2);
  const shortXsDeck = centers(short.x1, -4.2);   // 露台/实体东界 -4.2：露台背后墙窗不越界（shortXs 最东 -3.15 会悬在露台东侧外廊上空）
  /* 短翼南墙（z=-11）正下方是入园连廊竖段（canopy.ns，x∈[-4.2,-2]，开敞雨棚无墙）。
     南墙最东的窗会朝南凸出、悬在连廊上方，读作「浮在走廊上的窗户」。
     所以南墙窗的 x 只排到连廊竖段西边界 -4.2 为止。 */
  const shortXsSouth = centers(short.x1, -4.2);
  for (const lv of [1, 2, 3]) {
    run('e', shortX, lv < 3 ? shortZs1 : shortZs2, lv);   // 东墙：1F/2F 全段到 -11，3F 只到 -20（南段露台无墙）
    run('w', short.x1, lv < 3 ? shortZs1 : shortZs2, lv); // 西墙同理
    if (lv < 3) run('s', short.z2, shortXsSouth, lv);     // 南端（避开连廊竖段）；3F 南段是露台
  }
  // 三层露台背后那面墙（大一班南墙）：x 只排到露台东界 -4.2，避免最东一扇悬在露台外
  run('s', deckR.z1, shortXsDeck, 3);

  /* 分楼：西/北/南三面，各自一组、三层共用 */
  const A = R(annex.rect);
  const annexZs = centers(A.z1, A.z2);
  const annexXs = centers(A.x1, A.x2, 3.2, 0.9);
  for (const lv of [1, 2, 3]) {
    run('w', A.x1, annexZs, lv);
    run('n', A.z1, annexXs, lv);
    run('s', A.z2, annexXs, lv);
  }

  /* ── 楼梯厅南入口：深色木饰面套口门头（跑道尽头、爬藤拱门西侧） ── */
  {
    const pt = F.entry.portal;
    const r = R(pt.rect);
    const wood = mats.seat;
    root.add(slab({ x1: r.x1, x2: r.x1 + pt.jamb, z1: r.z1, z2: r.z2 }, 0, pt.height, wood));
    root.add(slab({ x1: r.x2 - pt.jamb, x2: r.x2, z1: r.z1, z2: r.z2 }, 0, pt.height, wood));
    root.add(slab({ x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z2 }, pt.height - pt.head, pt.head, wood));
    // 门洞内的深色玻璃门扇（贴墙、略出 20 mm，读作「门厅入口」）
    root.add(slab({ x1: r.x1 + pt.jamb, x2: r.x2 - pt.jamb, z1: r.z2 - 0.04, z2: r.z2 - 0.01 }, 0, pt.height - pt.head, mats.frame));
  }

  /* ── G5 道具与人物（契约 courtyard.props / doorFurniture / windowPlanters / people）──
     全部进同一个 root，末尾与主体一起合批：58 个人 + 30 余件道具只多十来个 DrawCall。
     G6 剖切靠**材质标记**（makeMats 里 clipBuilding）区分建筑与场地，不拆组、不多花 DrawCall。 */
  buildProps(root, scene, mats);
  /* G8：人物默认**不**并进本体 —— 时间轴要能单独重摆人。skip 时不建，
     由 main.js 调 buildPeopleHull() 单独合批成一组（材质仍共用这一份 mats，
     所以只多「人物涉及的十几个色」那些 DrawCall，不重复建材质）。 */
  if (!opts.people?.skip) buildPeople(root, scene, mats, opts.t, opts.people || {});
  buildNature(root, scene, mats, terrain);        // G5.5 乔木／种植带／沙池水池／地被
  buildPlayground(root, scene, mats);    // G5.2 滑梯／攀爬／升旗／建构

  /* 实例化提交：窗框／玻璃／栏板／木格栅各 1 个 DrawCall（属于本体） */
  instanced(root, skin.frame, mats.frame, false);
  instanced(root, skin.glass, mats.win, false);
  instanced(root, skin.rail, mats.white, false);
  instanced(root, skin.wood, mats.seat, false);

  await stage('几何 · 合批（按材质合并）', 80);
  flushWales(root);               // 所有坡屋顶（主楼两翼／分楼／小木屋）的瓦垄合成 InstancedMesh
  const hull = await mergeByMaterial(root, stage);
  hull.name = 'greybox';
  hull.userData.mats = mats;      // G8：人物单独合批时要复用这一份材质缓存
  return hull;
}

/**
 * 人物单独合批（G8 时间轴用）。
 * 人物位置是纯函数给的绝对世界坐标，所以这一组可以整组换掉而不动本体：
 * 拖时间轴 → dispose 旧的、build 新的。
 *
 * 合并方式与本体不同：**所有颜色烘进顶点色，整组只剩 1 个 Mesh**。
 * 本体是按 material.uuid 合批（一个色一个 Mesh，55 个），但人物与本体共用材质，
 * 拆开后每个共用材质会重复占一遍 DrawCall（实测 +20）。顶点色把 13 个材质压成 1 个，
 * 交互模式的 DrawCall 反而比出图模式还低（260 vs 276）。
 */
export function buildPeopleHull(scene, mats, minute, opts = {}) {
  const root = new THREE.Group();
  buildPeople(root, scene, mats, minute, opts);
  root.updateMatrixWorld(true);

  /* 直接写顶点缓冲，不再 clone()+mergeGeometries。
     实测（116 人 / 1007 件 / 5.2 万顶点）：clone 一步就要 96 ms —— 那是
     BufferGeometry.clone 每次深拷贝三个属性 + 一堆包围盒的开销，跟顶点多少无关。
     而重建是「人走起来」的节拍（6 Hz），167 ms 一帧里花 130 ms 在这上面，
     整页就只剩 6 fps —— 看起来就是「没人走动」。改成自己遍历一遍写进
     position/normal/uv/color 四个大数组，一次成型，只剩十几毫秒。
     索引几何保留索引（非索引的补一串连续索引），所以还是 1 个 DrawCall。 */
  const parts = [];
  let ramp = null, nv = 0, ni = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    if (!ramp && o.material?.gradientMap) ramp = o.material.gradientMap;
    const g = o.geometry, cnt = g.attributes.position.count;
    parts.push({ g, m: o.matrixWorld, c: o.material.color });
    nv += cnt;
    ni += g.index ? g.index.count : cnt;
  });

  const hull = new THREE.Group();
  hull.name = 'people';
  if (!parts.length) { hull.userData.mats = mats; hull.userData.dc = 0; return hull; }
  /* 一次分配到位，按下标写，不用 push —— 56 万次 push 本身就要十几毫秒 */
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3);
  const U = new Float32Array(nv * 2), C = new Float32Array(nv * 3);
  const I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const nm = new THREE.Matrix3(), nmE = nm.elements, ME = new THREE.Matrix4();
  let base = 0, ip = 0;
  for (const { g, m, c } of parts) {
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    const e = (ME.copy(m)).elements;
    nm.getNormalMatrix(m);
    const cnt = pos.count, pa = pos.array, na = nor?.array, ua = uv?.array;
    const stride = pos.itemSize;
    for (let i = 0; i < cnt; i++) {
      const s = i * stride, k = (base + i);
      const x = pa[s], y = pa[s + 1], z = pa[s + 2];
      P[k * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
      P[k * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      P[k * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      if (na) {
        const nx = na[s], ny = na[s + 1], nz = na[s + 2];
        let ax = nmE[0] * nx + nmE[3] * ny + nmE[6] * nz;
        let ay = nmE[1] * nx + nmE[4] * ny + nmE[7] * nz;
        let az = nmE[2] * nx + nmE[5] * ny + nmE[8] * nz;
        const l = Math.hypot(ax, ay, az) || 1;
        N[k * 3] = ax / l; N[k * 3 + 1] = ay / l; N[k * 3 + 2] = az / l;
      } else { N[k * 3] = 0; N[k * 3 + 1] = 1; N[k * 3 + 2] = 0; }
      U[k * 2] = ua ? ua[i * 2] : 0;
      U[k * 2 + 1] = ua ? ua[i * 2 + 1] : 0;
      C[k * 3] = c.r; C[k * 3 + 1] = c.g; C[k * 3 + 2] = c.b;
    }
    if (g.index) {
      const a = g.index.array, n = a.length;
      for (let i = 0; i < n; i++) I[ip++] = a[i] + base;
    } else {
      for (let i = 0; i < cnt; i++) I[ip++] = base + i;
    }
    base += cnt;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geo.setIndex(new THREE.BufferAttribute(I, 1));
  geo.computeBoundingSphere();
  const mat = new THREE.MeshToonMaterial({
    color: new THREE.Color(1, 1, 1),
    vertexColors: true,
    gradientMap: ramp || undefined,
    side: THREE.DoubleSide,
  });
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  hull.add(m);
  hull.userData.mats = mats;
  hull.userData.dc = 1;
  return hull;
}
