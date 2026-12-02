# 吉利银河每日签到（GitHub Actions）

从青龙脚本 `jlyh.js` 中抽出的**纯签到**版本，零第三方依赖（只用 Node 内置 `https` / `crypto` / `zlib`），
每天北京时间 00:30 与 03:00 双触发自动执行，带幂等保护（已签到会跳过，不会重复提交）。

## 工作原理

1. `GET galaxy-user-api.geely.com/api/v1/login/refresh` — 用 refreshToken 换取 centerToken
2. `GET galaxy-app.geely.com/app/v1/sign/state` — 查询今日是否已签
3. `POST galaxy-app.geely.com/app/v1/sign/add` — 签到（`{"signType":0}`）
4. `GET galaxy-app.geely.com/h5/v1/points/get` — 查询积分

请求签名是阿里云 API 网关标准 HMAC-SHA256，签名密钥从仓库 Secret 读取（不写入代码），不需要浏览器或安卓环境。

## 配置

仓库 Secret（Settings → Secrets and variables → Actions）：

| 名称 | 值 | 必填 |
|---|---|---|
| `JLYH` | `refreshToken&hardwareDeviceId`（青龙里那个环境变量的值） | 是 |
| `GEELY_USER_KEY` | 用户中心 API 签名密钥 | 是 |
| `GEELY_APP_KEY` | galaxy-app 签名密钥 | 是 |
| `SERVERCHAN_KEY` | Server酱 SendKey | 否（用于推送结果） |

命令行设置示例（注意不要留下明文文件）：

```bash
printf '%s' '你的refreshToken&你的hardwareDeviceId' | gh secret set JLYH --repo Neoooo0/jlyh-autocheckin
```

## 定时与手动触发

- 定时（双触发冗余）：`30 16 * * *` = 北京时间 00:30；`0 19 * * *` = 北京时间 03:00
- GitHub 定时任务实际延迟常达 4~8 小时，签到全天有效，不受影响；两次触发互为备份，避免单次作业被高负载丢弃
- 手动测试：Actions → 「吉利银河签到」→ Run workflow

退出码：已签到 / 签到成功 = 0；凭证失效或接口失败 = 1（Actions 会标红）。
日志会打印北京时间的时间戳、签到结果和当前积分。

## 注意事项

- 凭证失效（换手机登录、App 退出登录等）：日志会显示 `刷新 token 失败: user_refresh_invalid_expired`，需要重新抓包并更新 `JLYH` Secret
- 若出现 `R00001 当前版本过低` 或 403，说明吉利改了签名头或 App 版本，需要对照官方 App 更新脚本头信息
- GitHub 使用境外出口 IP，若持续失败而本地成功，请改用国内云主机 / 云电脑部署
- 请勿与青龙的同一任务同时启用，避免同账号异地高频请求触发风控

## 公开仓库说明

- 本仓库为 public。所有账号凭证仅存于 GitHub Secrets，代码与提交历史中均不含明文凭证。
- 每日签到日志由 workflow 自动提交到 `logs/`，仅包含时间戳与积分，不含任何凭证。
