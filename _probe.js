#!/usr/bin/env node
// 临时探测脚本 v2：严格复刻青龙脚本的 header，跑完即删
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

const SECRET_MAP = {
  204179770: process.env.GEELY_SQUARE_KEY || '',
  204179735: process.env.GEELY_USER_KEY || '',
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
  return crypto.createHmac('sha256', SECRET_MAP[key]).update(raw).digest('base64');
}
function postHeaders(key, path, body) {
  const date = dateHeader();
  const timestamp = Date.parse(date);
  const nonce = uuid();
  const content_md5 = md5b64(body);
  const signature = sign('POST', 'application/json; charset=utf-8', content_md5,
    'application/json; charset=utf-8', date, key, nonce, timestamp, path);
  return {
    'date': date, 'x-ca-signature': signature, 'x-ca-nonce': nonce, 'x-ca-key': key,
    'ca_version': 1, 'accept': 'application/json; charset=utf-8', 'usetoken': 1,
    'content-md5': content_md5, 'x-ca-timestamp': timestamp,
    'x-ca-signature-headers': 'x-ca-nonce,x-ca-timestamp,x-ca-key',
    'x-refresh-token': true, 'user-agent': 'ALIYUN-ANDROID-UA', 'token': token,
    'deviceSN': deviceSN, 'txCookie': '', 'appId': 'galaxy-app', 'appVersion': '1.3.0',
    'platform': 'Android', 'Cache-Control': 'no-cache',
    'Content-Type': 'application/json; charset=utf-8', 'Connection': 'Keep-Alive',
    'Accept-Encoding': 'gzip',
    'host': key === 204179735 ? 'galaxy-user-api.geely.com' : 'galaxy-app.geely.com',
  };
}
function getHeaders(key, path) {
  const date = dateHeader();
  const timestamp = Date.parse(date);
  const nonce = uuid();
  const signature = sign('GET', 'application/json; charset=utf-8', '',
    'application/x-www-form-urlencoded; charset=utf-8', date, key, nonce, timestamp, path);
  return {
    'date': date, 'x-ca-signature': signature, 'x-ca-nonce': nonce, 'x-ca-key': key,
    'ca_version': 1, 'accept': 'application/json; charset=utf-8', 'usetoken': 1,
    'x-ca-timestamp': timestamp,
    'x-ca-signature-headers': 'x-ca-nonce,x-ca-timestamp,x-ca-key',
    'x-refresh-token': true,
    'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
    'user-agent': 'ALIYUN-ANDROID-UA', 'token': token,
    'deviceSN': deviceSN, 'txCookie': '', 'appId': 'galaxy-app', 'appVersion': '1.3.0',
    'platform': 'Android', 'Cache-Control': 'no-cache',
    'Connection': 'Keep-Alive', 'Accept-Encoding': 'gzip',
    'host': key === 204179735 ? 'galaxy-user-api.geely.com' : 'galaxy-app.geely.com',
  };
}
function call(method, host, path, key, body) {
  return new Promise((resolve) => {
    const h = method === 'POST' ? postHeaders(key, path, body) : getHeaders(key, path);
    const req = https.request({ method, host, path, headers: h, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        try { if (res.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf); } catch (_) {}
        const text = buf.toString('utf8');
        try { resolve(`HTTP ${res.statusCode} ${JSON.stringify(JSON.parse(text)).slice(0, 260)}`); }
        catch (_) { resolve(`HTTP ${res.statusCode} ${text.slice(0, 200)}`); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve('ERR ' + e.message));
    if (method === 'POST') req.write(body || '');
    req.end();
  });
}

(async () => {
  console.log('=== PROBE V2 START ===');
  const rfPath = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const rf = await call('GET', 'galaxy-user-api.geely.com', rfPath, 204179735);
  console.log('REFRESH', rf.slice(0, 120));
  if (!rf.includes('success')) return;
  const rfJson = await new Promise((resolve) => {
    const h = getHeaders(204179735, rfPath);
    const req = https.request({ method: 'GET', host: 'galaxy-user-api.geely.com', path: rfPath, headers: h }, (res) => {
      const c = []; res.on('data', (x) => c.push(x));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString())); } catch (_) { resolve(null); } });
    });
    req.end();
  });
  token = (rfJson && rfJson.data && rfJson.data.centerTokenDto && rfJson.data.centerTokenDto.token) || '';
  console.log('TOKEN len', token.length);

  const listBody = JSON.stringify({ columns: [], pageSize: 20, orders: [], pageNum: 1 });
  console.log('--- myPublish/content/page ---', await call('POST', 'galaxy-app.geely.com', '/h5/v1/mine/myPublish/content/page', 204179770, listBody));
  console.log('--- square/content/cancelUpvote (id=0) ---', await call('POST', 'galaxy-app.geely.com', '/h5/v1/square/content/cancelUpvote', 204179770, JSON.stringify({ needCache: '0', id: '0' })));
  console.log('--- square/content/upvote (id=0) ---', await call('POST', 'galaxy-app.geely.com', '/h5/v1/square/content/upvote', 204179770, JSON.stringify({ needCache: '0', id: '0' })));
  for (const p of ['/h5/v1/square/dynamic/list', '/h5/v1/square/content/dynamic/page', '/h5/v1/square/index', '/h5/v1/square/dynamic/recommend', '/h5/v1/square/content/recommend']) {
    console.log(`--- list ${p} ---`, await call('POST', 'galaxy-app.geely.com', p, 204179770, listBody));
  }
  console.log('=== PROBE V2 END ===');
})();
