#!/usr/bin/env node
// 临时探测脚本 v4：用 204453306 找社区文章列表接口，跑完即删
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

const SECRET_MAP = {
  204179735: process.env.GEELY_USER_KEY || '',
  204453306: process.env.GEELY_APP_KEY || '',
};
const [refreshToken, deviceSN] = (process.env.JLYH || '').trim().split('&');
let token = '';

function formatDate(date) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => ('0' + n).slice(-2);
  return `${days[date.getUTCDay()]} ${p(date.getUTCDate())} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()} ${p(date.getUTCHours())}:${p(date.getUTCMinutes())}:${p(date.getUTCSeconds())} GMT`;
}
const dateHeader = () => { const s = formatDate(new Date()).split(' '); return `${s[0]}, ${s[2]} ${s[1]} ${s[3]} ${s[4]} GMT`; };
function uuid() {
  const hex = '0123456789abcdef';
  return [8, 4, 4, 4, 12].map((n) => Array.from({ length: n }, () => hex[Math.floor(Math.random() * 16)]).join('')).join('-');
}
function md5b64(s) { return crypto.createHash('md5').update(Buffer.from(s, 'utf8')).digest('base64'); }
function sign(method, accept, contentMd5, contentType, date, key, nonce, timestamp, path) {
  const raw = [method, accept, contentMd5, contentType, date,
    `x-ca-key:${key}`, `x-ca-nonce:${nonce}`, `x-ca-timestamp:${timestamp}`, path].join('\n');
  return crypto.createHmac('sha256', SECRET_MAP[key] || '').update(raw).digest('base64');
}
function headers(method, key, path, body) {
  const date = dateHeader();
  const timestamp = Date.parse(date);
  const nonce = uuid();
  const isPost = method === 'POST';
  const content_md5 = isPost ? md5b64(body) : '';
  const signature = sign(method, 'application/json; charset=utf-8', content_md5,
    isPost ? 'application/json; charset=utf-8' : 'application/x-www-form-urlencoded; charset=utf-8',
    date, key, nonce, timestamp, path);
  const h = {
    'date': date, 'x-ca-signature': signature, 'x-ca-nonce': nonce, 'x-ca-key': key,
    'ca_version': 1, 'accept': 'application/json; charset=utf-8', 'usetoken': 1,
    'x-ca-timestamp': timestamp,
    'x-ca-signature-headers': 'x-ca-nonce,x-ca-timestamp,x-ca-key',
    'x-refresh-token': true, 'user-agent': 'ALIYUN-ANDROID-UA', 'token': token,
    'deviceSN': deviceSN, 'txCookie': '', 'appId': 'galaxy-app', 'appVersion': '1.39.0',
    'platform': 'Android', 'Cache-Control': 'no-cache',
    'Connection': 'Keep-Alive', 'Accept-Encoding': 'gzip',
    'host': key === 204179735 ? 'galaxy-user-api.geely.com' : 'galaxy-app.geely.com',
  };
  if (isPost) { h['content-md5'] = content_md5; h['Content-Type'] = 'application/json; charset=utf-8'; }
  else { h['content-type'] = 'application/x-www-form-urlencoded; charset=utf-8'; }
  if (key === 204179735) { h['usetoken'] = 'true'; h['taenantid'] = '569001701001'; h['svcsid'] = ''; delete h['x-refresh-token']; }
  return h;
}
function call(method, path, key, body) {
  return new Promise((resolve) => {
    const host = key === 204179735 ? 'galaxy-user-api.geely.com' : 'galaxy-app.geely.com';
    const h = headers(method, key, path, body);
    const req = https.request({ method, host, path, headers: h, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try { if (res.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf); } catch (_) {}
        const text = buf.toString('utf8');
        let bodyStr = text;
        try { bodyStr = JSON.stringify(JSON.parse(text)).slice(0, 500); } catch (_) { bodyStr = text.slice(0, 120); }
        resolve(`HTTP ${res.statusCode} | ${bodyStr}`);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve('ERR ' + e.message));
    if (method === 'POST') req.write(body || '');
    req.end();
  });
}
(async () => {
  console.log('=== PROBE V4 START ===');
  const rfPath = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const rf = await call('GET', rfPath, 204179735);
  if (!rf.includes('success')) { console.log('REFRESH FAIL', rf); return; }
  const rfJson = await new Promise((resolve) => {
    const req = https.request({ method: 'GET', host: 'galaxy-user-api.geely.com', path: rfPath, headers: headers('GET', 204179735, rfPath) }, (res) => {
      const c = []; res.on('data', (x) => c.push(x));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString())); } catch (_) { resolve(null); } });
    });
    req.end();
  });
  token = (rfJson && rfJson.data && rfJson.data.centerTokenDto && rfJson.data.centerTokenDto.token) || '';
  console.log('TOKEN len', token.length);

  const lb = JSON.stringify({ columns: [], pageSize: 10, orders: [], pageNum: 1 });
  const paths = [
    ['POST', '/h5/v1/square/content/page'],
    ['POST', '/h5/v1/square/dynamic/page'],
    ['POST', '/h5/v1/square/dynamic/list'],
    ['POST', '/h5/v1/square/content/list'],
    ['GET', '/h5/v1/square/content/page'],
    ['GET', '/h5/v1/square/dynamic/page'],
    ['GET', '/h5/v1/square/index'],
    ['POST', '/h5/v1/square/index'],
    ['POST', '/h5/v1/square/recommend/page'],
    ['POST', '/h5/v1/square/content/queryPage'],
    ['GET', '/h5/v1/square/content/firstShareAward'],
    ['POST', '/h5/v1/mine/myPublish/content/page'],
  ];
  for (const [m, p] of paths) {
    const r = await call(m, p, 204453306, m === 'POST' ? lb : null);
    console.log(`${m} ${p} => ${r}`);
  }
  console.log('=== PROBE V4 END ===');
})();
