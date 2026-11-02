/**
 * xml.mjs —— 极简 XML 解析器
 *
 * 只为解析苹果CMS 资源站的 XML 接口（rss/list/video/dl/dd）而生，
 * 不追求完整的 XML 规范支持，但能正确处理 CDATA、属性、自闭合标签和注释。
 *
 * 节点结构：{ name, attrs, children, text }
 */

export function parseXml(src) {
  if (typeof src !== 'string' || !src) return null;
  const s = src.replace(/^\uFEFF/, '');
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;

  const top = () => stack[stack.length - 1];

  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt === -1) {
      top().text += s.slice(i);
      break;
    }
    if (lt > i) top().text += s.slice(i, lt);

    // 注释
    if (s.startsWith('<!--', lt)) {
      const end = s.indexOf('-->', lt + 4);
      i = end === -1 ? s.length : end + 3;
      continue;
    }
    // CDATA
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      const cdata = s.slice(lt + 9, end === -1 ? s.length : end);
      top().text += cdata;
      i = end === -1 ? s.length : end + 3;
      continue;
    }
    // 声明 / DOCTYPE / 处理指令
    if (s[lt + 1] === '?' || s[lt + 1] === '!') {
      const end = s.indexOf('>', lt);
      i = end === -1 ? s.length : end + 1;
      continue;
    }
    // 闭合标签
    if (s[lt + 1] === '/') {
      const end = s.indexOf('>', lt);
      i = end === -1 ? s.length : end + 1;
      if (stack.length > 1) stack.pop();
      continue;
    }

    // 开始标签
    const end = findTagEnd(s, lt);
    if (end === -1) { i = lt + 1; continue; }
    const raw = s.slice(lt + 1, end);
    const selfClosing = raw.trimEnd().endsWith('/');
    const body = selfClosing ? raw.trimEnd().slice(0, -1) : raw;

    const sp = body.search(/[\s]/);
    const name = (sp === -1 ? body : body.slice(0, sp)).trim();
    const attrs = sp === -1 ? {} : parseAttrs(body.slice(sp));

    const node = { name, attrs, children: [], text: '' };
    top().children.push(node);
    if (!selfClosing) stack.push(node);
    i = end + 1;
  }

  return root.children.find((n) => n.name !== '#text') || root;
}

function findTagEnd(s, from) {
  let quote = null;
  for (let i = from + 1; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '>') return i;
  }
  return -1;
}

function parseAttrs(str) {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(str))) {
    attrs[m[1]] = decodeEntities(m[3] !== undefined ? m[3] : m[4]);
  }
  return attrs;
}

function decodeEntities(str) {
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

/** 取第一个同名子节点 */
export function child(node, name) {
  if (!node) return null;
  return node.children.find((c) => c.name === name) || null;
}

/** 取所有同名子节点 */
export function children(node, name) {
  if (!node) return [];
  return node.children.filter((c) => c.name === name);
}

/** 按路径取第一个节点，如 path(root, 'list.video.dl.dd') */
export function path(node, dotted) {
  let cur = node;
  for (const seg of dotted.split('.')) {
    cur = child(cur, seg);
    if (!cur) return null;
  }
  return cur;
}

/** 节点文本（已合并 CDATA 与实体） */
export function text(node) {
  if (!node) return '';
  return decodeEntities(node.text || '').trim();
}

/** 节点属性 */
export function attr(node, name) {
  if (!node || !node.attrs) return '';
  return node.attrs[name] === undefined ? '' : node.attrs[name];
}

/** 递归拼接所有文本 */
export function allText(node) {
  if (!node) return '';
  let out = node.text || '';
  for (const c of node.children) out += allText(c);
  return decodeEntities(out).trim();
}
