#!/usr/bin/env node
// 临时探测脚本 v9：验证 PR#13 新网关社区点赞方案，跑完即删
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

const USER_KEY = process.env.GEELY_USER_KEY || '';
const APP_KEY = process.env.GEELY_APP_KEY || '';
const GW_KEY = process.env.GEELY_GW_KEY || '';
const [refreshToken, deviceSN] = (process.env.JLYH || '').trim().split('&');
const UA = 'ALIYUN-ANDROID-UA';
const GW_HOST = 'galaxy-api-gw-toc.geely.com';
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
function md5b64(s) { return crypto.createHash('md5').update(Buffer.from(s, 'utf8')).digest('base64'); }

// 旧网关签名（refresh / sign）
function signOld(method, accept, contentMd5, contentType, date, key, nonce, timestamp, path) {
  const raw = [method, accept, contentMd5, contentType, date,
    `x-ca-key:${key}`, `x-ca-nonce:${nonce}`, `x-ca-timestamp:${timestamp}`, path].join('\n');
  return crypto.createHmac('sha256', key === 204179735 ? USER_KEY : APP_KEY).update(raw).digest('base64');
}
function requestOld(method, host, path, key, body) {
  return new Promise((resolve) => {
    const date = httpDate(); const timestamp = Date.parse(date); const nonce = uuid();
    const accept = 'application/json; charset=utf-8'; const isPost = method === 'POST';
    const h = {
      host, date, 'date': date, 'x-ca-nonce': nonce, 'x-ca-key': key, 'x-ca-timestamp': timestamp,
      ca_version: '1', token, deviceSN, txCookie: '', appId: 'galaxy-app', appVersion: '1.39.0',
      platform: 'Android', 'Cache-Control': 'no-cache', 'user-agent': UA,
      Connection: 'Keep-Alive', 'Accept-Encoding': 'gzip', 'accept': accept,
    };
    if (key === 204179735) { h['usetoken'] = 'true'; h['taenantid'] = '569001701001'; h['svcsid'] = ''; }
    else {
      h['usetoken'] = '1'; h['x-refresh-token'] = 'true';
      if (isPost) { h['x-ca-appcode'] = 'SWGeelyCode'; h['methodtype'] = '6'; h['contenttype'] = 'application/json'; h['sweet_security_info'] = '{"appVersion":"1.27.0","platform":"android"}'; }
    }
    const payload = isPost ? body || '' : '';
    const md5 = isPost ? md5b64(payload) : '';
    if (isPost) { h['Content-Type'] = 'application/json; charset=utf-8'; h['content-md5'] = md5; }
    else { h['content-type'] = 'application/x-www-form-urlencoded; charset=utf-8'; }
    h['x-ca-signature-headers'] = isPost ? 'x-ca-nonce,x-ca-key,x-ca-timestamp' : 'x-ca-nonce,x-ca-timestamp,x-ca-key';
    h['x-ca-signature'] = signOld(method, accept, md5,
      isPost ? 'application/json; charset=utf-8' : 'application/x-www-form-urlencoded; charset=utf-8',
      date, key, nonce, timestamp, path);
    if (isPost) h['Content-Length'] = Buffer.byteLength(payload);
    const req = https.request({ method, host, path, headers: h, timeout: 20000 }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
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

// 新网关签名（PR#13）
function gwPostHeaders(path, body) {
  const key = 2044533061;
  const date = httpDate();
  const timestamp = String(Date.parse(date));
  const nonce = uuid();
  const accept = 'application/json; charset=utf-8';
  const contentType = 'application/json; charset=utf-8';
  const contentMd5 = md5b64(body);
  const headerNames = ['token', 'x-ca-appcode', 'x-ca-key', 'x-ca-nonce', 'x-ca-timestamp'];
  const headerValues = {
    'token': token, 'x-ca-appcode': 'SWGeelyCode', 'x-ca-key': String(key),
    'x-ca-nonce': nonce, 'x-ca-timestamp': timestamp,
  };
  const ee = `POST\n${accept}\n${contentMd5}\n${contentType}\n${date}\n` +
    headerNames.map((n) => `${n}:${headerValues[n]}\n`).join('') + path;
  const signature = crypto.createHmac('sha256', GW_KEY).update(ee).digest('base64');
  return {
    'host': GW_HOST, 'date': date, 'x-ca-signature': signature, 'x-ca-appcode': 'SWGeelyCode',
    'x-ca-nonce': nonce, 'x-ca-key': String(key), 'x-ca-timestamp': timestamp,
    'x-ca-signature-headers': headerNames.join(','), 'token': token, 'ca_version': '1',
    'accept': accept, 'usetoken': '1', 'content-md5': contentMd5, 'x-refresh-token': 'true',
    'user-agent': UA, 'deviceSN': deviceSN, 'txCookie': '', 'appId': 'galaxy-app',
    'appVersion': '1.55.0', 'platform': 'Android', 'Cache-Control': 'no-cache',
    'content-type': contentType,
    'sweet_security_info': '{"appVersion":"1.27.0","platform":"android"}',
    'methodType': '3', 'use_security': 'true',
    'gl_dev_id': deviceSN, 'gl_dev_model': 'Android', 'gl_dev_brand': 'Android',
    'gl_dev_platform': 'android', 'gl_app_version': '1.55.0', 'gl_os_version': '16', 'gl_app_build': '155000155',
    'Content-Length': Buffer.byteLength(body),
  };
}
function gwPost(path, body) {
  return new Promise((resolve) => {
    const h = gwPostHeaders(path, body);
    const req = https.request({ method: 'POST', host: GW_HOST, path, headers: h, timeout: 20000 }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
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
    req.write(body);
    req.end();
  });
}
const show = (r) => `HTTP ${r.status} ${r.obj ? JSON.stringify(r.obj).slice(0, 400) : r.raw}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('=== PROBE V9 START ===');
  console.log('GW_KEY set:', !!GW_KEY);
  const rfPath = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const rf = await requestOld('GET', 'galaxy-user-api.geely.com', rfPath, 204179735);
  if (!(rf.obj && rf.obj.code === 'success')) { console.log('REFRESH FAIL', show(rf)); return; }
  token = rf.obj.data.centerTokenDto.token;
  console.log('TOKEN len', token.length);

  const listPath = '/app/v1/channel/queryContent';
  const listBody = JSON.stringify({ channelId: 1111, pageNum: 1, pageSize: 10 });
  const list = await gwPost(listPath, listBody);
  console.log('CONTENT_LIST', show(list));

  let target = null;
  const blocks = (list.obj && list.obj.data && list.obj.data.list) || [];
  for (const block of blocks) {
    for (const item of (block.communityContents || [])) {
      if (!item) continue;
      let id = '', kind = '';
      if (item.dynamic && item.dynamic.id) { id = item.dynamic.id; kind = 'dynamic'; }
      else if (item.longtext && item.longtext.id) { id = item.longtext.id; kind = 'longtext'; }
      else if (item.video && item.video.id) { id = item.video.id; kind = 'video'; }
      if (id && !target && item.isUpvote !== true) target = { id, kind };
    }
  }
  console.log('TARGET', JSON.stringify(target));

  if (target) {
    const likePath = '/h5/v1/square/content/createUpvote';
    const likeBody = JSON.stringify({ id: target.id });
    console.log('CREATE_UPVOTE', show(await gwPost(likePath, likeBody)));
    await wait(1500);
  }
  console.log('SIGN_STATE', show(await requestOld('GET', 'galaxy-app.geely.com', '/app/v1/sign/state', 204453306)));
  console.log('SIGN_ADD', show(await requestOld('POST', 'galaxy-app.geely.com', '/app/v1/sign/add', 204453306, JSON.stringify({ signType: 0 }))));
  console.log('POINTS', show(await requestOld('GET', 'galaxy-app.geely.com', '/h5/v1/points/get', 204453306)));
  console.log('=== PROBE V9 END ===');
})();
