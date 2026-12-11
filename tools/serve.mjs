// =============================================================
// serve.mjs —— 本地静态服务器（零依赖，只用 Node 自带模块）
// 用法：node tools/serve.mjs [端口]   默认 8787
// 源码是原生 ES 模块 + Service Worker，直接双击 index.html 打不开，必须走 http。
// =============================================================
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)); // 仓库根目录
const PORT = Number(process.argv[2]) || 8787;

/** 扩展名 → Content-Type */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

createServer(async (req, res) => {
  try {
    // 只允许访问仓库目录内的文件：把路径规整后必须还在 ROOT 里
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    const file = normalize(join(ROOT, url));
    let path = file;
    if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep)) throw new Error('越界路径');
    if (url.endsWith('/')) path = join(path, 'index.html');
    const body = await readFile(path);
    res.writeHead(200, {
      'Content-Type': MIME[extname(path)] || 'application/octet-stream',
      // 本地调试不缓存，改完代码刷新就能看到
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
}).listen(PORT, () => {
  console.log(`暹罗猫滑雪已启动：http://localhost:${PORT}/`);
});
