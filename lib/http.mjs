/**
 * http.mjs —— 网络请求（对齐原项目 include/class.main.php 的 GlobalBase::curl 行为）
 *
 * 关键点：
 * - 伪装随机 X-Forwarded-For / Client-IP（部分资源站按 IP 限流）
 * - Referer 默认取目标站 host
 * - 跟随重定向、忽略证书错误
 * - 自动按 charset 解码（gbk/gb2312 用 TextDecoder 兜底）
 */

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/63.0.3239.84 Safari/537.36';

const IP_RANGES = [
  ['36.56.0.0', '36.63.255.255'],
  ['61.232.0.0', '61.237.255.255'],
  ['106.80.0.0', '106.95.255.255'],
  ['121.76.0.0', '121.77.255.255'],
  ['123.232.0.0', '123.235.255.255'],
  ['139.196.0.0', '139.215.255.255'],
  ['171.8.0.0', '171.15.255.255'],
  ['182.80.0.0', '182.92.255.255'],
  ['210.25.0.0', '210.47.255.255'],
  ['222.16.0.0', '222.95.255.255'],
];

function ip2long(ip) {
  return ip.split('.').reduce((acc, n) => (acc << 8) + Number(n), 0) >>> 0;
}

function long2ip(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function randIp() {
  const [a, b] = IP_RANGES[Math.floor(Math.random() * IP_RANGES.length)];
  const lo = ip2long(a);
  const hi = ip2long(b);
  return long2ip(lo + Math.floor(Math.random() * (hi - lo)));
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function charsetOf(contentType) {
  const m = /charset=([\w-]+)/i.exec(contentType || '');
  return m ? m[1].toLowerCase() : '';
}

export function decodeBody(buf, contentType) {
  const cs = charsetOf(contentType);
  const gbk = cs === 'gbk' || cs === 'gb2312' || cs === 'gb18030' || cs === 'cp936';
  try {
    return new TextDecoder(gbk ? 'gbk' : 'utf-8').decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

/**
 * @param {string} url
 * @param {object} opts { ua, referer, timeout, headers, cookie, method, body, binary }
 * @returns {Promise<string|ArrayBuffer|null>}
 */
export async function request(url, opts = {}) {
  const {
    ua = DEFAULT_UA,
    referer = hostOf(url),
    timeout = 12000,
    headers = {},
    cookie = '',
    method = 'GET',
    body = null,
    binary = false,
  } = opts;

  const ip = randIp();
  const h = new Headers();
  h.set('User-Agent', ua);
  h.set('X-Forwarded-For', ip);
  h.set('Client-IP', ip);
  if (referer) h.set('Referer', referer);
  if (cookie) h.set('Cookie', cookie);
  for (const [k, v] of Object.entries(headers)) {
    try { h.set(k, v); } catch { /* 非法头忽略 */ }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url, {
      method,
      headers: h,
      body: body || undefined,
      redirect: 'follow',
      signal: controller.signal,
    });

    if (binary) return await res.arrayBuffer();

    const buf = await res.arrayBuffer();
    return decodeBody(buf, res.headers.get('content-type'));
  } catch {
    return binary ? null : '';
  } finally {
    clearTimeout(timer);
  }
}

/** 取响应头 + 文本（对齐 GlobalBase::curl 的 header 模式） */
export async function requestWithHeaders(url, opts = {}) {
  const {
    ua = DEFAULT_UA,
    referer = hostOf(url),
    timeout = 12000,
  } = opts;
  const ip = randIp();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': ua,
        'X-Forwarded-For': ip,
        'Client-IP': ip,
        Referer: referer,
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const buf = await res.arrayBuffer();
    return {
      url: res.url,
      status: res.status,
      headers: res.headers,
      text: decodeBody(buf, res.headers.get('content-type')),
    };
  } catch {
    return { url, status: 0, headers: null, text: '' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 取二进制内容 + 上游 Content-Type / 状态码
 * 用于 m3u8 代理转发 ts 分片、解密 key、fMP4 init 段
 */
export async function requestBinary(url, opts = {}) {
  const { timeout = 25000, referer = hostOf(url) } = opts;
  const ip = randIp();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': DEFAULT_UA,
        'X-Forwarded-For': ip,
        'Client-IP': ip,
        Referer: referer,
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const buf = await res.arrayBuffer();
    return {
      buf,
      status: res.status,
      type: (res.headers.get('content-type') || '').toLowerCase(),
      url: res.url,
    };
  } catch {
    return { buf: null, status: 0, type: '', url };
  } finally {
    clearTimeout(timer);
  }
}

/** 探测 URL 是否可访问，返回 HTTP 状态码（对齐 server::lsurl） */
export async function probeStatus(url, timeout = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': DEFAULT_UA, Referer: url },
      signal: controller.signal,
    });
    return res.status;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 并发抓取，返回结果数组，顺序与入参一致（对齐 HttpMulti::Run）
 * @param {string[]} urls
 * @param {number} limit
 */
export async function fetchAll(urls, limit = 10) {
  const results = new Array(urls.length).fill('');
  let cursor = 0;

  async function worker() {
    for (;;) {
      const i = cursor++;
      if (i >= urls.length) return;
      results[i] = await request(urls[i]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, urls.length || 1) }, worker);
  await Promise.all(workers);
  return results;
}
