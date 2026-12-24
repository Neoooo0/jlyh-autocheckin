#!/usr/bin/env node
// 临时探测脚本 v5：测试社区点赞完整链路能否解除签到前置条件，跑完即删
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
        let obj = null;
        try { obj = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, obj, raw: text.slice(0, 200) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, raw: 'ERR ' + e.message }));
    if (method === 'POST') req.write(body || '');
    req.end();
  });
}
const show = (r) => `HTTP ${r.status} ${r.obj ? JSON.stringify(r.obj).slice(0, 350) : r.raw}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('=== PROBE V5 START ===');
  const rfPath = `/api/v1/login/refresh?refreshToken=${encodeURIComponent(refreshToken)}`;
  const rf = await call('GET', rfPath, 204179735);
  if (!(rf.obj && rf.obj.code === 'success')) { console.log('REFRESH FAIL', show(rf)); return; }
  token = rf.obj.data.centerTokenDto.token;
  console.log('TOKEN len', token.length);

  // 1) 发一篇动态
  const content = '每日签到测试内容 ' + Date.now();
  const createBody = JSON.stringify({ images: ['https://galaxy-oss.geely.com/galaxy-app/2023/07/202307131833572625946.jpg'], needCache: '0', content });
  const created = await call('POST', '/h5/v1/square/dynamic/create', 204453306, createBody);
  console.log('CREATE', show(created));

  await wait(2000);
  const lb = JSON.stringify({ columns: [], pageSize: 20, orders: [], pageNum: 1 });
  const list = await call('POST', '/h5/v1/mine/myPublish/content/page', 204453306, lb);
  console.log('MYPUBLISH', show(list));

  let articleId = '';
  if (list.obj && list.obj.code == 0 && list.obj.data && list.obj.data.list && list.obj.data.list.length) {
    const first = list.obj.data.list[0];
    articleId = String((first.dynamic && first.dynamic.id) || first.id || '');
  }
  console.log('ARTICLE_ID', articleId);

  if (articleId) {
    // 点赞（cancelUpvote 青龙脚本里当点赞用）
    const likeBody = JSON.stringify({ needCache: '0', id: articleId });
    console.log('LIKE(cancelUpvote)', show(await call('POST', '/h5/v1/square/content/cancelUpvote', 204453306, likeBody)));
    // 也试 upvote
    console.log('LIKE(upvote)', show(await call('POST', '/h5/v1/square/content/upvote', 204453306, likeBody)));
    // 分享
    console.log('SHARE', show(await call('GET', '/h5/v1/square/content/firstShareAward', 204453306)));
    // 再测签到状态 & 尝试签到
    console.log('SIGN_STATE', show(await call('GET', '/app/v1/sign/state', 204453306)));
    await wait(1500);
    console.log('SIGN_ADD', show(await call('POST', '/app/v1/sign/add', 204453306, JSON.stringify({ signType: 0 }))));
    // 删除动态（清理）
    console.log('DELETE', show(await call('POST', '/h5/v1/square/dynamic/delete', 204453306, JSON.stringify({ id: articleId }))));
  }
  console.log('=== PROBE V5 END ===');
})();
