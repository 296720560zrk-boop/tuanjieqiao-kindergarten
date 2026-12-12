# 交接件 · 团结桥幼儿园 3D 沙盘

> 写于 2026-12-04 19:30。给**下一个会话**看：读完这一份就能接着干，不用翻旧对话。
> 本文件不入库（untracked），正式文档请写进 `WORKFLOW.md`。

---

## 0. 一句话现状

返工单 5 项里 **1/2/3 已改完并验证**，**4 的代码已改但只出了 4/6 张验收图**（还发现一个配色副作用待定夺），
**5 的交付证据缺 2 张**，**6 条件项未做**。工作区**未提交**，`validate` 的 **E37 必定是红**（改了源码没重出基线）。

---

## 1. 项目根与打开方式

| 项 | 值 |
|---|---|
| 项目根 | `D:\WorkBuddyGames\团结桥幼儿园沙盘` |
| 工作区 | **不是** `F:\同花顺\...`，本会话工作区是错的，别在那边建文件 |
| 真源 | `01_契约\scene.json`（唯一真源，改完必须跑 `node 03_工程/tools/build-scene.mjs` 内联成 `src/scene.data.js`） |
| 门禁 | `node 02_工具/validate.mjs`（67 条，G2 全绿才是交付态） |

新会话务必把工作空间选到 `D:\WorkBuddyGames\团结桥幼儿园沙盘`，否则文件会散到时间戳临时目录。

---

## 2. 当前代码状态（未提交，`git status` 的实际内容）

```
 M 01_契约/scene.json                 ← 第 4 项：重写 ui.theme.combos
 M 03_工程/src/main.js                ← 第 3 项：rush 去叠加 + 150ms 防抖
 M 03_工程/src/pagetheme.js           ← 第 4 项：显式 dusk 三段坡 + 通用 night
 M 03_工程/src/scene.data.js          ← build-scene 重建（配合 scene.json）
 M 03_工程/src/ui.js                  ← 第 1/2 项：不自动播放 + rush 期间时钟停表
 M 04_基线/flow/report.json           ← ⚠️ 本会话开始前就是 M，不是我改的，别顺手提交
```

HEAD = `3ea6173 修复基线不可复现：出图模式不再被粒子拖进 RAF 循环 + 粒子淡入改用仿真时钟`

### 逐项改动位置（改了什么、为什么）

**第 1 项 · 22:00 被折返成 05:35**
- **真因不是 slider 上限。** 实测 `slider.min=330 / max=1320`、`daynight` 在 1320 分 `night=1.0`，两边本来就对得上。
- 真因 = `ui.js` 末尾 `S.playing = true; startPlay();`（v8.10 的"进去就走时"）+ `startPlay` 里 `if (playMin > hi) playMin = lo`。`?t=1320` 一进页面就自动播，第一帧 `playMin` 越过 1320 → 回绕到 330，2.5 秒后正好跑到 05:35。
- 证据（修复前，`_tmp/shots/t1320-before.png`）：ready 时 `__DAY={key:night,night:1}`、`data-night="1"`；2.5 s 后变成 `05:32 / dawn / night:0.51 / data-night:""`。

**第 2 项 · 页面打开不许自动播放**
- `ui.js` 末尾：默认 `S.playing = false`、按钮显示 `▶`，**只有用户点播放或按空格才起 rAF**；想恢复旧行为用 `?play=1`。
- `startPlay()` 的 step 里加了一句：`if (ctx.rushing?.()) { 继续挂 rAF 但**不推进** playMin }` —— 快进那 5.2 秒时钟停表，否则人追的是还在移动的目标。
- `main.js` 的 `createUI` ctx 里新增 `rushing: () => rushing()` 供上面这句用。
- `visibilitychange` 的 `startPlay()` 本来就靠 `S.playing` 守卫，不用改。

**第 3 项 · rush 重叠**
- `main.js:595` 一带重写：
  - `startRush()` 显式 `rushSeq++` 后重置 `rushMs0/rushK`（旧的直接作废，不排队不叠加）；写 `window.__RUSH` 便于探针读。
  - 新增 `scheduleRush(k)`：`clearTimeout` + 150 ms 后才起**一次** rush。
- `setTime()` 的 jump 分支里 `startRush(...)` → `scheduleRush(...)`。连续拖动时每 70 ms 一次的 seek 只改时刻与目标，**拖动过程中不起 rush**，松手 150 ms 才跑一次。

**第 4 项 · 季节配色按参考图拉开**
- `scene.json` 的 `ui.theme.combos` 重写：删掉 4 条 `<season>.night`，改为**一条顶层 `night`**（四季通用）；新增 `autumn.dusk`；按参考图替换 top/bottom。
  - 春·晨 `#F6D3E2→#FDF6F1`、夏 `#9FD4EA→#ECF7FA`、秋·午后 `#F2C99A→#FAECD9`（点睛 `#D9713A`）、秋·暮 `#C89AB8→#F2A971`、冬 `#E2E9F1→#D5DCE6`、夜 `#0E1526→#2E3D5C`（点睛 `#F6C87A`）。
  - 参考图没给的档（春·午、夏·晨、秋·晨、冬·晨）是我按同一手感补的，见契约原文。
- `pagetheme.js` `comboOf()` 重写：`night = C.night || C['<season>.night'] || ...`；暮改成**三段坡**「午 → 暮 → 夜」（`k≤0.5` 走前半，`k>0.5` 走后半），契约没给 `<season>.dusk` 时退回原来的两段插值。
- `scene.data.js` 已用 `build-scene.mjs` 重建（sha1 `bf9b04eefa5a`）。

---

## 3. 返工单 5 项 · 状态表

| # | 项 | 状态 | 证据 |
|---|---|---|---|
| 1 | 22:00 折返 05:35 | ✅ 改完并验证 | `_tmp/shots/t1320-before.png` / `t1320-after.png` |
| 2 | 打开不自动播放 | ✅ 改完并验证 | 同一对图：修复后 `play=▶`，停 2.5 s 仍 22:00 |
| 3 | rush 重叠 | ✅ 改完（逻辑层） | 未出图；`window.__RUSH` 可读 seq |
| 4 | 季节配色拉开 | 🟡 代码改完，**出图验收缺 2 张** | `_tmp/shots/theme-*-after.png`（4/6） |
| 5 | 每项附前后截图 + `__DAY`/`__THEME` 读数 | 🟡 缺 winter-noon / night 两张 | `_tmp/shots/theme-matrix-after.json` **没生成**（中断） |
| 6 | 仍觉"淡"→ `#pagegrade` 提到 0.9 或暮/夜改 multiply | ⬜ 未做，但**已经证明该做**（见第 4 节） | — |

### 修复后的实测读数（照抄，可直接进交付文档）

`?ui=1&t=1320&season=autumn&weather=clear&cam=iso`，ready + 2.5 s 两次读数完全一致：

```json
{
  "__TM": 1320,
  "__DAY": { "key": "night", "label": "夜晚", "night": 1, "hour": 22 },
  "__THEME": { "combo": "autumn.night", "top": "#0e1526", "bottom": "#2e3d5c", "accent": "#f6c87a", "dark": true },
  "dataNight": "1", "dataDeco": "night",
  "slider": { "min": "330", "max": "1320", "value": "1320", "step": "5" },
  "timeLabel": "22:00", "playBtn": "▶"
}
```

（`window.__THEME` 由 `pagetheme.js:223` 的 `commit()` 写，已存在，不用额外加。）

---

## 4. ⚠️ 第 4 项发现的副作用（新会话必须先定夺）

已出的 4 张里，**秋・午后达标**：整页暖米渐变、面板浅、高亮按钮橙红，不再发灰。
但**秋・暮（17:40）不对**：参考图要"紫粉顶 `#C89AB8` → 橙底 `#F2A971`"的层次，实际整页几乎纯橙，顶部紫粉看不出来。

根因（已定位，不是契约写错）：
1. `#pagegrade` 是 `linear-gradient(180deg, top, bottom)` + `mix-blend-mode: soft-light` + `opacity .72`，**soft-light 在浅底上对 top 色几乎不起作用**，渐变上半段被"洗掉"；
2. `html` 背景（页面平色）= `--page-bottom`，而 `stepSkyFix()` 用 `pageTheme.setBase()` 把它覆盖成**画布底边像素**，整页平色因此偏橙。

可选修法（按返工单第 6 条，二选一即可）：
- **A（小改）**：暮/夜两档把 `#pagegrade` 的 `opacity` 提到 `0.9`；
- **B（准）**：暮/夜两档把 `mix-blend-mode` 从 `soft-light` 改 `multiply` —— 深色顶会真正压下来，紫粉层次能显。
- 我倾向 **B**，因为 soft-light 天然压不住浅底；但 B 会同时加深画布区域，需重出 4 张对照再定。

---

## 5. 下一步（按优先级，一条一条做，别一次全上）

1. **补完第 4/5 项证据**：`node _tmp/theme_matrix.mjs --tag after --port 5313`（跑到第 5 张时被打断，重跑会覆盖前 4 张，可加 `--tag after2` 另存）。
2. **定夺第 6 项**（A 还是 B），若选 B 改 `index.html` 里 `#pagegrade` 的 `mix-blend-mode`，只对 `html[data-night]` 或暮档生效。
3. **重出 4 组基线**，把 E37 从红转绿：
   `node 03_工程/tools/g8shots.mjs --set seasons|weather|festivals|cine`
4. **跑门禁**：`node 02_工具/validate.mjs`，期望 67/67。
5. 全绿后按三块格式回报，再提交（提交信息里写清 5 项各改了什么）。
6. 挂起未做（用户说过"先别做"）：**第 5 步竖屏机位**；`g8shots.mjs` 的 **stderr 吞错 / 孤儿进程 / 端口预检** 三处修法。

---

## 6. 命令清单（都从项目根跑）

```bash
# 重建内联契约（改 scene.json 之后必跑，否则 E38 红）
node 03_工程/tools/build-scene.mjs

# 门禁 67 条
node 02_工具/validate.mjs

# 出基线（4 组，各自会写 stats.json 的源码指纹）
node 03_工程/tools/g8shots.mjs --set seasons
node 03_工程/tools/g8shots.mjs --set weather
node 03_工程/tools/g8shots.mjs --set festivals
node 03_工程/tools/g8shots.mjs --set cine

# 本会话写的取证脚本（在 _tmp/，git 忽略，可保留可删）
node _tmp/rework_probe.mjs --t 1320 --tag after --port 5312     # 单点时刻取证 + 截图
node _tmp/theme_matrix.mjs --tag after --port 5313              # 6 档主题矩阵 + 读数
```

浏览器内核固定在 `D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe`（SwiftShader 软渲染）。
服务是 `03_工程/tools/serve.mjs`，`PORT` 用环境变量传；g8shots 内部会自己 spawn。

---

## 7. 踩坑清单（血泪，别重踩）

| 坑 | 结论 |
|---|---|
| **E37 一定红** | 它比对 `src/*.js + scene.json` 的 sha1 与 `stats.json` 里记的指纹。**改任何 src 里的 js 都会红**，不是坏了，是提醒你重出图。 |
| **出图基线不可复现** | 已由 `3ea6173` 修掉（`LIVE` 不再把"有粒子"当成 live；粒子淡入改用仿真时钟）。**别再往渲染里塞 `performance.now()`**。 |
| **URL 里参数重复** | `URLSearchParams.get()` 取**第一个**。g8shots 的 `ui=0&...&j.q`（j.q 里也写 `ui=1`）实际生效的是 `ui=0`，所以基线图里没有 UI 面板——别以为 cine 组带面板。 |
| **Playwright 全上下文 `webdriver=true`** | 手机模拟会永远走 webdriver 短路，画质探测的短路条件必须加 `&& !mobileUA`。 |
| **`visualViewport` ≠ `innerHeight`** | iOS 上不等，视口要用 `viewportSize()`（`main.js` 里已有），别直接用 `innerHeight`。 |
| **渐变不能 transition** | `linear-gradient` 不可插值，所以是两层轮换交叉淡入 + CSS `opacity/background` 过渡。 |
| **画布取色** | 用 `drawImage` 读 WebGL canvas 必须 `preserveDrawingBuffer: true`（已开）。 |
| **页面不可见** | 必须暂停：rAF、音频、定时器、摄像头全停（用户硬性要求，见长期记忆）。 |
| **`setInterval`/`setTimeout` 防抖** | 拖动节流 70 ms 已存在（`ui.js` `seek`），rush 防抖 150 ms 是本轮新加。 |
| **改色后服务发旧内容** | `serve.mjs` 缓存键已加 mtime，别再退回 `file+len`。 |

---

## 8. 工作纪律（用户反复强调过）

1. **一轮只做一条**，做完停下等"继续"；每条按三块回报：**【改了什么】【证据】【没动什么】**。
2. **validate 有红条时不要顺手修**，先报告。
3. 证据要**实测数字 + 截图**，不要只写"我认为对了"。
4. 别擅自扩大范围：说"只修 iOS 视口"就只碰那一处。
5. 契约是唯一真源，数值不写在代码里。
6. 交付前 `git status` 自查，别把 `04_基线/flow/report.json` 这种别人留的改动一起提交。

---

## 9. 给新会话的开场白（直接粘）

> 项目根 `D:\WorkBuddyGames\团结桥幼儿园沙盘`（工作空间请选这里）。
> 先读 `HANDOVER.md`，再读 `WORKFLOW.md` 的 v8.29 段与门禁说明。
> 当前在返工单第 4 项：配色已按参考图改完契约与 pagetheme，但秋・暮的"紫粉顶"被 `#pagegrade` 的 soft-light 洗掉了，需要先定 A（opacity 0.9）还是 B（暮/夜改 multiply），再补完 6 档验收图、重出 4 组基线把 E37 转绿。
> 纪律：一轮只做一条，做完停下等我确认；每条按【改了什么】【证据】【没动什么】三块回报。
