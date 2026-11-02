/**
 * yun.mjs —— 云播引擎（移植自 video/class.yun.php）
 *
 * 职责：把「视频播放页链接」或「片名」变成可直接播放的 m3u8/mp4 地址。
 * 流程：抓播放页 → 正则提片名与集数 → 并发搜索多个资源站 → 取详情 → 挑集 → 输出。
 */

import { CONFIG, YUN_CONFIG, YUN_DATA, YUN_MATCH } from './settings.mjs';
import { request, fetchAll } from './http.mjs';
import { toRegExp } from './php-regex.mjs';
import * as X from './xml.mjs';

export const PARSE_VOD = 0;
export const PARSE_URL = 1;
export const PARSE_NAME = 2;
export const PARSE_SEARCH_ID = 3;
export const PARSE_SEARCH_NAME = 4;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36';

/* --------------------------------- 小工具 --------------------------------- */

function re(body, flags = 'i') {
  try {
    return new RegExp(body, flags);
  } catch {
    return null;
  }
}

function stripTags(s) {
  return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
}

/** PHP stristr($haystack, $needle) !== false */
function stristr(haystack, needle) {
  if (!needle) return false;
  return String(haystack).toLowerCase().includes(String(needle).toLowerCase());
}

/** PHP str_replace('(?1)', $matches[1], $value) */
function applyBackrefs(repl, matches) {
  let out = String(repl);
  for (let i = 1; i < matches.length; i++) {
    out = out.split('(?' + i + ')').join(matches[i] || '');
  }
  return out;
}

/** 对齐 PHP findstrs：按分隔符切开后逐个 strcasecmp 全等比较 */
function findstrs(str, find, sep = '|') {
  if (!find) return false;
  return String(find)
    .split(sep)
    .some((item) => item.toLowerCase() === String(str).toLowerCase());
}

function toNum(v, dft = 1) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : dft;
}

/** 资源站是否启用（PHP 的 empty() 语义） */
function enabled(v) {
  return !(v === undefined || v === null || v === '' || v === '0' || v === 0 || v === false);
}

/* ------------------------------ 链接跳转规则 ------------------------------ */

function getjmp(val) {
  const list = (YUN_DATA && YUN_DATA.url_jmp) || [];
  for (const item of Object.values(list)) {
    const r = re(item.url, 'i');
    if (r && r.test(val)) {
      return { url: item.href, name: item.title, num: toNum(item.part) };
    }
  }
  return null;
}

/* ------------------------------- 本地资源库 ------------------------------- */

export function getvod(word, lswrod = false) {
  let w = String(word || '');
  const out = { success: 0, code: 0 };

  if (!lswrod) {
    for (const [pat, repl] of Object.entries(YUN_MATCH.url_match || {})) {
      const r = toRegExp(pat);
      const m = r && r.exec(w);
      if (m) {
        w = applyBackrefs(repl, m);
        break;
      }
    }
    try {
      const u = new URL(w);
      w = (u.host || '') + (u.pathname || '');
    } catch {
      w = '';
    }
  }

  const vodList = CONFIG.vod || {};
  for (const [key, val] of Object.entries(vodList)) {
    if (val.off === '0') continue;
    if (!stristr(val[lswrod ? 'name' : 'url'], w)) continue;

    const videos = String(val.url || '').split('#');
    for (let k = 0; k < videos.length; k++) {
      const parts = String(videos[k]).split('$');
      if (lswrod === true || stristr(parts[1], w)) {
        const data = String(val.data || '').split('#');
        const playUrl = String(data[k] || '').split('$')[1] || '';
        return {
          success: 1,
          code: 200,
          title: val.name,
          part: k + 1,
          url: playUrl,
          type: 'video',
          info: [{ flag: 'yun', flag_name: '云播', site: k, part: data.length, video: data }],
        };
      }
    }
  }

  out.m = '未找到资源!';
  return out;
}

/* ------------------------------- 取片名/集数 ------------------------------- */

async function getname(url) {
  let u = String(url || '');

  for (const [pat, repl] of Object.entries(YUN_MATCH.url_match || {})) {
    const r = toRegExp(pat);
    const m = r && r.exec(u);
    if (m) {
      u = applyBackrefs(repl, m);
      break;
    }
  }

  let data = await request(u, { ua: UA, timeout: 10000 });
  if (!data) data = await request(u, { ua: UA, timeout: 10000 });
  if (!data) return null;

  // 1. 取标题
  let title = '';
  for (const [pat, words] of Object.entries(YUN_MATCH.title_match || {})) {
    const r = toRegExp(pat);
    if (!r || !r.test(u)) continue;
    for (const word of Object.values(words)) {
      const wr = toRegExp(word);
      const m = wr && wr.exec(data);
      if (m) {
        title = stripTags(m[1] || '');
        break;
      }
    }
    if (title) break;
  }

  title = title.replace(/[\r\n]/g, '').trim();

  // 兜底：部分站点改了模板导致预设规则失效，退回 <title> / og:title
  // （原 PHP 版没有这一步，属于本次迁移的健壮性增强）
  if (!title) {
    const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(data);
    if (t) title = stripTags(t[1]);
  }
  if (!title) {
    const og =
      /<meta[^>]+(?:property|name)\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']*)["']/i.exec(data) ||
      /<meta[^>]+content\s*=\s*["']([^"']*)["'][^>]*(?:property|name)\s*=\s*["']og:title["']/i.exec(data);
    if (og) title = stripTags(og[1]);
  }
  title = title.replace(/[\r\n]/g, '').trim();

  // 2. 取片名与集数
  let name = '';
  let num = 1;
  for (const [pat, words] of Object.entries(YUN_MATCH.name_match || {})) {
    const r = toRegExp(pat);
    if (!r || !r.test(u)) continue;
    for (const word of Object.values(words)) {
      const wr = toRegExp(word);
      const m = wr && wr.exec(title);
      if (m) {
        name = (m[1] || '').trim();
        num = m[2] !== undefined ? toNum(m[2]) : 1;
        break;
      }
    }
    if (name) break;
  }

  // 3. 去掉干扰词
  for (const t of Object.values(YUN_MATCH.title_replace || {})) {
    if (t) name = name.split(t).join('');
  }
  name = name.trim();

  return name ? { name, num } : null;
}

/* --------------------------------- 取 ID --------------------------------- */

function getvid(data) {
  const d = String(data || '').trim();
  if (!d) return '';

  if (d[0] === '<') {
    const root = X.parseXml(d);
    const video = X.path(root, 'list.video');
    return video ? X.text(X.child(video, 'id')) : '';
  }

  try {
    const json = JSON.parse(d);
    const first = json && json.list && json.list[0];
    return first && first.vod_id !== undefined ? String(first.vod_id) : '';
  } catch {
    return '';
  }
}

/* ------------------------------- 类型判定 ------------------------------- */

function detectType(flag, playUrl) {
  for (const [pat, val] of Object.entries(YUN_MATCH.type_match || {})) {
    const r = toRegExp(pat);
    if (!r) continue;
    if (r.test(flag)) return val;
    if (playUrl && r.test(playUrl)) return val;
  }
  return flag;
}

/* ------------------------------ 搜索并取播放址 ------------------------------ */

export async function getvideo(val, lswrod = false) {
  const api = CONFIG.resource || {};
  const fail = (m, code = 0) => ({ success: 0, code, m });

  let name = '';
  let num = 1;
  let jumpUrl = '';

  if (lswrod) {
    name = val.name;
    num = toNum(val.part);
  } else {
    const urlFilter = YUN_CONFIG.url_filter || '';
    if (urlFilter) {
      const fr = re(urlFilter, 'i');
      if (fr && !fr.test(val)) return fail('url error!');
    }

    const jmp = getjmp(val);
    if (jmp) {
      jumpUrl = jmp.url;
      name = jmp.name;
      num = jmp.num;
    } else {
      const got = await getname(val);
      if (!got) return fail('getname error!');
      name = got.name;
      num = got.num;
    }
  }

  if (YUN_MATCH.ERROR_404 && findstrs(name, YUN_MATCH.ERROR_404)) {
    return fail('404 NOT FOUND', 404);
  }

  /* 第一轮：按片名搜索资源站 */
  const urls = [];
  const froms = [];
  for (const [key, item] of Object.entries(api)) {
    if (!enabled(item.off)) continue;
    const parm = item.type ? '/wd/' : '?wd=';
    urls.push(item.url + parm + encodeURIComponent(name));
    froms.push(key);
  }
  if (!urls.length) return fail('未配置资源站');

  const searchData = await fetchAll(urls);

  /* 第二轮：按 ID 取详情 */
  const detailUrls = [];
  const detailFroms = [];
  searchData.forEach((html, idx) => {
    const from = froms[idx];
    const id = getvid(html);
    if (html && id !== '') {
      detailUrls.push(api[from].url + '?ac=videolist&ids=' + id);
      detailFroms.push(from);
    }
  });
  if (!detailUrls.length) return fail('未找到资源!');

  const detailData = await fetchAll(detailUrls);

  const info = [];
  let vodurl = '';

  for (let idx = 0; idx < detailData.length; idx++) {
    const html = detailData[idx];
    const from = detailFroms[idx];
    if (!html) continue;

    const trimmed = html.trim();
    const apiName = (api[from] && api[from].name) || '';
    const flagFilter = YUN_CONFIG.flag_filter || '';
    const flagRe = flagFilter ? re(flagFilter, 'i') : null;

    if (trimmed[0] !== '<') {
      // ---------- JSON ----------
      let json;
      try {
        json = JSON.parse(html);
      } catch {
        continue;
      }
      const list = (json && json.list) || [];
      if (!Array.isArray(list)) continue;

      for (const video of list) {
        const flag = video.vod_play_from || '';
        const flagName = list.length === 1 ? apiName : flag;
        const playUrlStr = String(video.vod_play_url || '');
        let vod = playUrlStr.split('#');

        const vlist = String(vod[0] || '').split('$');
        if (vlist.length < 3) {
          vod = vod.map((mov) => (vlist.length === 1 ? `正片$${mov}$${flagName}` : `${mov}$${flagName}`));
        }

        if (!flagRe || flagRe.test(flag)) {
          info.push({ flag, flag_name: flagName, site: Number(from), part: vod.length, video: vod });
          vodurl += playUrlStr;
        }
      }
    } else {
      // ---------- XML ----------
      const root = X.parseXml(html);
      const videoNode = X.path(root, 'list.video');
      if (!videoNode) continue;
      const dl = X.child(videoNode, 'dl');
      const dds = dl ? X.children(dl, 'dd') : [];

      for (const dd of dds) {
        const flag = X.attr(dd, 'flag');
        const flagName = dds.length === 1 ? apiName : flag;
        let vod = X.text(dd).split('#');

        const vlist = String(vod[0] || '').split('$');
        if (vlist.length < 3) {
          vod = vod.map((mov) => (vlist.length === 1 ? `正片$${mov}$${flagName}` : `${mov}$${flagName}`));
        }

        if (!flagRe || flagRe.test(flag)) {
          info.push({ flag, flag_name: flagName, site: Number(from), part: vod.length, video: vod });
          vodurl += X.text(dd);
        }
      }
    }

    if (info.length > 0 && CONFIG.play && CONFIG.play.off && CONFIG.play.off.allyun === '0') break;
  }

  /* 按「第 N 集」精确匹配播放地址 */
  const vm = new RegExp('#' + num + '.*?\\$(.*?)(?=\\$|#)', 'i').exec(vodurl);
  const vods = vm ? vm[1].trim() : '';

  const out = { success: 0, code: 0 };
  if (vods) {
    out.url = vods;
    out.play = info.length ? info[0].flag : '';
  }

  if (info.length && info[0].video && info[0].video.length >= num) {
    // 集数多的优先，其次按资源站配置顺序
    info.sort((a, b) => (b.part - a.part) || (a.site - b.site));

    if (!vods) {
      const max = info[0].video.length;
      if (max < num) num = max;
    }

    const picked = info[0].video[num - 1] || info[0].video[0];
    const parts = String(picked).split('$');
    const type = detectType(info[0].flag, parts[1]);

    out.success = 1;
    out.code = 200;
    out.title = name;
    out.part = num;
    out.url = jumpUrl || parts[1] || '';
    out.type = type;
    out.info = info;
    return out;
  }

  out.m = '未找到资源!';
  return out;
}

/* ---------------------------- 按资源站 + ID 取详情 ---------------------------- */

export async function getvideobyid(flag, id) {
  const api = CONFIG.resource || {};
  const out = { success: 0, code: 0 };

  if (String(flag) === '888') {
    const vodList = CONFIG.vod || {};
    const item = vodList[id];
    if (!item) return out;

    const useData = item.data !== '';
    const videos = String(useData ? item.data : item.url).split('#');
    const playUrl = String(videos[0]).split('$')[1] || '';

    return {
      success: 1,
      code: 200,
      title: item.name,
      part: 1,
      url: playUrl,
      type: useData ? 'video' : 'jx',
      info: [{ flag: 'vod', flag_name: item.name, site: 0, part: videos.length, video: videos }],
    };
  }

  const src = api[flag];
  if (!src) return out;

  const data = await request(src.url + '?ac=videolist&ids=' + id, { ua: UA, timeout: 12000 });
  if (!data) return out;

  const info = [];
  const trimmed = data.trim();
  let pic = '';
  let title = '';
  const flagFilter = YUN_CONFIG.flag_filter || '';
  const flagRe = flagFilter ? re(flagFilter, 'i') : null;

  if (trimmed[0] === '{') {
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return { success: 0, code: 404 };
    }
    const list = json.list || [];
    if (!list.length) return { success: 0, code: 404 };

    pic = list[0].vod_pic || '';
    title = list[0].vod_name || '';

    for (const video of list) {
      const note = video.vod_play_note;
      let flags;
      let vods;
      if (!note) {
        flags = [video.vod_play_from];
        vods = [video.vod_play_url];
      } else {
        flags = String(video.vod_play_from || '').split(note);
        vods = String(video.vod_play_url || '').split(note);
      }

      for (let i = 0; i < vods.length; i++) {
        const flagName = list.length === 1 && flags.length === 1 ? src.name : flags[i];
        let vod = String(vods[i] || '').split('#');

        const vlist = String(vod[0] || '').split('$');
        if (vlist.length < 3) {
          vod = vod.map((mov) => (vlist.length === 1 ? `正片$${mov}$${flagName}` : `${mov}$${flagName}`));
        }

        if (!flagRe || flagRe.test(flags[i])) {
          info.push({ flag: flags[i], flag_name: flagName, site: 0, part: vod.length, video: vod });
        }
      }
    }
  } else if (trimmed[0] === '<') {
    const root = X.parseXml(data);
    const videoNode = X.path(root, 'list.video');
    if (!videoNode) return { success: 0, code: 404 };

    pic = X.text(X.child(videoNode, 'pic'));
    title = X.text(X.child(videoNode, 'name'));

    const dl = X.child(videoNode, 'dl');
    const dds = dl ? X.children(dl, 'dd') : [];
    const ddtCount = dl ? X.children(dl, 'ddt').length : 0;

    for (const dd of dds) {
      const flag = X.attr(dd, 'flag');
      const flagName = ddtCount === 1 ? src.name : flag;
      let vod = X.text(dd).split('#');

      const vlist = String(vod[0] || '').split('$');
      if (vlist.length < 3) {
        vod = vod.map((mov) => (vlist.length === 1 ? `正片$${mov}$${flagName}` : `${mov}$${flagName}`));
      }

      if (!flagRe || flagRe.test(flag)) {
        info.push({ flag, flag_name: flagName, site: 0, part: vod.length, video: vod });
      }
    }
  } else {
    return { success: 0, code: 404 };
  }

  if (!info.length) return { success: 0, code: 404 };

  info.sort((a, b) => b.part - a.part);
  const parts = String(info[0].video[0]).split('$');
  const type = detectType(info[0].flag, parts[1]);

  return {
    success: 1,
    code: 200,
    url: parts[1] || '',
    pic,
    title,
    part: 1,
    type,
    info,
  };
}

/* -------------------------------- 片名搜索 -------------------------------- */

export async function getnames(name) {
  const api = CONFIG.resource || {};
  const out = { success: 0, code: 0, title: name };
  const info = [];

  // 本地资源库
  for (const [key, val] of Object.entries(CONFIG.vod || {})) {
    if (String(val.name || '').includes(name)) {
      info.push({ flag: '888', flag_name: val.name, from: '云播', type: 'vod', id: key, title: val.name, img: '' });
    }
  }

  const urls = [];
  const froms = [];
  for (const [key, item] of Object.entries(api)) {
    if (!enabled(item.off)) continue;
    const parm = item.type ? '/wd/' : '?wd=';
    urls.push(item.url + parm + encodeURIComponent(name));
    froms.push(key);
  }

  let data = await fetchAll(urls);

  // 多页搜索
  if (CONFIG.play && CONFIG.play.off && CONFIG.play.off.allsearch === '1') {
    const extraUrls = [];
    const extraFroms = [];
    data.forEach((html, idx) => {
      const from = froms[idx];
      if (!html) return;
      let pagecount = 0;
      const t = html.trim();
      if (t.startsWith('<?xml')) {
        const root = X.parseXml(html);
        const list = X.child(root, 'list');
        pagecount = list ? toNum(X.attr(list, 'pagecount'), 0) : 0;
      } else if (t.startsWith('{')) {
        try {
          const json = JSON.parse(html);
          pagecount = toNum(json.pagecount, 0);
        } catch {
          pagecount = 0;
        }
      } else {
        return;
      }

      for (let page = 2; page <= pagecount; page++) {
        if (api[from] && api[from].type) {
          extraUrls.push(api[from].url + '/wd/' + encodeURIComponent(name) + '/pg/' + page);
        } else {
          extraUrls.push(api[from].url + '?wd=' + encodeURIComponent(name) + '&pg=' + page);
        }
        extraFroms.push(from);
      }
    });

    if (extraUrls.length) {
      const more = await fetchAll(extraUrls);
      data = data.concat(more);
      froms.push(...extraFroms);
    }
  }

  const typeFilter = YUN_CONFIG.type_filter || '';
  const typeRe = typeFilter ? re(typeFilter, 'i') : null;
  const flagFilter = YUN_CONFIG.flag_filter || '';
  const flagRe = flagFilter ? re(flagFilter, 'i') : null;

  data.forEach((html, i) => {
    const from = froms[i];
    const srcName = (api[from] && api[from].name) || '';
    if (!html) return;
    const t = html.trim();

    if (t.startsWith('{')) {
      let json;
      try {
        json = JSON.parse(html);
      } catch {
        return;
      }
      if (!json || !Array.isArray(json.list)) return;

      for (const video of json.list) {
        const id = video.vod_id;
        const flag = video.vod_play_from || '';
        const title = stripTags(video.vod_name);
        const type = (video.class && video.class.type_name) || '';
        const flagName = json.list.length > 1 ? flag : srcName;

        if (typeRe && typeRe.test(type)) continue;
        if (flagRe && flagRe.test(title)) continue;

        info.push({ flag: from, flag_name: flagName, from: srcName, type, id, title, img: '' });
      }
    } else if (t.startsWith('<?xml')) {
      const root = X.parseXml(html);
      const videos = X.children(X.child(root, 'list'), 'video');
      for (const video of videos) {
        const id = X.text(X.child(video, 'id'));
        const flag = X.text(X.child(video, 'dt'));
        const title = stripTags(X.text(X.child(video, 'name')));
        const type = X.text(X.child(video, 'type'));
        const flagName = videos.length > 1 ? flag : srcName;

        if (typeRe && typeRe.test(type)) continue;
        if (flagRe && flagRe.test(title)) continue;

        info.push({ flag: from, flag_name: flagName, from: srcName, type, id, title, img: '' });
      }
    }
  });

  if (info.length) {
    out.success = 1;
    out.code = 200;
    out.info = info;
  } else {
    out.success = 0;
    out.code = 404;
    out.m = 'Not Found!';
  }
  return out;
}

/* --------------------------------- 入口 --------------------------------- */

export async function yunParse(val, type = PARSE_URL) {
  switch (type) {
    case PARSE_VOD:
      return getvod(val, !/^https?:\/\//i.test(String(val)));
    case PARSE_URL: {
      const clean = String(val || '')
        .split('&tdsourcetag=s_pcqq_aiomsg').join('');
      return getvideo(decodeURIComponentSafe(clean));
    }
    case PARSE_NAME:
      return getvideo(val, true);
    case PARSE_SEARCH_ID:
      return getvideobyid(val.flag, val.id);
    case PARSE_SEARCH_NAME:
      return getnames(decodeURIComponentSafe(val));
    default:
      return { success: 0, code: 0, m: 'input error!' };
  }
}

function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(String(s));
  } catch {
    return String(s);
  }
}
