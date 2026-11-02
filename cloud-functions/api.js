/**
 * /api —— 解析接口（移植自 api.php）
 *
 * 支持参数：tp / url / wd / id / flag / part / cb / out / line / app / dd
 * tp 取值：
 *   getnum   线路数量
 *   getparm  播放器配置（加密）
 *   json     片名搜索
 *   lsurl    线路连通性检测
 *   local    本地/云播解析
 *   link     一次解析对接
 *   wd       片名直接取播放地址
 *   其它     通用解析（默认）
 */

import { CONFIG, YUN_DATA } from '../lib/settings.mjs';
import { Cache, parseDuration } from '../lib/cache.mjs';
import { yunParse, getvideobyid, PARSE_VOD, PARSE_SEARCH_ID, PARSE_SEARCH_NAME } from '../lib/yun.mjs';
import { request, probeStatus } from '../lib/http.mjs';

const cacheCfg = CONFIG.cache || {};
const cache = new Cache({
  prefix: cacheCfg.prefix || '',
  ttl: parseDuration(cacheCfg.time, 24 * 3600 * 1000),
});

const BLOCKED = new Set([
  'globals', '_get', '_post', '_request', '_cookie', '_session', '_server', '_files', '_env',
  'get', 'post', 'request', 'cookie', 'session', 'server', 'files', 'env',
  'config', 'k', 'v', '__blocked', 'key', 'val', 'this',
]);

const UA_APP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36';

/* --------------------------------- 工具 --------------------------------- */

function readParams(url, form) {
  const out = {};
  const put = (k, v) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,30}$/.test(k)) return;
    if (BLOCKED.has(k.toLowerCase())) return;
    out[k] = String(v).trim();
  };
  for (const [k, v] of url.searchParams) put(k, v);
  if (form) for (const [k, v] of form) put(k, v);
  return out;
}

function sanitizeCallback(cb) {
  if (!cb) return '';
  let s = String(cb).replace(/[^A-Za-z0-9_$.[\]]/g, '').slice(0, 64);
  if (!s || !/^[A-Za-z_$]/.test(s)) s = 'callback';
  return s;
}

/** PHP strencode：base64 → 逐字节 XOR key → base64 */
function strencode(str, key = 'xyplay') {
  const b64 = Buffer.from(String(str), 'utf8').toString('base64');
  const kb = Buffer.from(key, 'utf8');
  const buf = Buffer.alloc(b64.length);
  for (let i = 0; i < b64.length; i++) {
    buf[i] = b64.charCodeAt(i) ^ kb[i % kb.length];
  }
  return buf.toString('base64');
}

function base64Decode(s) {
  if (!s) return '';
  try {
    return Buffer.from(String(s), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function outJson(data, { cb = '', out = 'json' } = {}) {
  const body = JSON.stringify(data);
  const jsonp = out === 'jsonp' && cb;
  return new Response(jsonp ? `${cb}(${body});` : body, {
    status: 200,
    headers: {
      'Content-Type': jsonp ? 'application/javascript; charset=utf-8' : 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  });
}

/* -------------------------------- 防火墙 -------------------------------- */

function getClientIp(req) {
  const h = req.headers;
  return (
    h.get('cf-connecting-ip') ||
    h.get('x-real-ip') ||
    h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    ''
  );
}

/**
 * 移植自 include/class.main.php 的 Blacklist。
 * 说明：原版命中后可以执行一段 PHP 代码，这里无法执行，统一按「输出提示文本」处理。
 */
function blacklistGuard(req, params) {
  const list = CONFIG.BLACKLIST || {};
  if (String(list.off) !== '1') return null;

  const rules = Object.values(list.match || {});
  const referer = req.headers.get('referer') || '';
  const refHost = referer ? safeHost(referer) : '';
  const selfHost = safeHost(req.url);
  const query = new URL(req.url).search;
  const ua = req.headers.get('user-agent') || '';
  const ip = getClientIp(req);

  for (const rule of rules) {
    if (String(rule.off) !== '1') continue;

    const vals = (Array.isArray(rule.val) ? rule.val : [rule.val]).map((v) =>
      String(v === undefined || v === null ? '' : v).replace('$host', selfHost)
    );
    const want = String(rule.match); // '0' 白名单（命中即拦）/ '1' 黑名单
    let hit = false;

    switch (String(rule.type)) {
      case '0': {
        if (refHost && refHost !== selfHost) {
          hit = vals.includes(refHost) === (want === '0');
        }
        break;
      }
      case '1': {
        const re = safeRe(vals.filter(Boolean).join('|'));
        if (re) hit = re.test(query) === (want === '1');
        break;
      }
      case '2': {
        const re = safeRe(vals.filter(Boolean).join('|'));
        if (re) hit = re.test(ua) === (want === '1');
        break;
      }
      case '3': {
        const re = safeRe(vals.filter(Boolean).join('|'));
        if (re && ip && ip !== '127.0.0.1') hit = re.test(ip) === (want === '1');
        break;
      }
      case '4': {
        let pass = want !== '0';
        for (const v of vals) {
          const [k, expect] = String(v).split(':');
          if (!expect) continue;
          if (params[k]) pass = (String(params[k]).trim() === String(expect).trim()) === (want === '1');
        }
        hit = pass;
        break;
      }
      default:
        break;
    }

    if (hit) {
      const action = (list.black || {})[rule.black] || {};
      const info = base64Decode(action.info) || '本站已开启访问限制，请联系管理员获取授权。';
      // 原版 action=0 且 type=0 时是把脚本注入到页面底部，这里退化为直接输出
      return new Response(info, {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
  }
  return null;
}

/**
 * 接口密钥保护（可选）
 *
 * site.mjs 的 apiKey 留空时不生效；填了之后：
 *   - 同站页面（Referer 同域）照常使用，站内不用改任何东西
 *   - 外部调用必须带 ?key=密钥
 *   - tp=site 只是站点展示配置，放行方便调试
 */
function apiGuard(req, params) {
  const key = CONFIG.__apiKey || '';
  if (!key) return null;

  const url = new URL(req.url);
  // key 在 BLOCKED 名单里（原版防变量注入的遗留），所以直接读原始 query
  const given = url.searchParams.get('key') || params.apikey || '';
  if (given === key) return null;

  if (url.searchParams.get('tp') === 'site') return null;

  const ref = req.headers.get('referer') || '';
  if (ref) {
    try {
      if (new URL(ref).host === url.host) return null;
    } catch {
      /* 非法 Referer 当作外部调用处理 */
    }
  }

  return new Response(JSON.stringify({ success: 0, code: 403, m: 'invalid key' }), {
    status: 403,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  });
}

function safeHost(u) {
  try {
    return new URL(u).host;
  } catch {
    return '';
  }
}

function safeRe(body, flags = 'i') {
  try {
    return new RegExp(body, flags);
  } catch {
    return null;
  }
}

/* ------------------------------ 一次解析对接 ------------------------------ */

async function getLinkVideo(videoUrl, params) {
  const cached = cache.get('link' + videoUrl);
  if (cached) return JSON.parse(cached);

  const rules = Object.entries(CONFIG.LINK_URL || {})
    .map(([, rule], i) => ({ rule, i }))
    .sort((a, b) => (Number(b.rule.num) || 0) - (Number(a.rule.num) || 0) || a.i - b.i);

  let DATA = {};

  for (const { rule } of rules) {
    if (String(rule.off) === '0') continue;

    let purl = String(rule.path || '').trim();
    // api=0 的规则需要先抓播放页、用正则从页面里找真实接口，这里只支持 api=1（直连接口）
    if (String(rule.api) === '0') continue;

    let fields = base64Decode(rule.fields);
    for (const token of base64Decode(rule.strtr).split(',')) {
      if (!token) continue;
      const key = token.replace('$', '');
      fields = fields.split(token).join(params[key] !== undefined ? params[key] : '');
    }

    const target = String(rule.type) === '0' ? purl : purl + '?' + fields;
    const opts = { ua: UA_APP };
    if (rule.header) opts.headers = parseHeaderLines(rule.header);
    if (rule.cookie) opts.cookie = rule.cookie;

    const text = await request(target, String(rule.type) === '0' ? { ...opts, method: 'POST', body: fields } : opts);
    if (!text) continue;

    let json;
    try {
      json = JSON.parse(text);
    } catch {
      continue;
    }
    if (!json) continue;

    if (String(rule.val_off) === '1') {
      const mapped = {};
      const keys = Object.values(rule.val || {});
      keys.forEach((outKey, idx) => {
        mapped[outKey] = json[idx];
      });
      DATA = { ...(rule.add || {}), ...mapped };
    } else {
      DATA = json;
    }

    if (DATA.url) break;
  }

  if (DATA && DATA.url) {
    DATA.success = 1;
    if (/\.(ogg|mp4|webm|m3u8|flv)(#|$)/i.test(DATA.url)) {
      cache.set('link' + videoUrl, JSON.stringify(DATA));
    }
  } else {
    DATA = DATA || {};
    DATA.m = '404';
  }
  return DATA;
}

function parseHeaderLines(raw) {
  const out = {};
  for (const line of String(raw).split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

/* ------------------------------- 播放规则检测 ------------------------------- */

function checkPlay(type, params, info) {
  const match = (CONFIG.play && CONFIG.play.match) || {};
  const key = type ? match[type] || '' : '';

  const hit = (ok, resultType, url) => {
    if (!ok) return false;
    info.success = 1;
    info.type = resultType;
    info.url = url;
    return true;
  };

  switch (type) {
    case 'urljmp':
    case 'flagjmp': {
      const subject = type === 'urljmp' ? params.url || '' : params.flag || '';
      for (const item of String(key).split(',')) {
        const pair = item.split('->');
        if (!item || pair[1] === undefined || pair[1] === '') continue;
        if (subject.toLowerCase().includes(pair[0].toLowerCase())) {
          return hit(true, 'link', pair[1] + (params.url || ''));
        }
      }
      return false;
    }
    case 'urlurl':
    case 'urlflag': {
      const subject = type === 'urlurl' ? params.url || '' : params.flag || '';
      const re = key ? safeRe(key) : null;
      if (re && re.test(subject)) return hit(true, 'link', params.url || '');
      return false;
    }
    case 'playflag': {
      const re = key ? safeRe(key) : null;
      if (re && re.test(params.flag || '')) return hit(true, 'video', params.url || '');
      return false;
    }
    default: {
      if (
        checkPlay('urljmp', params, info) ||
        checkPlay('flagjmp', params, info) ||
        checkPlay('urlurl', params, info) ||
        checkPlay('urlflag', params, info) ||
        checkPlay('playflag', params, info)
      ) {
        return true;
      }
      return false;
    }
  }
}

function checkType(url) {
  if (!/^(http|ftp)/i.test(url)) return 'jx';
  if (/\.(ogg|mp4|webm|m3u8|flv)(#|$)/i.test(url)) return 'video';
  return 'jx';
}

/* --------------------------------- 主解析 --------------------------------- */

async function serverParse(params, origin) {
  const { tp, url = '', wd = '', id = '', flag = '', part = '' } = params;
  const info = { success: 0, code: 0 };
  const off = (CONFIG.play && CONFIG.play.off) || {};

  // 片名直接播放（指定集数）
  if (tp === 'wd') {
    if (!wd) {
      info.m = 'wd input error';
      return info;
    }
    const cacheKey = 'wd.wd' + wd;
    let cached = cache.get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      parsed.part = part;
      const video = parsed.info && parsed.info[0] && parsed.info[0].video[Number(part) - 1];
      if (video) {
        parsed.url = String(video).split('$')[1] || '';
        return parsed;
      }
    }
    const res = await yunParse({ name: wd, part }, 2);
    if (res.success) cache.set(cacheKey, JSON.stringify(res));
    else res.m = '404';
    return res;
  }

  // 一次解析
  if (tp === 'link') {
    const data = await getLinkVideo(url, params);
    if (data.success === 1) {
      data.type = checkType(data.url);
      return data;
    }
    return yunParse(url, 1);
  }

  // 按资源站 ID 播放
  if (id !== '' && flag !== '') {
    const cacheKey = 'id' + id + '-' + flag;
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);
    const res = await yunParse({ id, flag }, PARSE_SEARCH_ID);
    if (res.success === true || res.success === 1) cache.set(cacheKey, JSON.stringify(res));
    return res;
  }

  // 片名搜索
  if (wd !== '') {
    const cacheKey = 'wd' + wd;
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);
    const res = await yunParse(wd, PARSE_SEARCH_NAME);
    if (res.success) {
      cache.set(cacheKey, JSON.stringify(res));
      recordTop(wd);
    } else {
      res.m = '404';
    }
    return res;
  }

  // 链接解析
  if (url !== '') {
    const cacheKey = 'url' + url;
    const useCache = params.dd === undefined;
    if (useCache) {
      const cached = cache.get(cacheKey);
      if (cached) return JSON.parse(cached);
    }

    let res;
    if (String(off.link) === '1') {
      res = await getLinkVideo(url, params);
      if (!res.success) res = await yunParse(url, 1);
    } else if (String(off.jmp) === '1') {
      res = await yunParse(url, PARSE_VOD);
      if (!res.success) res = await yunParse(url, 1);
    } else {
      res = await yunParse(url, 1);
    }

    if (res.success) cache.set(cacheKey, JSON.stringify(res));
    else res.m = '404';
    return res;
  }

  info.m = 'input error';
  return info;
}

/* --------------------------------- 搜索统计 --------------------------------- */

// 原版写 save/top.inc.php；函数环境没有持久化磁盘，改为实例内存统计
const topStats = new Map();

function recordTop(word) {
  const clean = String(word).replace(/[<>|*"'\s]/g, '');
  if (!clean) return;
  topStats.set(clean, (topStats.get(clean) || 0) + 1);
}

function hotWords(limit = 100) {
  const list = [...topStats.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);

  if (list.length) return list;

  // 无统计数据时回退到后台配置的 resou
  const resou = String(CONFIG.resou || '');
  return resou
    .split('|')
    .map((w) => w.trim())
    .filter(Boolean)
    .map((word) => ({ word, count: 0 }));
}

/** 前端需要的站点配置（替代 PHP 模板里的变量注入） */
function siteInfo(origin) {
  const c = CONFIG;
  const play = c.play || {};
  const socode = c.socode || {};

  const lines = Object.entries(c.parse || {})
    .filter(([, v]) => String(v.off) !== '0')
    .map(([key, v]) => ({ key: Number(key), name: v.name, url: v.url }));

  const jxUrl = Object.entries(c.jx_url || {}).map(([, v]) => {
    const [name, url] = String(v).split('=>');
    return { name, url };
  });

  const pick = (k) => {
    const p = play.play && play.play[k] ? play.play[k] : {};
    return {
      player: p.player || 'dmplayer',
      autoplay: String(p.autoplay === undefined ? 1 : p.autoplay),
      line: String((play.line && play.line[k] && play.line[k].line) || 1),
    };
  };

  return {
    title: c.TITLE || '',
    keywords: c.keywords || '',
    description: c.description || '',
    sitetime: c.sitetime || '',
    by: (play.all && play.all.by) || '',
    footer: String((c.FOOTER_LINK || {}).off) === '1' ? c.FOOTER_LINK.info || {} : {},
    hot: hotWords(100),
    socode: {
      top: String(socode.top_off) === '1',
      diy: String(socode.diy_off) === '1',
      diyHtml: base64Decode(socode.diy_val),
      notOff: String(socode.not_off) === '1',
      notVal: base64Decode(socode.not_val),
    },
    jx: {
      pc: pick('pc'),
      wap: pick('wap'),
      lines,
      jxUrl,
      p2pinfo: String((play.play && play.play.all && play.play.all.p2pinfo) || '0'),
      urljmp: (play.match && play.match.urljmp) || '',
      tips: (play.all && play.all.link_info) || '服务器正在解析中,请稍后....',
      defile: (play.all && play.all.defile_info) || '解析失败，请切换线路！',
      api: origin + '/api',
      m3u8: origin + '/m3u8?url=',
    },
  };
}

/* -------------------------------- 请求入口 -------------------------------- */

async function handle(request) {
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': '*',
      },
    });
  }

  let form = null;
  if (request.method === 'POST') {
    try {
      const ct = request.headers.get('content-type') || '';
      if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
        form = new URLSearchParams(await request.text());
      }
    } catch {
      form = null;
    }
  }

  const params = readParams(url, form);
  const cb = sanitizeCallback(params.cb || '');
  const out = params.out || 'json';
  const origin = url.origin;

  // 防火墙
  const blocked = blacklistGuard(request, params);
  if (blocked) return blocked;

  // 接口密钥（site.mjs 里 apiKey 非空才生效）
  const denied = apiGuard(request, params);
  if (denied) return denied;

  const tp = params.tp || '';

  if (tp === 'getnum') {
    return new Response(String(Object.keys(CONFIG.jx_url || {}).length), {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
    });
  }

  if (tp === 'set') {
    const hours = Number(CONFIG.timecookie) > 0 ? Number(CONFIG.timecookie) : 24;
    return new Response('', {
      headers: {
        'Set-Cookie': `url_num=${encodeURIComponent(params.line || '0')}; Max-Age=${hours * 3600}; Path=/; SameSite=Lax`,
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  if (tp === 'getset') {
    const cookie = request.headers.get('cookie') || '';
    const m = /(?:^|;\s*)url_num=([^;]*)/.exec(cookie);
    return new Response(m ? decodeURIComponent(m[1]) : '0', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
    });
  }

  // 片名搜索（独立通道）
  if (tp === 'json') {
    const wd = params.wd || '';
    if (!wd) return outJson({ success: 0, code: 0, m: ' wd input error' }, { cb, out });

    const nocode = (CONFIG.socode && CONFIG.socode.not_off) || '';
    if (String(nocode) === '1') {
      const word = base64Decode(CONFIG.socode.not_val);
      const re = word ? safeRe(word) : null;
      if (re && re.test(wd)) {
        return outJson({ success: 0, m: 'input error2!' }, { cb, out });
      }
    }

    const cached = cache.get('json' + wd);
    if (cached) return outJson(JSON.parse(cached), { cb, out });

    const info = await yunParse(encodeURIComponent(wd), PARSE_SEARCH_NAME);
    if (info.success) {
      cache.set('json' + wd, JSON.stringify(info));
    } else {
      info.m = '404';
    }
    return outJson(info, { cb, out });
  }

  switch (tp) {
    case 'getparm': {
      const play = JSON.parse(JSON.stringify(CONFIG.play || {}));
      play.define = play.define || {};
      play.define.jx_link = CONFIG.jx_link || {};
      play.define.jx_url = CONFIG.jx_url || {};
      play.define.parse = CONFIG.parse || {};
      play.define.live = [];
      play.define.url_jmp = (YUN_DATA && YUN_DATA.url_jmp) || [];
      play.define.timeout = CONFIG.timeout;
      play.define.timecookie = CONFIG.timecookie;
      play.define.host = origin;

      const appName = (CONFIG.play && CONFIG.play.all && CONFIG.play.all.AppName) || 'xysoft';
      const ua = request.headers.get('user-agent') || '';
      const app = safeRe(appName) && safeRe(appName).test(ua) ? 1 : 0;

      return outJson({ success: 1, type: 'getparm', app, val: strencode(JSON.stringify(play)) }, { cb, out });
    }

    case 'lsurl': {
      const target = params.url || '';
      if (!target) return outJson({ success: 0, code: 0, m: 'input error' }, { cb, out });
      const code = await probeStatus(target, (Number(CONFIG.timeout) || 10) * 1000);
      const ok = code === 200 || code === 301 || code === 302;
      return outJson({ success: ok ? 1 : 0, code, info: ok, val: target }, { cb, out });
    }

    case 'local': {
      const target = params.url || '';
      if (!target) return outJson({ success: 0, code: 0, m: ' url input error' }, { cb, out });
      const cacheKey = 'local' + target;
      const cached = cache.get(cacheKey);
      if (cached) return outJson(JSON.parse(cached), { cb, out });
      const info = await yunParse(target, PARSE_VOD);
      if (info.url) {
        info.success = 1;
        cache.set(cacheKey, JSON.stringify(info));
      } else {
        info.m = '404';
      }
      return outJson(info, { cb, out });
    }

    case 'checkPlay': {
      const info = { success: 0, code: 0 };
      checkPlay(null, params, info);
      return outJson(info, { cb, out });
    }

    case 'link': {
      if (!params.url) return outJson({ success: 0, code: 0, m: ' url input error' }, { cb, out });
      const info = await getLinkVideo(params.url, params);
      return outJson(info, { cb, out });
    }

    case 'site': {
      return outJson(siteInfo(origin), { cb, out });
    }

    default: {
      const info = await serverParse(params, origin);
      return outJson(info, { cb, out });
    }
  }
}

export default function onRequest(context) {
  return handle(context.request);
}

export const onRequestGet = onRequest;
export const onRequestPost = onRequest;
export const onRequestOptions = onRequest;
