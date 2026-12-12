/**
 * people.js —— Q 版 chibi 人物（G7 起由 flow.js 驱动）
 *
 * 造型没变：球头（略压扁）＋蛋形躯干＋短肢，头身比按班 2.5/2.7/3.0；
 * 小班戴小黄帽、中大班不戴；教师成人比例＋围裙。
 *
 * 变的是**谁站在哪**：G5 是静态摆拍（54 人示意），G7 改成人流——
 * 人数＝班额（162＋7 名带班教师＝169），位置由 flow.layoutAt(minute) 给，
 * 人坐在椅子上、躺在床位上、排队走在走廊里，全按作息表推导。
 *
 * 规矩：
 *  - 色值全从契约读（classes[].uniform / people.colors），源码不写 hex（E19）。
 *  - 材质走 mats.byHex()，169 人合批后仍只占十几个 DrawCall。
 *  - 无随机：身高抖动用「下标取模」分档，不用 Math.random —— 同一个 t 每次出图一致。
 */
import * as THREE from 'three';
import { getFlow } from './flow.js';

/* 几何缓存：同尺寸的部件只建一次，169 人不会造出两千个球 */
const geoCache = new Map();
const G = (key, make) => {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
};
const q3 = (v) => Math.round(v * 1000) / 1000;

/** 人体一件：球头＋发＋眼＋腮＋蛋身＋两臂两腿两鞋
 *
 *  G8 第二步：加「整体姿势」。flow 给每个人一个 pose（走/站/蹲/举手）与 stride
 *  （摆动相位，按脚下走过的米数算），这里照着摆骨头 —— 不再只有一个「站着」的模子。
 *  四肢都挂在肩/胯的枢轴上转，不是直接挪网格：手臂摆起来时手还长在袖口上。
 */
export function chibi(root, mats, o) {
  let { H } = o;
  const { x, z, heads, uniform, hat, yaw, adult, lie, far, sit } = o;
  const y = o.y || 0;
  const pose = o.pose || (sit ? 'sit' : 'stand');
  const stride = o.stride || 0;
  /* G8 区域动作（v8.15）：骑车/拍球/追逐/搭积木/爬梯/下滑各有一套肢体。
     判定顺序很重要：pedal 是「坐着但还留着腿」（坐在车座上蹬），
     slide 是「坐着且收腿」，build 是蹲，别的都不压身高。 */
  const squat = !sit && (pose === 'squat' || pose === 'build');
  const seated = sit || pose === 'pedal' || pose === 'slide';
  const hideLegs = sit || pose === 'slide';
  if (seated) H *= o.sitScale || (pose === 'pedal' ? 0.84 : 0.66);
  const C = o.colors || {};
  const skin = mats.byHex(C.skin);
  const hairM = mats.byHex(o.hair || C.hair);
  const dress = mats.byHex(uniform);
  const pants = mats.byHex(C.pants);
  const shoe = mats.byHex(C.shoe);

  const headD = H / heads;
  const r = headD / 2;
  /* 腿长按「站着」算，蹲下只是把腿折短 —— 躯干与头不能跟着缩，
     否则蹲下去的人变成一个小号小孩，读不出「蹲」这个动作。 */
  const fullLeg = seated ? (pose === 'pedal' ? H * 0.19 : 0) : H * (adult ? 0.22 : 0.16);
  const legH = squat ? fullLeg * 0.26 : fullLeg;
  const bodyH = (seated || squat) ? H - headD : H - headD - (H * (adult ? 0.22 : 0.16));
  const bodyR = headD * (adult ? 0.36 : 0.30);
  const g = new THREE.Group();
  /* 上下起伏：跑步与跳绳要有，站桩没有。v8.16 补 hop（跳绳的连跳）与 exercise（做操的小弹动） */
  const bob = pose === 'run' ? Math.abs(Math.sin(stride)) * 0.055
    : pose === 'hop' ? Math.abs(Math.sin(stride)) * 0.10
    : pose === 'walk' ? Math.abs(Math.sin(stride)) * 0.02      // v8.33：走路加 2% 身高起伏
    : pose === 'exercise' ? Math.abs(Math.sin(stride)) * 0.035 : 0;
  g.position.set(x, y + 0.015 + bob, z);
  if (lie) {
    // 先躺平（绕世界 X 轴 −90°），再绕世界 Y 轴转到头朝 `yaw` 方向
    const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    const spin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    g.quaternion.copy(spin).multiply(flat);
  } else {
    g.rotation.y = yaw;
  }

  const kR = q3(r), kL = q3(legH), kB = q3(bodyH), kW = q3(bodyR);
  /* v8.16：run 之前 swing 恒为 0 —— 跑的人腿是不动的，看着像滑行。
     现在走/跑/骑车/跳绳都按同一个相位摆腿，幅度由 legAmp 区分。 */
  const swing = (pose === 'walk' || pose === 'run' || pose === 'pedal' || pose === 'hop')
    ? Math.sin(stride) : 0;

  /* 腿与鞋：挂在胯上转（坐着的时候腿收在身子底下，不建）
     v8.33（返工 A2）：walk/run 腿拆两段 —— 大腿挂胯、小腿挂膝、鞋挂小腿末端。
     走：θ大腿 = 0.5·sin φ；θ膝 = 0.9·max(0, sin(φ+1.2))（摆动腿屈膝、脚跟离地，触地腿伸直）。
     跑：θ大腿 = 0.85·sin φ；θ膝 = 1.3。鞋随小腿转，不再永远平放。 */
  const twoSeg = pose === 'walk' || pose === 'run' || pose === 'pedal';
  const thighAmp = pose === 'run' ? 0.85 : 0.5;
  const kneeAmp = pose === 'run' ? 1.3 : 0.9;
  const legAmp = pose === 'run' ? 1.05 : pose === 'climb' ? 0.55 : pose === 'pedal' ? 0.62
    : pose === 'hop' ? 0.30 : pose === 'exercise' ? 0.16
    : (pose === 'bounce' || pose === 'build' || pose === 'slide' || pose === 'sway' || pose === 'hold') ? 0.12 : 0.75;
  const legBase = 0;
  /* v8.34：pedal 用两段腿做「坐姿蹬车」——大腿从胯水平前伸、小腿从膝下垂踩脚踏，
     不再是单段腿整条前伸（看着像站着蹬）。坐姿角度：大腿 -1.5（水平偏前）、膝 +0.2（小腿微向后收）。 */
  const pedalThigh = -1.5;
  const pedalKnee = 0.2;
  for (const sgn of (hideLegs ? [] : [-1, 1])) {
    const lx = sgn * bodyR * 0.42;
    const hip = new THREE.Group();
    hip.position.set(lx, legH, 0);
    if (twoSeg) {
      /* 两段腿：walk/run 左右反相（sgn）摆动，摆动腿屈膝、脚跟离地；
         pedal 是固定坐姿（大腿水平前伸、小腿下垂踩脚踏），左右同角。 */
      const isPedal = pose === 'pedal';
      const phi = sgn * stride;
      hip.rotation.x = isPedal ? pedalThigh : thighAmp * Math.sin(phi);
      const thigh = new THREE.Mesh(
        G(`thigh|${kW}|${kL}|${far ? 5 : 8}`, () => new THREE.CylinderGeometry(bodyR * 0.34, bodyR * 0.30, legH / 2, far ? 5 : 8)), pants
      );
      thigh.position.y = -legH / 4;
      hip.add(thigh);
      const knee = new THREE.Group();
      knee.position.y = -legH / 2;
      knee.rotation.x = isPedal ? pedalKnee : kneeAmp * Math.max(0, Math.sin(phi + 1.2));
      const shin = new THREE.Mesh(
        G(`shin|${kW}|${kL}|${far ? 5 : 8}`, () => new THREE.CylinderGeometry(bodyR * 0.28, bodyR * 0.24, legH / 2, far ? 5 : 8)), pants
      );
      shin.position.y = -legH / 4;
      knee.add(shin);
      hip.add(knee);
      if (!far) {
        const sh = new THREE.Mesh(G(`shoe|${kW}`, () => new THREE.SphereGeometry(bodyR * 0.38, 8, 6)), shoe);
        sh.position.set(0, -legH / 2 + bodyR * 0.16, bodyR * 0.16);
        sh.scale.set(1, 0.62, 1.35);
        knee.add(sh);            // 鞋挂在小腿末端，随小腿一起屈膝
      }
    } else {
      hip.rotation.x = legBase + swing * sgn * legAmp;   // 走/跑：反相前后迈；骑车：半屈着蹬
      const leg = new THREE.Mesh(
        G(`leg|${kW}|${kL}|${far ? 5 : 8}`, () => new THREE.CylinderGeometry(bodyR * 0.34, bodyR * 0.3, legH, far ? 5 : 8)), pants
      );
      leg.position.y = -legH / 2;
      hip.add(leg);
      if (!far) {
        const sh = new THREE.Mesh(G(`shoe|${kW}`, () => new THREE.SphereGeometry(bodyR * 0.38, 8, 6)), shoe);
        sh.position.set(0, -legH + bodyR * 0.16, bodyR * 0.16);
        sh.scale.set(1, 0.62, 1.35);
        hip.add(sh);
      }
    }
    g.add(hip);
  }

  /* 躯干：球体拉成蛋形，肩窄臀宽。蹲下去的时候上半身往前含一点 */
  const body = new THREE.Mesh(G(`body|${kW}|${far ? 8 : 14}`, () => new THREE.SphereGeometry(bodyR, far ? 8 : 14, far ? 6 : 12)), dress);
  body.position.set(0, legH + bodyH / 2, 0);
  body.scale.set(1.0, (bodyH / (bodyR * 2)) * 0.94, 0.86);
  body.rotation.x = squat ? 0.20 : (pose === 'walk' ? 0.06 : (pose === 'pedal' ? 0.22 : 0));
  g.add(body);

  /* 蹲：一对膝盖顶在身前，脚掌踩着地面 —— 少了这两颗，压矮的身体只是个矮子 */
  if (squat) {
    for (const sgn of [-1, 1]) {
      const knee = new THREE.Mesh(G(`knee|${kW}`, () => new THREE.SphereGeometry(bodyR * 0.34, 8, 6)), pants);
      knee.position.set(sgn * bodyR * 0.42, legH * 0.55, bodyR * 0.62);
      knee.scale.set(1, 0.88, 1.1);
      g.add(knee);
      const foot = new THREE.Mesh(G(`shoe|${kW}`, () => new THREE.SphereGeometry(bodyR * 0.38, 8, 6)), shoe);
      foot.position.set(sgn * bodyR * 0.5, bodyR * 0.14, bodyR * 0.52);
      foot.scale.set(1, 0.62, 1.35);
      g.add(foot);
    }
  }

  /* 手臂：挂在肩上转。站＝自然下垂；走＝前后摆；蹲＝往前搭在膝盖上；举手＝一只举过头顶 */
  for (const sgn of [-1, 1]) {
    const shoulder = new THREE.Group();
    // 肩点收进躯干里（0.72R）：0.98R 的时候椭球已经收窄，手臂会悬在身体外面，
    // 近景看是「胳膊跟人没连上」。
    shoulder.position.set(sgn * (bodyR * 0.80), legH + bodyH * 0.74, 0);
    const up = pose === 'raise' && sgn === 1;          // 只举右手（画面里够读，不必两只都举）
    // 绕 +Z 转会把朝下的手臂转到 +X 侧（右手边），所以要正角；负角是往身体那边横过去
    shoulder.rotation.z = up ? 2.45 : sgn * 0.26;
    if (pose === 'walk') shoulder.rotation.x = -swing * sgn * 0.85;
    else if (pose === 'run') shoulder.rotation.x = -swing * sgn * 1.15;
    else if (pose === 'pedal') shoulder.rotation.x = -0.95;                       // 两手前伸握把
    else if (pose === 'climb') shoulder.rotation.x = -1.95 + swing * sgn * 0.45;  // 交替向上够梯子
    else if (pose === 'bounce') shoulder.rotation.x = sgn === 1
      ? (-0.15 + Math.abs(Math.sin(stride * Math.PI)) * 0.95)                     // 拍球：压下去再抬起
      : -0.2;
    else if (pose === 'build') shoulder.rotation.x = -1.15 + Math.sin(stride) * 0.3; // 伸手拿积木
    /* v8.16 四个新游戏 + 早操的动作 */
    else if (pose === 'hop') shoulder.rotation.x = -0.30;                             // 跳绳：两手在体侧摇绳
    else if (pose === 'sway') { shoulder.rotation.x = -0.85; shoulder.rotation.z = sgn * 0.72; }  // 呼啦圈：两手扶圈
    else if (pose === 'hold') { shoulder.rotation.x = -1.45; shoulder.rotation.z = sgn * 0.42; }  // 开火车：搭住前面那位的肩
    else if (pose === 'throw') shoulder.rotation.x = sgn === 1
      ? (-0.35 + Math.max(0, Math.sin(stride)) * 2.0) : -0.2;                        // 扔沙包：后摆→前甩
    else if (pose === 'exercise') {
      // 徒手操：两臂同时上举／侧平举，全体同相位（stride 由 actors.js 给同一个值）
      const k = 0.5 + 0.5 * Math.sin(stride);
      /* v8.22：手臂绕 Z 转 0 是垂下、转 90° 是**横伸**（这就是「彩带」的来源：
         一排人手臂横着连起来）。要做「高举」必须转到 143°（2.5 rad）——
         这时手臂贴着耳朵往上去，横向只探出 0.20 m，两个人之间留 0.85 m 空隙。
         原来 0.26+2.0k 最大值 130° 卡在「横伸偏上」这个最尴尬的角度。 */
      shoulder.rotation.z = sgn * (0.30 + 1.85 * k);   // 0.30…2.15 rad（17°…123°）：V 字斜上举
      shoulder.rotation.x = -0.18 - 0.22 * (1 - k);
      shoulder.rotation.x = -0.35 * (1 - k);
    }
    if (squat) shoulder.rotation.x = -0.85;
    if (pose === 'slide') shoulder.rotation.z = sgn * 2.3;                        // 滑下来时举手
    const arm = new THREE.Mesh(
      G(`arm|${kW}|${kB}|${far ? 5 : 8}`, () => new THREE.CylinderGeometry(bodyR * 0.25, bodyR * 0.21, bodyH * 0.66, far ? 5 : 8)),
      dress
    );
    arm.position.y = -bodyH * 0.31;
    shoulder.add(arm);
    if (!far) {
      const hand = new THREE.Mesh(G(`hand|${kW}`, () => new THREE.SphereGeometry(bodyR * 0.24, 8, 6)), skin);
      hand.position.y = -bodyH * 0.64;
      shoulder.add(hand);
    }
    g.add(shoulder);
  }

  /* 头（略扁）＋头发半球往后拉，露出额头 */
  const headY = legH + bodyH + r * 0.88;
  const head = new THREE.Mesh(G(`head|${kR}|${far ? 5 : 16}`, () => new THREE.SphereGeometry(r, far ? 10 : 16, far ? 7 : 12)), skin);
  head.position.set(0, headY, 0);
  head.scale.set(1, 0.97, 0.98);
  g.add(head);

  /* 戴帽子的班把头发缩到 r*1.0：帽壳在 r*1.05，两者原来只差 0.5%，
     在斜视角下互相穿插，头顶会变成一片金黑相间的条纹（z-fighting）。 */
  const hairR = hat ? 1.0 : 1.035;
  const hair = new THREE.Mesh(
    G(`hair|${kR}|${hairR}|${far ? 10 : 16}`, () => new THREE.SphereGeometry(r * hairR, far ? 10 : 16, far ? 5 : 10, 0, Math.PI * 2, 0, Math.PI * 0.46)),
    hairM
  );
  hair.position.set(0, headY + r * 0.03, -r * 0.03);
  hair.rotation.x = -0.2;
  g.add(hair);

  /* 五官：两只眼＋两点腮红（iso 看不出细节，近景机位才用得上） */
  const eyeGeo = far ? null : G(`eye|${kR}`, () => new THREE.SphereGeometry(r * 0.11, 8, 6));
  const blushGeo = far ? null : G(`blush|${kR}`, () => new THREE.SphereGeometry(r * 0.16, 8, 6));
  for (const sgn of (far ? [] : [-1, 1])) {
    const eye = new THREE.Mesh(eyeGeo, mats.byHex(C.eye));
    eye.position.set(sgn * r * 0.34, headY + r * 0.05, r * 0.88);
    g.add(eye);
    if (o.noBlush) continue;      // 警卫不打腮红：少一种色就少一个材质组
    const bl = new THREE.Mesh(blushGeo, mats.byHex(C.blush));
    bl.position.set(sgn * r * 0.52, headY - r * 0.2, r * 0.74);
    bl.scale.set(1, 0.62, 0.28);
    g.add(bl);
  }

  /* 小黄帽：顶盖＋前檐（只给小班，iso 里一眼分出年龄段）。
     帽子颜色可被 o.hatColor 覆盖：v8.2 的警卫要大檐帽，同一个几何、换色即可。 */
  if (hat) {
    const hatMat = mats.byHex(o.hatColor || C.hat);
    const cap = new THREE.Mesh(
      G(`cap|${kR}|${far ? 8 : 14}`, () => new THREE.SphereGeometry(r * (hairR > 1 ? 1.04 : 1.05), far ? 8 : 14, far ? 5 : 8, 0, Math.PI * 2, 0, Math.PI * 0.40)),
      hatMat
    );
    cap.position.set(0, headY + r * 0.02, 0);
    cap.rotation.x = -0.12;
    g.add(cap);
    const brim = new THREE.Mesh(
      G(`brim|${kR}|${far ? 8 : 14}`, () => new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.014, far ? 8 : 14)),
      mats.byHex(o.hatColor || C.hat)
    );
    brim.position.set(0, headY + r * 0.2, r * 0.62);
    brim.scale.set(1, 1, 0.74);
    brim.rotation.x = 0.06;
    g.add(brim);
  }

  /* 教师围裙（成人才有）：前片＋腰绳。警卫穿制服，用 noApron 关掉。 */
  if (adult && !o.noApron) {
    const apronMat = mats.byHex(o.apronColor || C.staffApron);
    const apron = new THREE.Mesh(G(`apron|${kW}|${kB}`, () => new THREE.BoxGeometry(bodyR * 1.5, bodyH * 0.66, 0.02)), apronMat);
    apron.position.set(0, legH + bodyH * 0.42, bodyR * 0.72);
    g.add(apron);
    const tie = new THREE.Mesh(
      G(`tie|${kW}`, () => new THREE.CylinderGeometry(0.012, 0.012, bodyR * 1.62, 6)),
      apronMat
    );
    tie.rotation.z = Math.PI / 2;
    tie.position.set(0, legH + bodyH * 0.72, bodyR * 0.7);
    g.add(tie);
  }

  root.add(g);
}

/**
 * 门卫（v8.2）：静态岗位，不参与 flow、不计入班额（班额断言是 162＋7）。
 * 两个位置全部由契约 gatehouse.guard 给：post 在门外站岗、duty 在桌后值班。
 * 材质走 byHex 缓存、跟其他人共用，合批后只多几件几何，几乎不占 DrawCall。
 */
export function addGuard(root, mats, scene) {
  const G = scene.gatehouse?.guard;
  if (!G) return 0;
  const pp = scene.people || {};
  const C = pp.colors || {};
  let n = 0;
  for (const key of ['post', 'duty']) {
    const g = G[key];
    if (!g || !g.pos) continue;
    chibi(root, mats, {
      x: g.pos[0], z: g.pos[1], y: g.y ?? 0,
      H: G.staffHeight || pp.staffHeight || 1.66,
      heads: G.staffHeads || pp.staffHeads || 3.6,
      uniform: g.uniform || G.uniform || C.staffTop,
      hat: true,
      hatColor: g.cap || G.cap,
      adult: true,
      noApron: true,
      noBlush: true,
      yaw: (g.yaw || 0) * Math.PI / 180,
      pose: g.sit ? 'sit' : 'stand',
      sit: !!g.sit,
      hair: C.hairAlt || C.hair,
      colors: { ...C, pants: g.pants || G.pants || C.pants },
    });
    n++;
  }
  return n;
}

/**
 * 按时刻生成整园人物。
 * @param {number} minute 一天中的分钟数（08:00 = 480）
 * @param {object} opts   { only: (p)=>bool } 可按视区过滤（剖切时只画看得见的那层）
 */
export function buildPeople(root, scene, mats, minute, opts = {}) {
  const pp = scene.people;
  if (!pp) return 0;
  const C = pp.colors || {};
  const F = getFlow(scene);
  const t = Number.isFinite(minute) ? minute : 9 * 60;
  /* entries：crowd.js 给的「真实位置」，换了它就不看 layoutAt。
     出图模式与 flowcheck 走的都是 layoutAt 那条路，一个字没变。 */
  const list = opts.entries || F.layoutAt(t).people;
  const jitter = pp.heightJitter ?? 0.05;
  const bands = 5;                       // 身高分 5 档：同档共用几何，出图又略有参差

  /* 档位按「人的稳定 id」分，不按渲染下标。
     以前用 n % bands：入园时一个人走到门口消失，后面所有人的下标整体前移一档，
     全园身高与发色在那一刻集体抖一下 —— 看着就是「人闪了一下」。 */
  const seedOf = (p) => {
    if (!p.id) return 0;
    let h = 2166136261;
    for (let i = 0; i < p.id.length; i++) { h ^= p.id.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 16; h = Math.imul(h, 2246822507);
    h ^= h >>> 13; h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  };

  let n = 0;
  for (const p of list) {
    if (opts.only && !opts.only(p)) continue;
    /* 硬闸：只要有一个人的坐标/朝向/相位不是有限值，整坨合批几何会被他一个人拉成
       「一长串残影」（NaN 顶点 → 三角形连到随机位置）。宁可少画一个人，也不能毁掉全场景。 */
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || !Number.isFinite(p.y || 0)
      || !Number.isFinite(p.yaw || 0) || !Number.isFinite(p.stride || 0)) {
      if (!globalThis.__PEOPLE_SKIP) { globalThis.__PEOPLE_SKIP = 1; console.warn('[people] 跳过异常人物', p.id); }
      continue;
    }
    const cls = p.cls;
    const base = p.adult ? (pp.staffHeight || 1.66) : (cls.height || 1.1);
    const heads = p.adult ? (pp.staffHeads || 3.6) : (cls.heads || 2.7);
    const seed = seedOf(p);
    const idx = seed % bands;
    const H = base * (1 + (idx / (bands - 1) - 0.5) * jitter);
    chibi(root, mats, {
      x: p.x, z: p.z, y: p.y,
      H,
      heads,
      uniform: cls.uniform || C.staffTop,
      apronColor: C.staffApron,
      hat: !!cls.hat && !p.adult,
      adult: !!p.adult,
      yaw: p.yaw || 0,
      pose: p.pose || (p.sit ? 'sit' : 'stand'),
      stride: p.stride || 0,
      lie: !!p.lie,
      far: !!opts.far,
      sit: !!p.sit,
      sitScale: p.sitScale,
      hair: ((seed >>> 5) % 7 === 0 ? C.hairAlt : C.hair),
      colors: C,
    });
    n++;
  }
  return n;
}
