# 智伴 1X 机器人专用 · 网易云音乐 API

基于 MIT 开源的 [`@neteasecloudmusicapienhanced/api` v4.42.0](https://www.npmjs.com/package/@neteasecloudmusicapienhanced/api) 构建的轻量部署包装。原 GitHub 仓库 `neteasecloudmusicapienhanced/api-enhanced` 已于 2026-12-11 因版权原因归档并清空代码，本仓库改用其 npm 正式发布版，保持接口与原有 Render 实例完全兼容。

## 特点
- 完全兼容机器人现有调用：`/search?keywords=...&limit=...`、`/song/url?id=...`
- `NCM_COOKIE` 环境变量自动注入会员 Cookie，支持会员 / VIP 320kbps 音质，Cookie 不进入代码库
- 新增 `/health` 健康检查端点
- 搜索缓存 60 秒、播放直链缓存 120 秒，减少网易云风控与冷启动延迟
- 仅 4 个文本文件，依赖由 npm 安装，部署快

## 部署到 Render（推荐 Blueprint 一键）
1. 打开 Render Dashboard → **New + → Blueprint** → 连接本仓库 `suyina115/api-enhanced`
2. 在环境变量填写 `NCM_COOKIE`（见下方获取方式），其余按 `render.yaml` 自动配置
3. 部署完成后访问 `https://<服务名>.onrender.com/health`，应返回 `{"ok":true,"cookie_configured":true}`

也可以手动 **New + → Web Service**：Runtime `Node`、Build `npm install --omit=dev`、Start `npm start`、Health Check Path `/health`，手动添加环境变量 `HOST=0.0.0.0` 与 `NCM_COOKIE`。

> 若部署日志出现 Node 版本 engine 警告，可在 Render 环境变量增加 `NODE_VERSION=24`。

## 获取 NCM_COOKIE
1. 浏览器登录 [music.163.com](https://music.163.com/)（需已开通会员）
2. F12 打开开发者工具 → Network → 刷新页面 → 任选一个请求 → Headers → Request Headers → 复制整行 `Cookie`
3. 至少应包含 `MUSIC_U=...`；把它原样填入 Render 的 `NCM_COOKIE`，不要提交到 GitHub

## 机器人端切换后端
刷机固件的后端地址定义在 `src_mini/ncm_api.c` 的 `NCM_BASE` 宏，将域名替换为新的 Render 地址后重新编译推送即可：

```c
#define NCM_BASE "https://<你的新服务名>.onrender.com"
```

## 关于免费层休眠
Render 免费实例约 15 分钟无请求会休眠，首次唤醒需几十秒。可用 `suyinya-server`（Cloudflare Worker）的定时任务每隔几分钟请求一次 `/health` 保活，或升级为付费实例。
