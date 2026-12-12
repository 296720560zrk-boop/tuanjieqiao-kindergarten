#!/usr/bin/env node
/**
 * makerelease.mjs —— 生成可上线的静态目录 06_发布/
 *
 * 只放「浏览器真要的东西」：index.html + src/ + vendor/。
 * 不放 node_modules（发布端不会装）、不放 tools/（Playwright 出图脚本）、
 * 不放 package.json（有它会被当成 Node 项目去 npm install，然后起不来）。
 *
 * 产物可以直接整目录拖到任何静态托管：对象存储、GitHub Pages、学校服务器、
 * 或者随手 `python -m http.server`。目录本身就是完整的，没有构建步骤。
 *
 * 用法：node 03_工程/tools/makerelease.mjs [--zip]
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENG = resolve(HERE, '..');
const ROOT = resolve(ENG, '..');
const OUT = join(ROOT, '06_发布');

/* 1. 依赖闭包必须是最新的，否则发出去三方的版本和本地不一样 */
execFileSync(process.execPath, [join(HERE, 'vendorthree.mjs')], { stdio: 'inherit' });

/* 2. 重建目录（宁可全量拷，也不要留上次的残骸） */
/* 逐文件清理，不删整个目录：沙箱把 rmSync(recursive) 转成「移入回收站」，
   在这个目录上会失败（Error during a trash operation），整条打包就断了。
   改成从里往外 unlink + rmdir，删不掉的（被占用）就跳过 —— 后面照样覆盖写。 */
function clearDir(d) {
  if (!existsSync(d)) return;
  for (const f of readdirSync(d)) {
    const p2 = join(d, f);
    try {
      if (statSync(p2).isDirectory()) { clearDir(p2); rmdirSync(p2); }
      else unlinkSync(p2);
    } catch { /* 被占用的留着，覆盖写即可 */ }
  }
}
clearDir(OUT);
mkdirSync(OUT, { recursive: true });

const COPY = [
  ['index.html', 'index.html'],
  ['src', 'src'],
  ['vendor/three', 'vendor/three'],
  ['og.jpg', 'og.jpg'],          // 发微信群用的分享缩略图（1200×630）
];

let total = 0;
let files = 0;

/* 不用 fs.cpSync：在 Windows + Node 22 上递归复制会直接让进程静默退出（exit 127），
   定位了很久才确定是这个调用。逐文件复制慢一点，但确定。 */
function copyTree(src, dest) {
  const st = statSync(src);
  if (st.isDirectory()) {
    mkdirSync(dest, { recursive: true });
    for (const f of readdirSync(src)) copyTree(join(src, f), join(dest, f));
  } else {
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }
}

for (const [from, to] of COPY) {
  const src = join(ENG, from);
  if (!existsSync(src)) { console.error('✗ 缺 ' + from); process.exit(1); }
  copyTree(src, join(OUT, to));
}

/* 2.5 压缩 vendor（v8.9）
   three 的 build 是未压缩构建：three.core.js 1.47 MB + three.module.js 0.66 MB，
   占这个包 2.9 MB 里的 2.1 MB。**只压 vendor、不压 src** —— 
   src 要留给人读（也是 deploycheck 逐字节比对的对象），而解析开销几乎全在 three 上。
   实测：three.core 1.47 MB → 396 KB，首屏那条 317 ms 的长任务（脚本解析求值）随之下降。
   用 esbuild 的 transform（不 bundle）：文件名与 import 关系原样保留，
   addons 里的相对路径一条都不用改。包里没有 esbuild 就跳过 —— 压缩是优化，不是前提。 */
async function minifyVendor(dir) {
  let esbuild;
  try { esbuild = await import('esbuild'); } catch { console.log('  · 没有 esbuild，跳过压缩'); return; }
  let n = 0, before = 0, after = 0;
  const walk = async (d) => {
    for (const f of readdirSync(d)) {
      const p2 = join(d, f);
      if (statSync(p2).isDirectory()) { await walk(p2); continue; }
      if (!f.endsWith('.js')) continue;
      const src = readFileSync(p2, 'utf8');
      // 只压够大的文件：几十行的小模块压了省不下几 KB，反而让报错栈更难读
      if (src.length < 12 * 1024) continue;
      try {
        const out = await esbuild.transform(src, { loader: 'js', minify: true, format: 'esm', legalComments: 'none' });
        before += src.length; after += out.code.length; n++;
        writeFileSync(p2, out.code);
      } catch (e) {
        console.log(`  ! ${relative(OUT, p2)} 压缩失败，保留原文：${e.message}`);
      }
    }
  };
  await walk(join(dir, 'vendor', 'three'));
  if (n) console.log(`✓ vendor 压缩：${n} 个文件  ${(before / 1024 / 1024).toFixed(2)} MB → ${(after / 1024 / 1024).toFixed(2)} MB`);
}

/* 3. GitHub Pages 需要的两个文件
   .nojekyll —— 不写的话 GitHub 会先用 Jekyll 处理一遍，下划线开头的文件/目录会被
   静默丢掉。这个包目前没有下划线路径，但换个人往里加一个就踩坑，成本为零，先放上。
   README.md —— 仓库首页会直接显示，别人点进来不至于只看见一堆文件名。 */
writeFileSync(join(OUT, '.nojekyll'), '');
writeFileSync(join(OUT, 'README.md'), [
  '# 团结桥幼儿园分园 · 3D 沙盘',
  '',
  '浏览器直接打开就能看，不需要安装任何东西。',
  '',
  '- 电脑、平板、手机都能开（平板 / 手机需要 iOS 16.4 或更新的 Safari）',
  '- 右下角「参数」可以切四季、天气、节庆和时间',
  '- 链接后面能带参数，例如 ?season=autumn&weather=fog 直接进到秋雾',
  '',
  '本目录是纯静态站点，index.html 是入口。',
  '',
].join('\n'));

/* .cmd 必须是 CRLF：Windows 的命令解释器对纯 LF 会解析出错，表现就是
   「双击后黑窗口一闪就没」——这坑踩过一次，直接在这里兜住，不再靠人记得。 */
for (const f of readdirSync(OUT)) {
  if (!f.endsWith('.cmd')) continue;
  const fp = join(OUT, f);
  const b = readFileSync(fp);
  if (b.includes('\r\n') && b.length - b.toString().split('\r\n').length + 1 === b.toString().split('\n').length) continue;
  writeFileSync(fp, b.toString().replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
}

await minifyVendor(OUT);

/** 目录大小 / 文件数 */
function measure(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    const s = statSync(p);
    if (s.isDirectory()) measure(p);
    else { total += s.size; files++; }
  }
}

/* 3. 双击就能看的启动器（本机演示 / 手机同 WiFi 扫码前先看一眼） */
writeFileSync(join(OUT, '看演示.cmd'), `@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
set PORT=8000

rem 找一个能用的 Python：系统自带的、或 WorkBuddy 装的那两个
set PY=
rem 先认死 WorkBuddy 自带的解释器：cmd 里 where python 经常先找到
rem Windows 应用商店的存根（跑起来就退出），表现就是黑窗口一闪没
if exist "C:\\Users\\KK\\.workbuddy\\binaries\\python\\versions\\3.13.12\\python.exe" set PY=C:\\Users\\KK\\.workbuddy\\binaries\\python\\versions\\3.13.12\\python.exe
if not defined PY where python >nul 2>nul && set PY=python
if not defined PY if exist "D:\\WorkBuddyData\\python-env\\Scripts\\python.exe" set PY=D:\\WorkBuddyData\\python-env\\Scripts\\python.exe
if not defined PY if exist "F:\\workbuddy\\resources\\vendor\\python\\python.exe" set PY=F:\\workbuddy\\resources\\vendor\\python\\python.exe

if not defined PY (
  echo 没有找到 Python。请改用「怎么上线.txt」里的其他方式。
  pause
  exit /b 1
)

echo.
echo   本机打开：  http://127.0.0.1:%PORT%
echo   手机打开：把下面的地址换成电脑的局域网 IP（同一个 WiFi 才行）
echo.
ipconfig | findstr /i "IPv4"
echo.
echo   关掉这个窗口 = 停止。这只是临时演示，不是真正的上线。
echo.
rem v8.9.1：原来先开浏览器、后起服务，浏览器抢在前面就「拒绝连接」。
rem 现在把开浏览器推迟 2 秒，等 python 真的把端口 bind 上。
start "" "%ComSpec%" /c "timeout /t 2 >nul & start http://127.0.0.1:%PORT%"
"%PY%" -m http.server %PORT% --bind 0.0.0.0
if errorlevel 1 (
  echo.
  echo   [出错了] 服务没起来。最常见的原因：上一次的窗口还开着，占着 %PORT% 端口。
  echo            把那个黑窗口关掉，再双击一次本文件。
  pause
)
`);

/* 3.5 推到 GitHub 的双击脚本 —— 挡住「在哪个目录开终端」这一步，
   那是所有人第一次用 git 时唯一的卡点。已在 怎么上线.txt 里写了同样的事，
   但双击比复制六行命令靠谱。 */
writeFileSync(join(OUT, '推到GitHub.cmd'), `@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 推到 GitHub Pages

where git >nul 2>nul
if errorlevel 1 goto nogit

echo.
echo   把沙盘推到 GitHub Pages
echo   ----------------------------------------

if exist ".git" goto havedir
echo   1/4  初始化仓库……
git init -q
git branch -M main
goto stage
:havedir
echo   1/4  已经是仓库，跳过初始化

:stage
echo   2/4  暂存文件……
git add -A
git commit -q -m "团结桥幼儿园 3D 沙盘" >nul 2>nul

git remote get-url origin >nul 2>nul
if not errorlevel 1 goto push

echo.
echo   3/4  还没有远程仓库。先去 GitHub 建一个空仓库：
echo           github.com - 右上角 + - New repository
echo           名字用英文，比如 kindergarten-3d
echo           选 Public，下面三个勾都不要勾
echo        建好后把地址复制下来，形如：
echo           https://github.com/你的用户名/kindergarten-3d.git
echo.
set /p REPO=  粘贴地址后回车：
if "%REPO%"=="" goto norepo
git remote add origin "%REPO%"

:push
echo   4/4  推送……
git push -u origin main
if errorlevel 1 goto pushfail

echo.
echo   推上去了。
echo.
echo   最后一步（只做一次）：
echo     打开仓库页 - Settings - 左侧 Pages
echo     - Source 选 Deploy from a branch
echo     - Branch 选 main，右边保持 / (root) - Save
echo.
echo   等 1-2 分钟，访问  https://你的用户名.github.io/仓库名/
echo.
pause
exit /b 0

:nogit
echo.
echo   没找到 git。先装一个：https://git-scm.com/download/win
echo   装完关掉这个窗口，再双击一次。
echo.
pause
exit /b 1

:norepo
echo.
echo   没填地址，退出了。
echo.
pause
exit /b 1

:pushfail
echo.
echo   推送没成功。常见三种原因：
echo     1. 第一次推要登录 GitHub，看弹窗登录就行
echo     2. 仓库地址打错（必须以 .git 结尾）
echo     3. 提示 password 时不能用登录密码，
echo        要用 Personal Access Token（Settings - Developer settings）
echo.
pause
exit /b 1
`);

/* 4. 附一份「怎么传上去」的说明，跟着目录一起走 */
writeFileSync(join(OUT, '怎么上线.txt'), `团结桥幼儿园分园 · 3D 沙盘　发布包
================================================

这个目录本身就是完整的网站，没有构建步骤。
index.html 是入口，src/ 是场景代码，vendor/ 是 three 运行库。

【重要】不能用双击 index.html（file:// 打开）的方式看。
        浏览器会拦住模块加载（CORS），画面是空的。
        必须有 http 服务 —— 下面每种方式都满足。

【同样重要】服务器要开 gzip 压缩。
        这个包是 2.9 MB，其中 three.js 占 2.1 MB。不压缩的话，
        在 150 KB/s 的网络上（学校老网络、手机 4G 信号差）首屏要等 20 秒；
        开了 gzip 只有 0.6 MB，同样网络 5 秒就出来了 —— 画面一模一样。
        · GitHub Pages / 大部分对象存储：默认就压，不用管
        · nginx：gzip on; gzip_types text/javascript application/javascript text/css;
        · IIS：控制面板 → 程序和功能 → 打开或关闭 Windows 功能 → Internet 信息服务
               → 万维网服务 → 性能功能 → 勾上「静态内容压缩」
        不确定压没压？浏览器 F12 → Network → 看 index.html 那行的
        Response Headers 里有没有 Content-Encoding: gzip。


一、本机先看一眼（2 分钟）
------------------------------------------------
在这个目录里开一个终端，执行：

    python -m http.server 8000

然后浏览器打开  http://127.0.0.1:8000

手机想看得见：让手机和电脑连同一个 WiFi，
把地址里的 127.0.0.1 换成电脑的局域网 IP（ipconfig 里那个 192.168.x.x）。
这是临时演示，电脑一关就没了。


二、GitHub Pages（免费、链接固定、平板手机都能打开）
------------------------------------------------
前提：电脑上装了 git（终端里敲 git --version 能出版本号）。
没装的话去 https://git-scm.com/download/win 下，一路下一步。

第 1 步　建仓库
  打开 github.com → 右上角 + → New repository
  名字填  kindergarten-3d  （英文小写、不带空格）
  可见性选  Public  （Private 用不了免费 Pages）
  下面「Add a README / .gitignore / license」三个勾都不要勾
  点 Create repository

第 2 步　把这个目录推上去
  在本目录里开一个终端（在地址栏输入 cmd 回车也行），逐行执行：

    git init
    git add -A
    git commit -m "团结桥幼儿园 3D 沙盘"
    git branch -M main
    git remote add origin https://github.com/你的用户名/kindergarten-3d.git
    git push -u origin main

  第一次 push 会弹窗要求登录 GitHub，按提示登录。
  如果提示要 token（密码不会再被接受）：
    github.com → Settings → Developer settings → Personal access tokens
    → Tokens (classic) → Generate new token → 勾选 repo → 生成
    把生成的那串当密码粘进去。

第 3 步　开启 Pages
  仓库页顶部 Settings → 左侧 Pages
  → Source 选 "Deploy from a branch"
  → Branch 选 main，右边目录保持 / (root) → Save

第 4 步　等 1–2 分钟
  访问  https://你的用户名.github.io/kindergarten-3d/

  （仓库如果就叫 你的用户名.github.io，地址是 https://你的用户名.github.io/）


以后改了东西，三行就够了：

    git add -A
    git commit -m "改了什么"
    git push

半分钟后刷新就是新的（GitHub 有几十秒缓存）。

【两个坑，先看一眼】
- 国内访问 github.io 时快时慢。给园方正式看的时候，
  建议同时在学校的服务器或对象存储上放一份做备选。
- 传上去是一片白：八成是目录没传全（src/ 和 vendor/ 必须都在），
  或者文件名大小写对不上 —— Windows 不区分大小写，GitHub 的服务器区分。
  不确定就先在工程目录跑 node 03_工程/tools/deploycheck.mjs，它会查这一项。

【平板 / 手机打开】
- iPad 用 Safari 打开上面的链接即可，横竖屏都适配过。
- 需要 iOS / iPadOS 16.4 或更新（2023 年 3 月）。系统更旧会看到一段说明文字，
  而不是白屏 —— 升级系统后刷新就好。
- 竖屏默认是总览机位，右下角「参数」按钮里切四季、天气、节庆。


三、挂到学校的服务器 / 已有的网站空间
------------------------------------------------
把整个目录里的文件按原结构传上去（index.html 放在站点根目录）。
不需要 PHP、不需要数据库，纯静态。
如果放在子目录（比如 /school/3d/），直接访问那个子目录即可 ——
所有路径都是相对的，子目录也能跑。


四、腾讯云 COS / 阿里云 OSS / 七牛（对象存储）
------------------------------------------------
1. 建一个存储桶，读写权限设为「公有读」
2. 把目录里所有文件按原结构上传
3. 开启「静态网站」功能，默认首页设 index.html
4. 用给出的访问域名打开即可

注意：存储桶要选「公有读」，否则打开是 403。


五、链接里能带参数（发不同的链接给不同的人）
------------------------------------------------
?season=spring|summer|autumn|winter     四季
?weather=clear|cloudy|rain|snow|fog     天气
?fest=fest.opening|midautumn|...        节庆装饰
?t=09:15                                时刻（幼儿园作息里的任意时间）
?cam=cam.01.gate|iso|...                机位
?ui=1                                   打开交互面板（推荐，手机也能用）

例：秋季 + 雾天 + 中秋
    https://你的域名/?season=autumn&weather=fog&fest=fest.midautumn&ui=1

手机上打开是竖屏构图：默认从总览看整盘，右下角「参数」按钮展开面板。


六、改完代码怎么更新
------------------------------------------------
不要手改这里的文件。回到工程目录执行：

    node 03_工程/tools/makerelease.mjs

它会重新从 03_工程/ 抽一份出来，覆盖这个目录。
（直接改这里的东西，下次重新生成就没了。）
`);

/* 统计放在最后：.nojekyll / README / 两个 .cmd 都是复制之后才写的，
   早算会漏掉它们 —— 数字对不上比没有数字更糟。 */
measure(OUT);
const kb = (n) => (n / 1024 / 1024).toFixed(1) + ' MB';
console.log(`✓ 06_发布/  ${files} 个文件  ${kb(total)}`);

/* 4. 可选打 zip，方便直接发给别人 */
if (process.argv.includes('--zip')) {
  const zip = join(ROOT, '06_发布.zip');
  if (existsSync(zip)) rmSync(zip, { force: true });
  try {
    execFileSync('powershell', ['-NoProfile', '-Command',
      `Compress-Archive -Path '${join(OUT, '*')}' -DestinationPath '${zip}' -Force`], { stdio: 'pipe' });
    console.log('✓ 06_发布.zip  ' + kb(statSync(zip).size));
  } catch (e) {
    console.log('（zip 打包跳过：' + e.message.split('\n')[0] + '）');
  }
}
console.log(`  → ${relative(ROOT, OUT)}/怎么上线.txt`);
