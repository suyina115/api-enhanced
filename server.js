#!/usr/bin/env node
/**
 * 智伴 1X 机器人专用网易云音乐 API 包装服务
 * ------------------------------------------------------------
 * 基于 @neteasecloudmusicapienhanced/api v4.42.0（MIT），保持原版全部路由兼容：
 *   /search?keywords=...&limit=...     搜索歌曲
 *   /song/url?id=...                   获取 MP3 直链（会员 Cookie 自动注入）
 * 附加能力：
 *   1. /health 健康检查（Render Blueprint 可直接使用）
 *   2. 会员 Cookie 三种来源，优先级：扫码登录 > .ncm_cookie 文件 > NCM_COOKIE 环境变量
 *   3. /ncm-login 扫码登录页：网易云 App 扫一次码即可，无需手工复制 Cookie
 *   4. 搜索 / 直链短时内存缓存，降低风控概率与冷启动等待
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
const ENV_COOKIE = (process.env.NCM_COOKIE || '').trim()
const LOGIN_TOKEN = (process.env.LOGIN_TOKEN || '').trim()
const COOKIE_FILE = (process.env.NCM_COOKIE_FILE || path.join(process.cwd(), '.ncm_cookie')).trim()

// 扫码登录后写入内存，重启前一直有效
let runtimeCookie = ''
try {
  if (fs.existsSync(COOKIE_FILE)) {
    const saved = fs.readFileSync(COOKIE_FILE, 'utf8').trim()
    if (saved && saved.includes('MUSIC_U')) runtimeCookie = saved
  }
} catch (_) {}

function currentCookie() {
  return runtimeCookie || ENV_COOKIE
}

function saveCookie(value) {
  if (!value || !value.includes('MUSIC_U')) return false
  runtimeCookie = value
  try {
    fs.writeFileSync(COOKIE_FILE, value, { mode: 0o600 })
  } catch (_) {}
  return true
}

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

// 直接请求本地上游服务（内部接口用，绕过代理层）
// 上游 serveNcmApi 对所有 GET 做了 apicache('2 minutes')，会让 /login/qr/key
// 返回同一个 unikey、/login/qr/check 一直返回缓存的「等待扫码」，
// 从而拿不到 803 授权成功。加随机参数绕过该缓存。
function upstreamGet(apiPath) {
  const sep = apiPath.includes('?') ? '&' : '?'
  const realPath = apiPath + sep + '_t=' + Date.now() + Math.random().toString(36).slice(2, 7)
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: '127.0.0.1', port: INNER_PORT, path: realPath, timeout: 25000 },
      (res) => {
        const chunks = []
        res.on('data', (d) => chunks.push(d))
        res.on('end', () => {
          let body = {}
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch (_) {}
          resolve(body)
        })
      },
    )
    req.on('timeout', () => req.destroy(new Error('upstream timeout')))
    req.on('error', reject)
  })
}

const LOGIN_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>网易云会员登录 · 智伴 1X</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f6f8;color:#1f2329;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:460px;margin:0 auto;padding:28px 20px 60px}
h1{font-size:20px;margin:0 0 6px}p.sub{color:#6b7280;margin:0 0 22px;font-size:13px}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:24px;text-align:center;box-shadow:0 2px 12px rgba(0,0,0,.04)}
#qr{width:230px;height:230px;display:block;margin:0 auto 14px;background:#fafafa;border-radius:8px}
#qr img{width:230px;height:230px}
.state{font-size:14px;font-weight:600;min-height:26px;color:#374151}
.state.ok{color:#15803d}.state.err{color:#b91c1c}
ol{text-align:left;color:#4b5563;font-size:13px;padding-left:20px;margin:18px 0 0}
button{margin-top:16px;border:0;background:#e8353f;color:#fff;padding:10px 20px;border-radius:10px;font-size:14px;cursor:pointer}
button:disabled{background:#d1d5db;cursor:default}
.tip{margin-top:18px;font-size:12px;color:#9ca3af;text-align:center}
</style></head><body><div class="wrap">
<h1>网易云会员登录</h1>
<p class="sub">扫码一次，机器人就能播放你的会员歌曲。不用复制 Cookie。</p>
<div class="card">
  <div id="qr"><span style="display:block;padding-top:100px;color:#9ca3af">二维码加载中…</span></div>
  <div class="state" id="state">正在生成二维码…</div>
  <ol>
    <li>打开手机「网易云音乐」App</li>
    <li>点左上角菜单 →「扫一扫」</li>
    <li>扫描上方二维码，并在手机上点「确认登录」</li>
  </ol>
  <button id="again" disabled>重新生成二维码</button>
</div>
<div class="tip">凭据只保存在服务端，不会显示或下发到页面。</div>
</div>
<script>
var KEY='', TIMER=null, DONE=false, TOKEN=new URLSearchParams(location.search).get('token')||'';
function q(p){return p+(p.indexOf('?')>=0?'&':'?')+'token='+encodeURIComponent(TOKEN)}
function setState(t,c){var e=document.getElementById('state');e.textContent=t;e.className='state'+(c?' '+c:'')}
async function start(){
  DONE=false;clearInterval(TIMER);document.getElementById('again').disabled=true;
  setState('正在生成二维码…');
  document.getElementById('qr').innerHTML='<span style="display:block;padding-top:100px;color:#9ca3af">二维码加载中…</span>';
  try{
    var r=await fetch(q('/ncm-login/start')),j=await r.json();
    if(!j.qrimg) throw new Error(j.message||'生成失败');
    KEY=j.key;
    document.getElementById('qr').innerHTML='<img alt="网易云登录二维码" src="'+j.qrimg+'">';
    setState('请用网易云 App 扫码');
    TIMER=setInterval(check,2000);
  }catch(e){setState('二维码生成失败：'+e.message,'err');document.getElementById('again').disabled=false}
}
async function check(){
  if(!KEY||DONE)return;
  try{
    var r=await fetch(q('/ncm-login/status')+'&key='+encodeURIComponent(KEY)),j=await r.json();
    if(j.ok){DONE=true;clearInterval(TIMER);setState('登录成功，会员凭据已生效 ✔','ok');document.getElementById('again').disabled=false;document.getElementById('qr').innerHTML='<div style="padding:80px 0;font-size:40px">✔</div>';return}
    if(j.code===801)setState('等待扫码…');
    else if(j.code===802)setState('已扫码，请在手机上点「确认登录」');
    else if(j.code===800||j.code===8030){clearInterval(TIMER);setState('二维码已过期，请点下方重新生成','err');document.getElementById('again').disabled=false}
    else if(j.message)setState(j.message,'err');
  }catch(e){}
}
document.getElementById('again').onclick=start;
start();
</script></body></html>`

function loginGuard(req, res, next) {
  if (!LOGIN_TOKEN) return next()
  const supplied = (req.query.token || req.get('x-login-token') || '').trim()
  if (supplied !== LOGIN_TOKEN) return res.status(403).json({ code: 403, error: 'forbidden' })
  next()
}

function startProxy() {
  const app = express()
  app.disable('x-powered-by')

  // Render / 部署平台健康检查
  app.get('/health', (req, res) => {
    res.json({
      ok: true,
      service: 'zhiban-ncm-api',
      cookie_configured: Boolean(currentCookie()),
      cookie_source: runtimeCookie ? (ENV_COOKIE && runtimeCookie === ENV_COOKIE ? 'env' : 'qr-login') : (ENV_COOKIE ? 'env' : 'none'),
      login_page: '/ncm-login',
      uptime_sec: Math.floor(process.uptime()),
    })
  })

  // ===== 扫码登录（无需手工获取 Cookie）=====
  app.get('/ncm-login', loginGuard, (req, res) => {
    res.type('html').send(LOGIN_PAGE)
  })
  app.get('/ncm-login/start', loginGuard, async (req, res) => {
    try {
      const keyRes = await upstreamGet('/login/qr/key')
      const key = keyRes && keyRes.data && keyRes.data.unikey
      if (!key) throw new Error('无法获取登录 key')
      const qr = await upstreamGet('/login/qr/create?key=' + encodeURIComponent(key) + '&qrimg=true')
      const qrimg = qr && qr.data && qr.data.qrimg
      if (!qrimg) throw new Error('无法生成二维码')
      res.json({ key, qrimg })
    } catch (e) {
      res.status(502).json({ code: 502, message: '二维码生成失败：' + e.message })
    }
  })
  app.get('/ncm-login/status', loginGuard, async (req, res) => {
    const key = (req.query.key || '').trim()
    if (!key) return res.status(400).json({ code: 400, message: '缺少 key' })
    try {
      const j = await upstreamGet('/login/qr/check?key=' + encodeURIComponent(key))
      const code = Number(j && j.code)
      if (code === 803 && j.cookie) {
        const ok = saveCookie(j.cookie)
        if (ok) return res.json({ ok: true, message: '登录成功' })
        return res.json({ code: 803, message: '登录返回缺少 MUSIC_U，请重试' })
      }
      res.json({ code: code || 0, message: code === 801 ? '等待扫码' : code === 802 ? '待确认' : '' })
    } catch (e) {
      res.status(502).json({ code: 502, message: '状态查询失败：' + e.message })
    }
  })
  app.get('/ncm-login/state', loginGuard, (req, res) => {
    res.json({ ok: true, logged_in: Boolean(currentCookie()), source: runtimeCookie ? 'qr-login' : 'env', token_required: Boolean(LOGIN_TOKEN) })
  })

  // 自动注入会员 Cookie（仅当请求未自带 cookie 时，登录页与健康检查除外）
  app.use((req, res, next) => {
    const ck = currentCookie()
    if (ck && req.method === 'GET' && !req.path.startsWith('/ncm-login') && req.path !== '/health') {
      const u = new URL(req.url, 'http://localhost')
      if (!u.searchParams.has('cookie')) {
        u.searchParams.set('cookie', ck)
        req.url = u.pathname + u.search
      }
    }
    next()
  })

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
    console.log(`[zhiban-ncm-api] member cookie: ${currentCookie() ? 'configured' : 'NOT SET'} (scan /ncm-login to login)`)
    console.log(`[zhiban-ncm-api] login page: /ncm-login${LOGIN_TOKEN ? '?token=***' : ''}`)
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
