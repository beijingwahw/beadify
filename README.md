# Beadify 拼豆图纸生成器

将任意图片转化为拼豆图纸：三种质量模式（完美复现 / 中等质量 / 基础呈现）、多品牌色卡（MARD / 黄豆豆 / 小舞 / 漫漫 / 优肯 / COCO）、库存匹配、采购清单、引导拼搭、云端保存与分享。

## 技术栈

- 前端：原生 JS + Canvas（无框架、无构建），Web Worker 处理图片转豆，Service Worker 离线缓存
- 后端：Node.js 原生 `http`（零框架），Supabase 作为存储（可选，无凭据时自动降级为纯本地模式）
- 测试：`node:test` 风格轻量断言脚本，覆盖颜色数学、编码、管线、服务器

## 快速开始

```bash
npm install
npm start          # 生产服务器（默认 http://localhost:3000）
npm run dev        # 开发用无缓存静态服务器（改文件即时生效）
npm test           # 运行全部测试
npm run lint       # ESLint 检查
```

### 环境变量（`npm start` 用）

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `PORT` | 否 | 端口，默认 `3000` |
| `HOST` | 否 | 监听地址，默认 `0.0.0.0` |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_INSTANCE_ID` | 否 | 三者齐全才启用云端 API；缺失时 API 返回 503，前端纯本地可用 |
| `TRUST_PROXY` | 否 | 置 `1` 表示信任反向代理传来的 `X-Forwarded-For`（限流按客户端 IP 计）。**不要**在直连公网时开启，否则限流可被伪造头绕过 |

参考 `.env.example`。本仓库不读取 `.env` 文件，请用部署平台的环境变量注入。

### 数据库初始化

在 Supabase 控制台的 SQL 面板执行 `schema.sql`（幂等，可重复执行）。**强烈建议**同时开启行级安全（文件内有 RLS 策略示例）。

## 云端 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，含 `db` 就绪状态 |
| POST | `/api/patterns` | 保存图纸，返回 `{ id, delToken }`（删除凭证，仅此一次返回） |
| GET | `/api/patterns` | 画廊列表，游标分页：`?cursor=<created_at>`，返回 `{ patterns, next }` |
| GET | `/api/patterns/:id` | 加载单张图纸 |
| DELETE | `/api/patterns/:id` | 需请求头 `x-delete-token`（保存时返回的删除凭证），否则 401/403 |

## 目录结构

```
server.js           生产服务器（静态 + 云端 API）
db.js               Supabase 客户端（懒加载，失败降级）
dev-server.js       开发用无缓存静态服务器
schema.sql          Supabase 表结构（幂等迁移）
public/
  index.html        应用外壳
  sw.js             Service Worker（自动提取带版本号的 js/css）
  js/
    colormath.js    颜色数学（sRGB/CIELAB/CIEDE2000/两阶段匹配器）
    pipeline.js     图片转豆管线（worker 与主线程共用）
    brands.js       多品牌色卡数据 + 跨品牌对照
    colorscience.js 调色板预计算缓存
    renderer.js     Canvas 渲染器（backing + 视口 blit）
    cloud.js        云端 API 客户端 + 图纸编解码
    localdb.js      IndexedDB 本地存档
    worker.js       图片转豆 Worker
    app.js          应用核心（状态/设置/生成/色卡编辑）
    app-cloud.js    云端保存/画廊/分享 UI
    app-stock.js    库存录入/导入导出/档案 UI
    app-shopping.js 采购清单 UI
    app-assembly.js 引导拼搭 UI
    app-editor.js   裁剪旋转 UI
    app-export.js   导出/打印/对照表 UI
test/               断言测试（npm test）
tools/gen-icons.js  PWA 图标生成（npm run icons）
tools/split-modules.js  从单体 app.js 拆分模块（app-*.js 的单一来源，幂等）
tools/verify-split.js   校验拆分完整性（方法无缺失/无重复/调用可解析）
tools/smoke.js      DOM 沙箱冒烟：合并后 App 对象方法齐全（已并入 npm test）
tools/resolve-check.js  按方法名定位其归属模块文件
```

## 版本说明

前端资源用 `?vN` 查询串做缓存破坏（`index.html` 中修改版本号即可），Service Worker 安装时会自动提取并缓存所有带版本号的 js/css，无需手动同步清单。

## 安全模型

- 保存时生成删除凭证（`del_token`，随机 UUID），仅通过 POST 响应返回一次，DELETE 必须携带
- 限流默认按 socket 地址计（不信任 `X-Forwarded-For`），仅在 `TRUST_PROXY=1` 时信任代理头
- 所有响应带 CSP / nosniff / X-Frame-Options 等安全头
- 静态服务严格限制在 `public/` 目录内，路径穿越与畸形编码已被测试覆盖
