/**
 * persons.js —— 人物渲染层：BatchedMesh（一人一个独立实例，全部 1 个 DrawCall）（v8.22）
 *
 * 为什么改（用户报「操场上人物糊成一条彩带」）：
 *   旧做法是把全场人的顶点写进一个 BufferGeometry，1 个 DrawCall 交完（buildPeopleHull）。
 *   省是省，但有三个问题：
 *     ① 任何一个人的坐标/矩阵坏掉（NaN/Infinity），整坨几何一起被拉花成一条彩带；
 *     ② 姿态/间距糊了也只能整体重做，没法逐人检查「这个人身体是否完整」；
 *     ③ 暂停画面里没法数人头 —— 几何是连在一起的。
 *
 *   先试过「每人一个 THREE.Mesh」：实测 25 个人让 DrawCall 从 299 涨到 349（每个 mesh 被
 *   主 pass + 后处理各画一次 = 2 DC），超预算 49。这条路走不通。
 *
 *   最终用 THREE.BatchedMesh（r187）：它是 InstancedMesh 的超集 ——
 *   每个实例可以有**自己的 geometry**，但整批只交 1 个 DrawCall。
 *   于是：每人一个实例（独立矩阵、独立几何）、身体绝不粘连、随时可数人头，
 *   DrawCall 仍然是 1（加阴影 2）。
 *
 * 几何缓存的 key 不含 id：同班、同姿态、同相位档的人共用一份 geometry。
 * 走的人每换一个相位档只是 setGeometryIdAt(换引用)，不重建、不复制顶点。
 */
import * as THREE from 'three';
import { chibi } from './people.js';
import { makeRamp } from './materials.js';

/* 姿态 → 小整数（进 key，避免每帧拼字符串） */
const POSE_ID = {
  stand: 1, walk: 2, run: 3, squat: 4, raise: 5, sit: 6, pedal: 7, climb: 8,
  slide: 9, bounce: 10, build: 11, hop: 12, sway: 13, hold: 14, throw: 15,
  exercise: 16, point: 17, lie: 18,
};
/* 有 stride 相位的姿态：切成 N 档（一档约 60°），其余姿态只用 0 档。
   v8.33（返工 A2）：walk/run 用 12 档（一档 30°），屈膝的两段腿才有足够细分，
   不然「脚离地」的瞬间会糊在相邻档之间。 */
const CYCLIC = new Set(['walk', 'run', 'pedal', 'climb', 'bounce', 'hop', 'build', 'throw', 'exercise', 'sway']);
const BANDS = 6;
const FINE_BANDS = 12;   // walk/run 的细分档数
const bandsOf = (pose) => (pose === 'walk' || pose === 'run' ? FINE_BANDS : BANDS);
/* 会「呼吸」的姿态（批次 3）：站着、坐着、躺着、举手这些**不动**的人才需要，
   已经在跑在跳的人自己就在动，再叠一层呼吸只会变成发抖。
   呼吸不进几何（几何是按姿态×相位档共享的，逐人不同就等于逐人重烘），
   而是写在实例矩阵的竖直缩放上 —— 一个 sin 的成本，25 个人一分钱不多花。 */
const BREATHE = new Set(['stand', 'sit', 'lie', 'raise', 'point', 'hold', 'build', 'squat']);

/** 把一个 Group（chibi 造出来的一堆零件）合并成一份带顶点色的 BufferGeometry */
function bakeGroup(g) {
  g.updateMatrixWorld(true);
  const P = [], N = [], U = [], C = [], I = [];
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  g.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const geo = o.geometry;
    const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
    nm.getNormalMatrix(o.matrixWorld);
    const col = o.material.color;
    const base = P.length / 3, n = pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      P.push(v.x, v.y, v.z);
      if (nor) { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); N.push(v.x, v.y, v.z); }
      else N.push(0, 1, 0);
      if (uv) U.push(uv.getX(i), uv.getY(i)); else U.push(0, 0);
      C.push(col.r, col.g, col.b);
    }
    if (geo.index) {
      const a = geo.index.array;
      for (let i = 0; i < a.length; i++) I.push(a[i] + base);
    } else {
      for (let i = 0; i < n; i++) I.push(base + i);
    }
  });
  if (!P.length) return null;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  out.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
  out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2));
  out.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  out.setIndex(I.length > 65535
    ? new THREE.Uint32BufferAttribute(new Uint32Array(I), 1)
    : new THREE.Uint16BufferAttribute(new Uint16Array(I), 1));
  out.computeBoundingSphere();
  return out;
}

/** 稳定哈希：身高/发色档从 id 派生，不跟渲染下标走 */
function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 2246822507);
  h ^= h >>> 13; h = Math.imul(h, 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

export function createPersonLayer(scene, mats, opts = {}) {
  const pp = scene.people || {};
  const C = pp.colors || {};

  /* B1 返修：人物材质与建筑同用 3 档坡 [0.46, 0.74, 1.0]。
     之前试过 4 档柔坡 [0.62,0.80,0.92,1.0]，孩子转身/走动时明暗档位来回跳，
     黄班服（#F4D58D）暗部发灰发绿、观感上「黄↔绿来回闪」。3 档坡与建筑一致，最稳。 */
  const material = new THREE.MeshToonMaterial({
    color: new THREE.Color(1, 1, 1),
    vertexColors: true,
    gradientMap: makeRamp([0.46, 0.74, 1.0]),
    side: THREE.DoubleSide,
  });

  /* 上限：64 个实例（场上最多 25 人，留余量）、几何数由顶点/索引预算约束。
     v8.33（返工 A2）：walk/run 拆成 12 档 + 两段腿后，几何份数翻倍，
     顶点预算 20万→40万、索引 40万→80万（即"几何上限 256→512"），
     避免 addGeometry 用尽预算退化复用最近一份几何。 */
  const bm = new THREE.BatchedMesh(64, 400000, 800000, material);
  bm.name = 'persons';
  bm.frustumCulled = false;        // 人物一直在视野里，包围球每帧变，别让它误剔
  bm.castShadow = false;           // 阴影 pass 会再来一次：25 人 × 2 就是 50 个 DC

  const uniformIdx = new Map();
  const idxOf = (hex) => {
    const k = hex || '-';
    if (!uniformIdx.has(k)) uniformIdx.set(k, uniformIdx.size);
    return uniformIdx.get(k);
  };

  const geoIds = new Map();        // key → geometryId（BatchedMesh 内部槽位）
  const inst = new Map();          // 人 id → instanceId
  const freeInst = [];             // 回收的 instanceId
  let bakeCount = 0;
  const M = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const P = new THREE.Vector3();
  const S = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  const poseOf = (p) => p.pose || (p.sit ? 'sit' : 'stand');
  const bandOf = (p) => {
    const pose = poseOf(p);
    if (!CYCLIC.has(pose)) return 0;
    const st = p.stride || 0;
    const n = bandsOf(pose);
    return ((Math.floor(st / (Math.PI * 2 / n)) % n) + n) % n;
  };

  const keyOf = (p) => {
    const pid = POSE_ID[poseOf(p)] || POSE_ID.stand;
    const seed = p.id ? hash32(p.id) : 0;
    let k = pid;
    k = k * 32 + bandOf(p);
    k = k * 64 + (idxOf(p.cls?.uniform || C.staffTop) % 63);
    k = k * 2 + ((seed >>> 5) % 7 === 0 ? 1 : 0);
    k = k * 2 + (p.cls?.hat && !p.adult ? 1 : 0);
    k = k * 2 + (p.adult ? 1 : 0);
    k = k * 2 + (p.lie ? 1 : 0);
    return k * 64 + (p.sitScale ? Math.round(p.sitScale * 10) % 63 : 0);
  };

  function makeGeo(p) {
    const pose = poseOf(p);
    const seed = p.id ? hash32(p.id) : 0;
    const g = new THREE.Group();
    chibi(g, mats, {
      x: 0, y: 0, z: 0, yaw: 0,
      H: 1,                                   // 身高交给实例矩阵的 scale，不进几何（省 N 倍几何）
      heads: p.adult ? (pp.staffHeads || 3.6) : (p.cls?.heads || 2.7),
      uniform: p.cls?.uniform || C.staffTop,
      apronColor: C.staffApron,
      hat: !!(p.cls?.hat && !p.adult),
      adult: !!p.adult,
      pose,
      stride: (bandOf(p) / bandsOf(pose)) * Math.PI * 2,
      lie: !!p.lie,
      far: false,
      sit: !!p.sit,
      sitScale: p.sitScale,
      hair: ((seed >>> 5) % 7 === 0 ? C.hairAlt : C.hair),
      colors: C,
    });
    const geo = bakeGroup(g);
    bakeCount++;
    return geo;
  }

  /** 取（或新建）这个外观的几何槽位；几何数据拷进 BatchedMesh 后原几何即可销毁 */
  function geomSlot(p, key) {
    if (geoIds.has(key)) return geoIds.get(key);
    const geo = makeGeo(p);
    if (!geo) return -1;
    let id = -1;
    try {
      id = bm.addGeometry(geo);
    } catch (e) {
      // 几何槽位用完了（罕见）：退回 0 号几何，宁可姿态不对也不炸
      if (!globalThis.__GEO_ERR) { globalThis.__GEO_ERR = 1; console.warn('[persons] addGeometry 失败', e.message); }
      id = geoIds.size ? 0 : -1;
    }
    geo.dispose();
    geoIds.set(key, id);
    return id;
  }

  /** 每人一个实例：位置/朝向/身高全在矩阵里，姿态只是换一个几何引用
   *  @param tSec 真实秒（呼吸相位用；出图模式传固定值 → 同一张图逐字节可复现） */
  function update(entries, tSec = 0) {
    const seen = new Set();
    for (const p of entries) {
      if (!p || !p.id) continue;
      /* 硬闸：坏数据不画（一个坏顶点在合批里能把整批拉花） */
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || !Number.isFinite(p.y || 0)
        || !Number.isFinite(p.yaw || 0) || !Number.isFinite(p.stride || 0)) continue;

      const key = keyOf(p);
      const gid = geomSlot(p, key);
      if (gid < 0) continue;

      let iid = inst.get(p.id);
      if (iid === undefined) {
        iid = freeInst.pop();
        if (iid === undefined) iid = bm.addInstance(gid);
        else bm.setGeometryIdAt(iid, gid);
        inst.set(p.id, iid);
      } else {
        bm.setGeometryIdAt(iid, gid);
      }
      bm.setVisibleAt(iid, true);

      const seed = hash32(p.id);
      const base = p.adult ? (pp.staffHeight || 1.66) : (p.cls?.height || 1.1);
      const k = 1 + (((seed % 5) / 4) - 0.5) * (pp.heightJitter ?? 0.05);
      /* 呼吸：0.55 Hz、幅度 1.2% 的竖直拉伸（脚在原点 → 从脚往上长，胸口先动）。
         相位由 id 派生，一排人不会整齐划一地起伏。 */
      const br = BREATHE.has(poseOf(p)) ? Math.sin(tSec * 3.5 + (seed % 628) / 100) : 0;
      const sxz = base * k * (1 + br * 0.004);
      const sy = base * k * (1 + br * 0.013);
      P.set(p.x, p.y || 0, p.z);
      Q.setFromAxisAngle(UP, p.yaw || 0);
      S.set(sxz, sy, sxz);
      M.compose(P, Q, S);
      bm.setMatrixAt(iid, M);

      seen.add(p.id);
    }
    for (const [id, iid] of inst) {
      if (seen.has(id)) continue;
      bm.setVisibleAt(iid, false);
      freeInst.push(iid);
      inst.delete(id);
    }
  }

  function stats() {
    return { people: inst.size, geos: geoIds.size, baked: bakeCount };
  }

  return { root: bm, update, stats, material };
}
