/**
 * main.js —— G3 灰盒渲染入口
 *
 * URL 参数：
 *   cam=cam.01.gate   机位 id（取自 scene.cameras）；iso = 轴测总览
 *   w / h             画布内部分辨率（默认 1600×1000）
 *   dpr               像素比（默认 1.5）
 *   orbit=1           允许鼠标旋转（人工看图时用；截图不要开）
 */
window.__T_MAIN_START = performance.now();   // 量 module 求值（three 1.47 MB 的解析）
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import scene from './scene.data.js';
import { buildGreyBox, plinthDepth } from './boxes.js';
import { createCrowd } from './crowd.js';
import { buildClassroom } from './classroom.js';
import { createPersonLayer } from './persons.js';
import { buildRoofCats } from './cats.js';
import { createActors } from './actors.js';
import { createPropLayer } from './actorprops.js';
import { buildInterior, buildRoomBox, floorInfo } from './interior.js';
import { getFlow, toMin, toHHMM } from './flow.js';
import { dayStateAt } from './daystate.js';
import { daynightAt } from './daynight.js';
import { buildNightLights } from './nightlights.js';
import { createPageTheme } from './pagetheme.js';
import { buildDecor } from './decor.js';
import { createClimate } from './climate.js';
import { buildFestival } from './festival.js';
import { createUI } from './ui.js';
import { makeSkyDome, setRound, roundCfg, roundedBox } from './materials.js';
import { readQuality, pickDpr, createGovernor, lowerThan, TIERS } from './quality.js';
import { applyLOD, lodState } from './lod.js';

const T_MAIN = { mod: window.__T_MOD, start: window.__T_MAIN_START, begin: performance.now() };
window.__T_MAIN = T_MAIN;

const q = new URLSearchParams(location.search);
/* 录屏纯净模式（v8.32）：?clean=1 —— 不建 UI 面板（无「参数」按钮、无时间轴），
   渲染循环照跑（画面能动、可切四季）；并强制 low 挡避免竖屏高 DPR 假死。
   配合键盘快捷键切机位/季节/天气，录屏画面干净无遮挡。出图基线不受影响（出图脚本从不带 clean）。 */
const CLEAN = q.get('clean') === '1';
/* 默认机位 = 轴测总览：第一次打开要先看清「这是什么」，总览最直观。
   门口／内院／露台那些「走进去看」的机位留给用户自己切（面板或 ←→）。
   显式 ?cam= 永远优先 —— 出图脚本全靠它，所以基线不受影响。 */
const camId = q.get('cam') || 'iso';
/* 尺寸：出图脚本显式传 w/h（基线必须逐字节可复现）；
   真实浏览器不传，就跟着视口走 —— 写死 1600×1000 的话手机只看到画布左上角一堵墙。 */
/* ── 视口尺寸（v8.30，iOS 修复）─────────────────────────────────
   iOS Safari 的 innerHeight 是「布局视口」：被地址栏、底部工具栏盖住的那段也算在里面。
   拿它当画布高度，画面下沿会有一段永远看不见；而地址栏收起/展开时 window 的 resize
   并不保证触发，画布尺寸就一直停在错的值上。visualViewport 给的才是真正可见的那块。
   三条纪律：
     · 桌面端两者相等 → 仍然返回 innerWidth/innerHeight，出图基线一个像素都不动；
     · 拿不到 visualViewport（老 WebView）→ 用 height:100dvh 的探针量一次；
       dvh 也不支持时那条声明会被丢弃、量到 0，自动退回 innerWidth/innerHeight；
     · 显式 ?w=/?h=（出图、自检）永远最优先，逐字节可复现。 */
const vpProbe = { el: null, dead: false };
function cssViewportSize() {
  if (vpProbe.dead) return null;
  if (!vpProbe.el) {
    const d = document.createElement('div');
    d.id = 'vp-probe';
    d.setAttribute('aria-hidden', 'true');
    d.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100dvh;visibility:hidden;pointer-events:none;';
    (document.body || document.documentElement).appendChild(d);
    vpProbe.el = d;
  }
  const r = vpProbe.el.getBoundingClientRect();
  if (!(r.width >= 1 && r.height >= 1)) { vpProbe.dead = true; return null; }   // 不认 dvh
  return { w: Math.round(r.width), h: Math.round(r.height) };
}
/** 可见视口尺寸：visualViewport 优先 → dvh 探针 → innerWidth/innerHeight */
function viewportSize() {
  const iw = window.innerWidth || 1600;
  const ih = window.innerHeight || 1000;
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0
      && (Math.abs(vv.width - iw) + Math.abs(vv.height - ih)) > 1) {
    return { w: Math.round(vv.width), h: Math.round(vv.height) };
  }
  if (!vv || !(vv.height > 0)) {
    const c = cssViewportSize();
    if (c && (Math.abs(c.w - iw) + Math.abs(c.h - ih)) > 1) return c;
  }
  return { w: iw, h: ih };
}
const VP0 = viewportSize();
let W = Number(q.get('w') || VP0.w || 1600);
let H = Number(q.get('h') || VP0.h || 1000);
/* 构图基准比例：所有机位的 fov 都是按这个比例调的（见 04_基线 全部出图） */
const BASE_ASPECT = 1600 / 1000;
/* 像素比：出图脚本显式传 dpr（基线图必须逐字节可复现），真实设备按「挡位表」倒推。
   原来写死 1.5 是两个毛病：dpr=1 的屏幕白白多渲 2.25 倍像素；
   iPad Pro@2x 横屏 2732×2048 = 5.6M 像素，加 bloom + bokeh 两组离屏缓冲直接掉到个位数帧率。
   v8.6 起 DPR 上限与像素预算都来自 quality.js 那张表（high 4.2M / mid 2.6M / low 1.4M）。 */
const TIER_TABLE = scene.style?.render?.quality?.tiers || TIERS;   // 契约优先，缺省用 quality.js 里那份
const QUAL = readQuality(q, TIER_TABLE);
let tier = QUAL.tier;
/* 录屏纯净模式强制 low 挡（v8.32）：F12 手机模拟会把 devicePixelRatio 拉到 3、
   又因桌面 UA 被判「非移动端 → high」，竖屏大画布 × DPR2.0 × MSAA4× 直接假死。
   clean 是录屏专用，画质交给 low（DPR1.0 / 无 MSAA / 无 bloom）足够，且不假死。
   出图脚本从不带 clean，基线不受影响。 */
if (CLEAN && tier.id !== 'low') tier = { ...TIER_TABLE.low, id: 'low' };
let DPR = Number(q.get('dpr') || pickDpr(W, H, tier, window.devicePixelRatio || 1));
/* v8.10：上帝视角默认开 —— 用户要的是「像微缩景观一样，拖到哪看到哪」。
   鼠标左键拖动旋转、右键平移、滚轮缩放；要锁死机位出图就 ?orbit=0。 */
const wantOrbit = q.get('orbit') !== '0';
const noShadow = q.get('shadow') === '0';   // 调试：关阴影看几何
const noBloom = q.get('bloom') === '0';      // 调试：绕过 composer 直出
/* ── G7 时刻：?t=09:15 或 ?t=555 ── */
const minuteArg = (v, dft) => {
  if (!v) return dft;
  if (String(v).includes(':')) { const [h, m] = String(v).split(':').map(Number); return h * 60 + m; }
  return Number(v);
};
/* 默认开场时刻：08:31 —— 户外时段（08:30–09:20）刚开始的那一刻。
   原来是 08:00+75 = 09:15，只差 5 分钟就进室内；2 分/秒播两秒半，场上就没人在外面了。
   用户的「打开一看操场上没人」就是这么来的（不是人被裁掉，是时段过了）。 */
const TM = minuteArg(q.get('t'), (scene.flow?.clock?.from ? toMin(scene.flow.clock.from) : 480) + 31);
window.__TM = TM;      // 排查用：开场时刻到底解析成了几分

/* ── 渲染器 ── */
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(DPR);
renderer.setSize(W, H);
renderer.shadowMap.enabled = !noShadow;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
/* ── 风格：奶油木质 + toon，全部从契约 style 读（v6.2） ── */
const L = scene.style?.lighting;
if (!L) throw new Error('契约缺 style.lighting（v6.1 起必须）');
const RD = scene.style?.render || {};
const BG = new THREE.Color(L.bg);

/* ── 调色（v8.0）：NoToneMapping 是画面「惨白」的根因 ──────────────
   原来什么都没设，three 默认 NoToneMapping —— 所有 >1 的像素直接切到纯白。
   而这一套光是 太阳 1.75 + 环境 0.62 + 半球 0.28 + 补光 0.25 ≈ 2.6 倍照度，
   米白墙（albedo 0.9）算出来 2.3，落在屏幕上是死白一片：白墙、玻璃、
   天空糊成同一块，近景（gate / court）尤其惨，因为近景全是被直射的白墙。
   总览图看着「还行」是靠雾把它压平 —— 代价是整体发灰，正是参考图最不该有的东西。

   换成 Neutral（Khronos PBR Neutral）：>1 的部分滚降而不是切掉，同时
   **保住色相与饱和度**（ACES 会把暖黄压成灰米色，正是要避免的）。
   exposure 压到 0.86：让滚降从 0.9 附近开始，高光留得下层次，
   而不是靠把整幅调暗去换对比。 */
const TONE = RD.tone || {};
const TONE_MAP = {
  neutral: THREE.NeutralToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  none: THREE.NoToneMapping,
};
renderer.toneMapping = TONE_MAP[TONE.mode] ?? THREE.NeutralToneMapping;
renderer.toneMappingExposure = TONE.exposure ?? 0.86;

renderer.setClearColor(BG, 1);
/* 无障碍（v8.6）：canvas 在无障碍树里默认是个没有名字的控件，读屏只会念「画布」。
   给一个 role + aria-label，让「这是什么」至少能被读出来；细节说明放在 index.html 的 .sr-only 里。 */
renderer.domElement.setAttribute('role', 'img');
renderer.domElement.setAttribute('aria-label',
  '团结桥幼儿园分园 3D 沙盘：三层教学楼、内院活动场、跑道与沙池');
renderer.domElement.setAttribute('aria-describedby', 'scene-desc');
renderer.domElement.classList.add('layer-bg');
document.body.appendChild(renderer.domElement);

/* ── 主体层渲染器（v8.31，返工）──────────────────────────────
   主体（建筑/场地/树/人）渲染到这张透明 canvas，叠在 #pagegrade 染色层**之上**，
   所以染色层只染背景天空、染不到主体 —— 主体颜色/亮度完全不受页面渐变影响。 */
const rendererFg = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
rendererFg.setPixelRatio(DPR);
rendererFg.setSize(W, H);
rendererFg.setClearColor(new THREE.Color(0, 0, 0), 0);   // 透明底：背景天空从下面透出来（RGB 无所谓，alpha=0）
rendererFg.shadowMap.enabled = !noShadow;
rendererFg.shadowMap.type = THREE.PCFSoftShadowMap;
rendererFg.toneMapping = renderer.toneMapping;
rendererFg.toneMappingExposure = renderer.toneMappingExposure;
rendererFg.domElement.setAttribute('aria-hidden', 'true');   // 主体层对读屏冗余
rendererFg.domElement.classList.add('layer-fg');
document.body.appendChild(rendererFg.domElement);

/* ── 承影面（v7.8）：场地是一块"从桌上切下来的地" ──────────────
   旧做法是木桌板 + 米色台布 + 四片垂布。但台布是被暖光照亮的，
   渲出来必然带米黄 —— 参考图里那是纯白背景，桌面本身没有颜色。
   现在换成 ShadowMaterial 平面：只画影子、不画颜色，背景直接交给 scene.background。
   这样「没有颜色的桌面 + 踏实落在白底上的投影」才是同一件事，而不是靠调色凑。
   只对 iso 生效（契约 diorama.onlyCams）：photo match 机位要保持「站在地上拍」。 */
const CAMCFG = scene.style?.render?.camera || {};
const DIO = scene.style?.render?.diorama || {};
const wantTable = DIO.enabled !== false && (DIO.onlyCams || []).includes(camId);

function buildDiorama() {
  const D = scene.style?.render?.diorama || {};
  const g = new THREE.Group();
  g.name = 'diorama';
  const baseBottom = (scene.site?.base?.topY ?? -0.02) - plinthDepth(scene);
  const y = D.clothY ?? (baseBottom - 0.02);
  const bd = scene.site?.boundary || { x: [-24, 36], z: [-48, 0] };
  const bw = Math.max(...bd.x) - Math.min(...bd.x) + (D.lip ?? 0.7);
  const bd2 = Math.max(...bd.z) - Math.min(...bd.z) + (D.lip ?? 0.7);
  const cx = (Math.min(...bd.x) + Math.max(...bd.x)) / 2;
  const cz = (Math.min(...bd.z) + Math.max(...bd.z)) / 2;

  /* 柔和落地投影：真阴影在这个机位下看不见 ——
     太阳方位 16°、相机方位 58°，两者只差 42°，影子的绝大部分正好躲在模型背后。
     硬算出来的影子是「有，但看不到」，而参考图里那块投影是产品渲染的做法：
     按模型轮廓做一张模糊过的暗片，垫在下面，往背光侧偏一点。
     这不是伪造光影，是补上「模型与白色台面之间那层接触感」。 */
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');
  const pad = S * 0.1;
  ctx.filter = `blur(${Math.round(S * 0.045)}px)`;
  ctx.fillStyle = D.shadowColor ?? '#4A4238';
  ctx.fillRect(pad, pad, S - pad * 2, S - pad * 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({
    map: tex, transparent: true, opacity: D.shadowOpacity ?? 0.26,
    depthWrite: false, fog: false,
  });
  const spread = D.shadowSpread ?? 1.34;
  const off = D.shadowOffset || [-2.4, 1.6];
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(bw * spread, bd2 * spread), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(cx + off[0], y, cz + off[1]);
  plane.renderOrder = -1;
  g.add(plane);
  return g;
}

/** 按材质合并一个组：桌布 5 片同色却各占 3 次绘制，合并后省 12 个 DrawCall */
function mergeGroupByMaterial(g) {
  g.updateMatrixWorld(true);
  const byMat = new Map();
  for (const c of [...g.children]) {
    if (!c.isMesh) continue;
    // 圆角盒带索引、薄板退回普通 BoxGeometry 也带索引，但半径太小时走的是另一条构造路径，
    // 两批混在一起 merge 会报「index 必须都有或都没有」——先统一摊平
    let geo = c.geometry.clone().applyMatrix4(c.matrix);
    if (geo.index) geo = geo.toNonIndexed();
    if (!byMat.has(c.material.uuid)) byMat.set(c.material.uuid, { mat: c.material, geos: [] });
    byMat.get(c.material.uuid).geos.push(geo);
    g.remove(c);
  }
  for (const { mat, geos } of byMat.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat);
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}


/** 仰角＋方位角＋距离 → 世界坐标（方位从 +X 起算，向 +Z 转） */
function dirFromAngles(elevDeg, azDeg, dist) {
  const e = (elevDeg * Math.PI) / 180;
  const a = (azDeg * Math.PI) / 180;
  const h = dist * Math.cos(e);
  return [h * Math.cos(a), dist * Math.sin(e), h * Math.sin(a)];
}

/* ── 场景 ────────────────────────────────────────────────
   v8.17：两个互斥的根节点。
     campusGroup —— 整个微缩校园（建筑、场地、树、人物、天光、灯光）都在这里面；
     classroomGroup —— 独立的教室内景（classroom.js 从零建，不借校园一根线）。
   进教室时 campusGroup.visible=false，返回时反过来。**不做任何局部隐藏** ——
   之前那版「藏掉建筑体量、只留一间薄壳」就是悬空楼板的来源。 */
const s = new THREE.Scene();
const campusGroup = new THREE.Group();
campusGroup.name = 'campusGroup';
s.add(campusGroup);
s.fog = new THREE.Fog(BG, L.fogNear, L.fogFar);
/* v8.29：增益 1 —— 这张穹顶贴图现在是被「页面主题」直接喂色的，
   再乘 1.14/2 的增益就会比页面亮一大截，画布内外立刻断层。 */
const skyDome = makeSkyDome(L.skyTop, L.skyBottom, 600, 1);
/* 天空穹顶（v8.0）：默认不进场景。
   实测结论 —— 走 EffectComposer 时几何天空无法保持纯白：材质 color 给到 1.16
   （线性 1.139），出来只有 #F3F2EE；而同一时刻把穹顶 visible=false，clearColor
   出来是 #FFFFFF 纯白。差这 12 个色阶不是调参能补的，是「几何体要先渲染进
   linear RT、再被 OutputPass 统一 tone map」这条链路本身的损耗。
   而参考图的背景就是一块纯色白纸，本来也不需要渐变 —— 契约里 skyTop/skyBottom
   相差只有 1–2 个色阶，穹顶纯属历史包袱。所以默认 flattenSky=true 只留 clearColor，
   天气的 skyMix 仍然通过 clearColor 生效，一切照旧。 */
/* v8.29：穹顶无条件进场景 —— 整页要求一条竖直渐变，画布天空必须自己带渐变。 */
/* v8.31（返工）：天空独立成 skyGroup 并设 layer 1 —— 与主体(layer 0)分层渲染，
   这样天空能被 #pagegrade 染色层盖住，而主体渲染到另一个 canvas 完全不受染色。 */
const skyGroup = new THREE.Group();
skyGroup.name = 'skyGroup';
skyGroup.add(skyDome);
skyDome.layers.set(1);
skyGroup.layers.set(1);
s.add(skyGroup);
if (wantTable) campusGroup.add(buildDiorama());

const hemi = new THREE.HemisphereLight(
  new THREE.Color(L.hemi.sky), new THREE.Color(L.hemi.ground), L.hemi.intensity
);
campusGroup.add(hemi);
const sun = new THREE.DirectionalLight(new THREE.Color(L.sun.color), L.sun.intensity);
sun.position.set(...dirFromAngles(L.sun.elevationDeg, L.sun.azimuthDeg, L.sun.distance));
sun.castShadow = true;
/* 阴影贴图尺寸由挡位决定（v8.6）：契约里的 4096 是上限，实际取 min(契约, 挡位)。
   场地 60×48 m、shadow camera extent 72（±72 m 的正交框），4096 是 3.5 cm/texel，
   2048 是 7 cm —— 一棵树、一栋楼的投影几乎看不出差别，但显存与采样带宽省 4 倍。
   低挡再收到 1024（14 cm），只在核显实在扛不住时用，代价是人偶的影子会糊一点。 */
const shadowOverride = Number(q.get('shadowmap') || 0);
const SHADOW_SIZE = Math.min(L.shadow.mapSize, shadowOverride || tier.shadow);
sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
const sc = sun.shadow.camera;
sc.left = -L.shadow.extent; sc.right = L.shadow.extent;
sc.top = L.shadow.extent; sc.bottom = -L.shadow.extent;
sc.near = 10; sc.far = 320;
sc.updateProjectionMatrix();   // 必须：改了 ±extent 不更新，投影仍是默认 ±5，阴影只盖住中心 10 m
sun.shadow.bias = L.shadow.bias;
sun.shadow.normalBias = L.shadow.normalBias;
sun.shadow.radius = L.shadow.radius;      // PCFSoft 的柔性半径
campusGroup.add(sun);
campusGroup.add(sun.target);

const ambient = new THREE.AmbientLight(new THREE.Color(L.ambient.color), L.ambient.intensity);
campusGroup.add(ambient);

const fill = new THREE.DirectionalLight(new THREE.Color(L.fill.color), L.fill.intensity);
fill.position.set(...dirFromAngles(L.fill.elevationDeg, L.fill.azimuthDeg, 90));
campusGroup.add(fill);

let ROUND_SHOW = roundCfg();

/* ── G5.1 圆角参数：从契约 style.render.round 读，URL ?fat= 可临时覆盖对比 ──
   fat 只覆盖 massingRadius（建筑体量），道具始终按短边百分比走。 */
{
  const RC = scene.style?.render?.round || {};
  /* 低挡关圆角（v8.9）：体量圆角 0.72 m 是把每块砖盒切成带倒角的多段几何，
     整盘下来量不小；而低挡是「能跑」的那一档，硬边在 1/3 像素密度下几乎看不出来。 */
  setRound(tier.id === 'low' ? { ...RC, ratio: 0, maxRadius: 0, massingRadius: 0 } : RC);
  const fat = q.get('fat');
  if (fat) setRound({ massingRadius: Number(fat) });
  const rc = scene.style?.render?.round || {};
  ROUND_SHOW = roundCfg();
  console.info('[round] ratio', rc.ratio, 'max', rc.maxRadius, 'massing', ROUND_SHOW.massingRadius);
}
window.__SCENE = s;   // 调试用：查合批结果
window.__RENDERER = renderer;
window.__THREE = THREE;
window.__DRAW = () => drawFrame();
window.__DIAG = () => ({
  sun: { pos: sun.position.toArray().map((v) => +v.toFixed(1)), int: sun.intensity, color: sun.color.getHexString() },
  shadow: {
    enabled: renderer.shadowMap.enabled, type: renderer.shadowMap.type,
    size: sun.shadow.mapSize.toArray(), extent: sun.shadow.camera.right,
    radius: sun.shadow.radius, map: !!sun.shadow.map,
  },
  lights: s.children.filter((o) => o.isLight).map((o) => `${o.type}:${o.intensity}`),
  mats: (() => {
    const out = [];
    boxRoot.traverse((o) => {
      if (o.isMesh && out.length < 8) {
        out.push({
          t: o.material.type, c: o.material.color ? o.material.color.getHexString() : '-',
          ramp: !!o.material.gradientMap, nm: !!o.material.normalMap,
        });
      }
    });
    return out;
  })(),
});

/* ── 相机 ──
   iso 用契约 style.render.camera.iso（仰角 32°／FOV 38／距离）：长焦压缩＋高一点的
   俯角才有「模型感」；11 个 photo match 机位仍用 cameras[] 的原坐标与 60° 广角。 */
const CAMS = Object.fromEntries(scene.cameras.map((c) => [c.id, c]));
const ISO = CAMCFG.iso || {};
const ISO_T = ISO.target || [3, 2, -24];
const iso = {
  id: 'iso',
  name: '轴测总览',
  kind: 'overview',
  pos: dirFromAngles(ISO.elevationDeg ?? 32, ISO.azimuthDeg ?? 58, ISO.distance ?? 92).map((v, i) => v + ISO_T[i]),
  look: ISO_T,
  fov: ISO.fov ?? 38,
};

let cur = camId === 'iso' ? iso : CAMS[camId];
if (!cur) {
  // G6 剖切机位用 ?eye=&look= 直接给坐标（契约 interior.shots 里带 cam:'g6'）
  if (q.get('eye')) cur = { id: camId, name: '剖切机位', pos: [0, 0, 0], look: [0, 0, -1], fov: 60 };
  else throw new Error('未知机位：' + camId);
}

/* 调试机位：?eye=x,y,z&look=x,y,z 直接给世界坐标（看局部构件用，不进契约） */
if (q.get('eye')) {
  cur.pos = q.get('eye').split(',').map(Number);
  if (q.get('look')) cur.look = q.get('look').split(',').map(Number);
  if (q.get('fov')) cur.fov = Number(q.get('fov'));
}

/* ── 竖屏构图补偿 ──────────────────────────────────────────────
   所有机位的 fov 都是按 1600×1000 调的：横屏时水平视野 = 竖直 × 1.6。
   手机竖屏 aspect 只有 0.46，同一个 fov 下水平方向只剩 29%，看到的是一条竖缝。
   总览类机位必须按「整盘进画面」重新定距（让水平半宽 ≥ 场地半对角）；
   其余机位是「站在场景里看的特写」，竖屏反而更聚焦，不动。 */
const BD = scene.site?.boundary || { x: [-38, 38], z: [-27, 27] };
const SITE_R = 0.5 * Math.hypot(
  Math.max(...BD.x) - Math.min(...BD.x),
  Math.max(...BD.z) - Math.min(...BD.z)) * 1.06;        // 半对角 + 6% 余量

/* 场地投影到屏幕两个方向上的半跨度。
   不能直接用场地的 x 跨度 —— iso 机位是斜看（方位角 58°），一块 60×48 的地，
   转 58° 之后在屏幕横向上的包围盒是 60·cos58° + 48·sin58° ≈ 72.5 m。
   按 60 算会少 12%，竖屏就正好把两边的围墙切掉（实测切了）。
   垂直方向同理，再乘 sin(俯角)（32° 把纵深压扁），末尾给建筑本体留 8 m 免得楼顶被切。 */
const AZ = ((ISO.azimuthDeg ?? 58) * Math.PI) / 180;
const ELEV = ((ISO.elevationDeg ?? 32) * Math.PI) / 180;
const SPAN_X = Math.max(...BD.x) - Math.min(...BD.x);
const SPAN_Z = Math.max(...BD.z) - Math.min(...BD.z);
const PROJ_W = SPAN_X * Math.abs(Math.cos(AZ)) + SPAN_Z * Math.abs(Math.sin(AZ));
const PROJ_D = SPAN_X * Math.abs(Math.sin(AZ)) + SPAN_Z * Math.abs(Math.cos(AZ));
const HALF_W = (PROJ_W / 2) * 1.04;
/* 垂直方向 = 场地纵深被俯角压扁后的一半 + 建筑高 8 m + 底座厚度。
   底座那 2.1 m 是往下长的，在屏幕竖直方向上要吃 2.1·cos(俯角)≈1.8 m；
   不把它算进来，竖屏「整盘进画面」就会刚好把底座下沿切掉一条。 */
const PLINTH_D = plinthDepth(scene);
/* 竖屏兜底 +2.5 m：底座让模型不再对称于 look 点（往上 12 m、往下 4.5 m），
   而 fitAspect 只有一个对称的半跨度，不对称时下沿会先被切。 */
const HALF_H = (PROJ_D / 2) * Math.sin(ELEV) + 8 + PLINTH_D * Math.cos(ELEV) + 2.5;

let bokehPass = null;          // 景深 pass：焦点要跟着相机走，见 refreshDof
function fitAspect() {
  const a = cam.aspect;
  const baseFov = cur.fov ?? 60;
  // 每次都从契约机位重算，不从当前位置算 —— 否则反复 resize 会越推越远
  cam.position.set(...cur.pos);
  let fov = baseFov;

  if (!q.get('eye') && cur.kind === 'overview' && a < BASE_ASPECT) {
    const L = new THREE.Vector3(...cur.look);
    const v = new THREE.Vector3(cur.pos[0] - L.x, cur.pos[1] - L.y, cur.pos[2] - L.z);
    const d0 = v.length();
    const needAt = (f) => {
      const t = Math.tan((f * Math.PI) / 360);
      return Math.max(HALF_W / (t * a), HALF_H / t);
    };
    let need = needAt(fov);
    /* 为了塞进画面要退出去 35% 以上，才值得换一支更广的镜头。
       注意不是「比基准窄就扩」：iPad 横屏 aspect 1.33 用原来的 38° 刚好装下，
       一刀切扩到 60° 虽然也装得下，但场地只剩中间一小块，
       四周全是大片浅色背景板 —— 看着像蒙了一层灰，其实什么都没坏。 */
    if (need > d0 * 1.35) {
      fov = 58;
      need = needAt(fov);
    }
    if (need > d0) cam.position.copy(L).add(v.setLength(need));
  }
  cam.fov = fov;
  cam.lookAt(new THREE.Vector3(...cur.look));
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  refreshDof();
}

/* 景深的**焦点距离**必须跟着相机重算。
   它在建 pass 时算了一次就再没动过：换机位、改窗口大小都会把相机挪走，
   焦点却停在老位置 —— 整幅画面就永远虚着（「一打开就是糊的」多半是这个）。
   顺带把光圈收小一档：2.4 m 的场地进深配 0.0001 的 aperture 本来就偏软。 */
function refreshDof() {
  if (!bokehPass) return;
  const u = bokehPass.uniforms;
  if (u?.focus) u.focus.value = cam.position.distanceTo(new THREE.Vector3(...cur.look));
  if (u?.aperture) u.aperture.value = DOF.aperture ?? 0.00006;
}

const cam = new THREE.PerspectiveCamera(cur.fov ?? 60, W / H, 0.4, 1400);

fitAspect();   // 位置 / fov 都由它定：竖屏的 iso 机位要按 aspect 重新拉远

/* ── G6 室内与剖切 ────────────────────────────────────────────
   四种方式（契约 interior.cutaway.modes）：
     none    不剖：外观与 11 台 photo match；室内机位（cam.interior）打开内胆
     storey  层剖：水平面切在 cutFloor 层顶（扣掉天花厚度），切掉以上
     section 纵剖：竖直面垂直于视线，切掉相机这一侧
     room    房间级：只留 cutRoom 那一间，切掉朝向相机的那面墙
   裁剪是材质级的（clippingPlanes），而且只发给「建筑材质」——
   场地、道具、树木不参与，否则一剖就把半个园子削掉了。 */
const INT = scene.interior || {};
const CU = INT.cutaway || {};
const SPACE = INT.space || {};
const cutMode = q.get('cut') || 'none';
const cutFloor = Number(q.get('cutFloor') || 3);
const cutRoom = q.get('cutRoom') || '';

renderer.localClippingEnabled = true;

/* 「建筑」= 材质带 clipBuilding 标记的网格（标记在 boxes.js makeMats 里打，
   场地/铺装/橡胶/园路/屋顶露台地面除外）。不能靠 mesh 上的自定义字段——
   mergeByMaterial 之后体量只剩「一材质一个 Mesh」，逐件标记活不下来。 */
const isBuildingMesh = (o) => o.isMesh && o.material?.userData?.clipBuilding === true;
const buildingMeshes = [];

/** 建筑材质换成带裁剪面的克隆（同材质只克隆一次，不然合批白做） */
function clipTree(root, plane, onlyBuilding) {
  const map = new Map();
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    if (onlyBuilding && !isBuildingMesh(o)) return;
    const old = o.material;
    if (!map.has(old.uuid)) {
      const m = old.clone();
      m.clippingPlanes = [plane];
      m.clipShadows = CU.clipShadows !== false;
      m.needsUpdate = true;
      map.set(old.uuid, m);
    }
    o.material = map.get(old.uuid);
  });
}

const fhA = scene.buildings.find((b) => b.id === 'building.main').floorHeight;
const fhOf = (lv) => (Array.isArray(fhA) ? fhA[Math.min(lv - 1, fhA.length - 1)] : fhA);
const floorYOf = (lv) => { let y = 0; for (let i = 1; i < lv; i++) y += fhOf(i); return y; };

/* 相机是否站在某间房里：站进去就必须打开内胆，否则看到的是实体体量的内壁（G6 之前的老问题） */
const roomAtEye = scene.rooms.find((r) => {
  if (!r.rect) return false;
  const rr = r.rect;
  const x1 = Math.min(rr[0][0], rr[1][0]), x2 = Math.max(rr[0][0], rr[1][0]);
  const z1 = Math.min(rr[0][1], rr[1][1]), z2 = Math.max(rr[0][1], rr[1][1]);
  const { y0, h } = floorInfo(scene, r);
  const [ex, ey, ez] = cur.pos;
  return ex >= x1 && ex <= x2 && ez >= z1 && ez <= z2 && ey >= y0 - 0.2 && ey <= y0 + h;
});

/* ── 人：按「看得见谁」裁一遍再进合批 ──────────────────────
   外观机位只画院子里的（室内的人本来就被屋顶挡着，画了纯属浪费）；
   室内机位只画本间房；层剖画该层＋院子；纵剖全画。
   远景（外观/总览）再降一档低模：169 个人在 2400 px 的图上只有 10 像素高，
   高模的睫毛和鞋帮全是废面（实测这一档省下 60 万三角）。 */
const peopleView = (() => {
  if (cutMode === 'section') return () => true;
  if (cutMode === 'storey') return (p) => p.floor === cutFloor || p.kind === 'yard' || p.kind === 'transit';
  if (cutMode === 'room' && cutRoom) return (p) => p.cls?.room === cutRoom || p.kind === 'yard';
  // 站在走廊里时，除了本班还要看见「正打这儿路过」的人
  if (roomAtEye) return (p) => p.cls?.room === roomAtEye.id
    || (p.kind === 'transit' && p.floor === roomAtEye.floor);
  return (p) => p.kind === 'yard' || p.kind === 'transit';
})();
const farPeople = cutMode === 'none' && !cur.interior && !roomAtEye;

/* ── 人：出图时并进本体；交互时拆成独立一组 ───────────────
   并进本体：材质并集最小，DrawCall 就是历史基线那一版（286）。
   拆开：同一材质的第二个 Mesh 各占一个 DrawCall（交集约 20 个），
   换来的是「换时刻 = 换一组几何」，时间轴才能拖。
   两种模式几何完全一样，只是分包方式不同，所以出图永远可复现。 */
/* v8.10：默认就是「活的」。公益版第一眼要能看到人在走、树在动，
   而「默认静止」是给基线图用的 —— 现在改成默认动，要静态就显式 ?ui=0。
   出图与自检全部显式传 ui=0，基线仍然逐字节可复现。 */
const UI_MODE = q.get('ui') !== '0';
/* 调试：?lawn=0 关掉草地台与地被，回到 v8.2 的平地状态。
   唯一用途是出「同机位、同尺寸」的改前改后对比图 —— 直接拿旧基线图并排会因为
   相机 / 视口差一点而看起来不像一件事。生产路径永远带草坪。 */
const NO_LAWN = q.get('lawn') === '0';
/* 首屏进度（v8.7）。buildGreyBox 内部 6 段都 await 这个回调：
   先写进度文字，再用 requestIdleCallback 交还控制权 —— 浏览器会先画一帧
   （进度条动一下），再回来继续建下一段。这样「构建」不再是 600 ms 的黑箱。 */
/* 分块构建的**触发条件**：页面到这一步已经花了 1.5 s 以上（慢网、慢机）才切。
   快网快机整段构建只要 0.56 s，为一个看不见的进度条把它切成 10 段反而多花 0.7 s ——
   用户已经盯着加载页等了 20 s 的场景里，这 0.7 s 换来的「条在动」是值的；
   而 1 s 就开完的页面里，它是纯亏。 */
const BOOT_SLOW = performance.now() > 1500;
const PROG = (label, pct) => {
  if (label) {
    try { window.__PROG?.(label, pct); } catch { /* 进度条不该影响主流程 */ }
    (window.__BOOTLOG ||= []).push([label, Math.round(performance.now())]);
  }
  /* 每次让出都记一个时间戳（切片也算）：这样自检能量出「任意两个让出之间」
     最长的一段工作 —— 那才是真正的主线程任务长度。 */
  (window.__BOOTTICKS ||= []).push(Math.round(performance.now()));
  if (!BOOT_SLOW) return undefined;          // 快路径：同步语义，一次任务建完
  /* 用 rAF 让出而不是 requestIdleCallback：实测 rIC 在忙的开局里经常等到 80 ms 兜底才回，
     6 段就是 +700 ms；rAF 是「下一帧」的确定承诺。 */
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
};
window.__PROG?.('构建几何', 60);

const boxRoot = await buildGreyBox(scene, {
  t: TM, noLawn: NO_LAWN,
  wales: tier.id !== 'low',
  // 人物一律不并进本体：两种模式都单独建一层（出图也要跟交互一致，不能烤进楼里）
  people: { skip: true },
  onStage: PROG,
});
window.__PROG?.('材质与环境', 86);
campusGroup.add(boxRoot);
window.__BOXROOT = boxRoot;
boxRoot.traverse((o) => { if (isBuildingMesh(o)) buildingMeshes.push(o); });

const MATS = boxRoot.userData.mats;
let crowd = null;            // 交互模式：全园（速度驱动的位置；只在剖切/室内机位用）
let actors = null;           // 交互模式：在场 25 个主角（十区域动作，见 showcase.js）
let propLayer = null;        // 三轮车与皮球（要每帧转，不能合批）
/* ?full=1 回到「全园」的旧视图，用来对照；默认只演 25 个主角。 */
const FULL = q.get('full') === '1';

/* ── 人物渲染层（v8.22）：一个人一个独立 Mesh ────────────────────
   以前是「全场人的顶点写进一个 BufferGeometry，1 个 DrawCall」（buildPeopleHull）。
   省是省，但一个人坐标坏掉就把整坨拉成一条彩带，暂停时还数不出人头。
   现在每人一个 Mesh，几何按「姿态 × 相位档 × 班服色」全局缓存：
     · 坏一个人只坏他自己；
     · 走的人换相位档只是 mesh.geometry = 另一份缓存，不重建、不合并；
     · DrawCall 从 1 涨到 N（N=在场人数，目前 25），预算 300 付得起。 */
let personLayer = null;
let roofCats = null;           // 瓦脊上的两只猫（1 个 InstancedMesh，1 DC）

/** 每帧：推进人群 → 把每个人的位置/姿态刷到自己的 Mesh 上 */
let personClock = 0;      // 真实秒：呼吸相位（出图模式固定 0，保证逐字节可复现）
/* 批次 5：拖动时间轴后的「快进」。不是淡出淡入、更不是瞬移 ——
   把 dt 乘一个系数交给状态机，人就是用跑的走到新位置（步态也跟着快）。
   时长按「走完为止」给（5 s），不按状态切换给：宁可多快走两秒，不要中途忽然变回常速。 */
let rushMs0 = 0;
let rushK = 1;
let rushSeq = 0;
/** 起一次快进。**新 rush 到来时旧 rush 直接作废** —— 只重置起点与系数，
    不排队、不叠加：叠加的话系数会越乘越大，人就变成残影。 */
function startRush(k = 3.0) {
  rushSeq++;
  rushMs0 = performance.now();
  rushK = k;
  window.__RUSH = { seq: rushSeq, k, ms0: Math.round(rushMs0) };
}
const RUSH_MS = 5200;
const rushing = () => rushMs0 > 0 && performance.now() - rushMs0 < RUSH_MS;
/** 连续拖动时间轴时**不**每次都起 rush（每 70 ms 重置一次 5.2 s 的窗口，
    人就永远在跑、永远到不了位）。改成：拖动过程中只改时刻与目标，
    松手 150 ms 后才起**一次** rush。 */
let rushTimer = 0;
function scheduleRush(k = 3.0) {
  if (rushTimer) clearTimeout(rushTimer);
  rushTimer = setTimeout(() => { rushTimer = 0; startRush(k); }, 150);
}

function updatePeople(dt, minute = fracMinute) {
  if (!crowd || !personLayer) return;
  /* 两套人物视图，同一时刻只开一套：
       · 默认 —— showcase 的 25 个主角，按区域做动作，上下场全走门；
       · ?full=1 或任何剖切/室内机位 —— 全园按作息摆位（室内视图靠它）。 */
  const useCrowd = FULL || cutMode !== 'none';
  const ds = dayStateAt(minute);
  const rate = rushing() ? rushK : 1;
  let all;
  if (useCrowd) {
    crowd.update(dt * rate, minute);
    all = crowd.list(peopleView);
    if (propLayer) propLayer.update([]);
  } else {
    /* 批次 3：交给状态对象，而不是一个布尔 —— 主角层要知道「这一场是早操还是户外游戏、
       上场几个人」。布尔仍然兼容（asDayState 会兜底）。 */
    actors.update(dt * rate, ds);
    const r = actors.list();
    all = r.people;
    if (propLayer) propLayer.update(r.props);
  }
  personLayer.update(all, personClock);
}

if (UI_MODE) {
  crowd = createCrowd(scene);
  crowd.snap(TM);
  actors = createActors(scene);
  propLayer = createPropLayer(scene, MATS);
  campusGroup.add(propLayer.root);
  personLayer = createPersonLayer(scene, MATS);
  campusGroup.add(personLayer.root);
  roofCats = buildRoofCats(scene, MATS, { origin: { x: 3, z: -33.5 }, y: 12.32, half: 3.2 });
  campusGroup.add(roofCats.root);
  window.__ROOF_CATS = roofCats;
  window.__ACTORS = actors;
  updatePeople(0, TM);             // 第一帧就把人和道具摆出来（主角从门内开始上场）
} else {
  /* 出图模式（ui=0）：**也走主角这一套**，把 25 个人按固定节拍空跑到第 26 秒再定死 ——
     同一个 t 必然出同一张图（纯函数），画面里的人和交互模式完全一致。
     以前这里是「123 人静态摆位」，交付图和实际看到的场景是两批人，对不上。 */
  actors = createActors(scene);
  const stillDS = dayStateAt(TM);
  const STILL_SEC = Number(q.get('sim') || 26);          // ?sim=18 可以取「第 18 秒」的那一帧
  for (let i = 0; i < Math.round(STILL_SEC * 60); i++) actors.update(1 / 60, stillDS);
  const still = actors.list();
  personLayer = createPersonLayer(scene, MATS);
  campusGroup.add(personLayer.root);
  personLayer.update(still.people, 0);
  propLayer = createPropLayer(scene, MATS);
  campusGroup.add(propLayer.root);
  propLayer.update(still.props);
  window.__ACTORS = actors;
  window.__PEOPLE = personLayer.root;
}

const wantInterior = !!cur.interior || !!roomAtEye || (cutMode === 'storey' || cutMode === 'section');
const { root: interiorRoot, outdoor: interiorOutdoor } = buildInterior(scene);
interiorRoot.visible = wantInterior;
campusGroup.add(interiorRoot);
campusGroup.add(interiorOutdoor);   // 露台草坪：露天房间，任何机位都该看见

let roomBox = null;
if (cutMode === 'room' && cutRoom) {
  roomBox = buildRoomBox(scene, cutRoom);
  if (roomBox) {
    campusGroup.add(roomBox);
    // 朝向相机的墙全部切掉：3/4 视角会同时打开两面，就是标准的娃娃屋剖视
    const c = new THREE.Vector3(...cur.pos);
    const faces = [
      ['north', new THREE.Vector3(0, 0, -1)], ['south', new THREE.Vector3(0, 0, 1)],
      ['west', new THREE.Vector3(-1, 0, 0)], ['east', new THREE.Vector3(1, 0, 0)],
    ];
    const rc = roomBox.userData.rect;
    const ctr = new THREE.Vector3((rc.x1 + rc.x2) / 2, roomBox.userData.y0 + 1, (rc.z1 + rc.z2) / 2);
    const toCam = c.clone().sub(ctr);
    toCam.y = 0;
    if (toCam.lengthSq() > 1e-6) toCam.normalize();
    const opened = [];
    for (const [id, n] of faces) {
      if (n.dot(toCam) > 0.34 && roomBox.userData.walls[id]) {
        roomBox.userData.walls[id].visible = false;
        opened.push(id);
      }
    }
    console.log('[cut] room', cutRoom, 'opened:', opened.join(','));
    // 机位在屋顶之上：天花不摘，整个房间就被一块灰板盖住
    if (roomBox.userData.ceiling && cur.pos[1] > roomBox.userData.y0 + roomBox.userData.h - 0.4) {
      roomBox.userData.ceiling.visible = false;
    }
    // 体量藏掉，只留这一个盒子（场地/道具不动，盒子才「坐」在地上）
    for (const o of buildingMeshes) o.visible = false;
  }
}

/* 层剖/纵剖：实心体量必须藏掉。它是实心块，水平切开后会在剖切面留下一个
   大平顶，正好盖住下面的家具——看起来「剖了但屋里还是空的」。
   内胆自己带四面墙与楼板，藏掉体量不影响读图。 */
if (cutMode === 'storey' || cutMode === 'section') {
  for (const o of buildingMeshes) o.visible = false;
}

if (cutMode === 'storey') {
  const yCut = floorYOf(cutFloor + 1) - (SPACE.ceilT ?? 0.18) - (CU.storeyLift ?? 0.06);
  const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), yCut);
  clipTree(boxRoot, plane, true);
  clipTree(interiorRoot, plane, false);
  clipTree(interiorOutdoor, plane, false);
}

if (cutMode === 'section') {
  const eyeV = new THREE.Vector3(...cur.pos);
  const lookV = new THREE.Vector3(...cur.look);
  const dir = lookV.clone().sub(eyeV).setY(0);
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
  dir.normalize();
  /* 主轴吸附：|dx|、|dz| 谁大就沿谁切。斜视图直接拿视线当法线会切出一道斜口子，
     切到的是走廊和办公室，出来的不是「剖面」；吸附到轴才是真正的横剖/纵剖。 */
  const axis = Math.abs(dir.x) >= Math.abs(dir.z)
    ? new THREE.Vector3(Math.sign(dir.x) || 1, 0, 0)
    : new THREE.Vector3(0, 0, Math.sign(dir.z) || -1);
  const p = lookV.clone().addScaledVector(axis, CU.sectionInset ?? 0.35);
  const plane = new THREE.Plane(axis.clone(), -axis.dot(p));
  clipTree(boxRoot, plane, true);
  clipTree(interiorRoot, plane, false);
  clipTree(interiorOutdoor, plane, false);
}

// 站在屋里拍：把体量的投影关掉，否则四面墙把阳光全吃掉，室内一片黑
// （dollhouse 的照明惯例：剖开当没墙）
if (cur.interior) for (const o of buildingMeshes) o.castShadow = false;

/* 室内补光：屋顶还在的时候太阳照不进来，只有环境光 = 一屋子灰。
   给一盏「天窗」方向的平行光（不投影＋只补不抢），toon 三档还能保住。
   但**剖切**时屋顶已经切掉了，太阳直接照进来，再补 1.05 就是过曝（实测三层剖一张白），
   所以剖切态只留 0.34 的兜底，人视角才用 1.05。 */
if (wantInterior) {
  const opened = cutMode === 'storey' || cutMode === 'section';
  // ?fill= 可覆盖补光倍率（调试/出图微调用，不写进契约）
  const fillW = q.get('fill') != null ? Number(q.get('fill')) : (opened ? 0.34 : 1.05);
  const sky = new THREE.DirectionalLight(new THREE.Color(scene.style?.lighting?.skyTop || L.skyTop), fillW);
  sky.position.set(8, 46, -16);
  sky.castShadow = false;
  campusGroup.add(sky);
  const bounce = new THREE.DirectionalLight(new THREE.Color(scene.style?.lighting?.hemi.ground || L.hemi.ground), 0.35);
  bounce.position.set(-20, 8, 10);
  bounce.castShadow = false;
  campusGroup.add(bounce);
}


/* ── 可选交互 ── */
if (wantOrbit) {
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const oc = new OrbitControls(cam, rendererFg.domElement);
  oc.target.set(...cur.look);
  oc.update();
  oc.addEventListener('change', () => { applyLOD(cam.position, tier.lod); drawFrame(); });

  /* ── 自动环绕 + 点哪进哪（v8.11／v8.13 改成默认关）──────────
     自动环绕：镜头绕场地慢慢转，像展厅里的模型台。
     但用户一上手就得让路 —— 否则镜头跟人抢方向盘，拖到一半被拽回去。
     规则：拖动/缩放立刻停，松手 idleMs 之后再自己转起来。
     v8.13：**默认不转**。用户看的是「园子里的人在动」，镜头自己在转，
     既抢注意力又让人追不上细节；要演示环绕就显式 ?auto=1。 */
  const AUTO = { on: q.get('auto') === '1', speed: 0.6, idleMs: 3000, timer: 0 };
  oc.autoRotate = AUTO.on;
  oc.autoRotateSpeed = AUTO.speed;
  /* autoRotate 与 damping 都是「每次 update 才推进一步」，
     不接到渲染循环里就完全不动（第一版就是漏了这个）。 */
  window.__OC = oc;                       // 视角/键盘在块外，拿不到这个块里的 oc
  window.__ORBIT_UPDATE = () => oc.update();
  oc.enableDamping = true;
  oc.dampingFactor = 0.08;
  const pauseAuto = () => {
    if (!AUTO.on) return;
    oc.autoRotate = false;
    clearTimeout(AUTO.timer);
    AUTO.timer = setTimeout(() => { oc.autoRotate = AUTO.on; }, AUTO.idleMs);
  };
  rendererFg.domElement.addEventListener('pointerdown', () => { window.__ROOM_UNLOCK?.(); }, true);
  rendererFg.domElement.addEventListener('pointerdown', pauseAuto);
  rendererFg.domElement.addEventListener('wheel', pauseAuto, { passive: true });

  /* ── 教室模式（v8.17）─────────────────────────────────────
     和「剖切」是两件事：剖切还是在校园里看那栋楼；这里是**换一个场景**。
     两个根节点互斥（campusGroup / classroomGroup），不做任何局部隐藏。
     相机不沿用校园的机位与 FOV：按教室包围盒重新取景，环绕中心＝教室中心，
     近距离 1.1 m（能贴到小朋友脸上），远到 2.2 倍对角线（能看全屋）。 */
  let classroom = null;          // { group, ceiling, lights, box, size, layer, step }
  let roomMode = false;
  let roomId = 'class.main.1F.xiaoyi';
  let roomLock = true;           // 教室取景每帧锁一次，用户拖动后放开
  let camTween = null;
  const camSaved = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 0, near: 0.1, far: 200, min: 0, max: 0 };

  const exitBtn = document.createElement('button');
  exitBtn.textContent = '← 返回校园';
  exitBtn.setAttribute('id', 'exitRoom');
  exitBtn.style.cssText = [
    'position:fixed', 'left:50%', 'top:18px', 'transform:translateX(-50%)',
    'padding:9px 20px', 'border-radius:999px', 'border:1px solid rgba(120,90,60,.25)',
    'background:#FFF9EE', 'color:#5B4632', 'font:600 14px/1 system-ui,"PingFang SC",sans-serif',
    'box-shadow:0 6px 18px rgba(90,60,30,.18)', 'cursor:pointer', 'z-index:40', 'display:none',
  ].join(';');
  document.body.appendChild(exitBtn);
  exitBtn.addEventListener('click', () => exitClassroom());
  // 教室模式收起右侧面板：季节/天气/节庆这一组是校园的参数，进来之后只挡画面
  {
    const st = document.createElement('style');
    st.textContent = 'body.room-mode #g8ui > .g8-card:first-child{display:none!important}';
    document.head.appendChild(st);
  }

  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  function frameRoom() {
    const { box, size } = classroom;
    const c = box.getCenter(new THREE.Vector3());
    /* 取景距离：按包围盒最大边 + FOV 算，再乘 1.18（四周留 ~10% 边距）。
       斜 3/4 视：从南偏东上方看，这样能同时看到窗、桌子和黑板。 */
    const fov = 44 * Math.PI / 180;
    const maxSide = Math.max(size.W, size.D * 1.15, size.H * 1.6);
    const dist = (maxSide / (2 * Math.tan(fov / 2))) * 1.1;
    const dir = new THREE.Vector3(0.34, 0.62, 0.71).normalize();   // 抬高一点：两排床都要进画面
    return { center: c, pos: c.clone().addScaledVector(dir, dist), fov: 44 };
  }

  function enterClassroom(room, mode) {
    if (room?.id) roomId = room.id;
    /* 批次 3：内景由**当前时刻的日状态**决定 —— 上几个人、灯多亮、坐还是躺。
       状态变了（比如拖到 12:30）就拆了重建：两种布局的家具完全不同（桌椅 vs 床），
       共用一份几何反而更容易出错。 */
    const ds = dayStateAt(fracMinute);
    const md = mode || ds.room || 'lesson';
    const key = `${md}|${ds.id}|${ds.ratio}|${ds.dim}`;
    if (classroom && classroom._key !== key) {
      s.remove(classroom.group);
      classroom.group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      try { classroom.layer?.root?.dispose?.(); classroom.layer?.material?.dispose?.(); } catch { /* 已释放 */ }
      classroom = null;
    }
    if (roomMode && classroom && classroom._key === key) return;
    if (!classroom) {
      classroom = buildClassroom(scene, MATS, {
        mode: md, roomId, state: ds, ratio: ds.ratio, dim: ds.dim,
      });
      classroom._key = key;
      classroom.roomId = roomId;
      s.add(classroom.group);
      classroom.group.visible = false;
    }
    const wasIn = roomMode;
    roomMode = true;
    roomLock = true;
    // 记住校园机位（返回时原样退回去）；从教室内换布局时不必重记
    if (!wasIn) {
      camSaved.pos.copy(cam.position);
      camSaved.target.copy(oc.target);
      camSaved.fov = cam.fov;
      camSaved.near = cam.near; camSaved.far = cam.far;
      camSaved.min = oc.minDistance; camSaved.max = oc.maxDistance;
    }

    campusGroup.visible = false;
    classroom.group.visible = true;
    exitBtn.style.display = 'block';
    document.body.classList.add('room-mode');
    s.fog = null;                       // 校园的雾会把十几米的房间糊掉
    sun.castShadow = false;             // 室内用自己的灯，不要从校园带影子进来
    if (oc) { oc.autoRotate = false; oc.enabled = false; }

    const f = frameRoom();
    camTween = null;
    oc.target.copy(f.center);
    cam.position.copy(f.pos);
    cam.fov = f.fov;
    cam.updateProjectionMatrix();
    cam.lookAt(f.center);
    // 近远裁剪面按教室尺度重设（原来 0.1/200 是校园的，贴到窗前会切掉）
    cam.near = 0.08; cam.far = 90;
    cam.updateProjectionMatrix();
    console.info('[room] enter', room?.id || '', 'visible tops:',
      s.children.filter((o) => o.visible).map((o) => o.name || o.type));
  }

  function exitClassroom(nextPos = null, nextLook = null, nextFov = null) {
    if (!roomMode) return;
    roomMode = false;
    exitBtn.style.display = 'none';
    document.body.classList.remove('room-mode');
    if (oc) oc.enabled = false;
    camTween = {
      t: 0, dur: 0.72,
      p0: cam.position.clone(),
      p1: nextPos ? nextPos.clone() : camSaved.pos.clone(),
      t0: oc.target.clone(),
      t1: nextLook ? nextLook.clone() : camSaved.target.clone(),
      f0: cam.fov, f1: nextFov ?? camSaved.fov,
    };
    cam.near = camSaved.near; cam.far = camSaved.far;
    cam.updateProjectionMatrix();
  }

  /* 教室这块是块级作用域，视角按钮在外面 —— 只开这三个口子 */
  window.__ROOM_ENTER = (mode) => enterClassroom({ id: 'class.main.1F.xiaoyi' }, mode);
  window.__ROOM_EXIT = (pos, look, fov) => exitClassroom(pos, look, fov);
  window.__ROOM_ON = () => roomMode;
  window.__ROOM_UNLOCK = () => { roomLock = false; };
  window.__VIEW_ID = () => viewCurrent;

  /** 缓动结束：把该恢复的恢复，并做一次「还剩谁可见」的自检 */
  function finishTween() {
    camTween = null;
    if (roomMode) {
      const { box, size } = classroom;
      const diag = Math.hypot(size.W, size.D, size.H);
      oc.minDistance = 1.1;
      oc.maxDistance = diag * 2.2;
      cam.near = 0.08; cam.far = 90;
    } else {
      campusGroup.visible = true;
      classroom.group.visible = false;
      s.fog = new THREE.Fog(BG, L.fogNear, L.fogFar);
      sun.castShadow = true;
      oc.minDistance = camSaved.min;
      oc.maxDistance = camSaved.max;
      cam.near = camSaved.near; cam.far = camSaved.far;
    }
    cam.updateProjectionMatrix();
    oc.enabled = true;
    oc.update();
  }

  /** 每帧推进缓动；教室模式下按相机仰角决定天花要不要让开 */
  window.__ROOM_TICK = (dt) => {
    if (camTween) {
      /* 用真实时钟算进度，不靠 dt —— 有些入口（视角按钮、headless 重绘）
         会给出 dt=0，靠累加就永远停在 t=0，相机一动不动。 */
      if (camTween.ms0 == null) camTween.ms0 = performance.now();
      camTween.t = Math.min(1, (performance.now() - camTween.ms0) / (camTween.dur * 1000));
      const k = easeInOut(camTween.t);
      cam.position.lerpVectors(camTween.p0, camTween.p1, k);
      oc.target.lerpVectors(camTween.t0, camTween.t1, k);
      cam.fov = camTween.f0 + (camTween.f1 - camTween.f0) * k;
      cam.updateProjectionMatrix();
      cam.lookAt(oc.target);
      if (camTween.t >= 1) finishTween();
    }
    /* 教室的取景**每帧锁一次**。
       原因：OrbitControls 每帧都会按 target 重算相机位置，而 enterClassroom 里那次
       缓动只跑一帧就被它拉回校园机位（实测进教室 1.5 秒后相机还在 50,50,48）。
       锁到用户第一次按下鼠标为止 —— 之后就是自由观察，不再干预。 */
    if (roomMode && classroom && !camTween && roomLock) {
      const f = frameRoom();
      cam.position.copy(f.pos);
      oc.target.copy(f.center);
      cam.fov = f.fov;
      cam.updateProjectionMatrix();
      cam.lookAt(f.center);
    }
    if (roomMode && classroom) {
      /* 时刻走过一个状态（上课 → 午睡 → 起床）就换一次内景：
         上几个人、坐还是躺、灯多亮，三件事都跟着走。 */
      if (!camTween) {
        const ds = dayStateAt(fracMinute);
        const wantMd = ds.room || 'lesson';
        if (classroom._key !== `${wantMd}|${ds.id}|${ds.ratio}|${ds.dim}`) enterClassroom(null, wantMd);
        classroom.step(dt, personClock);      // 老师巡视 / 呼吸 / 翻身 / 举手 / 灯渐变
      }
      const c = classroom.box.getCenter(new THREE.Vector3());
      // 相机高于天花 0.35 m 就把天花摘掉（俯视看全屋），压低到人视角再放回来
      classroom.ceiling.visible = cam.position.y < c.y + 0.35 + 1.4;
    }
  };

  window.__CAMOBJ = cam;   // 相机对象（__CAM 已经被「当前机位 id」占用）
  window.__ENTER = (id) => enterClassroom(id ? { id } : null);
  window.__EXIT = () => exitClassroom();
  window.__SCENE_CHECK = () => s.children
    .filter((o) => o.visible)
    .map((o) => ({ name: o.name || o.type, kids: o.children.length }));
  window.__ROOM_MODE = () => roomMode;
  window.__ROOM_INFO = () => (classroom ? {
    mode: classroom.mode, key: classroom._key, kids: classroom.kids,
    dim: classroom.dim, gain: +classroom._gain().toFixed(2),
    hemi: +classroom.lights.children[0].intensity.toFixed(2),
    state: classroom.stateId,
  } : null);

  /* 点哪进哪：射线打到建筑，取命中点所在的房间，进入那间教室。
     不进房间的点击（点到地面、树）什么都不做 —— 不能让人随手一点画面就跳走。 */
  /* 命中阈值按**指针类型**分档（v8.32）：手指落点本来就粗，
     6 px 的鼠标阈值在触屏上会把「想点、但手指抖了半格」判成拖动，点了没反应。
     鼠标/触控板/笔维持 6 px 不变。所有命中判定都必须走这一个函数。 */
  const PICK_PX = { touch: 13, pen: 6, mouse: 6 };
  const pickTolerance = (pointerType) => PICK_PX[pointerType] ?? 6;   // 未知类型按鼠标算
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let downAt = null;
  rendererFg.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
  rendererFg.domElement.addEventListener('pointerup', (e) => {
    if (!downAt) return;
    if (roomMode) return;                     // 教室里点哪里都不跳场景
    const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
    downAt = null;
    const tol = pickTolerance(e.pointerType);
    const trace = { pointerType: e.pointerType || '', tol, moved: +moved.toFixed(2), hit: false };
    window.__PICK_LAST = trace;               // 探针：自检脚本读它，证明走的是哪一档
    if (moved > tol) return;                  // 拖动不是点击
    const r = rendererFg.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, cam);
    const hits = ray.intersectObjects([boxRoot], true).filter((h) => h.object.isMesh);
    if (!hits.length) return;
    /* 命中点落在外墙上（在房间矩形边界上，甚至差几厘米），
       所以要沿射线往墙里再走 0.8 m 取一个「室内点」，用那个点判定房间。 */
    const pt = hits[0].point;
    const dir = ray.ray.direction;
    const inside = pt.clone().addScaledVector(dir, 0.8);
    const room = roomAt(inside) || roomAt(pt);
    if (room) {
      trace.hit = true;
      console.info('[goto] 房间', room.id, room.name || '');
      enterClassroom(room);
    }
  });
}

/** 命中点落在哪个房间：先按层高过滤，再按矩形包含。查不到返回 null。 */
function roomAt(pt) {
  const fl = (scene.buildings?.[0]?.floorHeight) || [];
  const yOf = (lv) => (lv <= 1 ? 0 : fl.slice(0, lv - 1).reduce((a, b) => a + b, 0));
  let best = null;
  for (const r of scene.rooms || []) {
    const rc = r.rect;
    if (!rc) continue;
    const [[x1, z1], [x2, z2]] = rc[0].length ? [rc[0], rc[1]] : [[rc.x1, rc.z1], [rc.x2, rc.z2]];
    if (pt.x < Math.min(x1, x2) || pt.x > Math.max(x1, x2)) continue;
    if (pt.z < Math.min(z1, z2) || pt.z > Math.max(z1, z2)) continue;
    const lv = r.floor || 1;
    const y0 = yOf(lv), y1 = y0 + (fl[lv - 1] || 3.6);
    if (pt.y < y0 - 0.2 || pt.y > y1 + 0.2) continue;
    if (!best || (r.area || 1) < (best.area || 1)) best = r;   // 命中多个取最小的那个房间
  }
  return best;
}

/* ── 后期：轻 Bloom（只有最亮的一点点溢出，别过曝） ── */
let composer = null;
let bloomPass = null;
const DOF = CAMCFG.dof || {};
const wantDofBase = DOF.enabled !== false && camId === 'iso' && q.get('dof') !== '0';
/* 挡位表决定后期开到哪一档（v8.6）：
   Bloom  mid 半分辨率、low 直接关；DOF  mid 半分辨率、low 直接关。
   Bloom 在契约里本来就是关的（v8.0 的死结），所以这一挡现在等于只影响 DOF —— 
   但表先立在这儿，将来要开 bloom 不用再改一遍逻辑。 */
const wantBloom = !!RD.bloom?.enabled && tier.bloomScale > 0;
const wantDof = wantDofBase && tier.dof;
/* ?msaa=0..8 直接覆盖挡位（验收和排查用：只改这一点，别的都不动，A/B 才干净） */
const msaaOf = (t) => {
  const v = q.get('msaa');
  return v === null ? t.msaa : Math.max(0, Math.min(8, Number(v) || 0));
};
/* 后期链在 bloom 与 dof 里任一需要时就建。
   v8.0 之前是 `if (bloom.enabled)` 一个条件：关掉 bloom 会把 BokehPass 一起带死 ——
   而景深才是「移轴微缩模型」的命根子，比 bloom 重要得多。
   v8.31（返工）：分层渲染后**主体层不开景深**（用户要「主体不虚化」+ 透明合成），
   整个后期链（composer/bloom/dof）停建，主体走 rendererFg 直渲。 */
if (false && !noBloom && (wantBloom || wantDof)) {
  // 用 EffectComposer 默认的 renderTarget：它会自行把 texture.colorSpace 设成线性，
  // 手动 new WebGLRenderTarget 会让颜色管线错位（实测整体压暗约 2.6 倍）
  // v8.31（返工）：composer 改绑 rendererFg（主体层），DOF 只对主体生效；背景天空走 renderer 直渲。
  composer = new EffectComposer(rendererFg);
  /* MSAA（v8.6）：WebGLRenderer({antialias:true}) 只作用于默认帧缓冲，对离屏缓冲无效 ——
     iso 走 EffectComposer，之前那张图一直是**没有抗锯齿**的，屋脊在 200% 放大下是阶梯。
     WebGL2 的 renderTarget.samples 是原生多重采样，设置后必须 dispose 让它在下次渲染时重建。 */
  const ms = msaaOf(tier);
  if (ms > 0) {
    composer.renderTarget1.samples = ms;
    composer.renderTarget2.samples = ms;
    composer.renderTarget1.dispose();
    composer.renderTarget2.dispose();
  }
  composer.addPass(new RenderPass(s, cam, null, null, 0));
  if (wantBloom) {
    const sz = rendererFg.getDrawingBufferSize(new THREE.Vector2());
    const bs = tier.bloomScale;
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.round(sz.x * bs), Math.round(sz.y * bs)),
      RD.bloom.strength, RD.bloom.radius, RD.bloom.threshold
    );
    composer.addPass(bloomPass);
  }
  if (wantDof) {
    // 浅景深：焦点落在场地中心，只在桌沿与远角留一点点虚（focus 由运行时算，不写死）
    const focus = cam.position.distanceTo(new THREE.Vector3(...cur.look));
    bokehPass = new BokehPass(s, cam, {
      focus, aperture: DOF.aperture ?? 0.0001, maxblur: DOF.maxblur ?? 0.0055,
    });
    bokehPass.userData = { want: true };   // drawFrame 用它判断「这档要不要景深」
    composer.addPass(bokehPass);
    refreshDof();          // 建完立刻按当前相机定焦点/光圈
  }
  composer.addPass(new OutputPass());
}

/* 后期各 pass 的尺寸必须显式按挡位设一次：composer.setSize() 会把每个 pass
   都设成满分辨率，之后 bloom/dof 的半分辨率就被覆盖掉了。 */
function applyPostSizes() {
  if (!composer) return;
  const sz = rendererFg.getDrawingBufferSize(new THREE.Vector2());
  if (bloomPass) {
    bloomPass.setSize(Math.round(sz.x * tier.bloomScale), Math.round(sz.y * tier.bloomScale));
  }
  if (bokehPass) {
    bokehPass.setSize(Math.round(sz.x * tier.dofScale), Math.round(sz.y * tier.dofScale));
  }
}
applyPostSizes();

/* 挡位实况：给 HUD、给自检、也给「降一挡」用的统一出口 */
const qualityInfo = () => ({
  requested: QUAL.requested, id: tier.id, auto: QUAL.auto, why: QUAL.why,
  dpr: +DPR.toFixed(2), shadow: sun.shadow.mapSize.x, msaa: composer ? composer.renderTarget1.samples : 0,
  bloom: !!bloomPass, dof: !!bokehPass, lod: tier.lod,
  triCap: tier.triCap, dcCap: tier.dcCap,
});
window.__QUALITY = qualityInfo();

/**
 * 就地降一挡（v8.6）。不重载页面 —— 重载会丢时刻/机位/剖切状态，
 * 而且「白屏一下再出来」正是要避免的东西。
 * 四件事按代价从低到高重配：像素比 → 阴影贴图 → MSAA 采样数 → 关掉 DOF。
 */
function applyTier(next) {
  if (!next || next.id === tier.id) return tier.id;
  const prev = tier.id;
  tier = next;

  DPR = Number(q.get('dpr') || pickDpr(W, H, tier, window.devicePixelRatio || 1));
  renderer.setPixelRatio(DPR);
  renderer.setSize(W, H);
  rendererFg.setPixelRatio(DPR);
  rendererFg.setSize(W, H);

  const sz = Math.min(L.shadow.mapSize, tier.shadow);
  if (sun.shadow.mapSize.x !== sz) {
    sun.shadow.mapSize.set(sz, sz);
    // 贴图尺寸变了要丢掉旧的（three 不会自己重建），下一帧按新尺寸重新分配
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }

  if (composer) {
    const ms = msaaOf(tier);
    if (composer.renderTarget1.samples !== ms) {
      composer.renderTarget1.samples = ms;
      composer.renderTarget2.samples = ms;
      composer.renderTarget1.dispose();
      composer.renderTarget2.dispose();
    }
    if (bokehPass && !tier.dof) {
      composer.removePass(bokehPass);
      bokehPass.materialBokeh?.dispose?.();
      bokehPass = null;
    }
    composer.setSize(W, H);
    applyPostSizes();
  }

  window.__QUALITY = qualityInfo();
  updateLOD();
  applyShadowBudget();
  updateHud(curMin);
  drawFrame();
  console.info(`[quality] ${prev} → ${tier.id}（dpr ${DPR.toFixed(2)}／阴影 ${sz}／MSAA ${tier.msaa}×）`);
  return prev;
}
window.__SET_TIER = (id) => applyTier({ ...TIER_TABLE[id], id });

const drawFrame = () => {
  /* v8.31（返工）：分层渲染，主体层关景深 ——
     背景天空(layer 1)走 renderer 直渲（被 #pagegrade 染色）；
     主体(layer 0)走 rendererFg 直渲（透明底，不受染色）。
     关掉 DOF：① 用户要「主体不虚化、四角清晰」；② EffectComposer 的
     renderTarget 不保留 alpha，透明主体层经过 DOF 会把透明区渲成不透明黑。 */
  const savedMask = cam.layers.mask;

  // 1) 背景层：只画天空
  cam.layers.set(1);
  renderer.render(s, cam);

  // 2) 主体层：只画主体（沙盘/建筑/树/人），透明底叠在染色层之上
  cam.layers.set(0);
  rendererFg.render(s, cam);

  cam.layers.mask = savedMask;   // 还原（orbit 等其它调用不受影响）
  return undefined;
};

/* ── 投影预算（v8.9）──────────────────────────────────────
   低挡要同时满足 DC ≤120、三角 ≤500k，但整盘开关阴影都不对：
   全开会把阴影通道整遍再画一次（DC 147 / 三角 605k），全关又丢掉地面的接触感。
   折中：**只让大件投影**。建筑、大屋面这些每块几千面，留；树冠、地被、小道具
   这些每块几十面，投出来的影子本来也糊在别人的影子里，去掉。
   门槛按「单块几何的面数」判，不乘实例数 —— 否则 500 个叶团（每个 20 面）
   乘出来 1 万面，看着像大件，其实每一片都没有自己的影子。 */
function applyShadowBudget() {
  const min = tier.shadowMinTri || 0;
  boxRoot.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    if (o.userData.shadowDefault === undefined) o.userData.shadowDefault = o.castShadow;
    if (min === 0) { o.castShadow = o.userData.shadowDefault; return; }
    const g = o.geometry;
    if (!g) return;
    const tri = (g.index ? g.index.count : g.attributes.position.count) / 3;
    o.castShadow = o.userData.shadowDefault && tri >= min;
  });
}
window.__SHADOW_BUDGET = () => {
  let on = 0, off = 0;
  boxRoot.traverse((o) => { if ((o.isMesh || o.isInstancedMesh) && o.castShadow) on++; else if (o.isMesh || o.isInstancedMesh) off++; });
  return { on, off, min: tier.shadowMinTri };
};

/* ── 树冠风动（v8.8 item 16）────────────────────────────────
   只在顶点着色器里位移，不动矩阵、不动实例数 —— 建筑纹丝不动，树冠自己晃。
   位移量按实例缩放走（大树晃得多、小花小果几乎不动），相位取自实例的世界位置，
   所以同一片林子不会整齐划一地「一起呼吸」。
   只在 high 挡开：mid/low 是要跑得动的挡位，晃这一下不值那些 ALU。
   prefers-reduced-motion 下直接不注入。 */
const SWAY = { u: { value: 0 }, on: false };
function enableSway(mat) {
  if (!mat || mat.userData.sway) return;
  mat.userData.sway = true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SWAY.u;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      [
        '#include <begin_vertex>',
        '#ifdef USE_INSTANCING',
        '  float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 1.3;',
        '  float sc = length(instanceMatrix[0].xyz);',
        '  transformed.x += sin(uTime * 1.6 + ph) * 0.018 * sc;',
        '  transformed.z += cos(uTime * 1.1 + ph * 1.7) * 0.014 * sc;',
        '#endif',
      ].join('\n')
    );
  };
  mat.needsUpdate = true;
  SWAY.on = true;
}
function setupSway() {
  const crowns = s.getObjectByName('treeCrowns');
  const mat = crowns?.material;
  if (!mat) return;
  if (tier.id === 'high' && !REDUCED) enableSway(mat);
  else if (mat.userData.sway) { mat.onBeforeCompile = () => {}; mat.needsUpdate = true; SWAY.on = false; }
}
window.__COMPOSER = () => composer;   // 调试用：查 renderTarget 的 samples / 分辨率

/* 远景几何切换（v8.8）：整片绿化按「相机到林心」的距离换低模。
   机位切了、挡位降了、手动转了视角，都要重算一次。 */
function updateLOD() {
  applyLOD(cam.position, tier.lod);
  window.__LOD = lodState();
}
window.__LOD_UPDATE = updateLOD;

/* ── G8 气候：季节 × 天气（?season=autumn&weather=rain） ──────
   spring + clear 的 delta 全是 0，也就是 G7 交付的那一版画面；
   其余 19 组都在它之上算偏移，所以历史基线永远能复现。 */
const climate = createClimate(scene, {
  root: s,
  sun, hemi, ambient, fill,
  sky: skyDome, fog: s.fog, renderer, bg: BG, sunDir: dirFromAngles, camera: cam,
  tone: TONE,
  /* 雾距的定标基准：契约 iso 机位离场地中心多远。相机比它远（手机竖屏）时
     雾要等比外推，否则整盘会被雾罩成一张灰纸 —— 见 climate.js fitFog。 */
  fogRef: Math.hypot(iso.pos[0] - iso.look[0], iso.pos[2] - iso.look[2]),
  base: { sun: L.sun, hemi: L.hemi, ambient: L.ambient },
});
const SEASON0 = q.get('season') || scene.climate.default.season;
const WEATHER0 = q.get('weather') || scene.climate.default.weather;
let climateState = { season: SEASON0, weather: WEATHER0 };
try {
  climate.set(SEASON0, WEATHER0);
} catch (e) {
  console.warn('[climate] 参数不合法，回落到默认：', e.message);
  climate.set(scene.climate.default.season, scene.climate.default.weather);
  climateState = { ...scene.climate.default };
}

/* ── 批次 5：昼夜 × 季节 ─────────────────────────────────────
   昼夜不是「第五季」，而是一条独立的 24 小时曲线（daynight.js），和季节相乘。
   这里先按开场时刻落一次，之后的每帧在 tick 里更新（只改光与雾，不动几何）。 */
climate.setDay(daynightAt(TM));
const nightLights = buildNightLights(scene, MATS);
campusGroup.add(nightLights.root);
window.__NIGHTLIGHTS = nightLights;

/* 页面（画布外）的配色：同一套「季 × 天气 × 昼夜」换算成 CSS 变量。
   首帧直接落位（不从奶油白淡过去），之后由 stepDayLight 在档位变化时更新。 */
const pageTheme = createPageTheme(scene);
const tk0 = pageTheme.apply({ season: climate.state.season, weather: climate.state.weather, minute: TM });
climate.setSky(tk0.top, tk0.bottom);
let lastTk = tk0;
/* 画布天空要过 OutputPass 的 tone map，pastel 会被压灰一截。
   这里做一次「取色 → 把穹顶往上顶 → 再取色」的收敛（最多 3 轮）：
   目标是让画布上的天空等于契约色，页面渐变用的就是契约色，两边又准又齐。 */
let skyFix = { top: tk0.top, bottom: tk0.bottom, n: 0 };
function stepSkyFix() {
  if (!skyFix) return;
  skyFix = null;                       // 只取一次：这是「对齐」，不是「校正」
  const got = pageTheme.probe(renderer.domElement);
  if (!got) return;
  /* 画布天空过完 tone map 之后和契约色一定有偏差，而且相机俯视只看得到穹顶中段，
     渐变在画布里根本铺不开 —— 所以别跟它较劲：
       1) 页面平色直接取画布底边的那个像素（接缝为零）；
       2) 渐变交给盖在画布上面的染色层（#pagegrade）。
     页面于是 = 画布同一个像素 + 同一层染色，两边逐像素一致。 */
  const hx = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  pageTheme.setBase(hx(got.bottom));
}
buildDecor();
window.__PAGETHEME = pageTheme;

/* ── 视口变化 ──────────────────────────────────────────────────
   出图脚本传死了 w/h，一辈子不用 resize；真实浏览器窗口可以拖、
   手机可以转屏，所以画布、相机、每条后期 pass 都得跟着改。
   静态页不跑 RAF，改完必须手动重画一次，否则窗口拉伸后画面不动。 */
let resizeTimer = 0;
function onResize() {
  const vs = viewportSize();
  const nw = Number(q.get('w') || vs.w || 1600);
  const nh = Number(q.get('h') || vs.h || 1000);
  if (nw === W && nh === H) return;
  W = nw; H = nh;
  cam.aspect = W / H;
  fitAspect();
  // 像素预算跟面积走：横竖屏切换后宽高对调，但桌面拖窗口可能差很多
  DPR = Number(q.get('dpr') || pickDpr(W, H, tier, window.devicePixelRatio || 1));
  renderer.setPixelRatio(DPR);
  renderer.setSize(W, H);
  rendererFg.setPixelRatio(DPR);
  rendererFg.setSize(W, H);
  if (composer) composer.setSize(W, H);
  applyPostSizes();          // composer.setSize 会把 pass 拉回满分辨率，这里按挡位再压回去
  climate?.refitFog();
  updateHud(curMin);
  drawFrame();
}
// 拖窗口会连发几十次 resize，每次重建 renderTarget 很贵，压到 120 ms 一次
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(onResize, 120);
});
window.addEventListener('orientationchange', () => setTimeout(onResize, 200));
/* iOS：地址栏收起/展开只发 visualViewport 的 resize，window 的 resize 不保证发。
   走**同一条** 120 ms 防抖（不另开计时器、不改时长）。 */
window.visualViewport?.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(onResize, 120);
});

/* ── G8 节日：装饰是挂上去的构件，不改建筑几何（?fest=fest.newyear） ── */
let festRoot = null;
/* ── 节日：0.4 秒淡入淡出（v8.26）────────────────────────────
   以前是「整个组 remove + 重建」，切换时画面直接跳。现在：
   新组从 opacity 0 淡到 1，旧组同时从 1 淡到 0，淡完再 dispose。
   材质是 festival.js 每件新建的（不走 mats.byHex 缓存），改 opacity 不会波及建筑。 */
const festFades = [];
function prepFade(root, a) {
  const seen = new Set();
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
      if (seen.has(m)) continue;
      seen.add(m);
      m.userData.baseOpacity = m.opacity;
      m.transparent = true;
      m.opacity = a * (m.userData.baseOpacity ?? 1);
      m.depthWrite = a > 0.55;
    }
  });
}
function stepFestFade() {
  if (!festFades.length) return;
  const now = performance.now();
  for (let i = festFades.length - 1; i >= 0; i--) {
    const f = festFades[i];
    const k = Math.min(1, (now - f.ms0) / f.dur);
    const a = f.from + (f.to - f.from) * k;
    const seen = new Set();
    f.root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (seen.has(m)) continue;
        seen.add(m);
        m.opacity = a * (m.userData.baseOpacity ?? 1);
        m.depthWrite = a > 0.55;
      }
    });
    if (k >= 1) {
      if (f.remove) {
        f.root.removeFromParent();
        f.root.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      } else {
        // 淡入结束：恢复成不透明，省掉整组半透明排序的开销
        f.root.traverse((o) => {
          if (!o.isMesh || !o.material) return;
          for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
            m.transparent = false;
            m.opacity = m.userData.baseOpacity ?? 1;
            m.depthWrite = true;
          }
        });
      }
      festFades.splice(i, 1);
    }
  }
}

function setFestival(id) {
  const old = festRoot;
  festRoot = null;
  if (old) festFades.push({ root: old, from: 1, to: 0, ms0: performance.now(), dur: 420, remove: true });
  if (!id) return { id: null, count: 0, dc: 0 };
  const { root, item, count } = buildFestival(scene, id);
  if (!item) return { id: null, count: 0, dc: 0 };
  festRoot = root;
  campusGroup.add(root);
  prepFade(root, 0);
  festFades.push({ root, from: 0, to: 1, ms0: performance.now(), dur: 420, remove: false });
  return { id, count, dc: root.userData.dc || 0 };
}
const fest0 = q.get('fest') || '';
let festState = setFestival(fest0);

/* ── 时刻：整个页面的「唯一变量」────────────────────────────
   换时刻 = 换人物组（纯函数给的坐标），不动本体、不动材质。 */
let curMin = TM;
let fracMinute = TM;      // 小数分钟：给人物的，不取整
let peopleMinute = TM;    // 上一次的时间（判「用户拖了时间轴」）
let hudMinute = -1;       // HUD 上一次刷到的整数分钟

/* ── 人物层 0.5 s 淡入淡出（批次 3）────────────────────────
   换时刻 / 换布局时人不会「啪」地换一批：整层从 0.26 淡回 1。
   整层共用一个材质（BatchedMesh 只有一个 material），所以这是一次 uniform 赋值，
   不重建几何、不逐人处理。拖动时间轴是连续的，所以**不排队列**
   （淡出→再淡入会一路闪），只把不透明度压回去再自己回升：
   连续拖就是一层薄残影，松手立刻恢复实心。 */
let pFadeA = 1;
function flashPeople(from = 0.26) {
  if (!personLayer) return;
  pFadeA = from;
  personLayer.material.transparent = true;
  personLayer.material.opacity = from;
  personLayer.material.depthWrite = false;
}
function stepPeopleFade(dt) {
  if (!personLayer) return;
  const m = personLayer.material;
  if (pFadeA >= 1) {
    if (m.transparent) { m.transparent = false; m.opacity = 1; m.depthWrite = true; }
    return;
  }
  pFadeA = Math.min(1, pFadeA + dt / 0.5);
  m.opacity = pFadeA;
  m.transparent = pFadeA < 1;
  m.depthWrite = pFadeA > 0.72;
}

/* ── 昼夜：拖动时间轴后的「追光」（批次 5）───────────────────
   直接把太阳从 09:00 摆到 17:00 是「跳黑跳亮」。做法是让**分钟**慢慢走过去：
   1.2 秒内从旧时刻扫到新时刻，daynight 曲线本身是连续的，于是天色、雾、
   太阳角度、影子长度一起平移过去 —— 不用为光照单独写一套插值。 */
let dayLag = null;
let dayShown = TM;      // 当前画面上的「分钟」（追光期间与 fracMinute 不同）
function stepDayLight() {
  const now = performance.now();
  let m = fracMinute;
  if (dayLag) {
    const k = Math.min(1, (now - dayLag.ms0) / dayLag.dur);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    m = dayLag.from + (dayLag.to - dayLag.from) * e;
    if (k >= 1) dayLag = null;
  }
  dayShown = m;
  const d = daynightAt(m);
  climate.setDay(d);
  nightLights.setNight(d.night);
  nightLights.update(cam);
  /* 页面配色跟画布同一条时间线：季节由 climate 给（换季那一刻就变了），
     昼夜由这条曲线给。update() 内部只在「档位变了」时才写 CSS 变量，所以是零成本。 */
  const tk = pageTheme.update({ season: climate.state.season, weather: climate.state.weather, minute: m });
  /* 同一组顶/底色交给天空穹顶与雾：画布内外共用一条渐变。
     update() 只在「档位变了」时返回 token，所以这两句一整天也就跑十几次。 */
  if (tk) { climate.setSky(tk.top, tk.bottom); lastTk = tk; skyFix = { top: tk.top, bottom: tk.bottom, n: 0 }; }
  window.__DAY = { key: d.key, label: d.label, night: +d.night.toFixed(2), hour: +d.hour.toFixed(2) };
}
function setTime(minute, opts2 = {}) {
  const raw = Math.max(0, Math.min(24 * 60 - 1, Number(minute)));
  const m = Math.round(raw);
  /* 早退条件曾经是 `m === curMin`（只比整数分钟）：播放时每帧只推进 0.07 分，
     十几帧都还是同一个整数，于是整段早退、几何一次不重建 —— 人当然不动。
     现在比「小数也几乎没变」才算重复调用，重建节拍交给下面的 167 ms 节流。 */
  if (m === curMin && Math.abs(raw - fracMinute) < 1e-4 && !opts2.force) return curMin;
  curMin = m;
  fracMinute = raw;
  if (!UI_MODE) {                     // 出图模式人物并在本体里，不改时刻
    updateHud(curMin);
    return curMin;
  }
  /* v8.12：两个问题一起修 —— 都是「看起来一顿一顿」的真因。
     ① **时间被取整了**：curMin 是整数分钟，播放在 4 分/秒下每帧只推进 0.07 分，
        四舍五入后十几帧都停在同一分钟，然后整班瞬移一分钟。用小数时间喂给
        buildPeopleHull，人就是沿着路径连续走的（layoutAt 本来就按 phase 插值）。
     ② **每帧全量重建**：116 个 chibi 每帧重造 + 合并，开销远大于收益。
        降到 6 Hz（167 ms）重建一次 —— 微缩景观本来就是这个手感。 */
  /* v8.13：这里不再重建人物 —— 位置由 crowd.js 按速度推进（tick 里每帧走一步）。
     时间轴被**拖动**（差值 > 2 分钟）是另一回事：那不是时间流逝，是用户直接换了时刻，
     让一群人花 20 秒走过去反而是错的，直接把人群对齐到新时刻。 */
  const jump = Math.abs(raw - peopleMinute) > 2;
  /* 记住「上一次的时间」。原来这一行漏了，peopleMinute 永远是开场的 TM ——
     播放两分钟之后 |raw−TM| 恒大于 2，于是**每一帧都判成「用户拖了时间轴」**，
     每帧 snap 一次，主角被钉在自己路线的起点上。 */
  peopleMinute = raw;
  if (jump) {
    const ds = dayStateAt(raw);
    if (crowd) crowd.snap(raw);
    /* 批次 5：拖动时间轴**不再瞬移**。
       以前这里直接 actors.snap()，人「啪」地换一批；现在只把时钟交给状态机，
       它会自己触发出场/退场，再用 startRush() 把 dt 放大 ——
       观众看到的是「全体快步走/跑向新的活动位」，全程 3–5 秒。
       光照不跟着跳：dayLag 让太阳用 1.2 s 从旧时刻扫到新时刻。 */
    dayLag = { from: dayShown, to: raw, ms0: performance.now(), dur: 1200 };
    if (actors && !FULL) {
      if (opts2.instant) {                 // 自检/调试要的是「立刻到位」，不是演出
        actors.snap(raw, ds);
        /* B1：人已经走到位了，不再 flashPeople(0.26) 闪淡 ——
           闪一下只会让刚就位的人群「虚一下再实」。 */
      } else {
        /* 返工第 3 项：连续拖动时不在拖动过程中起 rush（每次 seek 都重置 5.2 s 窗口
           → 人永远在跑、永远到不了位）。改成松手 150 ms 后只起一次。 */
        scheduleRush(3.0);
      }
    }
    updatePeople(0, raw);
  }
  /* HUD 只显示到分钟，没必要每帧重算一遍 layoutAt（那是 1–3 ms 的纯 JS） */
  if (m !== hudMinute) { hudMinute = m; updateHud(m); }
  if (!opts2.noDraw) drawFrame();
  return curMin;
}
/* 排查用：控制台里直接推时刻。 */
window.__SETT = (m, o) => setTime(m, o);
/* headless 软件渲染只有 1 fps，等真实时间等不来动画 —— 这个钩子按固定 1/60 步长快进，
   于是「第 N 秒的画面」可以一键取到。 */
window.__SIM = (sec) => {
  const n = Math.max(0, Math.round(sec * 60));
  for (let i = 0; i < n; i++) { personClock += 1 / 60; updatePeople(1 / 60); }
  updatePeople(0);
};
/* 人物层的体检：几个独立 Mesh、缓存了几份几何 —— 数人头就看 people。 */
window.__HULLN = () => personLayer?.stats() || null;

/* ── 镜头：6 类，切换只改相机不改场景 ── */
/* ── 批次 4：五个视角 + 0.7 s 平滑过渡 + WASD（v8.24）────────────
   契约里本来就有 11 个机位（含瓦顶特写 cam.11.roof、大门正视 cam.01.gate），
   但那是给做模型的人逐一核对构件用的。园方只要五个：
   户外全景 / 园门 / 室内游戏 / 午睡 / 瓦顶。其余机位保留在契约里，不再上按钮。 */
const VIEWS = {
  iso: { cam: 'iso', label: '户外全景' },
  gate: { cam: 'cam.01.gate', label: '园门' },
  roof: { cam: 'cam.11.roof', label: '瓦顶' },
  play: { room: 'lesson', label: '室内游戏' },
  nap: { room: 'nap', label: '午睡' },
};
let viewCurrent = 'iso';
let fly = null;

/** 把相机推到某个契约机位：先算出终点，再回到起点做缓动 */
function flyToCam(id, dur = 0.72) {
  const c = id === 'iso' ? iso : CAMS[id];
  if (!c) return false;
  const oc2 = window.__OC || null;
  const p0 = cam.position.clone();
  const t0 = oc2 ? oc2.target.clone() : new THREE.Vector3(...cur.look);
  const f0 = cam.fov;
  cur = c;
  fitAspect();                                   // 竖屏重定距也走这条路
  const p1 = cam.position.clone();
  const t1 = new THREE.Vector3(...cur.look);
  const f1 = cam.fov;
  cam.position.copy(p0); cam.fov = f0; cam.updateProjectionMatrix();
  if (oc2) { oc2.target.copy(t0); cam.lookAt(t0); }
  fly = { t: 0, dur, p0, p1, t0, t1, f0, f1 };
  return true;
}

function stepFly(dt) {
  if (!fly) return;
  /* 用真实时钟算进度：有些入口给的 dt 是 0，靠累加会永远停在 0（教室那次就是这么卡住的） */
  if (fly.ms0 == null) fly.ms0 = performance.now();
  fly.t = Math.min(1, (performance.now() - fly.ms0) / (fly.dur * 1000));
  const k = fly.t < 0.5 ? 2 * fly.t * fly.t : 1 - Math.pow(-2 * fly.t + 2, 2) / 2;
  const oc = window.__OC;
  cam.position.lerpVectors(fly.p0, fly.p1, k);
  if (oc) { oc.target.lerpVectors(fly.t0, fly.t1, k); cam.lookAt(oc.target); }
  else cam.lookAt(fly.t1);
  cam.fov = fly.f0 + (fly.f1 - fly.f0) * k;
  cam.updateProjectionMatrix();
  if (fly.t >= 1) { fly = null; oc?.update(); updateLOD(); }
}

/** 键鼠：WASD / 方向键平移，滚轮缩放与拖拽旋转交给 OrbitControls */
const heldKeys = new Set();
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    heldKeys.add(k);
    e.preventDefault();          // 方向键默认会滚页面
  }
});
addEventListener('keyup', (e) => heldKeys.delete(e.key.toLowerCase()));
addEventListener('blur', () => heldKeys.clear());

/* 录屏纯净模式（?clean=1）的键盘控制：没有 UI 面板，靠快捷键切机位/季节/天气。
   只有 clean 模式才挂（正常模式走 ui.js 的 ←→/1~6），避免两套快捷键打架。 */
if (CLEAN) {
  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
  const WEATHERS = ['clear', 'cloudy', 'rain', 'snow', 'fog'];
  addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    const st = climate.state;
    if (k === 'arrowleft' || k === 'arrowright') {
      // 切机位：← 上一个，→ 下一个（和正常模式一致）
      const ids = scene.cameras.map((c) => c.id).concat(['iso']);
      const i = ids.indexOf(cur.id);
      const next = k === 'arrowright' ? ids[(i + 1) % ids.length] : ids[(i - 1 + ids.length) % ids.length];
      setCam(next);
      drawFrame();
    } else if (k === 'q') {
      // 切季节：春→夏→秋→冬 循环
      const i = SEASONS.indexOf(st.season);
      fadeClimate(SEASONS[(i + 1) % SEASONS.length], st.weather);
    } else if (k === 'w') {
      // 切天气：晴→阴→雨→雪→雾 循环
      const i = WEATHERS.indexOf(st.weather);
      fadeClimate(st.season, WEATHERS[(i + 1) % WEATHERS.length]);
    }
  });
}

function stepKeys(dt) {
  const oc = window.__OC;
  if (!heldKeys.size || !oc) return;
  const f = new THREE.Vector3();
  cam.getWorldDirection(f);
  f.y = 0;
  if (f.lengthSq() < 1e-6) return;
  f.normalize();
  const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
  const v = new THREE.Vector3();
  if (heldKeys.has('w') || heldKeys.has('arrowup')) v.add(f);
  if (heldKeys.has('s') || heldKeys.has('arrowdown')) v.sub(f);
  if (heldKeys.has('d') || heldKeys.has('arrowright')) v.add(r);
  if (heldKeys.has('a') || heldKeys.has('arrowleft')) v.sub(r);
  if (!v.lengthSq()) return;
  const speed = roomMode ? 2.4 : 14;             // 室内尺度小，走得慢才不晕
  v.normalize().multiplyScalar(speed * dt);
  cam.position.add(v);
  oc.target.add(v);
  oc.update();
  fly = null;
}

/** 五个视角按钮的唯一入口 */
function gotoView(id) {
  const v = VIEWS[id];
  if (!v) return;
  viewCurrent = id;
  if (v.room) { window.__ROOM_ENTER?.(v.room); return; }
  const c = v.cam === 'iso' ? iso : CAMS[v.cam];
  if (!c) return;
  if (window.__ROOM_ON?.()) {
    /* 从教室出去时直接把缓动的终点设成目标机位，不要「先退回原机位、再飞过去」两段 */
    cur = c;
    window.__ROOM_EXIT?.(new THREE.Vector3(...c.pos), new THREE.Vector3(...c.look), c.fov ?? 44);
    return;
  }
  flyToCam(v.cam);
}

function setCam(id) {
  const c = id === 'iso' ? iso : CAMS[id];
  if (!c) return false;
  cur = c;
  fitAspect();                  // 位置 + fov 一起定（竖屏要按 aspect 重新定距）
  climate?.refitFog();          // 雾距按相机距离定标，换机位必须重算
  updateLOD();
  updateHud(curMin);
  drawFrame();
  return true;
}

/* ── HUD ── */
const hud = document.getElementById('hud');
const CUT_NAME = (CU.modes || []).find((m) => m.id === cutMode)?.name || cutMode;

function updateHud(minute) {
  const _lay = getFlow(scene).layoutAt(minute);
  const _ds = dayStateAt(minute);
  const _states = _lay.perClass.map((c) => `${c.cls.name}·${scene.flow.states.find((x) => x.id === c.state)?.label || c.state}`).join('　');
  hud.innerHTML = [
    `<b>团结桥幼儿园分园 · G8 四季与天气</b>`,
    `时刻 <b>${toHHMM(minute)}</b>　${_lay.slot.item?.label || '-'}　`
      + `日状态 <b>${_ds.label}</b>（${_ds.place === 'yard' ? '院子' : _ds.place === 'room' ? '室内' : '楼里'}・上场 ${Math.round(_ds.ratio * 100)}%` +
      (actors ? `／排班 ${actors.roster} 人` : '') + `）`,
    (FULL || cutMode !== 'none'
      ? `全园 <b>${_lay.people.length}</b> 人（幼儿 ${scene.classes.reduce((a, c) => a + c.seats, 0)} ＋ 教师 ${scene.people.staffCount ?? 7}）`
      : `场上 <b>${actors ? actors.list().people.length : 0}</b> 个主角（另有 ${_lay.people.length - (actors ? actors.list().people.length : 0)} 人在楼里，剖切可见）`),
    `季节 <b>${climate.state.seasonLabel || '-'}</b>　天气 <b>${climate.state.weatherLabel || '-'}</b>`
      + `　昼 <b>${window.__DAY?.label || '-'}</b>${window.__DAY?.night > 0.4 ? `（夜 ${Math.round(window.__DAY.night * 100)}%）` : ''}`
      + `${festState.id ? `　节庆 <b>${scene.festivals.items.find((f) => f.id === festState.id)?.label || ''}</b>` : ''}`,
    `契约 v${scene.meta.version}　风格 ${scene.style?.mood || '-'}　房间 ${scene.rooms.length}　分区 ${scene.zones.length}`,
    `机位 <b>${cur.id}</b> ${cur.name || ''}　类别 ${scene.cameraKinds.find((k) => k.id === cur.kind)?.label || '-'}`,
    `fov ${cam.fov}　${W}×${H} @${DPR.toFixed(2)}x　挡位 ${tier.label || tier.id}${QUAL.auto ? '(auto)' : ''}　bloom ${bloomPass ? RD.bloom?.strength : 'off'}　dof ${bokehPass ? 'on' : 'off'}　阴影 ${sun.shadow.mapSize.x}`,
    `剖切 <b>${CUT_NAME}</b>${cutMode === 'storey' ? ` ${cutFloor}F` : ''}${cutMode === 'room' ? ` ${cutRoom.split('.').slice(-2).join('.')}` : ''}　内胆 ${interiorRoot.visible ? 'on' : 'off'}`,
    `圆角 短边 ${((scene.style?.render?.round?.ratio ?? 0) * 100).toFixed(0)}%　体量 ${(ROUND_SHOW.massingRadius).toFixed(2)} m　屋面 ${(scene.style?.render?.roofSolid?.thickness ?? 0).toFixed(2)} m`,
    `${_states}`,
  ].join('\n');
}
updateHud(TM);
/* 调试叠字（契约版本 / DC / 三角 / 时刻表）是给做这个模型的人看的，不是给园方看的。
   以前不传参时「宽屏就显示」，结果发布后谁打开都先看到一屏参数 —— 园方第一眼
   看到的应该是幼儿园，不是「风格 creamWoodenToon　圆角 短边 11%」。
   现在默认不出，要看就显式 ?hud=1（调参和排查时用）。
   交付出图脚本本来就传 hud=0，基线不受影响。 */
const hudOn = q.get('hud') === '1';
if (!hudOn) hud.style.display = 'none';
/* 版权行（v8.6）：默认显示 —— MIT 与 CC 都要求分发时保留声明。
   出图 / 自检传 ?credit=0 关掉，否则 04_基线 的每张图右下角都会多一行小字。 */
const creditEl = document.getElementById('credit');
if (creditEl && q.get('credit') === '0') creditEl.style.display = 'none';

/* ── 页面不可见就停（v8.6）─────────────────────────────────
   浏览器收起来、切到别的标签、手机锁屏：rAF 本来就该停，但 iframe / 某些 WebView
   里它仍会以低频被调度，白烧电。这里显式取消并记住「回来时不能拿旧时间戳算 dt」——
   否则恢复的第一帧 dt 是一整段隐藏时长，气候粒子会瞬移、governor 会误判成卡顿。
   恢复时先 lastT = now 再重启，粒子从停下的地方继续。 */
function pauseForHidden() {
  if (!rafId) return;
  cancelAnimationFrame(rafId);
  rafId = 0;
}
function resumeFromHidden() {
  if (!LIVE || REDUCED || rafId) return;      // reduced-motion 下要用户点「播放」才动
  if (document.visibilityState !== 'visible') return;
  lastT = performance.now();                  // 关键：丢掉隐藏期间的时间差
  gov?.reset();                               // 隐藏期间的「慢」不算帧率
  rafId = requestAnimationFrame(loop);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') pauseForHidden();
  else resumeFromHidden();
});
window.addEventListener('pagehide', pauseForHidden);
window.addEventListener('pageshow', (e) => { if (e.persisted) resumeFromHidden(); });
/* 自检用：直接触发出入（Playwright 里改不了 document.visibilityState，只能调这两个） */
window.__VIS = { hide: pauseForHidden, show: resumeFromHidden };

/* ── 渲染：出图模式只画一帧；ui=1 或带粒子时常驻循环 ────────
   composer 模式下每次 pass 都会 reset info，必须关掉 autoReset 才能拿到全链路总和 */
renderer.info.autoReset = false;
let __fps = 0;
let __frames = 0;
let __fpsT = performance.now();
let lastT = performance.now();
let rafId = 0;

function refreshStats() {
  window.__STATS = {
    calls: renderer.info.render.calls,
    tris: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    fps: Math.round(__fps),
  };
  return window.__STATS;
}

/* ── 季节渐变（v8.25）──────────────────────────────────────────
   climate.set() 是瞬切的：它直接改材质颜色、换粒子、开关花果树。用户要「2–4 秒渐变」。
   做法：先记下当前所有材质色 → 让它瞬切 → 记下新色 → 立刻还原成旧色 → 逐帧 lerp。
   粒子/花树仍是瞬切（那是"有没有"，不是"颜色"），但画面上的主色是渐变的。 */
let seasonFade = null;
function grabColors() {
  const m = new Map();
  s.traverse((o) => {
    const mat = o.material;
    if (!mat || Array.isArray(mat) || !mat.color) return;
    if (!m.has(mat)) m.set(mat, mat.color.clone());
  });
  return m;
}
function fadeClimate(seasonId, weatherId, dur = 2.6) {
  /* 批次 5：渐变的不只材质色，还有整组光照（太阳色/强度/角度、半球光、环境光、
     雾色与雾距、背景色）。做法跟材质一样：先记旧的 → 让它瞬切 → 记新的 → 立刻还原 → 逐帧插值。
     不这么做的话，「树黄了但天还是白的」正是用户点名的那半个效果。 */
  const before = grabColors();
  const lb = climate.lightState();
  climate.set(seasonId, weatherId);
  const after = new Map();
  for (const mat of before.keys()) if (mat.color) after.set(mat, mat.color.clone());
  for (const [mat, c] of before) mat.color.copy(c);
  const la = climate.lightState();
  climate.applyLightState(lb);
  seasonFade = { ms0: performance.now(), dur, before, after, lb, la };
  return true;
}
const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
function mixHexC(a, b, e) {
  _c1.set(a); _c2.set(b);
  return '#' + _c1.lerp(_c2, e).getHexString();
}
function stepSeasonFade() {
  if (!seasonFade) return;
  const k = Math.min(1, (performance.now() - seasonFade.ms0) / (seasonFade.dur * 1000));
  const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
  for (const [mat, c0] of seasonFade.before) {
    const c1 = seasonFade.after.get(mat);
    if (c1) mat.color.copy(c0).lerp(c1, e);
  }
  const A = seasonFade.lb;
  const B2 = seasonFade.la;
  if (A && B2) {
    const L2 = (x, y) => x + (y - x) * e;
    climate.applyLightState({
      sunPos: [L2(A.sunPos[0], B2.sunPos[0]), L2(A.sunPos[1], B2.sunPos[1]), L2(A.sunPos[2], B2.sunPos[2])],
      sunColor: mixHexC(A.sunColor, B2.sunColor, e),
      sunI: L2(A.sunI, B2.sunI),
      hemiColor: mixHexC(A.hemiColor, B2.hemiColor, e),
      hemiGround: mixHexC(A.hemiGround, B2.hemiGround, e),
      hemiI: L2(A.hemiI, B2.hemiI),
      ambColor: mixHexC(A.ambColor, B2.ambColor, e),
      ambI: L2(A.ambI, B2.ambI),
      fogColor: mixHexC(A.fogColor, B2.fogColor, e),
      fogNear: L2(A.fogNear, B2.fogNear),
      fogFar: L2(A.fogFar, B2.fogFar),
      bg: mixHexC(A.bg, B2.bg, e),
    });
  }
  if (k >= 1) seasonFade = null;
}

/* 太阳方位在批次 5 之后由 daynight.js 统一给（仰角/方位/色温一起），
   这里原来那条「只改方向」的曲线已经撤掉 —— 两套曲线同时改太阳，
   结果是「谁最后跑谁说了算」，季节的低角度斜阳永远被覆盖掉。 */

function tick(dt) {
  window.__FRAME_N = (window.__FRAME_N | 0) + 1;   // 自检用：真实渲染帧数
  if (SWAY.on) SWAY.u.value += dt;
  const inRoom = !!window.__ROOM_MODE?.();
  /* OrbitControls 每帧都会「按 target 重算相机位置」——它必须跑在缓动**之前**，
     否则缓动刚把相机摆到教室里，下一行就被 orbit 拉回校园机位（实测 2.6 秒纹丝不动）。 */
  window.__ORBIT_UPDATE?.();
  window.__ROOM_TICK?.(dt);           // 教室模式的相机缓动 / 天花让位 / 内景演出
  stepKeys(dt);                       // WASD 平移
  stepFly(dt);                        // 视角切换的 0.72 s 缓动
  personClock += dt;                  // 呼吸相位（真实秒，与播放倍率无关）
  if (!inRoom) updatePeople(dt);      // 教室模式下校园整组不可见，别再算 25 个人的位置
  stepPeopleFade(dt);
  stepDayLight();                     // 昼夜：天色/雾/太阳角度（含拖动后的 1.2 s 追光）
  climate.update(dt);
  stepSeasonFade();                   // 季节：材质色 + 整组光照一起插值
  stepFestFade();
  if (roofCats) { roofCats.setNear(cam.position); roofCats.update(dt); }
  if (wantOrbit) climate.refitFog();   // 手动拖着看的时候相机在动，雾距要跟着
  renderer.info.reset();
  drawFrame();
  /* 画完这一帧才能取色（preserveDrawingBuffer 保证画布内容还在） */
  stepSkyFix();
  const now = performance.now();
  __frames++;
  if (now - __fpsT > 480) {
    __fps = (__frames * 1000) / (now - __fpsT);
    __frames = 0;
    __fpsT = now;
  }
  refreshStats();
}

/* 出图模式（ui=0）**不跑 RAF 循环**，只画固定的帧。
   原来这里写的是 `ui!=='0' || !!climate.particles` —— 为了让雨雪雾"动起来"，
   把有粒子也当成了 LIVE，结果同一份源码出图取决于"截屏前跑了多少帧"：
   同一条命令连跑两次，fog / rain 的 md5 都不一样（实测复现）。
   现在改成：粒子在开画前用**固定时长**预热一次，然后停住 —— 画面确定、也只多一次渲染。 */
const LIVE = q.get('ui') !== '0';

/* 尊重「减少动态效果」（v8.6）：系统开了这个偏好（前庭功能敏感、晕动症的人常用），
   气候粒子、节庆彩带、人群走动默认静止 —— 只画一帧，再给一个显式的「播放」按钮。
   这不是降级：静态的那一帧本来就是完整画面。 */
const REDUCED = (() => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
})();

/* 帧率自适应（v8.6）：只有 auto 才降，显式 ?q= 一律不动。
   降挡只发生在抬手那一刻 —— 灰盒 + toon 没有可复用的中间态，重配一次就当一帧。 */
const gov = QUAL.auto ? createGovernor() : null;
let tierFloor = false;

function loop(now) {
  const raw = (now - lastT) / 1000;
  window.__LASTDT = raw;          // 调试：恢复后的第一帧 dt 有多大（应该是个位毫秒）
  const dt = Math.min(0.06, raw);
  lastT = now;
  tick(dt);
  if (gov && !tierFloor && gov.sample(raw, now)) {
    const next = lowerThan(tier.id);
    if (next) applyTier({ ...TIER_TABLE[next], id: next });
    else { tierFloor = true; gov.reset(); }
  }
  rafId = requestAnimationFrame(loop);
}

/** 按偏好启动动画：reduced-motion 下不自动跑，等用户点「播放」 */
function startLive() {
  if (!LIVE || rafId) return;
  lastT = performance.now();
  rafId = requestAnimationFrame(loop);
}
function armReducedMotion() {
  const bar = document.getElementById('motion');
  const btn = document.getElementById('motion-play');
  if (!bar || !btn) return;
  bar.classList.add('on');
  btn.addEventListener('click', () => {
    bar.classList.remove('on');
    startLive();
  }, { once: true });
}

/** 剖切要换整幅画面的可见性，直接带参数重载比运行时拆材质干净 */
function reloadWith(params) {
  const u = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '') u.delete(k); else u.set(k, v);
  }
  location.search = u.toString();
}

requestAnimationFrame((now) => {
  lastT = now;
  updateLOD();
  applyShadowBudget();
  setupSway();
  (window.__BOOTLOG ||= []).push(['首帧（开始）', Math.round(performance.now())]);
  /* 出图模式：粒子先按**固定时长**预热（0.95 s 正好跨过 900 ms 淡入），再画一帧。
     时长写死 → 同一份源码每次都是同一张图；只多一次渲染，不比原来慢多少。 */
  if (!LIVE && climate.particles) climate.update(0.95);
  tick(0);
  (window.__BOOTLOG ||= []).push(['首帧（结束）', Math.round(performance.now())]);
  window.__CAMERA = cam;
  window.__CAM = cur.id;
  window.__CLIMATE = climate;
  window.__SCENE_ROOT = s;        // 排查用：控制台里能直接看 fog / 相机距离
  window.__READY = true;
  try { window.__PROG?.('首帧', 98); window.__PROG_DONE?.(); } catch { /* ignore */ }
  window.__QUALITY = qualityInfo();
  if (LIVE) {
    if (REDUCED) armReducedMotion();
    else rafId = requestAnimationFrame(loop);
  }

  if (UI_MODE && !CLEAN) {
    createUI({
      scene, cam, renderer, climate, sceneRoot: s,
      cameraKinds: scene.cameraKinds,
      cameras: scene.cameras,
      isoCam: iso,
      setTime, setCam, setFestival, gotoView, fadeClimate,
      viewId: () => viewCurrent,
      getFestRoot() { return festRoot; },
      getPeopleRoot() { return personLayer?.root || null; },
      getInteriorRoot() { return interiorRoot; },
      get minute() { return curMin; },
      get fracMinute() { return fracMinute; },   // 播放要的是小数，不是四舍五入后的整数
      get camId() { return cur.id; },
      get festId() { return festState.id; },
      get festCount() { return festState.count; },
      get live() { return LIVE; },
      /* 返工第 2 项：播放推进时钟时要问一句「现在是不是在快进」——
         快进期间时钟停表，否则人追的是一个还在移动的目标。 */
      rushing: () => rushing(),
      stats: refreshStats,
      hudEl: hud,
      reload: reloadWith,
      /* ui.js 里每个「点一下」的收尾都是 ctx.draw()（重画一帧）。
         这一条原来漏了 —— 点季节/节日按钮会抛 `ctx.draw is not a function`，
         后果是面板不重渲染、URL 不同步（气候本身已经切过去了，所以更难发现）。 */
      draw: () => drawFrame(),
      cut: { mode: cutMode, floor: cutFloor, room: cutRoom, modes: CU.modes || [] },
      stop() { if (rafId) cancelAnimationFrame(rafId); rafId = 0; },
      start() { if (LIVE && !rafId) rafId = requestAnimationFrame(loop); },
    });
  }
});
