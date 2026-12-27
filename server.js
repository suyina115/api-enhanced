#!/usr/bin/env node
/**
 * 智伴 1X 机器人专用网易云音乐 API 包装服务
 * ------------------------------------------------------------
 * 基于 @neteasecloudmusicapienhanced/api v4.42.0（MIT），保持原版全部路由兼容：
 *   /search?keywords=...&limit=...     搜索歌曲
 *   /song/url?id=...                   获取 MP3 直链（会员 Cookie 自动注入）
 * 附加能力：
 *   1. /health 健康检查（Render Blueprint 可直接使用）
 *   2. NCM_COOKIE 环境变量自动注入，Cookie 不落代码库
 *   3. 搜索 / 直链短时内存缓存，降低风控概率与冷启动等待
 */
require('dotenv').config()
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const express = require('express')

const PKG_DIR = path.dirname(
  require.resolve('@neteasecloudmusicapienhanced/api/package.json'),
)
const PORT = Number(process.env.PORT || 3000)
const HOST = process.env.HOST || '0.0.0.0'
const INNER_PORT = Number(process.env.INNER_PORT || 3100)
const NCM_COOKIE = (process.env.NCM_COOKIE || '').trim()

// 与上游 app.js 保持一致：初始化匿名 token 与加密公钥
async function initUpstream() {
  const tmp = os.tmpdir()
  const tokenPath = path.resolve(tmp, 'anonymous_token')
  if (!fs.existsSync(tokenPath)) fs.writeFileSync(tokenPath, '', 'utf-8')
  const generateConfig = require(path.join(PKG_DIR, 'generateConfig'))
  await generateConfig()
  const { serveNcmApi } = require(path.join(PKG_DIR, 'server'))
  return serveNcmApi({
    port: INNER_PORT,
    host: '127.0.0.1',
    checkVersion: false,
  })
}

function startProxy() {
  const app = express()
  app.disable('x-powered-by')

  // Render 健康检查
  app.get('/health', (req, res) => {
    res.json({
      ok: true,
      service: 'zhiban-ncm-api',
      cookie_configured: Boolean(NCM_COOKIE),
      uptime_sec: Math.floor(process.uptime()),
    })
  })

  // 自动注入会员 Cookie（仅当请求未自带 cookie 时）
  if (NCM_COOKIE) {
    app.use((req, res, next) => {
      if (req.method === 'GET') {
        const u = new URL(req.url, 'http://localhost')
        if (!u.searchParams.has('cookie')) {
          u.searchParams.set('cookie', NCM_COOKIE)
          req.url = u.pathname + u.search
        }
      }
      next()
    })
  }

  // 针对机器人的轻量内存缓存：搜索 60s，直链 120s（远小于直链有效期）
  const CACHE_TTL = { '/search': 60000, '/song/url': 120000 }
  const cache = new Map()
  app.use((req, res, next) => {
    const ttl = CACHE_TTL[req.path]
    if (!ttl || req.method !== 'GET') return next()
    const key = req.url
    const hit = cache.get(key)
    if (hit && Date.now() - hit.t < ttl) {
      res.set('Content-Type', 'application/json; charset=utf-8')
      res.set('X-Cache', 'HIT')
      return res.send(hit.body)
    }
    res.set('X-Cache', 'MISS')
    res.__cache = { key, ttl }
    next()
  })

  // 原样转发到上游 Express 服务（保留 method / query / body / headers）
  app.use((req, res) => {
    const headers = Object.assign({}, req.headers, {
      host: '127.0.0.1:' + INNER_PORT,
    })
    const upstream = http.request(
      { host: '127.0.0.1', port: INNER_PORT, path: req.url, method: req.method, headers },
      (up) => {
        const chunks = []
        up.on('data', (d) => chunks.push(d))
        up.on('end', () => {
          const body = Buffer.concat(chunks)
          if (res.__cache && up.statusCode === 200) {
            if (cache.size > 400) {
              const now = Date.now()
              for (const [k, v] of cache) if (now - v.t > 300000) cache.delete(k)
            }
            cache.set(res.__cache.key, { t: Date.now(), body })
          }
          const outHeaders = Object.assign({}, up.headers)
          delete outHeaders['transfer-encoding']
          res.writeHead(up.statusCode, outHeaders)
          res.end(body)
        })
      },
    )
    upstream.on('error', (err) => {
      if (!res.headersSent) {
        res.status(502).json({ code: 502, error: 'upstream_unavailable', message: err.message })
      }
    })
    req.pipe(upstream)
  })

  app.listen(PORT, HOST, () => {
    console.log(`[zhiban-ncm-api] listening on http://${HOST}:${PORT} (upstream ${INNER_PORT})`)
    console.log(`[zhiban-ncm-api] member cookie: ${NCM_COOKIE ? 'configured' : 'NOT SET'}`)
  })
}

async function main() {
  await initUpstream()
  startProxy()
}

main().catch((err) => {
  console.error('[zhiban-ncm-api] startup failed:', err)
  process.exit(1)
})
