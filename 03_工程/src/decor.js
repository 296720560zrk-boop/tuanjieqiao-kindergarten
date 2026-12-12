/**
 * decor.js —— 页面渐变上的「若有若无」纹样（v8.29）
 *
 * 用户要的感觉：整页一条渐变，上面浮着极淡的花瓣/云/落叶/雪，风一吹就能看出来，
 * 但绝不能抢沙盘。所以：
 *   · 全部只用**点睛色**（--accent）画，跟着主题一起换色，不额外引入第二种颜色；
 *   · 整层透明度 6%（契约 ui.theme.decorAlpha），单朵再乘 0.5–1 的权重；
 *   · 位置全部写死（同一个季节每次打开都长在同一个地方），不用随机数；
 *   · 切季/入夜只切 `html[data-deco]`，靠 CSS 的 opacity 过渡淡入淡出（同一条时间线）。
 *
 * 为什么放在画布**上面**（z-index 2）：画布通常铺满整屏，放在下面永远看不见。
 * 放在上面 + 6% 透明度，读起来就是「空气里飘着东西」，而不是「贴了一层图」。
 */

const svg = (body) => `<svg id="decor-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${body}</svg>`;

/* 固定坐标（viewBox 1440×900）。挑的是上半区与两侧，避开画面中央的沙盘。 */
const SPOTS = [
  [120, 96], [318, 52], [470, 150], [640, 74], [812, 128], [980, 46], [1150, 104], [1320, 62],
  [86, 268], [252, 322], [404, 244], [700, 300], [1042, 268], [1214, 214], [1362, 330],
  [168, 470], [1320, 486], [64, 620], [1382, 640], [222, 178], [1116, 402],
];

function petal(x, y, a, s) {
  return `<ellipse cx="${x}" cy="${y}" rx="${(7 * s).toFixed(1)}" ry="${(11 * s).toFixed(1)}" transform="rotate(${a} ${x} ${y})"/>`;
}

function cloud(x, y, s) {
  const r = 26 * s;
  return `<g transform="translate(${x} ${y}) scale(${s})" opacity=".85">
    <ellipse cx="0" cy="0" rx="${r}" ry="${r * 0.62}"/>
    <ellipse cx="${-r * 0.7}" cy="${r * 0.1}" rx="${r * 0.62}" ry="${r * 0.46}"/>
    <ellipse cx="${r * 0.72}" cy="${r * 0.08}" rx="${r * 0.58}" ry="${r * 0.44}"/>
  </g>`;
}

function ginkgo(x, y, a, s) {
  // 银杏：一把小扇子 + 一根叶柄
  const r = 13 * s;
  return `<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})" opacity=".9">
    <path d="M0 0 C ${-r} ${-r * 0.5}, ${-r * 0.72} ${-r * 1.5}, 0 ${-r * 1.45}
             C ${r * 0.72} ${-r * 1.5}, ${r} ${-r * 0.5}, 0 0 Z"/>
    <path d="M0 0 L0 7" stroke="currentColor" stroke-width="1.1" fill="none"/>
  </g>`;
}

function snowflake(x, y, a, s) {
  let arms = '';
  for (let i = 0; i < 6; i++) {
    const ang = (i * 60) * Math.PI / 180;
    const dx = Math.cos(ang) * 13 * s, dy = Math.sin(ang) * 13 * s;
    arms += `M0 0 L${dx.toFixed(1)} ${dy.toFixed(1)}`;
    const bx = Math.cos(ang) * 8 * s, by = Math.sin(ang) * 8 * s;
    arms += `M${bx.toFixed(1)} ${by.toFixed(1)} l${(Math.cos(ang + 1) * 4 * s).toFixed(1)} ${(Math.sin(ang + 1) * 4 * s).toFixed(1)}`;
    arms += `M${bx.toFixed(1)} ${by.toFixed(1)} l${(Math.cos(ang - 1) * 4 * s).toFixed(1)} ${(Math.sin(ang - 1) * 4 * s).toFixed(1)}`;
  }
  return `<g transform="translate(${x} ${y}) rotate(${a})" opacity=".8">
    <path d="${arms}" stroke="currentColor" stroke-width=".9" fill="none" stroke-linecap="round"/>
  </g>`;
}

function dragonfly(x, y, a, s) {
  return `<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})" opacity=".9">
    <path d="M0 -10 L0 10" stroke="currentColor" stroke-width="1.2" fill="none"/>
    <ellipse cx="-6" cy="-3" rx="7" ry="2.6" transform="rotate(-18 -6 -3)"/>
    <ellipse cx="6" cy="-3" rx="7" ry="2.6" transform="rotate(18 6 -3)"/>
    <ellipse cx="-5" cy="3" rx="5.6" ry="2.2" transform="rotate(14 -5 3)"/>
    <ellipse cx="5" cy="3" rx="5.6" ry="2.2" transform="rotate(-14 5 3)"/>
  </g>`;
}

export function buildDecor() {
  if (document.getElementById('decor-svg')) return;
  const P = SPOTS;

  /* 春：樱花瓣 —— 散在上半区，大小与角度各不相同（写死，不用随机） */
  const spring = P.map(([x, y], i) => petal(x, y * 0.9 + 40, (i * 37) % 180, 0.75 + ((i * 7) % 5) * 0.12)).join('')
    + `<path d="M260 200 q40 -34 84 -18" stroke="currentColor" stroke-width="1" fill="none" opacity=".5"/>`
    + `<path d="M1020 150 q46 -30 96 -12" stroke="currentColor" stroke-width="1" fill="none" opacity=".5"/>`;

  /* 夏：云 + 蜻蜓 */
  const summer = [cloud(300, 120, 1.15), cloud(1080, 96, 0.95), cloud(700, 210, 0.7), cloud(190, 400, 0.8)]
    .join('')
    + dragonfly(420, 300, -12, 1.1) + dragonfly(980, 360, 16, 0.9) + dragonfly(1240, 250, -6, 0.8);

  /* 秋：银杏叶 + 几片落叶 */
  const autumn = P.map(([x, y], i) => (i % 3 === 0
    ? ginkgo(x, y + 60, (i * 53) % 360, 0.9 + ((i * 5) % 4) * 0.15)
    : petal(x, y + 40, (i * 61) % 180, 0.7))).join('');

  /* 冬：雪花 + 两朵呆云 */
  const winter = P.map(([x, y], i) => snowflake(x, y + 50, (i * 29) % 60, 0.85 + ((i * 3) % 3) * 0.2)).join('')
    + cloud(360, 180, 0.85) + cloud(1120, 150, 0.7);

  /* 夜：星点 + 一轮月亮（月牙用两个圆做遮罩差，SVG 里用 mask 最稳） */
  const stars = P.map(([x, y], i) => `<circle cx="${x}" cy="${(y * 0.62) | 0}" r="${(1.1 + ((i * 13) % 4) * 0.5).toFixed(1)}"/>`).join('')
    + [[520, 120], [760, 78], [1180, 180], [240, 74], [900, 240], [1360, 96]]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2" opacity=".9"/>`).join('');
  const moon = `<g transform="translate(1188 128)" opacity=".95">
    <defs><mask id="dmoon"><rect x="-40" y="-40" width="80" height="80" fill="#fff"/>
      <circle cx="14" cy="-8" r="17" fill="#000"/></mask></defs>
    <circle cx="0" cy="0" r="17" fill="currentColor" mask="url(#dmoon)"/>
  </g>`;

  const body =
    `<g data-k="spring">${spring}</g>` +
    `<g data-k="summer">${summer}</g>` +
    `<g data-k="autumn">${autumn}</g>` +
    `<g data-k="winter">${winter}</g>` +
    `<g data-k="night">${stars}${moon}</g>`;

  const wrap = document.createElement('div');
  wrap.id = 'decor';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = svg(body);
  document.body.appendChild(wrap);
}
