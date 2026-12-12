/**
 * actorprops.js —— 15 个人身上的道具：小三轮车、皮球
 *
 * 为什么单独一层：道具要**每帧转**（车轮、球），不能并进人物那坨合批几何里。
 * 所以这里是一个小对象池：每辆车 3 个 Mesh（车架 / 前轮 / 后轮），每个球 1 个。
 * 总 DrawCall：3 车 × 3 + 2 球 = 11，全部不投影（投影会把 DC 翻倍，而 1.5 m 高的
 * 小车上那点影子看不出来）。
 *
 * 车轮上必须有辐条 —— 光一个圆环转起来是看不出来的（旋转对称）。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundedBox } from './materials.js';

/** 把一个 group 里的所有几何合成一个 —— 一辆车 15 个零件不合并就是 15 个 DrawCall，
 *  14 个主角撑不起这个开销（实测：不合并时首屏 309，超了 300 的预算）。 */
function bake(group) {
  group.updateMatrixWorld(true);
  const geos = [];
  group.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    geos.push(g.index ? g.toNonIndexed() : g);
  });
  const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  return merged;
}

function wheelMesh(r, mat) {
  const g = new THREE.Group();
  // 车轮平面是 YZ（轮轴沿 X，跟车身朝 +Z 对齐），这样整组绕 X 转就是滚
  const tire = new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 6, 16), mat);
  tire.rotation.y = Math.PI / 2;
  g.add(tire);
  for (let i = 0; i < 3; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.022, r * 1.85, 0.022), mat);
    spoke.rotation.x = (i * Math.PI) / 3;
    g.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 8), mat);
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  return g;
}

export function createPropLayer(scene, mats) {
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const frameMat = mats.byHex(pal.deckRed || pal.metal);          // 车架：烤漆红
  const frameYellow = mats.byHex(pal.propTrikeC || pal.uniformHat || pal.deckRed);  // 立柱：烤漆黄
  const wheelMat = mats.byHex(pal.propTire || pal.annexRoof || pal.metal);         // 轮子：深灰
  const seatMat = mats.byHex(pal.propTire || pal.metal || pal.woodLight);   // 座垫用深灰，从车架/地面里跳出来
  const ballMat = mats.byHex(pal.runwayOrange || pal.deckRed);

  const root = new THREE.Group();
  root.name = 'actorprops';

  const bikes = [];
  /* ── 自行车（v8.33 返工 A1；v8.34 修轮轴+车架）──────────────────
     车前进方向 = +Z = 孩子 yaw。轮子在 XZ 平面滚动（轮轴沿 X，即车把左右方向），
     绕 X 轴转。前轮 z=+0.34、后轮 z=-0.34，轮半径 0.14（原来 0.24 比孩子半条腿还大）。
     座面高 = 坐姿孩子胯高（people.js pedal 的 fullLeg ≈ H*0.19 ≈ 0.19 m）。
     v8.34 教训：① 之前把前后轮 bake 成一份几何、整份绕 z=0（脚底）转 → 轮子围着脚转，
     改成前/后轮两个独立 Mesh 各自绕轮心转；② 车架之前是一堆孤立的细杆（前叉竖直、
     转向管/座管/下管各管各的），俯视看像散架，改成「两点间一根管」连成的完整三角车架。 */
  const WHEEL_R = 0.14;                 // 轮半径
  const FZ = 0.34;                       // 前轮 z 坐标
  const BZ = -0.34;                      // 后轮 z 坐标
  const wheelGeo = bake(wheelMesh(WHEEL_R, wheelMat));   // 单只轮子几何（绕自身轴转）
  /* 两点间放一根圆管（车架用）：a、b 是 [x,y,z]，r 是半径 */
  const tube = (mat, a, b, r) => {
    const v = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = v.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat);
    m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize());
    m.castShadow = false;
    return m;
  };
  for (let i = 0; i < 4; i++) {
    const bike = new THREE.Group();
    /* 车架关键节点（侧视：Y 上、Z 前） */
    const fAxle = [0, WHEEL_R, FZ];        // 前轮轴
    const rAxle = [0, WHEEL_R, BZ];        // 后轮轴
    const headTop = [0, 0.45, FZ - 0.06];  // 车把（转向管顶）
    const headBot = [0, 0.36, FZ - 0.08];  // 转向管底（前叉汇合点）
    const seatPt = [0, 0.19, BZ + 0.02];   // 座垫（坐姿胯高）
    const crank = [0, 0.10, -0.06];        // 中轴/脚踏

    /* 前叉：两根斜管从前轮轴汇到转向管底，左右略分。 */
    for (const sx of [-1, 1]) {
      bike.add(tube(frameMat, [sx * 0.04, WHEEL_R, FZ], [0, headBot[1], headBot[2]], 0.026));
    }
    /* 转向管：竖直（烤漆黄）。 */
    bike.add(tube(frameYellow, headBot, headTop, 0.028));
    /* 下管：转向管底 → 中轴（烤漆红），车架最醒目的一根。 */
    bike.add(tube(frameMat, headBot, crank, 0.028));
    /* 座管：中轴 → 座垫（烤漆黄）。 */
    bike.add(tube(frameYellow, crank, seatPt, 0.026));
    /* 后上叉：座垫 → 后轮轴。 */
    bike.add(tube(frameMat, seatPt, rAxle, 0.024));
    /* 后下叉：中轴 → 后轮轴。 */
    bike.add(tube(frameMat, crank, rAxle, 0.024));
    /* 横把：沿 X 宽 0.40，两端各一只握把（烤漆黄）。 */
    const bar = new THREE.Mesh(roundedBox(0.40, 0.04, 0.04, 0.02), frameMat);
    bar.position.set(0, headTop[1], headTop[2]);
    bar.castShadow = false;
    bike.add(bar);
    for (const sx of [-1, 1]) {
      const grip = new THREE.Mesh(roundedBox(0.045, 0.06, 0.06, 0.02), frameYellow);
      grip.position.set(sx * 0.20, headTop[1], headTop[2]);
      grip.castShadow = false;
      bike.add(grip);
    }
    /* 座垫：压在座管顶上，加宽加长让它更醒目。 */
    const seat = new THREE.Mesh(roundedBox(0.20, 0.05, 0.18, 0.03), seatMat);
    seat.position.set(0, seatPt[1] + 0.025, seatPt[2]);
    seat.castShadow = false;
    bike.add(seat);

    /* 前轮 / 后轮：两个独立 Mesh，各自绕自己的轮心（X 轴）转。 */
    const wf = new THREE.Mesh(wheelGeo, wheelMat);
    wf.position.set(0, WHEEL_R, FZ);
    wf.castShadow = false;
    bike.add(wf);
    const wr = new THREE.Mesh(wheelGeo, wheelMat);
    wr.position.set(0, WHEEL_R, BZ);
    wr.castShadow = false;
    bike.add(wr);

    bike.userData = { wf, wr };
    bike.visible = false;
    root.add(bike);
    bikes.push(bike);
  }

  /* ── 跳绳（v8.16）：细环＋两只手柄。纯圆环转起来看不出来（旋转对称），
     手柄跟着转才有「绳子在抡」的读感。环在 YZ 平面（矢状面），绕 X 转。 ── */
  const ropeMat = mats.byHex(pal.runwayOrange || '#EFB77E');
  const handleMat = mats.byHex(pal.deckRed || '#C4715C');
  const ropeGeo = (() => {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.60, 0.014, 4, 22), ropeMat);
    ring.rotation.y = Math.PI / 2;
    g.add(ring);
    for (const sgn of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 6), handleMat);
      h.position.set(0, sgn * 0.60, 0);
      g.add(h);
    }
    return bake(g);
  })();
  const ropes = [];
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(ropeGeo, ropeMat);
    m.castShadow = false; m.visible = false;
    root.add(m); ropes.push(m);
  }

  /* ── 呼啦圈：躺平的圆环＋两颗珠子（珠子让旋转看得出来） ── */
  const hoopMat = mats.byHex(pal.runwayGreen || '#8FBF95');
  const hoopGeo = (() => {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.032, 6, 20), hoopMat);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    for (const sgn of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), handleMat);
      b.position.set(sgn * 0.30, 0, 0);
      g.add(b);
    }
    return bake(g);
  })();
  const hoops = [];
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(hoopGeo, hoopMat);
    m.castShadow = false; m.visible = false;
    root.add(m); hoops.push(m);
  }

  /* ── 沙包：布口袋（缩扁的球，卡其色），抛物线飞 ── */
  const bagMat = mats.byHex(pal.sandbag || '#C8B58A');
  /* 缩扁的球 0.13×0.09×0.10：SphereGeometry 半径 0.065，再按轴缩放压成扁口袋 */
  const bagGeo = new THREE.SphereGeometry(0.065, 10, 8);
  const bagScale = new THREE.Vector3(1.0, 0.69, 0.77);   // 直径 0.13×0.09×0.10
  const bags = [];
  for (let i = 0; i < 1; i++) {
    const m = new THREE.Mesh(bagGeo, bagMat);
    m.scale.copy(bagScale);
    m.castShadow = false; m.visible = false;
    root.add(m); bags.push(m);
  }

  const balls = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.10, 12, 10), ballMat);   // v8.33：半径 0.16→0.10
    m.castShadow = false;
    m.visible = false;
    root.add(m);
    balls.push(m);
  }

  /** props: [{type:'bike', x,z,y,yaw,wheel}, {type:'ball', x,z,y}] */
  function update(props) {
    let bi = 0, ba = 0, ri = 0, hi = 0, gi = 0;
    for (const p of props) {
      if (p.type === 'bike' && bi < bikes.length) {
        const b = bikes[bi++];
        b.visible = true;
        b.position.set(p.x, p.y || 0, p.z);
        b.rotation.y = p.yaw;
        // 轮子绕自己的轴转（车把朝向 +Z，轮轴在 X 方向）
        b.userData.wf.rotation.x = -(p.wheel || 0);
        b.userData.wr.rotation.x = -(p.wheel || 0);
      } else if (p.type === 'ball' && ba < balls.length) {
        const m = balls[ba++];
        m.visible = true;
        m.position.set(p.x, p.y || 0.16, p.z);
      } else if (p.type === 'rope' && ri < ropes.length) {
        const m = ropes[ri++];
        m.visible = true;
        m.position.set(p.x, 0.55, p.z);
        m.rotation.y = p.yaw || 0;
        m.rotation.x = p.spin || 0;          // 绳子抡一圈＝跳一次
      } else if (p.type === 'hoop' && hi < hoops.length) {
        const m = hoops[hi++];
        m.visible = true;
        m.position.set(p.x, 0.58, p.z);
        m.rotation.y = p.spin || 0;          // 圈绕腰水平转
      } else if (p.type === 'bag' && gi < bags.length) {
        const m = bags[gi++];
        m.visible = true;
        m.position.set(p.x, p.y || 0.5, p.z);
        m.rotation.set(p.x * 1.7, p.y * 2.3, 0.4);
      }
    }
    for (let i = bi; i < bikes.length; i++) bikes[i].visible = false;
    for (let i = ba; i < balls.length; i++) balls[i].visible = false;
    for (let i = ri; i < ropes.length; i++) ropes[i].visible = false;
    for (let i = hi; i < hoops.length; i++) hoops[i].visible = false;
    for (let i = gi; i < bags.length; i++) bags[i].visible = false;
  }

  return { root, update };
}
