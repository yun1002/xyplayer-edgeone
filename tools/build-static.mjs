/**
 * build-static.mjs —— 把 PHP 前台页面/播放器转成纯静态资源
 *
 * 做三件事：
 *   1. 从 so.php 抽出样式表（替换掉 PHP 变量），注入 templates/index.html → public/index.html
 *   2. 从 templates/play.html 生成 public/play.html
 *   3. 把 player 下各播放器的 index.php 里的 PHP 片段替换成等价 JS，输出 public/player/&lt;name&gt;/index.html
 *
 * 用法：node edgeone/tools/build-static.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, readdirSync, statSync, unlinkSync, rmSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE } from '../lib/site.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.argv[2] ? resolve(process.argv[2]) : resolve(HERE, '../..');
const EDGE = resolve(HERE, '..');
const PUBLIC = join(EDGE, 'public');

const SKIN = {
  color: '#22d3ee',
  accent_rgb: '34,211,238',
  color2: '#8b5cf6',
  input_border: 'rgba(34,211,238,.35)',
  input_color: '#e8f6ff',
  background: '#03060d',
};

/* 不打包的文件：PHP 源码、以及页面根本没引用的脚本 */
const SKIP_ASSET = /(\.php$|xyplay\.min\.js$|class\.cookie\.js$)/;

/* 不打包的播放器：dmplayer 的播放动作挂在弹幕接口回调里，缺后端就播不了 */
const SKIP_PLAYERS = new Set(['dmplayer']);

function read(p) {
  return readFileSync(p, 'utf8');
}

function write(p, content) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content, 'utf8');
  console.log('  →', p.replace(PROJECT + '/', ''));
}

/* ------------------------------ 1. 首页样式 ------------------------------ */

function extractSoCss() {
  const src = read(join(PROJECT, 'so.php'));
  const start = src.indexOf('<style>');
  const end = src.indexOf('</style>', start);
  if (start === -1 || end === -1) throw new Error('so.php 中未找到 <style> 块');

  return src
    .slice(start + '<style>'.length, end)
    .replace(/<\?php\s+echo\s+\$skin\['(\w+)'\];\s*\?>/g, (_, key) => {
      if (!(key in SKIN)) throw new Error(`未知的 skin 变量：${key}`);
      return SKIN[key];
    })
    .trim();
}

/* ------------------------------ 2. 播放器转换 ------------------------------ */

function convertPlayer(name) {
  const srcDir = join(PROJECT, 'player', name);
  const dstDir = join(PUBLIC, 'player', name);
  if (!existsSync(srcDir)) return;

  cpSync(srcDir, dstDir, { recursive: true });

  const phpFile = join(srcDir, 'index.php');
  const htmlFile = join(dstDir, 'index.html');
  if (!existsSync(phpFile)) return;

  let html = read(phpFile);

  // 通用：去掉开头的 error_reporting / session_start
  html = html.replace(/^<\?php[\s\S]*?\?>\s*/, '');

  // 时间戳
  html = html.replace(/<\?php\s+echo\s+time\(\);\s*\?>/g, '0');

  if (name === 'dplayer') {
    html = html.replace(
      /<\?php\s+echo\s+substr\(md5\(trim\(filter_input\(INPUT_GET,\s*'url'\)\)\),\s*8,\s*16\);\s*\?>/,
      "(() => { const u = (typeof _GET === 'function' ? _GET('url') : '') || ''; return u.replace(/[^a-z0-9]/gi, '').substr(8, 16) || 'dplayer0'; })()"
    );
  }

  if (name === 'dmplayer') {
    // 按 url 类型动态加载 hls / flv / p2p
    const dynamicLoader = `
    <script>
      (function () {
        var q = new URLSearchParams(location.search);
        var u = q.get('url') || '';
        var p2p = q.get('p2pinfo') === '1';
        var src = '';
        if (u.indexOf('m3u8') > -1) { src = p2p ? '../../include/p2p.min.js' : 'js/hls.min.js'; }
        else if (u.indexOf('flv') > -1) { src = 'js/flv.min.js'; }
        if (src) { document.write('<script src="' + src + '"><\\/script>'); }
        if (q.get('menu_off') === '0') {
          document.write('<style>.yzmplayer-menu.yzmplayer-menu-show{display:none;}</style>');
        }
      })();
    </script>`;
    html = html.replace(/<\?php[\s\S]*?strpos\(\$_GET\['url'\][\s\S]*?\?>\s*(?=<script src="js\/layer\.js">)/, dynamicLoader + '\n    ');

    html = html.replace(/\$\{?\s*\$user\s*\}?/g, '$user');
    html = html.replace(/<\?php\s+echo\s+\$user;\s*\?>/g, '游客');
    html = html.replace(/<\?php\s+include\("tj\.php"\);\s*\?>/g, '0');
    html = html.replace(
      /var videoUrl = "<\?php echo \(\$_GET\['url'\]\); \?>";/,
      "var videoUrl = decodeURIComponent(new URLSearchParams(location.search).get('url') || '');"
    );
    html = html.replace(
      /var autoplay = "<\?php echo \(\$_GET\['autoplay'\]\); \?>" === "0" \? 0 : 1;/,
      "var autoplay = new URLSearchParams(location.search).get('autoplay') === '0' ? 0 : 1;"
    );
    html = html.replace(
      /var live = "<\?php echo \(\$_GET\['live'\]\); \?>"=== "1" \? 1 : 0;/,
      "var live = new URLSearchParams(location.search).get('live') === '1' ? 1 : 0;"
    );
    html = html.replace(
      /<\?php\s+echo\s+substr\(md5\(\$_GET\['url'\]\),\s*8,\s*16\);\s*\?>/,
      "(() => { const u = new URLSearchParams(location.search).get('url') || ''; return (typeof $.md5 === 'function' ? $.md5(u) : u).substr(8, 16) || 'dmplayer'; })()"
    );
    // 弹幕服务未迁移，置空即可关闭弹幕请求
    html = html.replace(/"api": '\.\.\/\.\.\/dmku\/',/, `"api": '',`);
  }

  const left = html.match(/<\?php[\s\S]*?\?>/g);
  if (left) {
    console.warn(`  ! ${name} 仍有 ${left.length} 处 PHP 片段未替换：`);
    left.forEach((s) => console.warn('    ' + s.replace(/\s+/g, ' ').slice(0, 120)));
  }

  write(htmlFile, html);
}

/* --------------------------------- 主流程 --------------------------------- */

const hasPhp = existsSync(join(PROJECT, 'so.php'));
const CSS_CACHE = join(EDGE, 'templates', 'so.css');

// 1. 样式：有 PHP 源就重新抽一份并缓存；没有就读缓存
let css;
if (hasPhp) {
  css = extractSoCss();
  writeFileSync(CSS_CACHE, css, 'utf8');
} else if (existsSync(CSS_CACHE)) {
  css = read(CSS_CACHE);
  console.log('[build-static] 无 PHP 源，使用缓存的 templates/so.css');
} else {
  throw new Error('既没有 PHP 源文件，也没有 templates/so.css，无法生成首页样式');
}

// 2. 静态资源与播放器：只有拿到 PHP 源时才重建，否则保留现有 public/
if (hasPhp) {
  console.log('准备输出目录 …');
  rmSync(PUBLIC, { recursive: true, force: true });
  mkdirSync(PUBLIC, { recursive: true });

  console.log('复制静态资源 …');
  cpSync(join(PROJECT, 'include'), join(PUBLIC, 'include'), {
    recursive: true,
    filter: (src) => !SKIP_ASSET.test(src),
  });
  for (const f of ['favicon.ico', '404.html', 'crossdomain.xml']) {
    const from = join(PROJECT, f);
    if (existsSync(from)) cpSync(from, join(PUBLIC, f));
  }
  write(join(PUBLIC, 'include', '.keep'), '');

  console.log('转换播放器 …');
  for (const name of readdirSync(join(PROJECT, 'player'))) {
    const dir = join(PROJECT, 'player', name);
    if (!statSync(dir).isDirectory()) continue;
    if (SKIP_PLAYERS.has(name)) {
      console.log(`  · 跳过 ${name}（缺弹幕后端，播不了）`);
      continue;
    }
    convertPlayer(name);
  }

  console.log('清理 public 下的 PHP 源文件 …');
  (function purgePhp(dir) {
    for (const entry of readdirSync(dir)) {
      const abs = join(dir, entry);
      if (statSync(abs).isDirectory()) purgePhp(abs);
      else if (/\.php$/.test(entry)) {
        unlinkSync(abs);
        console.log('  · 已删除', abs.replace(PROJECT + '/', ''));
      }
    }
  })(PUBLIC);
} else {
  console.log('[build-static] 无 PHP 源，保留现有 public/ 里的静态资源与播放器');
  mkdirSync(PUBLIC, { recursive: true });
}

// 3. 页面始终重新渲染，标题与 SEO 取自 lib/site.mjs
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

console.log('生成首页 …');
let indexHtml = read(join(EDGE, 'templates', 'index.html'));
indexHtml = indexHtml
  .replaceAll('/*__SO_CSS__*/', () => css)
  .replaceAll('__TITLE__', () => escHtml(SITE.TITLE))
  .replaceAll('__KEYWORDS__', () => escHtml(SITE.keywords))
  .replaceAll('__DESCRIPTION__', () => escHtml(SITE.description));
write(join(PUBLIC, 'index.html'), indexHtml);

console.log('生成播放页 …');
write(join(PUBLIC, 'play.html'), read(join(EDGE, 'templates', 'play.html')));

console.log('\n完成。静态产物目录：edgeone/public');
