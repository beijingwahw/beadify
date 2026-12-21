# 部署参数由运营者提供

公开仓库保留部署步骤和公开产品网址，不携带真实回源地址、云实例标识、SSH 配置别名、密钥文件位置或证书联系人。历史文档中的 `192.0.2.10`、`198.51.100.10` 和 `203.0.113.x` 是示例地址，**不要用于实际连接或 DNS 配置**。本说明不要求改域名、DNS、服务配置或线上环境；仅在运营者自行执行部署时使用其已有配置。

| 用途 | 显式参数 |
|---|---|
| 打包并部署到获授权的主机 | `deploy/xiamen/push.sh <SSH 目标> <源站 IPv4>`，或分别设置 `BEADIFY_SSH_TARGET` 和 `BEADIFY_ORIGIN_IP`。SSH 密钥仍由运营者的 SSH 配置选择，脚本不接受、不记录密钥。 |
| 在源站检查部署 | `deploy/xiamen/verify.sh <源站 IPv4>` 或 `BEADIFY_ORIGIN_IP`。回环健康检查与对外直连检查是两项不同测试；不要填 CDN 地址代替源站。 |
| 签发或续跑证书 | 运行 `deploy/xiamen/issue-cert.sh` 时配置 `LE_EMAIL`，或将运营者邮箱作为唯一参数传入。原有产品域名和证书 SAN 不变。 |
| 迁移 SQLite 数据 | `deploy/xiamen/migrate-data.sh` 继续接受本地快照路径或明确的 `用户@主机:路径`。先在自己的旧主机生成一致性快照并验证，流程见[部署记录](DEPLOY-2026-11-06.md)。 |

`push.sh`、`verify.sh`、`issue-cert.sh` 的 `--check-config` 仅在本机检查参数，**不启动打包、不读取密钥文件、不发请求、不写入部署文件**。以下是纯本地的配置校验示例，不会访问示例主机：

```sh
bash deploy/xiamen/push.sh --check-config deploy-user@origin.example.com 192.0.2.10
bash deploy/xiamen/verify.sh --check-config 192.0.2.10
LE_EMAIL=operator@example.com bash deploy/xiamen/issue-cert.sh --check-config
```

少了必填参数会在打包、联网、写文件前拒绝执行。与运行时无关的本机工具历史不包括在公开发版中。故障排查、域名配置及历史读数口径仍见[网络与 DNS](dns.md)、[性能读数](PERF-BASELINE.md)。对照记录只帮助理解验证方法，不是当前线上状态报告。
