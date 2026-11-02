/**
 * php-regex.mjs —— 把 PHP 的 preg 正则写法转成 JS RegExp
 *
 * 项目里的规则来自后台配置，写法五花八门：
 *   !m3u8!i        {og:title.*?content="(.*?)"}i      #...#i      /.../i
 * 另外 PHP 的 (?#注释) 语法 JS 不支持，需要剔除；
 * (?《|) 这类 PHP 自己也会报错的写法，统一补成 (?:《|)。
 */

const DELIMS = new Set(['!', '{', '#', '/', '~', '%', '@', '|', ';', ':']);

// PHP 支持成对定界符：{...} [...] (...) <...>
const PAIRS = { '{': '}', '[': ']', '(': ')', '<': '>' };

function splitPattern(pattern) {
  const p = String(pattern);
  if (!p) return { body: '', flags: '' };

  const first = p[0];
  if (!DELIMS.has(first)) return { body: p, flags: '' };

  const close = PAIRS[first] || first;

  // 从后往前找真正的结束定界符（后面必须只剩合法 flag）
  for (let i = p.length - 1; i > 0; i--) {
    if (p[i] !== close) continue;
    const tail = p.slice(i + 1);
    if (/^[a-zA-Z]*$/.test(tail)) {
      return { body: p.slice(1, i), flags: tail };
    }
  }
  return { body: p, flags: '' };
}

function normalizeBody(body) {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') { out += c + (body[i + 1] || ''); i++; continue; }

    // 去掉 (?#注释)
    if (c === '(' && body[i + 1] === '?' && body[i + 2] === '#') {
      const end = body.indexOf(')', i + 3);
      i = end === -1 ? body.length : end;
      continue;
    }

    // (? 后面跟非语法字符 → 当作 (?: 处理
    if (c === '(' && body[i + 1] === '?') {
      const n = body[i + 2] || '';
      if (!'?:=!<>P#|'.includes(n)) {
        out += '(?:';
        i += 1;
        continue;
      }
    }

    out += c;
  }
  return out;
}

const FLAG_MAP = { i: 'i', m: 'm', s: 's', u: 'u', g: 'g', y: 'y' };

/**
 * @param {string} pattern PHP 风格正则
 * @param {string} extra 追加 flag，例如 'g'
 * @returns {RegExp|null}
 */
export function toRegExp(pattern, extra = '') {
  const { body, flags } = splitPattern(pattern);
  let f = '';
  for (const ch of flags + extra) {
    const mapped = FLAG_MAP[ch];
    if (mapped && !f.includes(mapped)) f += mapped;
  }
  try {
    return new RegExp(normalizeBody(body), f);
  } catch {
    return null;
  }
}

/** preg_match 语义：返回第一个匹配数组或 null */
export function match(pattern, subject) {
  const re = pattern instanceof RegExp ? pattern : toRegExp(pattern);
  if (!re || subject === undefined || subject === null) return null;
  return re.exec(String(subject));
}

/** preg_match 布尔语义 */
export function test(pattern, subject) {
  return match(pattern, subject) !== null;
}

/** 判断规则是否可用（避免无效正则导致规则静默失效） */
export function isValid(pattern) {
  return toRegExp(pattern) !== null;
}
