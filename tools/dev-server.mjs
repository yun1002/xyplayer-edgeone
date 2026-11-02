/**
 * dev-server.mjs —— 本地模拟 EdgeOne Makers 的路由，用来联调函数
 *
 *   node edgeone/tools/dev-server.mjs [端口]
 *   open http://127.0.0.1:8787
 *
 * 规则与线上一致：先匹配函数（/api、/m3u8），再回落到 public/ 静态资源。
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const EDGE = resolve(HERE, '..');
const PUBLIC = join(EDGE, 'public');

const PORT = Number(process.argv[2] || 8787);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.xml': 'text/xml; charset=utf-8',
  '.dat': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const routes = {
  '/api': 'cloud-functions/api.js',
  '/m3u8': 'cloud-functions/m3u8.js',
};

const modules = new Map();

async function loadHandler(relPath) {
  if (!modules.has(relPath)) {
    const mod = await import(pathToFileURL(join(EDGE, relPath)).href);
    modules.set(relPath, mod.default);
  }
  return modules.get(relPath);
}

function toWebRequest(req) {
  const url = `http://${req.headers.host || '127.0.0.1'}${req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(',') : v);
  }
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = req;
  return new Request(url, init);
}

async function sendWebResponse(res, webRes) {
  res.statusCode = webRes.status;
  webRes.headers.forEach((v, k) => res.setHeader(k, v));
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

async function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';

  let file = join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) { res.statusCode = 403; return res.end('forbidden'); }

  try {
    const info = await stat(file);
    if (info.isDirectory()) file = join(file, 'index.html');
    const data = await readFile(file);
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  } catch {
    res.statusCode = 404;
    try {
      const notFound = await readFile(join(PUBLIC, '404.html'));
      res.setHeader('Content-Type', MIME['.html']);
      res.end(notFound);
    } catch {
      res.end('404 Not Found');
    }
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  const handlerPath = routes[pathname];
  if (handlerPath) {
    try {
      const handler = await loadHandler(handlerPath);
      const webRes = await handler({ request: toWebRequest(req), env: process.env, params: {} });
      await sendWebResponse(res, webRes);
    } catch (err) {
      console.error(`[${pathname}]`, err);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ success: 0, m: String(err && err.message) }));
    }
    return;
  }

  // 兼容旧地址
  const legacy = {
    '/so.php': '/index.html',
    '/index.php': '/index.html',
    '/jx.php': '/play.html',
    '/api.php': '/api',
    '/video/m3u8.php': '/m3u8',
  }[pathname];

  if (legacy) {
    if (legacy === '/api' || legacy === '/m3u8') {
      const handler = await loadHandler(routes[legacy]);
      const webRes = await handler({ request: toWebRequest(req), env: process.env, params: {} });
      await sendWebResponse(res, webRes);
      return;
    }
    res.statusCode = 302;
    res.setHeader('Location', legacy + url.search);
    return res.end();
  }

  await serveStatic(res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`本地预览：http://127.0.0.1:${PORT}`);
  console.log(`  首页      http://127.0.0.1:${PORT}/`);
  console.log(`  播放页    http://127.0.0.1:${PORT}/play.html?url=<视频地址>`);
  console.log(`  站点配置  http://127.0.0.1:${PORT}/api?tp=site`);
});
