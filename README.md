<div align="center">

# 🎬 XyPlayer X4 · EdgeOne 部署版

**纯静态前台 + Node.js 云函数 —— 零服务器、零数据库，一键部署腾讯云 EdgeOne Makers**

[![Version](https://img.shields.io/badge/version-4.22.0-2693FF.svg)](https://github.com/yun1002/xyplayer-edgeone)
[![Node](https://img.shields.io/badge/Node-%3E%3D20-339933.svg)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/Platform-EdgeOne%20Makers-orange.svg)](https://www.tencentcloud.com/products/edgeone)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/yun1002/xyplayer-edgeone/pulls)

---

把原本依赖 PHP 的 XyPlayer X4 改造成「**纯静态前台 + Node.js 云函数**」架构，
可以直接部署在腾讯云 **EdgeOne Makers（原 EdgeOne Pages）** 上，**不需要服务器、不需要数据库**。

</div>

---

## 🚀 项目简介

XyPlayer X4 智能解析的 EdgeOne 原生部署版：原 PHP 项目的解析调度、云播搜索、m3u8 代理、防火墙等逻辑，全部用 Node.js 重写为云函数；页面则静态化后交给 CDN 分发。

- 🚫 **零服务器**：无 VPS、无数据库，按调用量计费
- ⚡ **全站 CDN**：静态资源边缘加速，天然抗高并发
- 🔍 **云播搜索**：并发请求多个资源站，片名直搜、秒出播放地址
- 🎞 **四套播放器**：dplayer / ckplayer / h5 / aliplayer 任选
- 🔐 **接口保护**：可选 `apiKey` 鉴权，防白嫖
- 📦 **双通道部署**：Git 仓库自动部署，或 EdgeOne CLI 直接上传

---

## 🎯 为什么改造

EdgeOne 的运行环境只有三种：

| 能力 | 运行时 | 说明 |
| :--- | :--- | :--- |
| 静态资源 | — | HTML/CSS/JS/图片直接 CDN 分发 |
| Edge Functions | 仅 JavaScript | 边缘节点执行，CPU 时间 200ms |
| Cloud Functions | Node.js 20 / Python 3.10 / Go | 云端执行，最长 120s，支持 npm |

**没有任何一种能跑 PHP。** 所以不能把原项目原样传上去，必须把 PHP 的活拆成两部分：

- **页面**（首页、播放页、4 套播放器）→ 变成静态 HTML
- **逻辑**（解析调度、云播搜索、m3u8 代理、防火墙）→ 用 Node.js 重写成云函数

本仓库就是改造结果，原 PHP 代码保持原样、互不影响。

---

## 📦 目录结构

```
edgeone/
├── edgeone.json              # 部署配置：输出目录、函数超时、rewrites、缓存头
├── package.json
├── public/                   # ★ 静态产物（构建生成，可直接部署）
│   ├── index.html            #   首页（原 so.php）
│   ├── play.html             #   播放页（原 jx.php）
│   ├── include/              #   原 include/ 下的 js、css
│   └── player/               #   dplayer / ckplayer / h5 / aliplayer（已去 PHP）
├── cloud-functions/
│   ├── api.js                # /api    ← api.php
│   └── m3u8.js               # /m3u8   ← video/m3u8.php
├── lib/
│   ├── site.mjs              # ★ 日常要改的配置都在这里（标题、线路、资源站、播放器）
│   ├── settings.mjs          # 把 site.mjs 覆盖到完整配置上，函数从这里读
│   ├── config.mjs            # 由 save/*.php 自动生成（勿手改）
│   ├── config.json           # 同上，方便查看
│   ├── yun.mjs               # 云播引擎 ← video/class.yun.php
│   ├── http.mjs              # 带 UA/Referer/随机 IP 的请求 ← GlobalBase::curl + HttpMulti
│   ├── xml.mjs               # 苹果CMS XML 解析（替代 simplexml）
│   ├── php-regex.mjs         # PHP 正则 → JS 正则
│   └── cache.mjs             # 内存缓存 ← Cache 类
├── templates/                # 静态页模板（改版式改这里）
└── tools/
    ├── php2json.mjs          # save/*.php → lib/config.mjs
    ├── build-static.mjs      # so.php/jx.php/player → public/
    └── dev-server.mjs        # 本地模拟 EdgeOne 路由
```

---

## ⚡ 快速部署

### 方式 A：Git 仓库（推荐）

1. 把本目录作为仓库根提交。**`public/` 和 `lib/config.mjs` 必须提交**——它们是构建产物，但部署时不会再生成（见下方说明）。
2. EdgeOne 控制台 → **Makers / Pages → 新建项目 → 导入 Git 仓库**。
3. 构建配置：

   | 项 | 值 |
   | :--- | :--- |
   | 框架预设 | 其他 / 静态站点 |
   | 构建命令 | `npm run build`（`package.json` 里已有，一般会自动识别） |
   | 输出目录 | `public` |
   | Node 版本 | 20.x |

4. 点部署。`cloud-functions/` 会被自动识别成函数，路由按目录名生成：

   - `cloud-functions/api.js` → `https://你的域名/api`
   - `cloud-functions/m3u8.js` → `https://你的域名/m3u8`

#### 构建命令做了什么

`npm run build` → `tools/prepare.mjs`，分两步：

| 步骤 | 有 PHP 源文件 | 只有 `edgeone/` 目录 |
| :--- | :--- | :--- |
| 同步配置 | `save/*.php` → `lib/config.mjs` | 跳过，沿用已提交的 `config.mjs` |
| 渲染页面 | 抽 `so.php` 样式、转换播放器、生成页面 | 用缓存的 `templates/so.css`，只重写 `index.html` / `play.html` |

也就是说：**即使只部署本目录，改完 `lib/site.mjs` 里的标题和 SEO 也会在构建时写进静态 HTML**，不会因为找不到 PHP 源而失效。

> [!NOTE]
> 构建日志里的 `No server-handler detected, generating routes.json for pure project` 是正常输出——它指的是「没有 SSR 服务端渲染入口」，与云函数无关。

### 方式 B：命令行直接上传文件夹 / ZIP（不用 Git）

```bash
cd edgeone                  # ★ 必须先进到 edgeone 目录
npm i -g edgeone            # 安装 EdgeOne CLI
edgeone login               # 扫码登录（选 China）
edgeone makers deploy .     # 部署当前目录
```

也可以传打包好的 zip：

```bash
edgeone makers deploy ../xyplayer-edgeone.zip -n xyplayer
```

**两个必须注意的点：**

1. **一定要在 `edgeone/` 目录里执行**。在上一层（含 `admin/`、`mov/` 的 PHP 项目根目录）执行会把整个 PHP 项目一起传上去。
2. **已存在的 Git 类型项目不能被 CLI 覆盖**。`deploy` 只能更新「直接上传」类型的项目。所以：
   - 想继续用原来那个 Git 项目 → 用方式 A（git push）
   - 想改用直接上传 → 加 `-n 新项目名`，它会自动建一个「直接上传」类型的新项目

`deploy` 会自动执行 `npm run build` 再上传，不需要你手动构建。上传内容就是当前目录（`public/` + `cloud-functions/` + `lib/`），约 2.6 MB。

> [!TIP]
> 国内节点绑定自定义域名需要 ICP 备案；先用平台分配的域名测试即可。

### 部署后自检

| 请求 | 期望 |
| :--- | :--- |
| `GET /` | 首页能否打开 |
| `GET /api?tp=site` | 返回站点配置 JSON |
| `GET /api?wd=流浪地球` | 返回搜索结果 |
| `GET /api?id=2354&flag=0&part=1` | 返回播放地址 |
| `GET /m3u8?url=<m3u8地址>` | 返回改写后的播放列表 |

---

## ⚙️ 日常配置

后台 `admin/` 没有迁移——它靠 `file_put_contents` 写 `save/config.php`，而函数环境没有可写磁盘。但**日常要改的东西只有十来项**，都集中在 `lib/site.mjs` 里，改完重新部署就生效：

```js
// lib/site.mjs
export const SITE = {
  TITLE: 'XyPlayer 智能解析 X4',        // 站点标题
  resou: '飞驰人生|流浪地球|绿皮书',      // 首页热门搜索词
  keywords: '...', description: '...',  // SEO
  sitetime: '2026/05/22 14:30:00',     // 建站时间
  parse: [ ... ],                      // 第三方解析线路（喂 m3u8 直链，可增删）
  resource: [ ... ],                   // 云播资源站（可增删）
  player: { pc: 'dplayer', wap: 'dplayer', autoplay: '1', line: '1', wapLine: '' },
  showHot: false,                      // 首页是否显示「热门搜索」区块
  links: {},                           // 友情链接 { 显示名: 地址 }，留空不显示
  copyright: '我爱云提供技术支持',        // 底部版权文字，留空不显示
  apiKey: '',                          // 接口密钥，留空不校验（见下文「接口保护」）
  notice: '...',                       // 搜索框下方的自定义说明（支持 HTML）
};
```

两个容易踩的点：

- **隐藏热门搜索**：`showHot: false`（只把 `resou` 留空不够保险，两个一起设最稳）。
- **`notice` 里写的 `<script>` 不会执行**（内容是 `innerHTML` 插进去的）。需要显示当前域名时，给元素加 `id="auto-link"`，首页会自动把它填成「接口地址：https://你的域名/?v=」。

改完：EdgeOne 控制台点「重新部署」，或者 `git push` 触发自动部署。GitHub 网页编辑器里直接改也能生效，**不需要本地 PHP 环境**。

`lib/config.mjs` 是从 `save/*.php` 生成的完整配置（含防火墙规则等），只有你改动了 PHP 后台里的高级设置时才需要重新生成。在**完整仓库**（含 `save/`）下执行：

```bash
cd edgeone
npm run sync        # 等价于 node tools/prepare.mjs
```

没有 PHP 源文件时会自动跳过，不会覆盖已有的 `config.mjs`。

### 🛡️ 接口保护

`/api` 默认和原版一样**不校验**，任何人拿到地址都能调用（`Access-Control-Allow-Origin: *`）。想防止被别人的站白嫖，在 `site.mjs` 里填一个密钥：

```js
apiKey: '你的一串随机字符',
```

生效后的规则：

| 调用方 | 结果 |
| :--- | :--- |
| 同站页面（Referer 同域） | ✅ 放行，站内不用改任何东西 |
| 带 `?key=你的密钥` | ✅ 放行，适合给外部 APP / 第三方用 |
| 跨站 Referer | ❌ 403 |
| 无 Referer 且无 key（curl、脚本） | ❌ 403 |
| `/api?tp=site` | ✅ 放行（只是站点展示配置，方便调试） |

留空则完全关闭校验，和原来一样。

### 📼 m3u8 代理要不要开

`/m3u8` 是本地化代理，能给请求补上 Referer/UA，绕开资源站的防盗链。但**默认没接**——播放页直接把源站的 m3u8 丢给播放器，原因：

- 直连不消耗函数调用和流量
- 走代理的话每个 ts 分片都要过一次 Cloud Function，一个 40 分钟的片子约 400+ 次调用

实测电影天堂、非凡资源的 m3u8 直连都能播，所以暂时不需要。真遇到返回 403 的源站，把地址换成 `https://你的域名/m3u8?url=<编码后的m3u8地址>` 即可，加密流（AES-128）和 fMP4 也支持。

### 🗄️ 为什么不上 KV 做在线后台

EdgeOne 的 KV 是**申请制**：控制台顶部「KV 存储」→「立即申请」，填理由走审核，通过后才有命名空间入口。而且 KV 只能被 **Edge Functions** 调用，本项目的解析是 **Cloud Functions**（需要 Node 的并发请求和长耗时），要读 KV 得多绕一次内部 HTTP 请求。为一个改配置的功能走审批 + 加一跳，不如直接改 `site.mjs` 划算。

---

## 💻 本地调试

```bash
cd edgeone
npm run build      # 生成配置 + 静态页
npm run dev        # http://127.0.0.1:8787
```

`dev-server.mjs` 按线上同样的规则路由：先匹配 `/api`、`/m3u8` 函数，再回落到 `public/` 静态资源，并且兼容 `/so.php`、`/jx.php`、`/api.php`、`/video/m3u8.php` 这些老地址。

---

## 🔄 功能对照

| 原功能 | 迁移状态 | 说明 |
| :--- | :--- | :--- |
| 首页搜索（so.php） | ✅ | 静态化，热门词、排行榜、粒子背景全保留 |
| 播放页（jx.php） | ✅ | 改为 `/play.html`；**云播线路与第三方解析可手动切换**，选集栏自建 |
| 第三方解析线路 | ✅ | 解析接口吃 m3u8 直链，播放页把当前集的地址拼上去；切集数、切线路都同步 |
| 解析接口 api.php | ✅ | `getnum / getparm / json / lsurl / local / link / wd / 默认` 全部实现，支持 JSONP |
| 云播引擎（class.yun.php） | ✅ | 片名搜索、按 ID 取详情、集数匹配、类型判定全部移植 |
| m3u8 本地化 | ⚠️ 备用 | `/m3u8?url=`、`?ts=`、`?bin=` 都支持（含 AES-128 加密流、fMP4）；**默认不走代理**，播放器直连源站，遇到防盗链再手动接入 |
| 4 套播放器 | ✅ | dplayer / ckplayer / h5 / aliplayer；dmplayer 需弹幕后端，已从打包中移除 |
| 防火墙（Blacklist） | ⚠️ 部分 | 匹配逻辑保留；原版命中后可执行一段 PHP，这里改为直接输出提示文本 |
| 接口密钥保护 | ✅ 新增 | `site.mjs` 的 `apiKey` 非空时生效：同站放行，外部必须带 `?key=` |
| 一次解析对接（LINK_URL） | ⚠️ 部分 | 支持 `api=1` 直连接口规则；`api=0`（先抓页取接口）未实现，当前配置里也没有这类规则 |
| 后台 admin/ | ❌ | 依赖可写文件，未迁移；日常配置改 `lib/site.mjs` |
| 影视站 mov/ | ❌ | 依赖 PHP 模板与文件缓存，未迁移 |
| 弹幕 dmku/ | ❌ | 需要 WebSocket/长连接服务，未迁移（播放器里已把弹幕接口置空） |
| 搜索排行榜持久化 | ⚠️ | 原版写 `save/top.inc.php`，这里只存在函数实例内存里，实例回收即清零，无数据时回退到后台配置的 `resou` |

---

## ⚠️ 已知限制

1. **平台页面的标题抓取会退化。** 原版靠正则抓 `<title>`/`og:title` 来拿片名，爱奇艺、腾讯视频这类页面早就改成前端渲染了，抓不到有效标题，链接解析会走不通 —— 这不是移植造成的，PHP 版今天跑也是同样结果。此时播放页会自动退回第三方解析线路，用户仍然能看。

   > [!NOTE]
   > 第三方解析线路吃的是 **m3u8 直链**，不是视频平台页面地址。所以链接解析失败时兜底喂给它的页面地址通常也没用；真正能用的是「按片名搜索 → 拿到 m3u8 → 切到解析线路」这条路。

2. **缓存是单实例内存缓存。** 同一个函数实例被复用时命中率高；实例回收后重新回源，不影响正确性。要做跨实例共享可接 EdgeOne KV。
3. **函数超时。** 云播搜索要并发请求多个资源站，`edgeone.json` 里已把 `maxDuration` 设到 60 秒（默认只有 30 秒）。
4. **接口默认无鉴权。** 原版靠 `BLACKLIST` 做域名/密码授权，当前配置里是关闭状态。公开部署前建议在 `site.mjs` 里填 `apiKey`（见上文「接口保护」），否则任何人都能白嫖你的解析接口。
5. **云播搜索比较慢。** 要并发请求多个资源站再逐个取详情，正常 3–10 秒，资源站抽风时会到 20 秒以上。播放页有 20 秒的超时提示。

---

## 🧰 常见问题排错

| 现象 | 处理 |
| :--- | :--- |
| 构建时报 `Cannot find module '../lib/xxx.mjs'` | 平台没把上层目录打进函数包。把 `lib/` 整个复制到 `cloud-functions/lib/`，再把 `api.js`、`m3u8.js` 里的 `'../lib/` 改成 `'./lib/` 即可 |
| 函数返回 504 / 超时 | 云播要并发请求多个资源站，确认 `edgeone.json` 的 `cloudFunctions.nodejs.maxDuration` 已生效（最大 120） |
| `/api` 404 | 确认 `cloud-functions/api.js` 存在且导出的是 `export default function onRequest(context)` |
| 首页能开但搜不出结果 | 资源站接口可能挂了或被墙，在 `lib/site.mjs` 的 `SITE.resource` 里添加/更换苹果CMS 资源站（`config.mjs` 里的列表会被它整体覆盖） |
| 播放页黑屏 | 打开控制台看 iframe 地址；多半是解析线路失效，改 `CONFIG.parse` 里的接口地址 |
| 改了 `site.mjs` 没生效 | ① 是否重新部署了；② 函数里必须 `import ... from '../lib/settings.mjs'`，直接 import `config.mjs` 会绕过覆盖层 |
| 构建报 `ENOENT: save/config.php` | 已修复：`tools/prepare.mjs` 找不到 PHP 源文件时会自动跳过。若仍报错，检查 `package.json` 的 `build` 是否被改回旧命令 |
| 部署成功但 `/api` 404 | 确认仓库根目录下有 `cloud-functions/`（不是 `functions/`），且文件直接在里面：`cloud-functions/api.js` |
| 首页 404 / 空白 | `public/` 没提交上去。它虽然叫"产物"，但本项目部署时不会再生成，必须入库 |

---

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源，Copyright © 2026 [yun1002](https://github.com/yun1002)。你可以自由使用、修改、分发，包括商业用途，仅需保留版权声明。

---

<div align="center">

**如果这个项目帮到了你，欢迎 ⭐ Star、🐛 提 Issue、🔀 发 PR！**

</div>
