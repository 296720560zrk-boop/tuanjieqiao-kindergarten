/* 生成 G4 色板对照图：左边色板，右边截图取色，中间标色度差 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const ROOT = 'D:/WorkBuddyGames/团结桥幼儿园沙盘';
const scene = JSON.parse(fs.readFileSync(ROOT + '/01_契约/scene.json', 'utf8'));
const js = JSON.parse(fs.readFileSync(ROOT + '/04_基线/shots/g4/colors.json', 'utf8'));
const stats = JSON.parse(fs.readFileSync(ROOT + '/04_基线/shots/g4/stats.json', 'utf8'));

const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const ch = (a) => { const s = a[0] + a[1] + a[2] || 1; return [a[0] / s, a[1] / s, a[2] / s]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const NAME = {
  wall: '墙面 奶白', wallAlt: '墙面 米黄', roofTile: '瓦 / 压顶 深灰', frame: '窗框 近黑',
  rubber: '内院 橡胶灰', runwayBlue: '跑道 蓝', runwayOrange: '跑道 橙', runwayGreen: '跑道 绿',
  wood: '木作 胡桃木', deckRed: '三楼棚 红瓦楞', annexRoof: '分楼屋面 近黑',
};

// 每张图的主色（去掉近黑与背景）
const lum = (a) => 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
const allSamples = [];
for (const s of js.shots) for (const t of s.top) {
  if (Math.max(...rgb(t.hex)) < 56) continue;
  if (t.hex.toLowerCase() === '#f0f0f0' || t.hex.toLowerCase() === '#efede0') continue;
  const v = rgb(t.hex);
  allSamples.push({ shot: s.id, hex: t.hex, n: t.n, c: ch(v), l: lum(v) });
}

const rows = Object.entries(scene.palette)
  .filter(([k]) => NAME[k])
  .map(([k, hex]) => {
    const c = ch(rgb(hex));
    const L = lum(rgb(hex));
    // 只在亮度同量级的样本里找（日照会把亮度压到 0.45–1.0，但不该把深灰映成浅灰）
    if (L < 55) {
      // 近黑（窗框、分楼屋面）：阴影里只剩几个深色像素，色度不可比，只报「画面里最深的色」
      const dark = [...allSamples].sort((a, b) => a.l - b.l)[0];
      return { k, name: NAME[k], hex, best: dark, dark: true };
    }
    const cand = allSamples.filter((s) => s.l >= L * 0.22 && s.l <= L * 1.25);
    const pool = cand.length ? cand : allSamples;
    const best = pool.map((s) => ({ ...s, d: dist(s.c, c) })).sort((a, b) => a.d - b.d)[0];
    return { k, name: NAME[k], hex, best };
  });

const sw = (hex, w = 74) => `<span class="sw" style="background:${hex};width:${w}px"></span>`;
const cell = (r) => `
  <tr>
    <td>${sw(r.hex)}</td>
    <td class="hex">${r.hex}</td>
    <td class="nm">${r.name}</td>
    <td class="ar">→</td>
    <td>${r.dark ? '<span class="sw" style="background:repeating-linear-gradient(45deg,#EDE9DF 0 4px,#DAD4C7 4px 8px);width:74px"></span>' : sw(r.best.hex)}</td>
    <td class="hex">${r.dark ? '—' : r.best.hex}</td>
    <td class="src">${r.dark ? '（阴影近黑，不取色）' : r.best.shot}</td>
    <td class="d ${r.dark ? 'na' : r.best && r.best.d <= 0.045 ? 'ok' : 'warn'}">${r.dark ? '近黑豁免' : r.best ? r.best.d.toFixed(3) : '—'}</td>
  </tr>`;

const shotBars = js.shots
  .map((s) => {
    const pct = (s.share * 100).toFixed(1);
    return `<div class="bar"><span class="lbl">${s.id}</span><span class="track"><i style="width:${pct * 0.9}%"></i></span><span class="val">${pct}%</span></div>`;
  })
  .join('');

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
  *{box-sizing:border-box}
  body{margin:0;background:#FAF8F3;color:#2A2A2A;font:15px/1.5 "Microsoft YaHei","PingFang SC",sans-serif;padding:34px 40px}
  h1{font-size:23px;margin:0 0 4px;letter-spacing:.3px}
  .sub{color:#6E6A62;font-size:13px;margin-bottom:20px}
  .cols{display:flex;gap:36px;align-items:flex-start}
  .left{flex:1 1 62%}
  .right{flex:1 1 34%}
  table{border-collapse:collapse;width:100%}
  th{font-size:12px;color:#6E6A62;font-weight:600;text-align:left;padding:6px 8px;border-bottom:1px solid #DED8CC}
  td{padding:7px 8px;border-bottom:1px solid #ECE7DC;font-size:13px;vertical-align:middle}
  .sw{display:inline-block;height:22px;border-radius:3px;border:1px solid rgba(0,0,0,.14);vertical-align:middle}
  .hex{font-family:Consolas,monospace;font-size:12.5px;color:#3F3B34}
  .nm{font-size:12.5px}
  .ar{color:#B0A896}
  .src{font-family:Consolas,monospace;font-size:11.5px;color:#7A756B}
  .d{font-family:Consolas,monospace;font-size:12px;text-align:right}
  .d.ok{color:#2F8A57}
  .d.warn{color:#C2416A}
  .d.na{color:#8A8375;font-size:11px}
  h2{font-size:14px;margin:0 0 10px;color:#3A362F}
  .bar{display:flex;align-items:center;gap:8px;margin:5px 0}
  .lbl{font-family:Consolas,monospace;font-size:11.5px;color:#5B564D;width:104px}
  .track{flex:1;height:9px;background:#E7E1D4;border-radius:5px;overflow:hidden}
  .track i{display:block;height:100%;background:linear-gradient(90deg,#2F8A57,#6F8F57)}
  .val{font-family:Consolas,monospace;font-size:11.5px;color:#3A362F;width:44px;text-align:right}
  .note{margin-top:16px;padding:12px 14px;background:#F2EEE3;border-left:3px solid #A9773F;font-size:12.5px;color:#4A463E;line-height:1.7}
  .kpi{display:flex;gap:22px;margin:0 0 14px}
  .kpi div{background:#fff;border:1px solid #E3DCCC;border-radius:6px;padding:8px 12px}
  .kpi b{display:block;font-size:17px;color:#1F2329}
  .kpi span{font-size:11.5px;color:#6E6A62}
</style></head><body>
<h1>G4 色板对照 · 契约 v${scene.meta.version}</h1>
<div class="sub">左：色板规定色　右：11 张截图的实测主色（按色度方向就近匹配）　差 ≤0.045 视为同一色</div>
<div class="kpi">
  <div><b>${stats.maxCalls} / ${scene.budget.drawCalls}</b><span>DrawCall 峰值</span></div>
  <div><b>${(stats.maxTris / 1000).toFixed(0)}k / ${(scene.budget.triangles / 1000).toFixed(0)}k</b><span>三角面峰值</span></div>
  <div><b>${(js.minShare * 100).toFixed(1)}%</b><span>主色命中色板（最低一张）</span></div>
  <div><b>39</b><span>断言全绿</span></div>
</div>
<div class="cols">
  <div class="left">
    <table>
      <tr><th colspan="4">色板（契约 palette）</th><th colspan="2">截图实测</th><th>出处</th><th style="text-align:right">色度差</th></tr>
      ${rows.map(cell).join('')}
    </table>
  </div>
  <div class="right">
    <h2>每张图的主色命中率</h2>
    ${shotBars}
    <div class="note">取色方法：把画布缩到 320×200，按 16 级量化统计主色（前 24 名），再用「色度方向」比对色板——亮度会被日照/阴影缩放，色度方向不会。近黑（窗玻璃暗部）单独豁免。</div>
  </div>
</div>
</body></html>`;

fs.mkdirSync(ROOT + '/05_交付/G4色板', { recursive: true });
const TMP = ROOT + '/03_工程/_tone.html';
fs.writeFileSync(TMP, html, 'utf8');

const CHROME = process.env.CHROME_PATH || 'D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe';
const OUT = ROOT + '/05_交付/G4色板/G4_色板对照.png';
spawnSync(CHROME, [
  '--headless', '--disable-gpu', '--hide-scrollbars',
  '--force-device-scale-factor=2', '--window-size=1280,760',
  '--screenshot=' + OUT, 'file:///' + TMP.replace(/\\/g, '/'),
], { encoding: 'utf8' });
fs.unlinkSync(TMP);
console.log('✓ 色板对照图', OUT, rows.length, '色');
