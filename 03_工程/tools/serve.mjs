/**
 * serve.mjs —— 极简静态服务器（只为本地预览与截图，不对外）
 * 根目录 = 03_工程，这样 /src、/node_modules 都能取到。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/* SERVE_ROOT=/path/to/06_发布 可以指到别的目录 —— 用来「按发布包的样子」测首屏
   （发布包里 vendor 是压缩过的，跟开发目录不一样）。 */
const ROOT = process.env.SERVE_ROOT
  ? path.resolve(process.env.SERVE_ROOT)
  : path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 5188);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

/* gzip（v8.7）：线上任何一个正经静态托管都会压缩 —— 不压缩的话 2.9 MB 包在
   150 KB/s 的网络上要 20 s。本地服务器原来直出原文，导致「用 Slow 3G 测首屏」
   测的是一个线上不存在的场景。这里补上按 Accept-Encoding 压缩，让测量有意义。
   只压文本类，且缓存压缩结果（同一文件重复请求不重复压）。 */
const GZIP_EXT = new Set(['.html', '.js', '.mjs', '.json', '.css', '.svg']);
const gzCache = new Map();
const mtimeOf = (f) => { try { return fs.statSync(f).mtimeMs | 0; } catch { return 0; } };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = path.join(ROOT, url === '/' ? '/index.html' : url);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404).end('not found: ' + url); return; }
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const ext = path.extname(file);
    const accepts = String(req.headers['accept-encoding'] || '');
    if (!GZIP_EXT.has(ext) || !/\bgzip\b/.test(accepts)) {
      // no-store：不带这个头，浏览器会用「启发式缓存」把 JS 压住，
      // 改完代码刷新看到的还是旧版本 —— 这一条坑了不止一次。
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
      res.end(buf);
      return;
    }
    /* 缓存键里带 mtime（v8.28 踩过的坑）：原来只用「路径 + 字节数」，
       改完文件如果长度恰好没变，服务器会把**上一版的 gzip** 发出去 ——
       浏览器刷新看到的是旧代码，而磁盘上明明已经是新的。改一个色值最容易中招。 */
    const key = file + ':' + buf.length + ':' + mtimeOf(file);
    let gz = gzCache.get(key);
    if (!gz) {
      gz = zlib.gzipSync(buf, { level: 6 });
      gzCache.set(key, gz);
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Encoding': 'gzip',
      'Content-Length': gz.length,
      Vary: 'Accept-Encoding',
      'Cache-Control': 'no-store',
    });
    res.end(gz);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`serving ${ROOT} → http://127.0.0.1:${PORT}`);
});
