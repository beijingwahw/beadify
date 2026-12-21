# Beadify · 公网解析（阿里云云解析 DNS 企业旗舰版 + ESA）

> 发布版示例：以下地址均为文档占位地址；实例和本机 SSH 配置不随源代码发布。按[部署参数](release-inputs.md)填写你有权使用的源站信息，不要照抄占位值。

> 决策树 + 记录表 + 切换 checklist。域名 `doutu.design`，源站为阿里云轻量应用服务器公网 IP（下文 `192.0.2.10`）。
>
> **源站档案（2026-11 已定）**：`192.0.2.10` · 华东1（杭州）· 实例 `<INSTANCE_ID>`（Ubuntu 24.04，4C8G）· SSH 密钥对 `<SSH_KEY_PAIR_NAME>`（本地私钥 `~/.ssh/your-beadify-deploy-key`，已绑定实例；`~/.ssh/config` 配了 `Host <OLD_SSH_TARGET>`，`ssh <OLD_SSH_TARGET>` 直达）。
> 结论先行：**裸域是本站 canonical（nginx 的 www→裸域 301、`PUBLIC_ORIGIN=https://doutu.design` 都以裸域为准），而根域 `@` 在任何符合 RFC 的 DNS 里都不能配 CNAME，云解析也无 ALIAS/flatten——所以裸域要享受 ESA 只有 NS 接入整站一条路；坚持把权威留在云解析（企业旗舰版在岗）就必须把 canonical 反转到 www，代价见路径 B。**

## 0. 先分清两个产品（谁当权威）

| 产品 | 角色 | 与对方的关系 |
| --- | --- | --- |
| 云解析 DNS（企业旗舰版） | **权威**公网解析托管：全网递归的最终答案来源 | 若保持权威，ESA 只能以 CNAME 接入加速「子域名」 |
| ESA 边缘安全加速 | 边缘代理/缓存/WAF，不是 DNS 托管方（NS 接入时才兼管 DNS） | CNAME 接入：权威仍在云解析；**NS 接入：权威整体移交 ESA，云解析（含旗舰版）对本域全部失效** |

一句话：**同一域名，旗舰版公网解析与 ESA NS 接入二选一**。买了旗舰版不等于必须留在云解析——见 §5 的诚实账。

## 1. 硬约束

- 根域 `@` 不能加 CNAME（与 SOA/NS 记录冲突，RFC 禁止；阿里云官方口径一致，无 ALIAS/ANAME 等价物）。
- ESA 的 CNAME 接入**只加速「你在自己 DNS 处实际配了 ESA CNAME 的那个子域名」**，每个加速域名分配唯一 CNAME 值、不可互换，也不允许把未接入的域名直接 CNAME 到已接入的域名「搭便车」。
- 推论：CNAME 接入形态下，`https://doutu.design`（裸域）只能 `@ A → 192.0.2.10` 直连——主域流量完全绕过 ESA 的缓存/WAF/隐身源站，仅 www（一个 301 跳板）走边缘。**这不是本站想要的形态**（README「国内部署」一节的目标是整站边缘化）。

## 2. 路径 0：ESA 未上线 / 备案未批时的基础解析（单机直连）

云解析 DNS 控制台（任何付费档均可）：

| 主机记录 | 类型 | 记录值 | TTL |
| --- | --- | --- | --- |
| `@` | A | `192.0.2.10` | 600（旗舰版可压到 60） |
| `www` | CNAME | `doutu.design` | 同上 |

注意：大陆轻量服务器 + 未备案域名，DNS 配得再对也会在 80/443 被阿里云备案拦截页拦下——先走完备案（轻量控制台申请备案服务码，1-2 周），DNS 层可先行配置不影响。

## 3. 路径 A（推荐）：NS 接入，整站进 ESA

权威随 NS 移交 ESA，裸域与 www 都走边缘；云解析旗舰版对本域退场（§5）。

顺序（防断站，先加后删）：

1. **ESA 添加站点** `doutu.design`，选 **NS 接入**；DNS 记录支持**从阿里云 DNS 批量导入**（导入后先核对完整、别急着开代理加速）。
2. **ESA DNS 里补齐并开代理加速**：`@`（源站记录）与 `www`（301 跳板）都要有解析且都开加速——nginx 的 443 `www` 块在跳转前先做 TLS 握手，www 没有解析/证书就会先报证书错。
3. **切换窗口先压 TTL**：在云解析里把 `@`/`www` 的 TTL 调到 60s（旗舰版能力），**等满一个旧 TTL 周期**再动 NS，减少递归侧缓存粘连。
4. **改 NS**：到域名注册商处的「DNS 服务器/NameServer」设置改为 ESA 分配的两条 NS（域名注册在阿里云的话：域名控制台 → 管理 → DNS 修改）。
5. **ESA 控制台点「验证 NS 生效」**，数分钟~48h；生效前老解析照常服务，双轨并行不断站。
6. **ESA 侧配置**：回源协议 HTTPS（拍板保持，勿改 HTTP——理由与回源连接复用 checklist 见 README「国内部署」第 9 条）、回源 Host **保持「跟随请求域名」**（裸域请求带 `doutu.design`、www 请求带 `www.doutu.design`——nginx 靠 Host 分流两个 vhost，两个加速域名各自的默认回源 Host 即本域名、通常无需改动；**切勿配成统一固定值 `doutu.design`**：www 的回源会命中裸域 vhost 直接回 200 内容，www→裸域 301 在源站失效、canonical 链断——重搭时最易踩）、源站 `192.0.2.10`；边缘证书（免费 DV）覆盖裸域+www；缓存规则「遵循源站 Cache-Control」；QUIC 开（证书配好后 HTTP/2/HTTP/3 默认开，到协议优化里确认开关在位即可）。
7. **源站防火墙收敛**：仅放行 ESA 回源 IP 段的 80/443（README「源站锁定」要点），源站 IP 从公网隐身。
8. **验证**（§6 命令）。

## 4. 路径 B：权威留在云解析（旗舰版在岗），canonical 反转为 www

适用：DNS 必须留在云解析统一管理（同 zone 大量其他记录/合规要求）。**要先动代码再动 DNS**：

前置——ESA 以 CNAME 接入加子域名（三步）：控制台加 TXT `_esaauth = verify_xxx` 验证归属 → ESA DNS 记录里添加加速域名 `www` 并复制其唯一 CNAME（形如 `xxx.esa.aliyun.com`，以控制台为准）→ 回云解析加记录：

| 主机记录 | 类型 | 记录值 | TTL |
| --- | --- | --- | --- |
| `www` | CNAME | `<ESA 为 www 生成的 CNAME>` | 60 |
| `@` | 显性 URL 转发（301） | `https://www.doutu.design` | — |

本仓库改动清单（canonical 反转）：

- `deploy/nginx.conf`：主 server 块换成 `www.doutu.design`，裸域块（80/443）改成 `301 https://www.doutu.design`——方向与现行配置**完全相反**；
- `deploy/env.example`：`PUBLIC_ORIGIN=https://www.doutu.design`；nginx 证书主域换 www；
- 源站证书、og 分享链接、HSTS 域名全部随 canonical 走。

裸域接法的两个子选项与代价：

- **显性 URL 转发**（上表）：裸域 HTTPS 能否 301 取决于云解析 URL 转发服务对 443 的支持与证书部署能力（以控制台当前档位实际为准）——**本路径最大不确定性，选 B 前先在控制台验证裸域 HTTPS 转发可用**；
- **`@ A → 192.0.2.10` + nginx 301**：源站 IP 因此暴露公网，且「防火墙仅放行 ESA 回源段」不能再开（开了裸域直接不可达）——源站隐身与 DDoS 收敛全部让位。

## 5. 企业旗舰版在本站到底买来了什么

| 能力 | 路径 A（NS 接入） | 路径 B（留在云解析） |
| --- | --- | --- |
| TTL 下限 1s（标准版 60s） | 迁移前压 TTL 一次性用到 | 常态可用（切换/回滚更快） |
| DNSSEC | 转入 ESA 前若开过，**必须先在注册商处删 DS**，否则切换后部分解析器对本域 serve-fail | 可开 |
| API 批量管理/更多记录数 | 用不上 | 单域名也基本用不上 |
| DNS 攻击防护与 30 天攻击历史 | 用不上 | 有，但权威面同时就是攻击面 |

诚实结论：走 A 则旗舰版对本域几乎全部闲置（免费版足以承担切换期），留作其他域名使用或退订；只有确定走 B 它才有常态价值。

## 6. 验证命令

```bash
# 权威 NS 在谁手里（路径 A 生效判据：返回 ESA 分配的 NS）
dig NS doutu.design +short

# 解析落点（路径 0/过 A 前应回 192.0.2.10；ESA 代理开启后回边缘节点 IP）
dig A doutu.design +short
dig A www.doutu.design +short

# 全链路（ESA → nginx → node）
curl -sI https://doutu.design/api/health
curl -sI https://www.doutu.design/ | head -n 5   # 应为 301 Location: https://doutu.design/（A）或反之为 B

# HTTP/3 已开（应见 alt-svc: h3=...）
curl -sI https://doutu.design/ | grep -i alt-svc
```
