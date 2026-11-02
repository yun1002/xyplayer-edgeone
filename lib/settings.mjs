/**
 * settings.mjs —— 最终生效的配置
 *
 * 把「自动生成的完整配置」（config.mjs）和「手写的常用配置」（site.mjs）合并。
 * 函数一律从这里 import，不要直接 import config.mjs，
 * 否则你在 site.mjs 里改的东西不会生效。
 */

import { CONFIG as BASE, YUN_CONFIG, YUN_DATA, YUN_MATCH } from './config.mjs';
import { SITE } from './site.mjs';

function toBase64(str) {
  if (!str) return '';
  if (typeof Buffer !== 'undefined') return Buffer.from(str, 'utf8').toString('base64');
  return btoa(unescape(encodeURIComponent(str)));
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function build() {
  const cfg = clone(BASE);

  /* 站点信息 */
  for (const key of ['TITLE', 'keywords', 'description', 'sitetime']) {
    if (SITE[key] !== undefined && SITE[key] !== '') cfg[key] = SITE[key];
  }
  // resou 允许显式清空（留空就是不显示热门词）
  if (SITE.resou !== undefined) cfg.resou = SITE.resou;

  /* 首页「热门搜索」区块开关 */
  if (SITE.showHot !== undefined) {
    cfg.socode = cfg.socode || {};
    cfg.socode.top_off = SITE.showHot ? '1' : '0';
  }

  /* 解析线路 */
  if (Array.isArray(SITE.parse) && SITE.parse.length) {
    cfg.parse = SITE.parse
      .filter((item) => item && item.url)
      .map((item, i) => ({
        name: item.name || `线路${i + 1}`,
        url: item.url,
        off: String(item.off === undefined ? '1' : item.off),
      }));
  }

  /* 云播资源站 */
  if (Array.isArray(SITE.resource) && SITE.resource.length) {
    cfg.resource = SITE.resource
      .filter((item) => item && item.url)
      .map((item) => ({
        off: String(item.off === undefined ? '1' : item.off),
        name: item.name || '资源站',
        url: item.url,
        type: String(item.type === undefined ? '0' : item.type),
      }));
  }

  /* 播放器 */
  const p = SITE.player || {};
  cfg.play = cfg.play || {};
  cfg.play.play = cfg.play.play || {};
  cfg.play.play.pc = cfg.play.play.pc || {};
  cfg.play.play.wap = cfg.play.play.wap || {};
  cfg.play.line = cfg.play.line || {};
  cfg.play.line.pc = cfg.play.line.pc || {};
  cfg.play.line.wap = cfg.play.line.wap || {};

  if (p.pc) cfg.play.play.pc.player = p.pc;
  if (p.wap) cfg.play.play.wap.player = p.wap;
  if (p.autoplay !== undefined) {
    cfg.play.play.pc.autoplay = String(p.autoplay);
    cfg.play.play.wap.autoplay = String(p.autoplay);
  }
  if (p.line) {
    cfg.play.line.pc.line = String(p.line);
    cfg.play.line.wap.line = String(p.line);
  }
  if (p.wapLine) cfg.play.line.wap.line = String(p.wapLine);

  /* 接口密钥（留空表示不校验） */
  if (SITE.apiKey !== undefined) cfg.__apiKey = String(SITE.apiKey || '');

  /* 友情链接 */
  if (SITE.links && typeof SITE.links === 'object') {
    const entries = Object.entries(SITE.links).filter(([k, v]) => k && v);
    cfg.FOOTER_LINK = {
      off: entries.length ? '1' : '0',
      info: Object.fromEntries(entries),
    };
  }

  /* 底部版权 */
  if (SITE.copyright !== undefined) {
    cfg.play = cfg.play || {};
    cfg.play.all = cfg.play.all || {};
    cfg.play.all.by = SITE.copyright;
  }

  /* 首页自定义说明（原版存的是 base64，这里用明文更方便改） */
  if (SITE.notice !== undefined) {
    cfg.socode = cfg.socode || {};
    cfg.socode.diy_val = SITE.notice ? toBase64(SITE.notice) : '';
    cfg.socode.diy_off = SITE.notice ? '1' : '0';
  }

  return cfg;
}

export const CONFIG = build();
export { YUN_CONFIG, YUN_DATA, YUN_MATCH, SITE };
export default { CONFIG, YUN_CONFIG, YUN_DATA, YUN_MATCH, SITE };
