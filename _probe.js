#!/usr/bin/env node
// 临时探测脚本：确定社区点赞接口，跑完即删
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

const SECRETS = {
  204179735: process.env.GEELY_USER_KEY || '',
  204453306: process.env.GEELY_APP_KEY || '',
  204179770: process.env.GEELY_SQUARE_KEY || '',
};
const CRED = (process.env.JLYH || '').trim();
const [refreshToken, deviceSN] = CRED.split('&');
const UA = 'ALIYUN-ANDROID-UA';
let token = '';

function httpDate() {
  const d = new Date();
  const pad = (n) => ('0' + n).slice(-2);
  const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${W}, ${pad(d.getUTCDate())} ${M} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} GMT`;
}
function uuid() {
  const hex = '0123456789abcdef';
  return [8, 4, 4, 4, 12].map((n) => Array.from({ length: n }, () => hex[Math.floor(Math.random() * 16)]).join('')).join('-');
}
function hmac(method, accept, contentMd5, contentType, date, key, nonce, timestamp, path) {
  const raw = [method, accept, contentMd5, contentType, date,
    `x-ca-key:${key}`, `x-ca-nonce:${nonce}`, `x-ca-timestamp:${timestamp}`, path].join('\n');
  return crypto.createHmac('sha256', SECRETS[key]).update(raw).digest('base64');
}
function request(method, host, path, key, body) {
  return new Promise((resolve) => {
    const date = httpDate();
    const timestamp = Date.parse(date);
    const nonce = uuid();
    const accept = 'application/json; charset=utf-8';
    const isPost = method === 'POST';
    const h = {
      host, date, 'date': date, 'x-ca-nonce': nonce, 'x-ca-key': key, 'x-ca-timestamp': timestamp,
      ca_version: '1', token, deviceSN, txCookie: '', appId: 'galaxy-app', appVersion: '1.39.0',
      platform: 'Android', 'Cache-Control': 'no-cache', 'user-agent': UA,
      Connection: 'Keep-Alive', 'Accept-Encoding': 'gzip', accept,
    };
    if (key === 204179735) {
      h['usetoken'] = 'true'; h['taenantid'] = '569001701001'; h['svcsid'] = '';
    } else {
      h['usetoken'] = '1'; h['x-refresh-token'] = 'true';
      if (isPost) {
        h['x-ca-appcode'] = 'SWGeelyCode'; h['methodtype'] = '6';
        h['contenttype'] = 'application/json';
        h['sweet_security_info'] = '{"appVersion":"1.27.0","platform":"android"}';
      }
    }
    const payload = isPost ? body || '' : '';
    const md5 = isPost ? crypto.createHash('md5').update(Buffer.from(payload, 'utf8')).digest('base64') : '';
    if (isPost) { h['Content-Type'] = 'application/json; charset=utf-8'; h['content-md5'] = md5; }
    else { h['content-type'] = 'application/x-www-form-urlencoded; charset=utf-8'; }
    h['x-ca-signature-headers'] = isPost ? 'x-ca-nonce,x-ca-key,x-ca-timestamp' : 'x-ca-nonce,x-ca-timestamp,x-ca-key';
    h['x-ca-signature'] = hmac(method, accept, md5,
      isPost ? 'application/json; charset=utf-8' : 'application/x-www-form-urlencoded; charset=utf-8',
      date, key, nonce, timestamp, path);
    if (isPost) h['Content-Length'] = Buffer.byteLength(payload);
    const req = https.request({ method, host, path, headers: h, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try { if (res.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf); } catch (_) {}
        const text = buf.toString('utf8');
        try { resolve({ status: res.statusCode, json: JSON.parse(text) }); }
        catch (_) { resolve({ status: res.statusCode, raw: text.slice(0, 300) }); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ error: e.message }));
    if (isPost) req.write(payload);
    req.end();
  });
}
const brief = (r) => r.error ? `ERR ${r.error}` : `HTTP ${r.status} ${JSON.stringify(r.json || r.raw).slice(0, 260)}`;

(async () => {
  console.log('=== PROBE START ===');
  console.log('secrets set:', Object.entries(SECRETS).map(([k, v]) => `${k}:${v ? 'OK' : 'MISSING'}`).join(' '));
  const rf = await request('GET', 'galaxy-user-api.geely.com',
    `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`, 204179735);
  if (!(rf.json && rf.json.code === 'success' && rf.json.data && rf.json.data.centerTokenDto)) {
    console.log('REFRESH FAIL', brief(rf)); return;
  }
  token = rf.json.data.centerTokenDto.token;
  console.log('REFRESH OK, token len=', token.length);

  // 1) 基线：积分（现有 key 204453306）
  console.log('--- points(204453306) ---', brief(await request('GET', 'galaxy-app.geely.com', '/h5/v1/points/get', 204453306)));
  // 2) 签到状态
  console.log('--- sign/state ---', brief(await request('GET', 'galaxy-app.geely.com', '/app/v1/sign/state', 204453306)));

  // 3) 社区文章列表候选（探测哪些路径存在）
  const listCandidates = [
    ['POST', '/h5/v1/square/content/page', 204179770, JSON.stringify({ columns: [], pageSize: 10, orders: [], pageNum: 1 })],
    ['POST', '/h5/v1/square/dynamic/page', 204179770, JSON.stringify({ columns: [], pageSize: 10, orders: [], pageNum: 1 })],
    ['GET', '/h5/v1/square/content/page', 204179770, null],
    ['GET', '/h5/v1/square/content/list', 204179770, null],
    ['POST', '/h5/v1/mine/myPublish/content/page', 204179770, JSON.stringify({ columns: [], pageSize: 20, orders: [], pageNum: 1 })],
    ['POST', '/h5/v1/square/content/list', 204179770, JSON.stringify({ columns: [], pageSize: 10, orders: [], pageNum: 1 })],
  ];
  for (const [m, p, k, b] of listCandidates) {
    console.log(`--- list ${m} ${p} (${k}) ---`, brief(await request(m, 'galaxy-app.geely.com', p, k, b)));
  }

  // 4) 点赞接口候选（用不存在的 id=0，仅看接口是否存在与业务报错）
  const likeBody = JSON.stringify({ needCache: '0', id: '0' });
  for (const p of ['/h5/v1/square/content/upvote', '/h5/v1/square/content/cancelUpvote', '/h5/v1/square/dynamic/upvote', '/h5/v1/square/content/like']) {
    console.log(`--- like POST ${p} (204179770) ---`, brief(await request('POST', 'galaxy-app.geely.com', p, 204179770, likeBody)));
  }
  // 5) 现有 key 204453306 能否调社区接口
  console.log('--- like POST /h5/v1/square/content/upvote (204453306) ---',
    brief(await request('POST', 'galaxy-app.geely.com', '/h5/v1/square/content/upvote', 204453306, likeBody)));
  console.log('=== PROBE END ===');
})();
