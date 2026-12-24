#!/usr/bin/env node
// 临时探测脚本 v3：定位 403 原因，跑完即删
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

const SECRET_MAP = {
  204179770: process.env.GEELY_SQUARE_KEY || '',
  204179735: process.env.GEELY_USER_KEY || '',
  204453306: process.env.GEELY_APP_KEY || '',
  204167276: '5XfsfFBrUEF0fFiAUmAFFQ6lmhje3iMZ',
  204168364: 'NqYVmMgH5HXol8RB8RkOpl8iLCBakdRo',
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
    'deviceSN': deviceSN, 'txCookie': '', 'appId': 'galaxy-app', 'appVersion': '1.3.0',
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
        const errHdrs = Object.entries(res.headers).filter(([k]) => /x-ca|error|auth|www-authenticate/i.test(k))
          .map(([k, v]) => `${k}=${v}`).join(' ');
        let bodyStr = text;
        try { bodyStr = JSON.stringify(JSON.parse(text)).slice(0, 200); } catch (_) { bodyStr = text.slice(0, 120); }
        resolve(`HTTP ${res.statusCode} ${errHdrs} | ${bodyStr}`);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve('ERR ' + e.message));
    if (method === 'POST') req.write(body || '');
    req.end();
  });
}
(async () => {
  console.log('=== PROBE V3 START ===');
  const rfPath = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const rf = await call('GET', rfPath, 204179735);
  console.log('REFRESH', rf.slice(0, 160));
  if (!rf.includes('success')) return;
  const rfJson = await new Promise((resolve) => {
    const req = https.request({ method: 'GET', host: 'galaxy-user-api.geely.com', path: rfPath, headers: headers('GET', 204179735, rfPath) }, (res) => {
      const c = []; res.on('data', (x) => c.push(x));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString())); } catch (_) { resolve(null); } });
    });
    req.end();
  });
  token = (rfJson && rfJson.data && rfJson.data.centerTokenDto && rfJson.data.centerTokenDto.token) || '';

  const lb = JSON.stringify({ columns: [], pageSize: 20, orders: [], pageNum: 1 });
  const likeBody = JSON.stringify({ needCache: '0', id: '0' });
  // 同一路径不同 key
  for (const k of [204179770, 204453306, 204167276, 204168364]) {
    console.log(`--- points (${k}) ---`, (await call('GET', '/h5/v1/points/get', k)).slice(0, 220));
  }
  for (const k of [204179770, 204453306, 204167276, 204168364]) {
    console.log(`--- cancelUpvote (${k}) ---`, (await call('POST', '/h5/v1/square/content/cancelUpvote', k, likeBody)).slice(0, 220));
  }
  for (const k of [204179770, 204453306]) {
    console.log(`--- myPublish (${k}) ---`, (await call('POST', '/h5/v1/mine/myPublish/content/page', k, lb)).slice(0, 220));
  }
  console.log('=== PROBE V3 END ===');
})();
