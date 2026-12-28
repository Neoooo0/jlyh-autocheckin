#!/usr/bin/env node
/**
 * 吉利银河 · 纯签到（精简版）
 * 来源：青龙脚本 jlyh.js 的 sign 功能抽出，去掉车辆控制 / MQTT / 第三方依赖
 *
 * 依赖：Node.js >= 16（只用内置 https / crypto / zlib）
 *
 * 用法：
 *   JLYH="refreshToken&hardwareDeviceId" node jlyh-sign.js
 *   或   node jlyh-sign.js "refreshToken&hardwareDeviceId"
 *
 * 签名密钥（必填，从环境变量 / 仓库 Secret 读取，不写入代码）：
 *   GEELY_USER_KEY=...  GEELY_APP_KEY=...  GEELY_GW_KEY=...
 *
 * 可选通知（有则发，无则跳过）：
 *   SERVERCHAN_KEY=xxx       Server酱 SendKey
 *   BARK_URL=https://api.day.app/xxxx    Bark 推送地址
 *
 * 退出码：0 成功 / 已签到；1 失败（便于 CI 判红）
 */

const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

// 吉利开放平台 appKey 对应的签名密钥：从环境变量读取，避免明文进入公开仓库
const SECRETS = {
  204179735: process.env.GEELY_USER_KEY || '', // 用户中心 API
  204453306: process.env.GEELY_APP_KEY || '',  // galaxy-app（签到/积分）
};
const GW_SECRET = process.env.GEELY_GW_KEY || ''; // 社区网关 galaxy-api-gw-toc
if (!SECRETS[204179735] || !SECRETS[204453306] || !GW_SECRET) {
  console.error('缺少签名密钥：请配置 GEELY_USER_KEY、GEELY_APP_KEY 与 GEELY_GW_KEY');
  process.exit(1);
}

const CRED = (process.env.JLYH || process.argv[2] || '').trim();
if (!CRED || CRED.split('&').length < 2) {
  console.error('缺少凭证：需要环境变量 JLYH=refreshToken&hardwareDeviceId');
  process.exit(1);
}
const [refreshToken, deviceSN] = CRED.split('&');

const UA = 'ALIYUN-ANDROID-UA';
let token = '';

// ---------- 工具 ----------
const now = () => new Date().toLocaleString('en-GB', { timeZone: 'Asia/Shanghai', hour12: false })
  .replace(',', '').slice(0, 16).replace(/-/g, '/');

function httpDate() {
  const d = new Date();
  const pad = (n) => ('0' + n).slice(-2);
  const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${W}, ${pad(d.getUTCDate())} ${M} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} GMT`;
}

function uuid() {
  const hex = '0123456789abcdef';
  const sec = [8, 4, 4, 4, 12];
  return sec.map((n) => Array.from({ length: n }, () => hex[Math.floor(Math.random() * 16)]).join('')).join('-');
}

function hmac(method, accept, contentMd5, contentType, date, key, nonce, timestamp, path) {
  const raw = [
    method, accept, contentMd5, contentType, date,
    `x-ca-key:${key}`, `x-ca-nonce:${nonce}`, `x-ca-timestamp:${timestamp}`, path,
  ].join('\n');
  return crypto.createHmac('sha256', SECRETS[key]).update(raw).digest('base64');
}

function baseHeaders(key, path) {
  const date = httpDate();
  const timestamp = Date.parse(date);
  const nonce = uuid();
  const host = key === 204179735 ? 'galaxy-user-api.geely.com' : 'galaxy-app.geely.com';
  return {
    host, date, timestamp, nonce,
    'date': date,
    'x-ca-nonce': nonce,
    'x-ca-key': key,
    'x-ca-timestamp': timestamp,
    'ca_version': '1',
    'token': token,
    'deviceSN': deviceSN,
    'txCookie': '',
    'appId': 'galaxy-app',
    'appVersion': '1.39.0',
    'platform': 'Android',
    'Cache-Control': 'no-cache',
    'user-agent': UA,
    'Connection': 'Keep-Alive',
    'Accept-Encoding': 'gzip',
  };
}

function request(method, host, path, key, body) {
  return new Promise((resolve, reject) => {
    const h = baseHeaders(key, path);
    const accept = 'application/json; charset=utf-8';
    const isPost = method === 'POST';

    if (key === 204179735) {
      h['usetoken'] = 'true';
      h['taenantid'] = '569001701001';
      h['svcsid'] = '';
    } else {
      h['usetoken'] = '1';
      h['x-refresh-token'] = 'true';
    }
    // GET 一律用表单 content-type（与官方 App 一致）；POST 用 json
    if (isPost) {
      h['Content-Type'] = 'application/json; charset=utf-8';
      if (key !== 204179735) {
        h['x-ca-appcode'] = 'SWGeelyCode';
        h['methodtype'] = '6';
        h['contenttype'] = 'application/json';
        h['sweet_security_info'] = '{"appVersion":"1.27.0","platform":"android"}';
      }
    } else {
      h['content-type'] = 'application/x-www-form-urlencoded; charset=utf-8';
    }
    h['accept'] = accept;
    h['x-ca-signature-headers'] = isPost
      ? 'x-ca-nonce,x-ca-key,x-ca-timestamp'
      : 'x-ca-nonce,x-ca-timestamp,x-ca-key';

    const payload = isPost ? body || '' : '';
    const md5 = isPost ? crypto.createHash('md5').update(Buffer.from(payload, 'utf8')).digest('base64') : '';
    if (isPost) h['content-md5'] = md5;
    h['x-ca-signature'] = hmac(
      method, accept, md5,
      isPost ? 'application/json; charset=utf-8' : 'application/x-www-form-urlencoded; charset=utf-8',
      h.date, key, h.nonce, h.timestamp, path,
    );
    if (isPost) {
      h['Content-Length'] = Buffer.byteLength(payload);
    }

    if (process.env.DEBUG_REQ) {
      const mask = Object.assign({}, h, { token: (h.token || '').slice(0, 6) + '***', 'x-ca-signature': '***' });
      console.log('[DEBUG] ' + method + ' ' + host + path);
      console.log('[DEBUG] headers=' + JSON.stringify(mask));
    }
    const req = https.request({ method, host, path, headers: h, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try {
          if (res.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf);
        } catch (_) {}
        const text = buf.toString('utf8');
        if (process.env.DEBUG_REQ) console.log('[DEBUG] <- ' + res.statusCode + ' ' + text.slice(0, 400));
        try { resolve(JSON.parse(text)); } catch (_) { resolve({ _raw: text, _status: res.statusCode }); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (isPost) req.write(payload);
    req.end();
  });
}

// 社区网关（galaxy-api-gw-toc.geely.com）POST 请求
// 2026-12-23 起签到新增前置条件：需先完成社区内容点赞（USER_SIGN_000026）
function gwPost(path, body) {
  return new Promise((resolve, reject) => {
    const host = 'galaxy-api-gw-toc.geely.com';
    const key = 2044533061;
    const date = httpDate();
    const timestamp = String(Date.parse(date));
    const nonce = uuid();
    const accept = 'application/json; charset=utf-8';
    const contentType = 'application/json; charset=utf-8';
    const contentMd5 = crypto.createHash('md5').update(Buffer.from(body, 'utf8')).digest('base64');
    const headerNames = ['token', 'x-ca-appcode', 'x-ca-key', 'x-ca-nonce', 'x-ca-timestamp'];
    const headerValues = {
      token, 'x-ca-appcode': 'SWGeelyCode', 'x-ca-key': String(key),
      'x-ca-nonce': nonce, 'x-ca-timestamp': timestamp,
    };
    const raw = `POST\n${accept}\n${contentMd5}\n${contentType}\n${date}\n` +
      headerNames.map((n) => `${n}:${headerValues[n]}\n`).join('') + path;
    const signature = crypto.createHmac('sha256', GW_SECRET).update(raw).digest('base64');
    const h = {
      host, date, 'x-ca-signature': signature, 'x-ca-appcode': 'SWGeelyCode',
      'x-ca-nonce': nonce, 'x-ca-key': String(key), 'x-ca-timestamp': timestamp,
      'x-ca-signature-headers': headerNames.join(','), token, ca_version: '1',
      accept, usetoken: '1', 'content-md5': contentMd5, 'x-refresh-token': 'true',
      'user-agent': UA, deviceSN, txCookie: '', appId: 'galaxy-app',
      appVersion: '1.55.0', platform: 'Android', 'Cache-Control': 'no-cache',
      'content-type': contentType,
      sweet_security_info: '{"appVersion":"1.27.0","platform":"android"}',
      methodType: '3', use_security: 'true',
      gl_dev_id: deviceSN, gl_dev_model: 'Android', gl_dev_brand: 'Android',
      gl_dev_platform: 'android', gl_app_version: '1.55.0', gl_os_version: '16', gl_app_build: '155000155',
      'Content-Length': Buffer.byteLength(body),
    };
    const req = https.request({ method: 'POST', host, path, headers: h, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try { if (res.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf); } catch (_) {}
        const text = buf.toString('utf8');
        try { resolve(JSON.parse(text)); } catch (_) { resolve({ _raw: text, _status: res.statusCode }); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// 从社区内容项提取 (id, kind, upvoted)
function extractContent(item) {
  if (!item) return null;
  let id = '', kind = '';
  for (const k of ['dynamic', 'longtext', 'video', 'article']) {
    if (item[k] && item[k].id) { id = item[k].id; kind = k; break; }
  }
  if (!id && item.id) { id = item.id; kind = 'direct'; }
  return id ? { id: String(id), kind, upvoted: item.isUpvote === true } : null;
}

// 社区内容点赞：多页扫描列表，优先挑未点赞的（dynamic / longtext / video）逐个尝试，直至成功
// 2026-12-28：第 1 页内容可能被历次签到点完，改为多页 + 多候选兜底
async function communityLike() {
  try {
    const listPath = '/app/v1/channel/queryContent';
    const fresh = [];     // 未点赞，优先
    const fallback = [];  // 已点赞/状态不明，兜底
    let totalItems = 0, upvotedCount = 0, pages = 1;

    for (let pageNum = 1; pageNum <= 9; pageNum++) {
      const list = await gwPost(listPath, JSON.stringify({ channelId: 1111, pageNum, pageSize: 10 }));
      if (!list || Number(list.code) !== 0) {
        console.warn(`⚠️ ${now()} 社区内容列表获取失败（第 ${pageNum} 页）：${JSON.stringify(list).slice(0, 200)}`);
        break;
      }
      const d = list.data || {};
      pages = Number(d.pages) || pages;
      const blocks = d.list || [];
      for (const block of blocks) {
        for (const item of (block.communityContents || [])) {
          const c = extractContent(item);
          if (!c) continue;
          totalItems++;
          if (c.upvoted) { upvotedCount++; fallback.push(c); }
          else fresh.push(c);
        }
      }
      console.log(`ℹ️ ${now()} 社区列表第 ${pageNum}/${pages} 页：blocks=${blocks.length} 累计内容=${totalItems} 未点赞=${fresh.length} 已点赞=${upvotedCount}`);
      if (fresh.length >= 5 || pageNum >= pages) break;
    }

    const targets = fresh.concat(fallback).slice(0, 10);
    if (!targets.length) {
      console.warn(`⚠️ ${now()} 社区列表未提取到任何可点赞内容`);
      return false;
    }
    const likePath = '/h5/v1/square/content/createUpvote';
    for (const t of targets) {
      const r = await gwPost(likePath, JSON.stringify({ id: t.id }));
      const valueFalse = r && r.data && String(r.data.value) === 'false';
      if (r && Number(r.code) === 0 && !valueFalse) {
        console.log(`👍 ${now()} 社区内容点赞成功（${t.kind} id=${t.id}${t.upvoted ? ' 原状态已点赞' : ''}）`);
        return true;
      }
      console.log(`ℹ️ ${now()} 点赞 ${t.kind} id=${t.id} 未成功：${JSON.stringify(r).slice(0, 160)}，尝试下一个`);
    }
    console.error(`❌ ${now()} 尝试 ${targets.length} 条社区内容均点赞失败`);
    return false;
  } catch (e) {
    console.warn(`⚠️ ${now()} 社区点赞异常（将继续尝试签到）：${e && e.message ? e.message : e}`);
    return false;
  }
}

// ---------- 业务 ----------
async function refresh() {
  const path = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const r = await request('GET', 'galaxy-user-api.geely.com', path, 204179735);
  if (r && r.code === 'success' && r.data && r.data.centerTokenDto) {
    token = r.data.centerTokenDto.token;
    return true;
  }
  console.error(`❌ 刷新 token 失败：${(r && (r.message || r.msg)) || JSON.stringify(r)}`);
  return false;
}

const signedState = () => request('GET', 'galaxy-app.geely.com', '/app/v1/sign/state', 204453306);
const signedAdd = () => request('POST', 'galaxy-app.geely.com', '/app/v1/sign/add', 204453306, JSON.stringify({ signType: 0 }));
const points = () => request('GET', 'galaxy-app.geely.com', '/h5/v1/points/get', 204453306);

async function notify(title, content) {
  const tasks = [];
  if (process.env.SERVERCHAN_KEY) {
    const body = new URLSearchParams({ title, desp: content }).toString();
    tasks.push(new Promise((res) => {
      const req = https.request({
        method: 'POST', host: 'sctapi.ftqq.com',
        path: `/${process.env.SERVERCHAN_KEY}.send`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
      }, (r) => { r.resume(); r.on('end', res); });
      req.on('error', () => res());
      req.end(body);
    }));
  }
  if (process.env.BARK_URL) {
    const base = process.env.BARK_URL.replace(/\/$/, '');
    tasks.push(new Promise((res) => {
      const req = https.request({
        method: 'POST', host: new URL(base).host, path: `${new URL(base).pathname}/${encodeURIComponent(title)}/${encodeURIComponent(content)}`,
      }, (r) => { r.resume(); r.on('end', res); });
      req.on('error', () => res());
      req.end();
    }));
  }
  if (tasks.length) await Promise.all(tasks);
}

(async () => {
  console.log(`⌛️ ${now()} 吉利银河签到开始`);
  if (!(await refresh())) process.exit(1);

  const st = await signedState();
  let msg;
  if (st && Number(st.code) === 0 && st.data === true) {
    console.log(`✅ ${now()} 今日已签到，跳过`);
    msg = '今日已签到（无重复提交）';
  } else {
    if (!st || Number(st.code) !== 0) {
      console.warn(`⚠️ ${now()} 签到状态查询异常：${JSON.stringify(st)}，尝试直接签到`);
    }
    // 2026-12-23 起签到前置要求完成社区内容点赞，先点赞再签到
    await communityLike();
    let r = await signedAdd();
    if (r && r.code === 'USER_SIGN_000026') {
      // 首次点赞未生效或选中内容已点赞过，再补一次点赞后重试
      console.warn(`⚠️ ${now()} 签到要求社区点赞，补点赞后重试`);
      await communityLike();
      r = await signedAdd();
    }
    if (r && Number(r.code) === 0) {
      console.log(`✅ ${now()} 签到成功`);
      msg = '签到成功';
    } else if (r && r.code === 'USER_SIGN_000012') {
      // 服务端幂等返回，等同于已签到（状态查询异常时的兜底）
      console.log(`✅ ${now()} 今日已签到（服务端返回）`);
      msg = '今日已签到（无重复提交）';
    } else {
      console.error(`❌ ${now()} 签到失败：${JSON.stringify(r)}`);
      await notify('吉利银河签到失败', JSON.stringify(r).slice(0, 300));
      process.exit(1);
    }
  }

  const p = await points();
  if (p && Number(p.code) === 0) {
    console.log(`💰 ${now()} 当前积分：${p.data.availablePoints}`);
    msg += `，当前积分 ${p.data.availablePoints}`;
  } else {
    console.warn(`⚠️ ${now()} 积分查询失败（不影响签到）：${JSON.stringify(p)}`);
  }
  // 多点 cron 下每天会执行多次，只在真正签到时推送，避免重复通知
  if (msg.startsWith('签到成功')) {
    await notify('吉利银河签到', `${msg}\n${now()}`);
  } else {
    console.log(`ℹ️ ${now()} 今日已签到，不重复推送通知`);
  }
})();
