/**
 * prepare.mjs —— 构建入口
 *
 * 两种情况：
 *   1. 仓库里有 PHP 源文件（save/config.php 等）→ 重新生成 lib/config.mjs 和 public/
 *   2. 只部署 edgeone/ 目录、没有 PHP 源文件 → 跳过生成，直接用已提交的产物
 *
 * 这样无论部署整个仓库还是只部署 edgeone/，构建都不会失败。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const NODE = process.execPath;

// 依次尝试「edgeone 的上级」和「edgeone 本身」，看哪个目录里有 PHP 源文件
const candidates = [resolve(HERE, '../..'), resolve(HERE, '..')];
const projectRoot = candidates.find((dir) => existsSync(join(dir, 'save', 'config.php')));

// 有 PHP 源：同步配置（save/*.php → lib/config.mjs）
if (projectRoot) {
  console.log('[prepare] 检测到 PHP 源文件：', projectRoot);
  console.log('[prepare] 同步配置 save/*.php → lib/config.mjs …');
  const result = spawnSync(NODE, [join(HERE, 'php2json.mjs'), projectRoot], {
    stdio: 'inherit',
    cwd: join(HERE, '..'),
  });
  if (result.status !== 0) {
    console.error(`[prepare] php2json.mjs 执行失败，退出码 ${result.status}`);
    process.exit(result.status || 1);
  }
} else {
  console.log('[prepare] 未检测到 PHP 源文件，跳过配置同步（沿用已提交的 lib/config.mjs）');
}

// 页面渲染始终执行：标题、SEO 都来自 lib/site.mjs，
// 没有 PHP 源时会用 templates/so.css 缓存，只重写 index.html / play.html。
console.log('[prepare] 渲染页面 public/ …');
const build = spawnSync(NODE, [join(HERE, 'build-static.mjs'), projectRoot || resolve(HERE, '..')], {
  stdio: 'inherit',
  cwd: join(HERE, '..'),
});
if (build.status !== 0) {
  console.error(`[prepare] build-static.mjs 执行失败，退出码 ${build.status}`);
  process.exit(build.status || 1);
}

console.log('[prepare] 构建完成。');
