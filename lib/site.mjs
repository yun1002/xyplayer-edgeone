/**
 * site.mjs —— 站点常用配置（★ 日常要改的都在这个文件里）
 *
 * 为什么单独拆出来：
 *   lib/config.mjs 是从 save/*.php 自动生成的（595 行，含大量 base64），
 *   手改容易被下次生成覆盖，也不好看。这里只放最常改的十来项，
 *   由 lib/settings.mjs 覆盖到完整配置上，改完重新部署即可生效。
 *
 * 改完记得重新部署（EdgeOne 控制台点一下，或 git push 触发自动部署）。
 */

export const SITE = {
  /* ------------------------------ 站点信息 ------------------------------ */

  // 站点标题：浏览器标题栏 + 首页大字
  TITLE: '我爱云影视',

  // SEO 关键词（逗号分隔）
  keywords:
    'vip视频解析,vip视频在线解析,vip解析,万能vip视频解析,vip视频全能解析,vip视频,手机vip视频解析,手机在线解析vip视频,优酷vip解析,爱奇艺vip解析,腾讯vip解析,乐视vip解析,芒果vip解析',

  // SEO 描述
  description:
    'XyPlayer 智能解析为您免费解析主流视频网站的VIP视频,支持爱奇艺、腾讯、优酷、乐视、芒果、搜狐、PPTV等等，可搜索最新的免费福利视频、电影和电视剧资源，欢迎使用！',

  // 建站时间：首页底部"已运行 x 年 x 天"从这里算
  sitetime: '2026/10/22 14:30:00',

  // 首页热门搜索词，竖线分隔（搜索量统计为空时用它兜底）
  // 留空 + showHot: false，首页就完全不显示「热门搜索」那一行
  resou: '',

  // 是否在首页显示「热门搜索」区块
  showHot: false,

  /* ------------------------------ 解析线路 ------------------------------ */
  // 播放页上的「第三方解析」标签。
  // 这类接口吃的是 **m3u8 直链**（不是视频平台页面地址），播放页会把
  // 「当前这一集」的 m3u8 地址拼在 url 后面交给它播放，切换集数时也跟着换。
  // 所以按片名搜索出来的片子同样能切过去。
  //
  // off: '1' 启用 / '0' 停用（停用后播放页不显示这个标签）
  parse: [
    { name: '解析线路', url: 'https://6642.zabc.net/art/?url=', off: '1' },
  ],

  /* ------------------------------ 云播资源站 ------------------------------ */
  // 苹果CMS 标准的资源站接口（搜索片名 → 拿播放地址）
  // type: '0' 用 ?wd= 传参；'1' 用 /wd/ 路径传参
  resource: [
    {
      off: '1',
      name: '西瓜资源',
      url: 'https://xgzy8.tv/api.php/provide/vod/from/xiguam3u8/at/json/',
      type: '0',
    },
    {
      off: '1',
      name: '电影天堂',
      url: 'https://api.dyttcj.com/api.php/provide/vod/at/xml/',
      type: '0',
    },
    {
      off: '1',
      name: '非凡资源',
      url: 'http://api.ffzyapi.com/api.php/provide/vod/from/ffm3u8/at/xml/',
      type: '0',
    },
    {
      off: '1',
      name: '360资源',
      url: 'https://360zyzz.com/api.php/provide/vod/at/xml/',
      type: '0',
    },
    {
      off: '1',
      name: '魔都资源',
      url: 'https://www.mdzyapi.com/api.php/provide/vod/at/xml/',
      type: '0',
    },
  ],

  /* ------------------------------- 播放器 ------------------------------- */
  // player 可选：dplayer / ckplayer / h5 / aliplayer
  //   dmplayer 已从打包中移除——它的播放动作挂在弹幕接口 /dmku?ac=getdate 的回调里，
  //   弹幕后端没迁移，选它只会得到一个不播放的空壳。
  // autoplay: '1' 自动播放 / '0' 不自动
  // line / wapLine: 默认用第几条解析线路（从 1 开始，对应上面 parse 的顺序）
  //                 wapLine 留空则与 line 相同
  player: {
    pc: 'dplayer',
    wap: 'dplayer',
    autoplay: '1',
    line: '1',
    wapLine: '',
  },

  /* ------------------------------ 接口保护 ------------------------------ */
  // 留空 = /api 不校验，任何人都能调用（默认，和原版一致）
  // 填了之后：同站页面照常使用；外部调用必须带 ?key=你的密钥
  // 想对外开放接口又不想被白嫖时再开
  apiKey: '',

  /* ------------------------------ 底部信息 ------------------------------ */

  // 友情链接：显示在首页底部，格式 { 显示名: 链接地址 }
  // 留空对象 {} 就不显示这一行
  // 注意：原配置里的「影视大全 → mov」指向影视站模块，EdgeOne 版没有迁移，已去掉
  links: {},

  // 底部版权文字，留空则不显示
  copyright: '我爱云提供技术支持',

  /* ---------------------------- 首页自定义说明 ---------------------------- */
  // 支持 HTML，显示在搜索框下方；留空则不显示
  //
  // 注意：这里写的 <script> 不会执行（内容是 innerHTML 插进去的）。
  // 需要显示当前域名时，给元素加 id="auto-link"，
  // 首页会自动把它的 href 和文字填成「接口地址：https://你的域名/?v=」
  notice: [
    '<a id="auto-link" target="_blank" style="color:#50b2c8; font-family:verdana; text-decoration: none;">',
    '接口地址：本网站地址/?v=',
    '</a><br/><br/>',
    '<font face="verdana" style="color:#50b2c8;">',
    '我寄相思向远天<br/>爱深如梦绕心间<br/>海遥难隔情无限<br/>云卷云舒盼君还',
    '</font>',
  ].join('\n'),
};

export default SITE;
