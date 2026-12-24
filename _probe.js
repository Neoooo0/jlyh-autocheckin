#!/usr/bin/env node
// 临时探测脚本 v8：批量探测社区点赞/列表接口，跑完即删
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

const SECRETS = {
  204179735: process.env.GEELY_USER_KEY || '',
  204453306: process.env.GEELY_APP_KEY || '',
};
const [refreshToken, deviceSN] = (process.env.JLYH || '').trim().split('&');
const UA = 'ALIYUN-ANDROID-UA';
let token = '';

function httpDate() {
  const d = new Date(); const pad = (n) => ('0' + n).slice(-2);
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
    const date = httpDate(); const timestamp = Date.parse(date); const nonce = uuid();
    const accept = 'application/json; charset=utf-8'; const isPost = method === 'POST';
    const h = {
      host, date, 'date': date, 'x-ca-nonce': nonce, 'x-ca-key': key, 'x-ca-timestamp': timestamp,
      ca_version: '1', token, deviceSN, txCookie: '', appId: 'galaxy-app', appVersion: '1.39.0',
      platform: 'Android', 'Cache-Control': 'no-cache', 'user-agent': UA,
      Connection: 'Keep-Alive', 'Accept-Encoding': 'gzip', 'accept': accept,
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
        let obj = null; try { obj = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, obj, raw: text.slice(0, 150) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, raw: 'ERR ' + e.message }));
    if (isPost) req.write(payload);
    req.end();
  });
}
const show = (r) => `HTTP ${r.status} ${r.obj ? JSON.stringify(r.obj).slice(0, 220) : r.raw}`;

(async () => {
  console.log('=== PROBE V8 START ===');
  const rfPath = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const rf = await request('GET', 'galaxy-user-api.geely.com', rfPath, 204179735);
  if (!(rf.obj && rf.obj.code === 'success')) { console.log('REFRESH FAIL', show(rf)); return; }
  token = rf.obj.data.centerTokenDto.token;

  const lb = JSON.stringify({ columns: [], pageSize: 10, orders: [], pageNum: 1 });
  const likeBody = JSON.stringify({ needCache: '0', id: '2135903005256699904' });

  // 社区文章列表候选（GET 与 POST）
  const listPaths = [
    ['GET', '/h5/v1/square/content/page'], ['POST', '/h5/v1/square/content/page'],
    ['GET', '/h5/v1/square/dynamic/page'], ['POST', '/h5/v1/square/dynamic/page'],
    ['GET', '/h5/v1/square/content/query'], ['POST', '/h5/v1/square/content/query'],
    ['POST', '/h5/v1/square/dynamic/query'], ['POST', '/h5/v1/square/content/getPage'],
    ['GET', '/h5/v1/square/home'], ['POST', '/h5/v1/square/home'],
    ['GET', '/h5/v1/square/content/recommend'], ['POST', '/h5/v1/square/content/recommend'],
    ['POST', '/h5/v1/square/content/list'], ['GET', '/h5/v1/square/content/list'],
    ['POST', '/h5/v1/square/dynamic/list'], ['GET', '/h5/v1/square/dynamic/list'],
    ['GET', '/h5/v1/content/page'], ['POST', '/h5/v1/content/page'],
    ['GET', '/h5/v1/square'], ['POST', '/h5/v1/square'],
  ];
  for (const [m, p] of listPaths) {
    const r = await request(m, 'galaxy-app.geely.com', p, 204453306, m === 'POST' ? lb : null);
    if (r.status !== 404) console.log(`LIST ${m} ${p} => ${show(r)}`);
  }
  console.log('--- list probe done (only non-404 shown) ---');

  // 点赞接口候选
  const likePaths = [
    '/h5/v1/square/content/upvote', '/h5/v1/square/content/cancelUpvote',
    '/h5/v1/square/content/like', '/h5/v1/square/content/cancelLike',
    '/h5/v1/square/dynamic/upvote', '/h5/v1/square/dynamic/like',
    '/h5/v1/square/content/addUpvote', '/h5/v1/square/content/upVote',
    '/h5/v1/square/content/thumbsUp', '/h5/v1/square/content/praise',
  ];
  for (const p of likePaths) {
    const r = await request('POST', 'galaxy-app.geely.com', p, 204453306, likeBody);
    if (r.status !== 404) console.log(`LIKE ${p} => ${show(r)}`);
  }
  console.log('--- like probe done (only non-404 shown) ---');
  console.log('=== PROBE V8 END ===');
})();
