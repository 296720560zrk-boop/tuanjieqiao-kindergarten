/**
 * classroom.js —— 「教室」独立内景（v8.17）
 *
 * 为什么要单独建一套，而不是把校园那栋楼掏空一间：
 *   掏空就必须处理楼板、外墙、天花、隔壁房间的残留物 —— 之前那版就是这么干的
 *   （cut=room：藏掉整个建筑体量，只留一间薄壳），结果画面里只剩一块悬空楼板。
 *   这里从零建一间闭合的教室：地板、四面墙、天花、门窗、桌椅柜子、灯，
 *   和校园只共用「风格」与「人物模型」，几何上一根线都不借。
 *
 * 局部坐标：原点在房间中心的地面，+X 向东、+Z 向南、Y 向上（与契约一致）。
 * 房间净尺寸 11.4 × 8.4 m、净高 3.15 m —— 比真实教室略大一点，
 * 因为要塞下 6 张桌 + 9 个人，还要留出走道，缩到真实尺寸会挤成一团。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createPersonLayer } from './persons.js';
import { pickCast } from './daystate.js';

const W = 11.4;      // 东西净宽
const D = 8.4;       // 南北净深
const H = 3.15;      // 净高
const T = 0.14;      // 墙厚

export function buildClassroom(scene, mats, opts = {}) {
  /* mode：lesson（上课：桌椅 + 坐着的小朋友）| nap（午睡：成排的床 + 躺着的小朋友）
     v8.24（批次 4）：用户点名「午睡视角必须看到成排的床和躺着的小朋友，当前只有窗户没有床」。
     桌椅和床不共存 —— 幼儿园午睡就是把这批床铺在教室中间，桌椅推到边上。
     批次 3：这个内景**由日状态驱动** —— 上几个人（ratio）、灯开多亮（dim）、
     孩子是坐着还是躺着（mode），全部来自 daystate.js，不再是一间写死的样板教室。 */
  const MODE = opts.mode === 'nap' ? 'nap' : 'lesson';
  const ST = opts.state || {};
  const RATIO = Number.isFinite(opts.ratio) ? opts.ratio : (ST.ratio ?? 0.6);
  const DIM = Number.isFinite(opts.dim) ? opts.dim : (ST.dim ?? (MODE === 'nap' ? 0.42 : 1));
  const g = new THREE.Group();
  g.name = 'classroomGroup';

  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const by = (hex) => mats.byHex(hex);
  const wood = by(pal.woodLight || pal.wood || '#C9A173');
  const woodDark = by(pal.wood || '#A87F52');
  const wall = by(pal.wallInner || '#F3EBDD');
  const wallWarm = by('#EFE3D2');
  const floorMat = by('#D9B98C');
  const ceilingMat = by('#F7F3EA');
  const metal = by(pal.metal || '#8A8F94');
  const white = mats.white;
  const glass = mats.win;

  /** 一块板：中心/尺寸表述，省得到处算两端 */
  const box = (x, y, z, w, h, d, m, ry = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    if (ry) mesh.rotation.y = ry;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };

  /* 地台：白底上一间屋会读成「悬空」，给它一块淡淡的地坪压住 */
  {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(W + 9, 0.14, D + 9), by('#EFE7D8'));
    pad.position.set(0, -0.14, 0);
    g.add(pad);
  }

  /* ── 地板与踢脚 ─────────────────────────────────────────── */
  box(0, -0.06, 0, W + T * 2, 0.12, D + T * 2, floorMat);
  // 木地板拼缝：几条深色细线，俯视时不至于是一整块塑料
  for (let x = -W / 2 + 0.9; x < W / 2; x += 0.9) {
    box(x, 0.002, 0, 0.012, 0.004, D, by('#C9A173'));
  }
  const skirt = (x, z, w, d) => box(x, 0.06, z, w, 0.12, d, woodDark);
  skirt(0, -D / 2 + 0.03, W, 0.06);
  skirt(0, D / 2 - 0.03, W, 0.06);
  skirt(-W / 2 + 0.03, 0, 0.06, D);
  skirt(W / 2 - 0.03, 0, 0.06, D);

  /* ── 四面墙 ─────────────────────────────────────────────
     北墙（z=−D/2）开三扇窗；南墙（z=+D/2）开门洞；东西墙是实墙挂板。
     墙按洞口拆片，不用布尔 —— 谁家的墙都不能有缝。 */
  const winW = 1.75, winH = 1.45, sill = 0.95, gapW = 0.55;
  const totalW = winW * 3 + gapW * 2;
  const x0 = -totalW / 2;
  const segs = [];
  let cur = -W / 2;
  for (let i = 0; i < 3; i++) {
    const a = x0 + i * (winW + gapW);
    segs.push([cur, a]);
    cur = a + winW;
  }
  segs.push([cur, W / 2]);
  for (const [a, b] of segs) {
    if (b - a > 0.01) box((a + b) / 2, H / 2, -D / 2 - T / 2, b - a, H, T, wallWarm);
  }
  // 窗下墙 + 过梁
  for (let i = 0; i < 3; i++) {
    const cx = x0 + i * (winW + gapW) + winW / 2;
    box(cx, sill / 2, -D / 2 - T / 2, winW, sill, T, wallWarm);
    box(cx, (sill + winH + H) / 2, -D / 2 - T / 2, winW, H - sill - winH, T, wallWarm);
  }
  // 窗框 + 玻璃 + 内窗台
  for (let i = 0; i < 3; i++) {
    const cx = x0 + i * (winW + gapW) + winW / 2;
    const fw = 0.07;
    box(cx, sill + winH / 2, -D / 2 - T / 2, winW + fw, fw, T + 0.02, white);      // 下框
    box(cx, sill + winH + fw / 2, -D / 2 - T / 2, winW + fw, fw, T + 0.02, white); // 上框
    for (const sx of [-1, 1]) box(cx + sx * (winW / 2), sill + winH / 2, -D / 2 - T / 2, fw, winH, T + 0.02, white);
    box(cx, sill + winH / 2, -D / 2 - T / 2, 0.05, winH - 0.05, T + 0.02, white);  // 中梃
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(winW - 0.1, winH - 0.1), glass);
    pane.position.set(cx, sill + winH / 2, -D / 2 - T / 2);
    g.add(pane);
    box(cx, sill - 0.03, -D / 2 + 0.09, winW + 0.2, 0.06, 0.26, white);            // 内窗台
  }
  // 窗外：一块天光背板 + 一排绿篱（只透过窗子看得见，不做天空球）
  {
    /* 背板只该比窗洞大一圈：原来 26×14 挂在窗外 3.4 m，
       从俯视机位看就是一块巨大的白板斜插进画面（午睡视角左上角那块）。 */
    const back = new THREE.Mesh(new THREE.PlaneGeometry(13, 7.2), new THREE.MeshBasicMaterial({ color: new THREE.Color('#DCEBF2') }));
    back.position.set(0, 3.2, -D / 2 - 1.4);
    g.add(back);
    const hedge = new THREE.Mesh(new THREE.BoxGeometry(13, 1.2, 0.8), by('#7FA86A'));
    hedge.position.set(0, 0.75, -D / 2 - 1.2);
    g.add(hedge);
    const ground = new THREE.Mesh(new THREE.BoxGeometry(13, 0.1, 3), by('#A9C08A'));
    ground.position.set(0, -0.05, -D / 2 - 1.0);
    g.add(ground);
  }

  // 南墙：左边门洞（门扇开着一条缝），右边整面墙
  {
    const doorW = 1.05, doorH = 2.1, doorX = -W / 2 + 1.9;
    box((doorX - doorW / 2 + -W / 2) / 2, H / 2, D / 2 + T / 2, doorX - doorW / 2 + W / 2, H, T, wall);
    box((doorX + doorW / 2 + W / 2) / 2, H / 2, D / 2 + T / 2, W / 2 - doorX - doorW / 2, H, T, wall);
    box(doorX, (doorH + H) / 2, D / 2 + T / 2, doorW, H - doorH, T, wall);       // 门上过梁
    box(doorX - doorW / 2 - 0.05, doorH / 2, D / 2, 0.1, doorH, 0.1, white);     // 门套
    box(doorX + doorW / 2 + 0.05, doorH / 2, D / 2, 0.1, doorH, 0.1, white);
    box(doorX, doorH / 2, D / 2 - 0.06, doorW - 0.04, doorH - 0.03, 0.05, woodDark);   // 门扇（关着）
  }
  // 东墙（x=+W/2）：白板；西墙（x=−W/2）：玩具柜与作品墙
  box(W / 2 + T / 2, H / 2, 0, T, H, D, wall);
  box(W / 2 - 0.06, 1.62, 0.4, 0.06, 1.15, 3.4, white);                          // 白板
  box(W / 2 - 0.09, 0.98, 0.4, 0.08, 0.07, 3.2, metal);                          // 粉笔槽
  box(-W / 2 - T / 2, H / 2, 0, T, H, D, wall);
  // 作品墙：几块彩色卡纸
  const artColors = ['#EFB77E', '#8FBF95', '#7FA9D4', '#D4738E', '#F2D06B'];
  artColors.forEach((c, i) => {
    const px = -W / 2 + 0.1;
    box(px, 1.9 - (i % 2) * 0.55, -1.8 + i * 0.9, 0.02, 0.42, 0.34, by(c));
  });

  /* ── 天花（可从相机仰角自动让开） ───────────────────────── */
  const ceil = new THREE.Group();
  ceil.name = 'classroomCeiling';
  const ceilSlab = new THREE.Mesh(new THREE.BoxGeometry(W + T * 2, 0.1, D + T * 2), ceilingMat);
  ceilSlab.position.set(0, H + 0.05, 0);
  ceil.add(ceilSlab);
  for (const [lx, lz] of [[-3.2, -2.2], [3.2, -2.2], [-3.2, 2.2], [3.2, 2.2]]) {
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.08, 16), white);
    lamp.position.set(lx, H - 0.04, lz);
    ceil.add(lamp);
  }
  g.add(ceil);

  /* ── 家具 ─────────────────────────────────────────────── */
  const table = (cx, cz) => {
    box(cx, 0.5, cz, 1.35, 0.06, 0.72, wood);                    // 台面
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      box(cx + sx * 0.58, 0.25, cz + sz * 0.28, 0.07, 0.5, 0.07, woodDark);
    }
  };
  const chair = (cx, cz, ry = 0) => {
    box(cx, 0.28, cz, 0.36, 0.06, 0.36, by('#E8C9A0'), ry);
    box(cx, 0.46, cz + 0.17, 0.36, 0.36, 0.05, by('#E8C9A0'), ry);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      box(cx + sx * 0.14, 0.13, cz + sz * 0.14, 0.04, 0.26, 0.04, woodDark);
    }
  };
  const seats = [];
  if (MODE === 'lesson') {
    const rows = [-2.7, 0.2, 3.1];
    const cols = [-2.0, 0.0, 2.0];
    for (const cz of rows) {
      for (const cx of cols) {
        table(cx, cz);
        for (const sx of [-1, 1]) {
          chair(cx + sx * 0.95, cz);
          seats.push({ x: cx + sx * 0.95, z: cz });
        }
      }
    }
  } else {
    /* 午睡：8 张床两排四列，长边沿 x（人躺下时头朝 −x，枕头在那一头） */
    const bed = (cx, cz) => {
      box(cx, 0.16, cz, 1.58, 0.26, 0.70, wood);                       // 床架
      box(cx, 0.33, cz, 1.48, 0.12, 0.62, by('#FFF6E4'));              // 床垫
      box(cx - 0.58, 0.42, cz, 0.30, 0.10, 0.46, by('#FFFFFF'), 0);     // 枕头
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        box(cx + sx * 0.72, 0.08, cz + sz * 0.30, 0.06, 0.16, 0.06, woodDark);  // 床脚
      }
    };
    for (const cz of [-1.5, 1.5]) for (const cx of [-3.9, -1.3, 1.3, 3.9]) bed(cx, cz);
    // 床上用品箱推到墙边，一眼看得出是「午睡时间」
    box(W / 2 - 1.0, 0.30, D / 2 - 0.9, 0.9, 0.6, 0.6, by('#D9C7A8'));
  }
  // 教师办公桌 + 玩具柜 + 书柜 + 地毯 + 积木筐 + 绿植
  box(-W / 2 + 1.1, 0.72, -D / 2 + 1.1, 1.5, 0.08, 0.75, wood);
  box(-W / 2 + 1.1, 0.36, -D / 2 + 1.1, 1.2, 0.72, 0.06, woodDark);
  box(-W / 2 + 0.45, 1.05, 1.6, 0.55, 2.1, 2.4, by('#F1E4CE'));           // 玩具柜
  for (let i = 0; i < 4; i++) box(-W / 2 + 0.16, 0.45 + i * 0.5, 1.6, 0.04, 0.04, 2.2, woodDark);
  box(1.4, 0.02, 1.3, 3.6, 0.03, 2.4, by('#9BB8A3'));                     // 地毯
  if (MODE === 'lesson') {
    for (let i = 0; i < 7; i++) {
      box(0.5 + (i % 4) * 0.32, 0.09, 1.0 + Math.floor(i / 4) * 0.4, 0.26, 0.18, 0.26,
        by(artColors[i % artColors.length]));
    }
  }
  box(W / 2 - 0.8, 0.85, -D / 2 + 0.8, 0.5, 1.7, 1.3, by('#EADFC8'));      // 书柜
  for (let i = 0; i < 3; i++) box(W / 2 - 0.55, 0.5 + i * 0.45, -D / 2 + 0.8, 0.02, 0.3, 1.1, by('#C9D8C0'));
  for (const [px, pz] of [[-W / 2 + 0.8, D / 2 - 0.8], [W / 2 - 0.7, D / 2 - 0.7]]) {
    box(px, 0.22, pz, 0.42, 0.44, 0.42, by('#C97D5A'));                    // 花盆
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), by('#7FA86A'));
    leaf.position.set(px, 0.72, pz);
    leaf.scale.set(1, 1.15, 1);
    g.add(leaf);
  }

  /* ── 室内灯：全部挂在这个组里，组一藏灯就跟着灭 ────────────
     批次 3：亮度不再写死，而是乘一个「状态增益」—— 午睡 0.42、起床 0.68、其余 1.0。
     进门时从 0 淡到目标（0.7 s），换状态时再渐变一次：不会「进去一片漆黑」，
     也不会午睡与上课之间硬切亮暗。 */
  const lights = new THREE.Group();
  lights.name = 'classroomLights';
  const L_HEMI = 1.15, L_POINT = 12, L_WIN = 0.55;
  const hemiIn = new THREE.HemisphereLight(new THREE.Color('#FFF6E8'), new THREE.Color('#C8B79B'), 0);
  lights.add(hemiIn);
  const points = [];
  for (const [lx, lz] of [[-3.2, -2.2], [3.2, -2.2], [-3.2, 2.2], [3.2, 2.2]]) {
    const p = new THREE.PointLight(new THREE.Color('#FFEFD6'), 0, 9, 2);
    p.position.set(lx, H - 0.22, lz);
    lights.add(p);
    points.push(p);
  }
  const fromWin = new THREE.DirectionalLight(new THREE.Color('#EAF3FF'), 0);
  fromWin.position.set(0, 2.4, -7);
  fromWin.target.position.set(0, 0.6, 2);
  lights.add(fromWin, fromWin.target);
  g.add(lights);

  /* 光的增益：从 0 起、按真实时钟逼近 target（换状态时也走这条，0.7 s 渐变）。
     用 ms0 + 缓动曲线，而不是「每帧乘一个系数」—— 后者在 1 fps 的机器上
     要十几秒才走完，测试机截图就会拍到一间半黑的屋子。 */
  let gain = 0, gainFrom = 0, gainTo = DIM, gainMs = 0;
  const GAIN_MS = 700;
  const applyGain = (x) => {
    const k = Math.max(0, x);
    hemiIn.intensity = L_HEMI * k;
    for (const p of points) p.intensity = L_POINT * k;
    fromWin.intensity = L_WIN * k;
    // 灯暗了还留一点窗光，否则午睡整间屋子读成一块灰泥
    if (k < 0.7) fromWin.intensity = L_WIN * (0.35 + k * 0.65);
  };
  const retarget = (x) => {
    gainFrom = gain;
    gainTo = Math.max(0, x);
    gainMs = performance.now();
  };
  applyGain(0);

  /* ── 里面的人：小朋友 + 1 位老师 ─────────────────────────
     批次 3 起改用人物渲染层（BatchedMesh，1 个 DrawCall）：
     这样才能逐人做「呼吸」，也才能让老师真的在过道里走动 ——
     原来的静态合批是一坨几何，一动就得整体重烘。
     人数按日状态打折（0.6 / 0.5），空出来的座位与床铺就空着。 */
  const CL = scene.classes || [];
  /* 按点进来的那间房换班色：同班的孩子穿同一身（v8.26）。
     以前不管点哪扇窗都进同一间「样板教室」，孩子颜色按 i 轮着来，跟班对不上。 */
  const roomCls = CL.find((c) => c.id === opts.roomId);
  const kid = (i) => ({
    uniform: roomCls?.uniform || CL[i % CL.length]?.uniform || '#8FBF95',
    height: 1.12, heads: 2.6, hat: false,
  });
  const entries = [];
  const nSeat = MODE === 'lesson' ? Math.max(2, Math.round(seats.length * RATIO)) : 0;
  const napBeds = [];
  if (MODE === 'nap') {
    for (const cz of [-1.5, 1.5]) for (const cx of [-3.9, -1.3, 1.3, 3.9]) napBeds.push({ x: cx, z: cz });
  }
  const nNap = MODE === 'nap' ? Math.max(2, Math.round(napBeds.length * RATIO)) : 0;

  if (MODE === 'lesson') {
    /* 座位按比例挑（不是砍尾巴）：8 张桌围坐的孩子要散在全屋，不能挤在前两排 */
    for (const [k, si] of pickCast(seats.length, RATIO).slice(0, nSeat).entries()) {
      const s = seats[si];
      entries.push({
        id: `cla.sit${k}`, cls: kid(k), x: s.x, z: s.z + 0.16, y: 0.30, yaw: Math.PI,
        pose: 'sit', sit: true, sitScale: 0.74, stride: k * 0.7, adult: false,
      });
    }
    const floor = [
      { id: 'cla.floor1', cls: kid(1), x: 0.6, z: 1.15, yaw: -0.5, pose: 'build', stride: 0.6 },
      { id: 'cla.floor2', cls: kid(3), x: 1.55, z: 1.7, yaw: 2.4, pose: 'build', stride: 1.9 },
      { id: 'cla.floor3', cls: kid(5), x: 1.0, z: 2.1, yaw: 0.3, pose: 'squat', stride: 1.1 },
    ].slice(0, Math.max(1, Math.round(3 * RATIO)));
    for (const f of floor) entries.push({ ...f, y: 0, adult: false });
    entries.push({ id: 'cla.stand', cls: kid(4), x: -W / 2 + 1.5, z: 1.2, y: 0, yaw: 1.4, pose: 'raise', stride: 0, adult: false });
  } else {
    /* 午睡：按比例挑床位（铺开的，不是只睡前半间），身体沿 x 躺平（yaw=90°），
       头朝 −x 那一头枕头上。0.5 的时候正好一半床空着 —— 另一半在别的屋。 */
    for (const [k, bi] of pickCast(napBeds.length, RATIO).slice(0, nNap).entries()) {
      const b = napBeds[bi];
      entries.push({
        id: `cla.nap${k}`, cls: kid(k), x: b.x - 0.06, z: b.z, y: 0.40,
        yaw: Math.PI / 2, pose: 'lie', lie: true, stride: 0, adult: false,
        _bed: { x: b.x, z: b.z }, _turn: k % 3 === 1,
      });
    }
    /* 起床（14:10–14:20）：最先醒的两个坐起来揉眼睛。
       灯也从 0.42 抬到 0.68 —— 「天亮了」是靠光和姿势一起说的。 */
    if (ST.id === 'wake') {
      for (const e of entries.filter((x) => x._bed).slice(0, 2)) {
        e.pose = 'sit'; e.lie = false; e.sit = true; e.sitScale = 0.62; e.yaw = Math.PI / 2;
      }
    }
  }
  /* 老师：位置由 step() 里的巡视路线驱动，这里只给个出生点。
     办公桌在 (−4.6, −3.1)、进深 0.75 —— 站位要放在桌**前**（z −2.35），
     站在桌面上会读成「老师踩着办公桌」。 */
  const T0 = MODE === 'nap' ? { x: -4.2, z: 0.05 } : { x: -4.6, z: -2.35 };
  entries.push({
    id: 'cla.teacher', cls: kid(0), x: T0.x, z: T0.z, y: 0, yaw: MODE === 'nap' ? Math.PI / 2 : Math.PI,
    pose: 'stand', stride: 0, adult: true,
  });

  const layer = createPersonLayer(scene, mats);
  layer.root.name = 'classroomPeople';
  g.add(layer.root);
  const people = layer.root;
  layer.update(entries, 0);

  /* ── 老师的巡视 / 办公路线 ───────────────────────────────
     午睡：两排床之间那条过道来回走，走到床边停一下俯身看看（build 是「弯腰」）。
     上课：先在办公桌边写字，再走到地毯边看孩子搭积木，再回桌边。
     位置只在路点上停靠，全程按速度走 —— 不瞬移。 */
  const TRACK = MODE === 'nap'
    ? [
      { x: -4.2, z: 0.05, wait: 2.4, face: Math.PI / 2 },
      { x: -1.3, z: -0.35, wait: 3.2, face: Math.PI },
      { x: 1.3, z: 0.15, wait: 2.2, face: 0 },
      { x: 3.9, z: 0.3, wait: 2.8, face: -Math.PI / 2 },
      { x: 0.2, z: 0.2, wait: 1.6, face: Math.PI },
    ]
    : [
      { x: -4.6, z: -2.35, wait: 4.4, face: Math.PI },        // 办公桌前写字（面朝桌子）
      { x: -2.3, z: 0.85, wait: 3.0, face: 2.6 },            // 蹲下看搭积木
      { x: 1.5, z: 1.15, wait: 2.4, face: -2.2 },
      { x: 3.3, z: -0.3, wait: 2.0, face: 0.4 },
      { x: -4.6, z: -2.35, wait: 3.6, face: Math.PI },
    ];
  let ti = 0, tw = TRACK[0].wait, tx = T0.x, tz = T0.z, tYaw = entries[entries.length - 1].yaw;
  let clock = 0;
  const turnTo = (cur, want, k) => {
    let d = want - cur;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return cur + d * k;
  };

  /**
   * 每帧推进：灯渐变 → 老师走位 → 呼吸/翻身/举手。
   * @param dt 秒（真实时钟，与播放倍率无关：这是「房间里的人」，不是快进）
   * @param tSec 累计真实秒，给呼吸相位（保证同一时刻可以复现）
   */
  function step(dt, tSec) {
    clock += dt;
    // 灯：从 0（或上一次的亮度）按 0.7 s 缓动到目标
    if (!gainMs) gainMs = performance.now();
    if (Math.abs(gain - gainTo) > 1e-3) {
      const k = Math.min(1, (performance.now() - gainMs) / GAIN_MS);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      gain = gainFrom + (gainTo - gainFrom) * e;
      applyGain(gain);
    }

    const tp = entries[entries.length - 1];
    const node = TRACK[ti];
    const dx = node.x - tx, dz = node.z - tz;
    const d = Math.hypot(dx, dz);
    if (d > 0.04) {
      // 走过去：0.5 m/s（室内尺度，慢慢走才像巡视）
      const stepLen = Math.min(d, 0.5 * dt);
      tx += (dx / d) * stepLen;
      tz += (dz / d) * stepLen;
      tYaw = turnTo(tYaw, Math.atan2(dx, dz), Math.min(1, dt * 5));
      tp.pose = 'walk';
      tp.stride = (tp.stride || 0) + (stepLen / 0.5) * Math.PI;
    } else {
      tp.pose = 'build';       // 停靠：俯身看孩子 / 在桌边写字
      tp.yaw = turnTo(tYaw, node.face ?? tYaw, Math.min(1, dt * 3));
      tw -= dt;
      if (tw <= 0) {
        ti = (ti + 1) % TRACK.length;
        tw = TRACK[ti].wait;
      }
    }
    tp.x = tx; tp.z = tz; tp.yaw = tYaw;

    /* 孩子的「活气」：午睡时偶尔翻个身，上课时偶尔举一下手。
       都只改 pose / yaw（几何按姿态缓存，切换不重建），不改位置。 */
    for (const e of entries) {
      if (e.id === 'cla.teacher') continue;
      if (e._bed) {
        const s = Math.sin(tSec * 0.23 + (e._turn ? 1.7 : 0));
        e.yaw = Math.PI / 2 + (e._turn && s > 0.72 ? 0.55 : 0);
      } else if (e.pose === 'sit') {
        const s = Math.sin(tSec * 0.31 + (e.stride || 0));
        e.pose = s > 0.86 ? 'raise' : 'sit';
      }
    }
    layer.update(entries, tSec);
  }

  /* ── 合批：这间屋子 200 多件家具/墙体，一件一个 DrawCall 是撑不住的。
     按材质合成几坨（每个材质 1 个 DrawCall），天花、灯、人物单独留着。 */
  {
    g.updateMatrixWorld(true);
    const keep = new Set([ceil, lights, people]);
    const bucket = new Map();
    const victims = [];
    g.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      let p = o;
      while (p) { if (keep.has(p)) return; p = p.parent; }
      const key = o.material.uuid;
      if (!bucket.has(key)) bucket.set(key, { mat: o.material, geos: [] });
      const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
      bucket.get(key).geos.push(geo.index ? geo.toNonIndexed() : geo);
      victims.push(o);
    });
    for (const v of victims) v.parent?.remove(v);
    for (const { mat, geos } of bucket.values()) {
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mat);
      m.receiveShadow = true;
      m.castShadow = false;
      g.add(m);
    }
  }

  const bbox = new THREE.Box3(new THREE.Vector3(-W / 2 - T, 0, -D / 2 - T), new THREE.Vector3(W / 2 + T, H + 0.1, D / 2 + T));
  return {
    group: g, ceiling: ceil, lights, box: bbox, size: { W, D, H }, mode: MODE,
    layer, step, entries,
    stateId: ST.id || MODE,
    setDim(x) { retarget(x); },
    get dim() { return gainTo; },
    get kids() { return entries.length - 1; },
    _gain: () => gain,
  };
}
