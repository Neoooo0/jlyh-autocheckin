#!/usr/bin/env node
// 临时探测脚本 v7：完全复用生产 header 体系，跑完即删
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
        resolve({ status: res.statusCode, obj, raw: text.slice(0, 200) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, raw: 'ERR ' + e.message }));
    if (isPost) req.write(payload);
    req.end();
  });
}
const show = (r) => `HTTP ${r.status} ${r.obj ? JSON.stringify(r.obj).slice(0, 350) : r.raw}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('=== PROBE V7 START ===');
  const rfPath = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const rf = await request('GET', 'galaxy-user-api.geely.com', rfPath, 204179735);
  if (!(rf.obj && rf.obj.code === 'success')) { console.log('REFRESH FAIL', show(rf)); return; }
  token = rf.obj.data.centerTokenDto.token;
  console.log('TOKEN len', token.length);

  console.log('SIGN_STATE', show(await request('GET', 'galaxy-app.geely.com', '/app/v1/sign/state', 204453306)));

  // 1) 发一篇动态（完整 header）
  const createBody = JSON.stringify({ images: ['https://galaxy-oss.geely.com/galaxy-app/2023/07/202307131833572625946.jpg'], needCache: '0', content: '签到社区任务 ' + Date.now() });
  console.log('CREATE', show(await request('POST', 'galaxy-app.geely.com', '/h5/v1/square/dynamic/create', 204453306, createBody)));
  await wait(2000);
  const lb = JSON.stringify({ columns: [], pageSize: 20, orders: [], pageNum: 1 });
  const list = await request('POST', 'galaxy-app.geely.com', '/h5/v1/mine/myPublish/content/page', 204453306, lb);
  console.log('MYPUBLISH', show(list));

  let articleId = '';
  if (list.obj && list.obj.code == 0 && list.obj.data && list.obj.data.list && list.obj.data.list.length) {
    const first = list.obj.data.list[0];
    articleId = String((first.dynamic && first.dynamic.id) || first.id || '');
  }
  console.log('ARTICLE_ID', articleId);

  if (articleId) {
    console.log('LIKE(cancelUpvote)', show(await request('POST', 'galaxy-app.geely.com', '/h5/v1/square/content/cancelUpvote', 204453306, JSON.stringify({ needCache: '0', id: articleId }))));
    console.log('SHARE', show(await request('GET', 'galaxy-app.geely.com', '/h5/v1/square/content/firstShareAward', 204453306)));
    await wait(1500);
    console.log('SIGN_ADD', show(await request('POST', 'galaxy-app.geely.com', '/app/v1/sign/add', 204453306, JSON.stringify({ signType: 0 }))));
    console.log('DELETE', show(await request('POST', 'galaxy-app.geely.com', '/h5/v1/square/dynamic/delete', 204453306, JSON.stringify({ id: articleId }))));
  } else {
    console.log('SIGN_ADD(no article)', show(await request('POST', 'galaxy-app.geely.com', '/app/v1/sign/add', 204453306, JSON.stringify({ signType: 0 }))));
  }
  console.log('=== PROBE V7 END ===');
})();
