/**
 * php2json —— 把 XyPlayer 的 PHP 配置文件（var_export 风格数组）转成 JSON / ESM 模块
 *
 * 用法：node edgeone/tools/php2json.mjs
 * 输出：edgeone/lib/config.json、edgeone/lib/config.mjs
 *
 * 只支持本项目配置里出现的语法：array(...)、[...]、'字符串'、"字符串"、数字、NULL/true/false
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// 默认认为 edgeone/ 与 save/ 同级；也可显式传入 PHP 项目根目录
const PROJECT = process.argv[2] ? resolve(process.argv[2]) : resolve(HERE, '../..');
const OUT_DIR = resolve(HERE, '../lib');

/* ----------------------------- PHP 字面量解析 ----------------------------- */

class Parser {
  constructor(src) {
    this.s = src;
    this.i = 0;
  }

  error(msg) {
    throw new Error(`${msg} @${this.i}: ${JSON.stringify(this.s.slice(this.i, this.i + 40))}`);
  }

  skip() {
    for (;;) {
      const c = this.s[this.i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { this.i++; continue; }
      // 行注释
      if (c === '/' && this.s[this.i + 1] === '/') {
        while (this.i < this.s.length && this.s[this.i] !== '\n') this.i++;
        continue;
      }
      if (c === '#') {
        while (this.i < this.s.length && this.s[this.i] !== '\n') this.i++;
        continue;
      }
      // 块注释
      if (c === '/' && this.s[this.i + 1] === '*') {
        const end = this.s.indexOf('*/', this.i + 2);
        this.i = end === -1 ? this.s.length : end + 2;
        continue;
      }
      return;
    }
  }

  // 找到 `<?php` 之后的 `$VAR=` 位置，返回该变量值的解析结果
  parseAssignment(varName) {
    const re = new RegExp(`\\$${varName}\\s*=\\s*`);
    const m = re.exec(this.s);
    if (!m) throw new Error(`未找到变量 $${varName}`);
    this.i = m.index + m[0].length;
    return this.parseValue();
  }

  parseValue() {
    this.skip();
    const c = this.s[this.i];

    if (c === '[') return this.parseArray('[', ']');
    if (c === "'" || c === '"') return this.parseString(c);

    // array ( ... )
    if (/[a-zA-Z_]/.test(c)) {
      const word = this.readWord();
      const lower = word.toLowerCase();
      if (lower === 'array') {
        this.skip();
        if (this.s[this.i] !== '(') this.error('array 后缺少 (');
        return this.parseArray('(', ')');
      }
      if (lower === 'null') return null;
      if (lower === 'true') return true;
      if (lower === 'false') return false;
      this.error(`未知标识符 ${word}`);
    }

    if (c === '-' || c === '+' || /[0-9]/.test(c)) {
      return this.parseNumber();
    }

    this.error('无法解析的值');
  }

  readWord() {
    const start = this.i;
    while (this.i < this.s.length && /[A-Za-z0-9_]/.test(this.s[this.i])) this.i++;
    return this.s.slice(start, this.i);
  }

  parseNumber() {
    const start = this.i;
    if (this.s[this.i] === '-' || this.s[this.i] === '+') this.i++;
    while (this.i < this.s.length && /[0-9.eE+\-]/.test(this.s[this.i])) this.i++;
    const raw = this.s.slice(start, this.i);
    const n = Number(raw);
    if (Number.isNaN(n)) this.error(`数字格式错误 ${raw}`);
    return n;
  }

  parseString(quote) {
    this.i++; // 跳过开引号
    let out = '';
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === '\\') {
        const n = this.s[this.i + 1];
        // PHP 单引号只认 \\ 和 \'，双引号多一些转义
        if (n === '\\') { out += '\\'; this.i += 2; continue; }
        if (n === quote) { out += quote; this.i += 2; continue; }
        if (quote === '"') {
          const map = { n: '\n', r: '\r', t: '\t', v: '\v', f: '\f', e: '\x1b', '"': '"', '\\': '\\', $: '$' };
          if (n in map) { out += map[n]; this.i += 2; continue; }
          out += '\\' + n; this.i += 2; continue;
        }
        out += '\\' + n; this.i += 2; continue;
      }
      if (c === quote) { this.i++; return out; }
      out += c;
      this.i++;
    }
    this.error('字符串未闭合');
  }

  parseArray(open, close) {
    if (this.s[this.i] !== open) this.error(`期望 ${open}`);
    this.i++;
    const pairs = [];
    for (;;) {
      this.skip();
      if (this.s[this.i] === close) { this.i++; break; }
      if (this.i >= this.s.length) this.error('数组未闭合');

      const first = this.parseValue();
      this.skip();

      if (this.s[this.i] === '=' && this.s[this.i + 1] === '>') {
        this.i += 2;
        const val = this.parseValue();
        pairs.push([first, val]);
      } else {
        pairs.push([null, first]);
      }

      this.skip();
      if (this.s[this.i] === ',') { this.i++; continue; }
      if (this.s[this.i] === close) { this.i++; break; }
      this.error('数组元素之间缺少逗号');
    }
    return toJs(pairs);
  }
}

// PHP 的 list（键为 0..n-1 连续整数）→ JS 数组；其余 → 对象（保持原始顺序）
function toJs(pairs) {
  const keys = [];
  let seq = 0;
  let isList = true;

  for (const [k] of pairs) {
    if (k === null) {
      keys.push(seq++);
    } else if (typeof k === 'number') {
      keys.push(k);
      seq = Math.max(seq, k + 1);
    } else {
      isList = false;
      break;
    }
  }

  if (isList && keys.length === pairs.length && keys.every((k, i) => k === i)) {
    return pairs.map(([, v]) => v);
  }

  const obj = {};
  let auto = 0;
  for (const [k, v] of pairs) {
    let key;
    if (k === null) key = String(auto++);
    else if (typeof k === 'number') { key = String(k); auto = Math.max(auto, k + 1); }
    else key = String(k);
    obj[key] = v;
  }
  return obj;
}

function parseFile(file, varName) {
  const src = readFileSync(file, 'utf8');
  return new Parser(src).parseAssignment(varName);
}

/* ---------------------------------- 主流程 --------------------------------- */

const files = [
  ['save/config.php', 'CONFIG'],
  ['save/yun.config.php', 'YUN_CONFIG'],
  ['save/yun.data.php', 'YUN_DATA'],
  ['save/yun.match.php', 'YUN_MATCH'],
];

// 没有 PHP 源文件（例如只部署了 edgeone/ 目录）就直接跳过，
// 绝不能写出空配置把已提交的 lib/config.mjs 覆盖掉。
const missing = files.filter(([rel]) => !existsSync(resolve(PROJECT, rel)));
if (missing.length) {
  console.log(`[php2json] 未找到 PHP 源文件（${missing.map(([r]) => r).join('、')}），跳过生成。`);
  console.log('[php2json] 保留现有 lib/config.mjs，不做任何修改。');
  process.exit(0);
}

const out = {};
for (const [rel, name] of files) {
  const abs = resolve(PROJECT, rel);
  try {
    out[name] = parseFile(abs, name);
    console.log(`✔ ${rel} → $${name}`);
  } catch (err) {
    console.error(`✘ ${rel} 解析失败：${err.message}`);
    process.exitCode = 1;
  }
}

mkdirSync(OUT_DIR, { recursive: true });

writeFileSync(resolve(OUT_DIR, 'config.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');

const banner = `// 该文件由 tools/php2json.mjs 自动生成，请勿手工修改。
// 修改配置请改 save/*.php 后重新执行：node edgeone/tools/php2json.mjs
/* eslint-disable */
`;

writeFileSync(
  resolve(OUT_DIR, 'config.mjs'),
  `${banner}export const CONFIG = ${JSON.stringify(out.CONFIG, null, 2)};\n\n` +
  `export const YUN_CONFIG = ${JSON.stringify(out.YUN_CONFIG, null, 2)};\n\n` +
  `export const YUN_DATA = ${JSON.stringify(out.YUN_DATA, null, 2)};\n\n` +
  `export const YUN_MATCH = ${JSON.stringify(out.YUN_MATCH, null, 2)};\n\n` +
  `export default { CONFIG, YUN_CONFIG, YUN_DATA, YUN_MATCH };\n`,
  'utf8'
);

console.log('\n已输出：edgeone/lib/config.json、edgeone/lib/config.mjs');
