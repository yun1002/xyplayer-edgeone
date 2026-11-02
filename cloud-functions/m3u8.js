/**
 * /m3u8 —— m3u8 本地化代理（移植自 video/m3u8.php，并修了加密流/字节范围的问题）
 *
 *   /m3u8?url=<播放列表地址>   返回改写过的 m3u8
 *   /m3u8?ts=<分片地址>        转发 ts 分片
 *   /m3u8?bin=<其他二进制>     转发 AES key / fMP4 init 段等
 *
 * 为什么需要它：资源站的 m3u8 常常带防盗链（校验 Referer/UA），
 * 直接丢给播放器会 403；走这里代理后统一补上请求头。
 *
 * 安全：这是个公开代理，所以做了内网地址拦截 + 响应类型白名单，
 * 避免被当成免费代理刷流量或探测内网。
 */

import { request, requestBinary } from '../lib/http.mjs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

/** 允许转发的响应类型（防止被当成通用代理） */
const BIN_TYPE_OK =
  /^(video\/|audio\/|application\/(octet-stream|vnd\.apple\.mpegurl|x-mpegurl|mp2t|mp4|dash\+xml)|binary\/octet-stream)/i;

/** 常见媒体后缀，用于上游没给 Content-Type 时兜底判断 */
const MEDIA_EXT = /\.(ts|m4s|mp4|m4a|aac|key|bin|mpd|m3u8)(\?|#|$)/i;

function safeDecode(s) {
  try {
    return decodeURIComponent(String(s));
  } catch {
    return String(s);
  }
}

function joinPath(basePath, target) {
  if (/^https?:\/\//i.test(target)) return target;
  if (target.startsWith('/')) return basePath + target;
  return basePath + '/' + target;
}

/** 内网 / 本机地址拦截，防 SSRF */
function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1') return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

/**
 * 目标地址合法性检查
 * 本地调试（请求方本身就是 localhost）时放行内网，方便测本地 m3u8
 */
function checkTarget(target, reqUrl) {
  if (!/^https?:\/\//i.test(target)) return 'only http(s) allowed';
  let host;
  try {
    host = new URL(target).hostname;
  } catch {
    return 'bad url';
  }
  const selfHost = reqUrl.hostname;
  const isLocalDev = selfHost === 'localhost' || selfHost === '127.0.0.1';
  if (!isLocalDev && isBlockedHost(host)) return 'private address blocked';
  return '';
}

/* ------------------------------- 二进制转发 ------------------------------- */

async function proxyBinary(target, reqUrl) {
  const bad = checkTarget(target, reqUrl);
  if (bad) return new Response(bad, { status: 403, headers: { ...CORS, 'Content-Type': 'text/plain' } });

  const res = await requestBinary(target);
  if (!res.buf || res.buf.byteLength === 0 || res.status >= 400) {
    return new Response('upstream error', { status: 502, headers: CORS });
  }

  // 类型白名单；上游没给类型时按后缀兜底
  const typeOk = BIN_TYPE_OK.test(res.type) || (!res.type && MEDIA_EXT.test(target));
  if (!typeOk) {
    return new Response('unsupported content-type: ' + (res.type || 'unknown'), {
      status: 415,
      headers: CORS,
    });
  }

  return new Response(res.buf, {
    status: 200,
    headers: {
      ...CORS,
      'Content-Type': res.type || 'application/octet-stream',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

/* ------------------------------- 播放列表改写 ------------------------------- */

async function proxyPlaylist(target, reqUrl) {
  const bad = checkTarget(target, reqUrl);
  if (bad) return new Response(bad, { status: 403, headers: { ...CORS, 'Content-Type': 'text/plain' } });

  const text = await request(target, { timeout: 20000 });
  if (!text) return new Response('upstream error', { status: 502, headers: CORS });

  // 只处理真正的 m3u8，避免被拿来代理任意网页
  if (!/^#EXTM3U/.test(text.trim().replace(/^\uFEFF/, ''))) {
    return new Response('not a m3u8 playlist', { status: 415, headers: CORS });
  }

  const m3u8Base = reqUrl.origin + '/m3u8?url=';
  const binBase = reqUrl.origin + '/m3u8?bin=';

  const nameMatch = /#\/([\w]+\.m3u8)/.exec(target);
  const filename = nameMatch ? nameMatch[1] : 'video.m3u8';
  const pathMatch = /^((http|https):\/\/.*)\//i.exec(target);
  const basePath = pathMatch ? pathMatch[1] : '';

  const lines = text.split(/\r\n|\r|\n/);
  const out = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 加密流的 key、fMP4 的 init 段、备用音轨：URI 属性也要走代理，
    // 否则播放器会直连源站，被防盗链拦掉就解不了密 / 起不了播
    if (/^#EXT-X-(KEY|MAP|MEDIA):/i.test(line)) {
      out.push(rewriteUriAttrs(line, basePath, m3u8Base, binBase));
      continue;
    }

    if (line && line[0] !== '#') {
      const absolute = joinPath(basePath, line);
      const prefix = prefixFor(lines, i, m3u8Base, binBase);
      out.push(prefix + encodeURIComponent(absolute));
    } else {
      out.push(line);
    }
  }

  return new Response(out.join('\n').trim(), {
    status: 200,
    headers: {
      ...CORS,
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Content-Disposition': `attachment; filename=${filename}`,
      'Cache-Control': 'no-store',
    },
  });
}

/** 改写标签里的 URI="..."，按类型选择用播放列表代理还是二进制代理 */
function rewriteUriAttrs(line, basePath, m3u8Base, binBase) {
  return line.replace(/URI="([^"]*)"/g, (whole, uri) => {
    if (!uri) return whole;
    const abs = joinPath(basePath, uri);
    const base = /\.m3u8(\?|#|$)/i.test(abs) ? m3u8Base : binBase;
    return 'URI="' + base + encodeURIComponent(abs) + '"';
  });
}

/**
 * 向上找这条 URI 属于什么：子播放列表 / 分片 / 未知
 *
 * 注意不能「遇到第一个非空行就返回」——像 #EXT-X-BYTERANGE、
 * #EXT-X-DISCONTINUITY、#EXT-X-PROGRAM-DATE-TIME 这些标签都会夹在
 * #EXTINF 和 URI 之间，那样判断会把分片漏掉（不代理 → 直连源站 → 403）。
 */
function prefixFor(lines, index, m3u8Base, binBase) {
  for (let i = index - 1; i >= 0; i--) {
    const prev = lines[i];
    if (!prev) continue;

    if (prev.startsWith('#EXT-X-STREAM-INF')) return m3u8Base;
    if (prev.startsWith('#EXTINF')) return binBase;
    // 碰到上一个 URI 行，说明已经跨到别的一段了，别再往上找
    if (prev[0] !== '#') return '';
  }
  return '';
}

/* --------------------------------- 入口 --------------------------------- */

async function handle(request) {
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  const ts = url.searchParams.get('ts');
  const bin = url.searchParams.get('bin');
  const target = url.searchParams.get('url');

  if (ts) return proxyBinary(safeDecode(ts), url);
  if (bin) return proxyBinary(safeDecode(bin), url);
  if (target) return proxyPlaylist(safeDecode(target), url);

  return new Response('input error!', {
    status: 400,
    headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

export default function onRequest(context) {
  return handle(context.request);
}

export const onRequestGet = onRequest;
export const onRequestOptions = onRequest;
