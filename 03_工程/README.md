# 03_工程 · G3 灰盒体量

只做体量：Box、圆柱、坡屋面，单一灰色系，无贴图、无道具、无人物。
**所有尺寸从 `01_契约/scene.json` 读，代码里没有一个以米为单位的字面量。**

## 跑起来

```bash
cd 03_工程
node tools/build-scene.mjs     # 契约 → src/scene.data.js（自动生成，勿改）
node tools/serve.mjs           # http://127.0.0.1:5188
```

浏览器打开 `http://127.0.0.1:5188/?cam=cam.01.gate`，加 `&orbit=1` 可鼠标转。

## 出图

```bash
node tools/shots.mjs                       # 8 机位 + 轴测 → 04_基线/shots/g3/
node tools/shots.mjs --only cam.02.court   # 单张
node tools/shots.mjs --w 2000 --h 1250 --dpr 2
```

依赖 `playwright-core` + 本机 chromium（路径可用环境变量 `CHROME_PATH` 覆盖，默认
`D:/WorkBuddyData/playwright/chromium-1248/chrome-win64/chrome.exe`）。
无头环境用 SwiftShader 软渲染，WebGL 2.0 可用。

## 文件

| 文件 | 作用 |
|---|---|
| `tools/build-scene.mjs` | 契约 → `src/scene.data.js`；只搬运不改值 |
| `tools/serve.mjs` | 极简静态服务器（127.0.0.1，不对外） |
| `tools/shots.mjs` | 按 `scene.cameras` 批量截图，等 `window.__READY` |
| `src/boxes.js` | 体量构建：主楼 L 形（**开敞外廊＋白色栏杆**、坡瓦屋顶、东端圆弧塔）、分楼（坡瓦）、门卫室、连廊、小木屋、围墙、三色跑道、**园内道路（塔东侧主通道＋后场支路）**、房间墙开窗 |
| `src/main.js` | 渲染器、光照、机位、URL 参数 |
| `src/scene.data.js` | **生成物**，每次改契约重跑 build |

## 已知欠账（G3 门禁内要解决）

1. **8 机位**已按 v5.0 新几何重校：FOV 45→60（对齐手机广角），cam.01 站门洞正中 z=4、cam.05 改一层外廊、cam.08 改「东端圆弧塔与塔东通道」（v5.1 抬高机位，一眼同时看到塔与它东侧的通道）。
2. **实景对照已出**：`05_交付/G3对照/` 四组并排图（大门 / 东端塔 / 外廊主楼 / 航拍）。
3. **圆弧楼梯塔在 v5.0 改到长翼东端**（照片为准）：塔心 (13.8,−29.9)、r 2.2、朝南凸出 1.3 m、通高三层弧形玻璃带＋圆弧女儿墙。v4.7 的「嵌在交角」决议作废，短翼不再切角。
4. **G4 才做**：外廊竖向密栏杆的竖杆、二三层各 2 个圆柱外凸构架、横向长窗、一层木饰面门头、短翼南端彩钢大挑檐、内院塑胶地面与场地器械。
