# 智伴 1X · 网易云音乐 API 服务

给刷机后的智伴 1X 机器人提供在线音乐搜索与 MP3 直链。基于
[@neteasecloudmusicapienhanced/api](https://www.npmjs.com/package/@neteasecloudmusicapienhanced/api)
v4.42.0（MIT）包装，保持原版全部路由兼容。

## 会员登录：不用复制 Cookie

部署后打开 **`https://<你的域名>/ncm-login`**，用手机「网易云音乐」App 的
「扫一扫」扫码并确认登录，服务端会自动拿到会员凭据并注入后续所有请求。
凭据只保存在服务端内存与本地 `.ncm_cookie` 文件，不会显示在页面上、也不会进 Git 仓库。

公开部署时建议设置 `LOGIN_TOKEN`，扫码页地址变为
`https://<你的域名>/ncm-login?token=<你设的值>`，防止别人扫码覆盖你的登录状态。

也可以沿用传统方式：直接设置环境变量 `NCM_COOKIE`（至少包含 `MUSIC_U`）。
优先级：扫码登录 > `.ncm_cookie` 文件 > `NCM_COOKIE` 环境变量。

## 接口

| 路径 | 说明 |
| --- | --- |
| `GET /health` | 健康检查，返回 `cookie_configured` / `cookie_source` |
| `GET /search?keywords=...&limit=...` | 搜索歌曲 |
| `GET /song/url?id=...` | 获取 MP3 直链（会员 Cookie 自动注入） |
| `GET /ncm-login` | 扫码登录页 |
| `GET /ncm-login/start` | 生成二维码（内部调用） |
| `GET /ncm-login/status?key=...` | 轮询扫码状态（内部调用） |
| `GET /ncm-login/state` | 查看当前登录状态 |

搜索缓存 60 秒、直链缓存 120 秒，降低风控概率；响应头带 `X-Cache: HIT/MISS`。

## 本地运行

```bash
npm install
PORT=3000 INNER_PORT=3100 npm start
```

## 部署

- **Render**：仓库已带 `render.yaml`，用 Blueprint 一键部署即可（`render.yaml` 中
  `LOGIN_TOKEN` / `NCM_COOKIE` 均为 `sync: false`，可留空后走扫码登录）。
- **任意 Node 平台**：服务监听 `PORT` 并绑定 `0.0.0.0`，`npm install && npm start` 即可。
- 部署后把域名写入机器人 `/var/upgrade/ncm_base.conf`，或用
  `switch_ncm_backend.py https://<域名>` 一键切换并实测。
