# jim-nestjs-admin-server

**Jim NestJS Admin v1.1.0** · [四仓配套版本](https://jim-nestjs-admin.github.io/doc/changelog/releases.html) · [Compatible versions](https://jim-nestjs-admin.github.io/doc/en/changelog/releases.html)

**[本机快速启动](#快速开始)** · [使用现有 MySQL、Redis 或 Docker](https://jim-nestjs-admin.github.io/doc/guide/start.html) · [Run locally](https://jim-nestjs-admin.github.io/doc/en/guide/start.html)

## 插件系统 / Plugins

在平台管理 → 插件管理[安装和使用插件](https://jim-nestjs-admin.github.io/doc/modules/plugins.html)。在开发环境构建 server 后，用 `pnpm jim plugin create fulfillment ./my-plugin` [制作履约订单插件](https://jim-nestjs-admin.github.io/doc/modules/plugin-development.html)。只向主站提供签名包和已核对的公钥，私钥离线保管。

[Install a plugin](https://jim-nestjs-admin.github.io/doc/en/modules/plugins.html) in Platform → Plugin management. [Build the order example](https://jim-nestjs-admin.github.io/doc/en/modules/plugin-development.html) with the CLI or export a manifest in the generator. Keep the signing key offline.

## 业务微服务 / Business services

含 `src/core/services` 的源码默认单机运行。用 `@JimService` 和 `@JimMethod` 声明可以安全重算的业务方法，或在生成规格中开启 `options.serviceEnabled`。构建后运行 `pnpm jim read service --lang zh` 查看包裹称重实例，运行 `pnpm jim service --help` 查看运维命令。私有清单 `.env.services.json` 不可提交或分享。运维修改清单并重启主站后，请在平台运行监控里确认实际服务版本。

Start in the host and move selected pure calculations to workers. Use the decorators above or the generator option. After building, run `pnpm jim read service --lang en` for the parcel example. Keep the manifest private. Restart the host after configuration changes. Verify the active version in the platform runtime monitor. Database writes and permission checks stay in the host.

### 整个业务模块独立运行 / Standalone business module

按[履约订单示例](https://jim-nestjs-admin.github.io/doc/modules/order-service.html)开启 `options.moduleEnabled`，生成的 `@JimModule` 默认随主进程运行。登记、迁移并构建后，用 `pnpm jim module init fulfillment-order fulfillment/order` 预览独立进程配置。独立进程与主站共享 MySQL 和 Redis，使用兼容表结构。修改部署配置后重启主站。

Follow the [fulfillment order example](https://jim-nestjs-admin.github.io/doc/en/modules/order-service.html) to generate a module with `options.moduleEnabled`. Run `pnpm jim module --help` after building. The optional worker listens on loopback and shares MySQL and Redis with the host. Keep both versions compatible with the same schema. Restart the host after changing the deployment target.

## 从最小项目开始 / Start small

在开发库预览和写入时可加 `--lang en`。完整开发 MCP 的 `preview_spec`、`write_spec` 接收相同的 `lang`。生成内容和指纹不随语言改变。

Use `--lang en` for English steps in codegen previews and writes. For the development MCP, pass `"lang": "en"`. With both source repositories clean, build the server and run `pnpm test:export` to verify the three export modes offline.

在并排的干净源码仓中构建 server，确认本机开发环境，在 server 运行 `pnpm jim init ../base --setup`。核对 `selected` 仅含 `file`、`withExamples` 为 false，再追加 `--apply`。在新项目安装并构建后运行 `pnpm jim plan .agents/skills/jim-crud/references/resource.json`。按[创建指南](https://jim-nestjs-admin.github.io/doc/cli/create.html)生成、登记和验证权限。选会员会带上 CMS。未选的 CMS 和会员不会在空库建表，已有库保留历史和数据。

Use `--modules` to select modules and `--with-examples` to copy removable scripts. The latter activates no modules. Read the [setup guide](https://jim-nestjs-admin.github.io/doc/en/cli/create.html) for CLI and MCP steps. Inspect `written`, keep manual edits and preview again before retrying `skipped` or `failed`. Never remove migration history to force an upgrade.

## 可选演示 / Optional exercises

演示脚本需用源仓或在创建时加 `--with-examples`。

在独立工程按[采购示例](https://github.com/Jim-NestJS-Admin/server/blob/main/examples/delivery/README.md)核对两级审批和入库。Node 22.13+ 可运行 `node examples/delivery/check.mjs`，只使用临时账本和本机通知接收器。[会员帮助页](https://github.com/Jim-NestJS-Admin/server/blob/main/examples/nuxt-member/README.md)逐次检查会话和附件。工单转派与超时见 `test/stage6-smoke.e2e-spec.ts`，仅在独立测试库运行。

Use the [local replay](https://github.com/Jim-NestJS-Admin/server/blob/main/examples/delivery/README.md) for purchase receipts and notification recovery. The [private help example](https://github.com/Jim-NestJS-Admin/server/blob/main/examples/nuxt-member/README.md) keeps site credentials on the server. These examples add no services to single-node deployments.

## 设备台账与客户端撤权 / Device register and client revocation

[手写](https://jim-nestjs-admin.github.io/doc/quick/manual.html)或[生成](https://jim-nestjs-admin.github.io/doc/quick/generate.html)同一个模块，先预览 `pnpm jim sync`，再迁移、同步菜单、更新套餐和角色。启用 OAuth 后，使用发现文档的 `revocation_endpoint` 撤销刷新令牌，并用旧访问令牌复测业务 MCP。仅有 JWT 的用户在个人中心撤销授权。

Follow the [device tutorial](https://jim-nestjs-admin.github.io/doc/en/quick/manual.html) to register modules, migrate and grant access. With OAuth enabled, submit the refresh token to the advertised revocation endpoint, then check that MCP denies the old access token. JWT-only users can revoke the grant in their profile.

[快速开始](https://jim-nestjs-admin.github.io/doc/guide/start.html) · [Jim CLI](https://jim-nestjs-admin.github.io/doc/cli/create.html) · [Docker](https://jim-nestjs-admin.github.io/doc/deployment/docker.html) · [1Panel](https://jim-nestjs-admin.github.io/doc/deployment/panel.html)

## Docker 部署与回退 / Deploy and recover

[1Panel 升级](https://jim-nestjs-admin.github.io/doc/deployment/panel.html)后运行 `node deploy/stack/panel.mjs --status`，再与发布记录逐项比较镜像 ID。离线 CLI 和开发 MCP 的 `imageIdentityVerified`、`recoveryReconciled` 始终为 false。[回切前](https://jim-nestjs-admin.github.io/doc/deployment/failover.html)核对实际业务记录与附件，超时写入先查结果。

After a [1Panel upgrade](https://jim-nestjs-admin.github.io/doc/en/deployment/panel.html), compare image IDs from `node deploy/stack/panel.mjs --status` with the release record. CLI and development MCP leave both verification flags false. [Before failback](https://jim-nestjs-admin.github.io/doc/en/deployment/failover.html), reconcile confirmed writes, attachments and timed-out operations.

启动时明确设置 `NODE_ENV`，发布镜像只接受 `production`。Linux 部署预检若提示 `RUNTIME_ACCOUNT_PERMISSIONS`，核对非敏感初始化脚本的 0644 权限，保持私钥和环境文件受限。跨机部署设置 `SHARED_VOLUME_ID` 并核对 [共享卷与主备切换](https://jim-nestjs-admin.github.io/doc/deployment/scale.html)。

Set `NODE_ENV` explicitly. The release image requires `production`. Keep the MySQL init script readable by the container user and restrict secrets. For shared volumes configure `SHARED_VOLUME_ID` and follow the [cross-host drill](https://jim-nestjs-admin.github.io/doc/en/deployment/scale.html).

空库自动创建 `jim_runtime`，API 与 Worker 仅有业务库的查询、插入、更新和删除权限。迁移沿用 `jim_app`。已有卷升级前先按[升级指南](https://jim-nestjs-admin.github.io/doc/deployment/rollback.html)配置独立的 `RUNTIME_DB_PASSWORD` 并建立账号。生产环境保留历史迁移，隐藏订单示例。1Panel 新装在 `deploy/stack/.env` 中设置唯一的 `JIM_PANEL_PROJECT`（例如 `jim_demo`）。目标 Linux 主机用本地 Docker socket，构建后执行 `node deploy/stack/panel.mjs`，启动前加 `--check`，启动后加 `--status`。旧卷没有归属标签时保留原编排并先做隔离恢复验证，禁止重建空卷冒充升级。

The stack uses a separate DML account for API and Worker processes. Existing volumes need a one-time [account upgrade](https://jim-nestjs-admin.github.io/doc/en/deployment/rollback.html). For a new 1Panel install set a unique `JIM_PANEL_PROJECT` in `deploy/stack/.env`. Run `node deploy/stack/panel.mjs` on the Linux host, then repeat with `--check` before starting and `--status` afterwards. Keep legacy volumes on their original stack until an isolated restore has been verified.

保留原单机 Node 入口和开发依赖 `deploy/docker-compose.yml`。完整栈位于 `deploy/stack/`，要求相邻的 admin 仓库。使用空库首次安装时，在 server 执行以下步骤。替换 HTTPS 地址，准备 `deploy/stack/tls/fullchain.pem`、`privkey.pem`，并保护生成的部署配置。初始端口只绑定到本机。

```bash
node deploy/stack/configure.mjs https://admin.example.org:8443 release-1
# Install TLS files before continuing.
pnpm build
pnpm jim deployment
cd deploy/stack
docker compose config --quiet
docker compose build api web
docker compose up --no-build -d --wait --wait-timeout 240
docker compose ps -a
```

首次使用 `JIM_MODE=init`。两个租户的 admin 分别改密后移除 BOOTSTRAP_PASSWORD、PLATFORM_PASSWORD，改为 `JIM_MODE=upgrade`。只由一次性任务执行迁移，默认 `all`，可选 [API 与 Worker 分离](https://jim-nestjs-admin.github.io/doc/deployment/scale.html)。保留已知可用镜像、数据库、队列、文件与密钥的一致备份。新版本不能读取旧结构时停止升级。

Use [the handbook](https://jim-nestjs-admin.github.io/doc/en/deployment/docker.html) for first boot and [rollback](https://jim-nestjs-admin.github.io/doc/en/deployment/rollback.html) for existing data. The CLI and development MCP tool `inspect_deployment` read local inputs only. Run `JIM_STACK_TEST=1 bash test/compose-stack.sh` only in a clean disposable Linux checkout with a local Docker engine and a matching admin checkout. It creates temporary credentials, runs a separate stack and removes its own test volumes. Never run it on a production host.

基于 **NestJS + TypeORM + MySQL** 的通用后台管理框架（后端）。写一次实体和配置，就能得到完整的增删改查接口、权限码、字段清单和页面描述；内置多租户、多级组织、数据权限、字段权限和代码生成器，适合作为企业后台项目的起点。

> 前端项目：[Jim-NestJS-Admin/admin](https://github.com/Jim-NestJS-Admin/admin)（Vue 3 + Element Plus，基于 Pure Admin）

## 功能特性

**通用 CRUD**
- `@CrudController` 按配置自动生成分页、详情、新增、修改、删除、导出接口和页面描述 `GET /admin/<资源>/schema`
- 乐观锁：两人同时编辑，后保存的人收到冲突提示，不会覆盖别人的修改
- 批量操作整批成功或整批不执行；钩子在事务里执行
- 软删除 / 硬删除可选，软删除带回收站（恢复、彻底删除）
- 主子表聚合保存：多个子表、增改删一次提交、同一事务
- 导出 CSV / Excel，与字段权限、逐行脱敏共用同一套规则，防公式注入

**权限体系**
- 菜单 / 按钮权限（RBAC），后端按权限码拦截
- 矩阵权限：同一个人在不同组织有不同角色
- 数据权限：全部 / 本组织 / 本组织及下级 / 仅本人 / 自定义
- 字段权限：每个字段对每个角色可设为可编辑、只读、脱敏、隐藏，后台配置保存即生效

**多租户与组织**
- 共享数据库 + `tenant_id` 隔离，查询自动带租户，写入有越租户保险
- 多级组织（集团 → 公司 → 部门 → 站点），用户可属多个组织、有多个上级

**系统管理**
- 用户、角色、组织、菜单、字典（平台系统字典 + 租户业务字典）、系统参数
- 操作日志、登录日志；[文件中心](src/modules/file/README.md) 支持本地私有目录、腾讯云 COS、阿里云 OSS 和 Amazon S3

**安全基线**
- 双令牌（短期访问 + 长期刷新），刷新令牌轮换防重放；改密、禁用、踢人立即失效
- 图形验证码、登录失败锁定、分级限流、幂等键防重复提交
- 结构化日志（Pino）自动隐去密码、令牌、密钥；启动时校验环境变量
- CI 检查依赖漏洞和密钥泄露（gitleaks）

**开发工具**
- 代码生成器（仅开发环境）：逐字段配置列表、查询、表单、字典、字段权限，选单表 / 树表 / 主子表模板，一次生成前后端代码
- 导出 OpenAPI，前端据此自动生成类型安全的接口代码

## 技术栈

| 类别 | 选型 |
| --- | --- |
| 框架 | NestJS 12、TypeScript |
| 数据库 | MySQL 8.4 + TypeORM |
| 缓存 | Redis |
| 日志 | Pino |
| 测试 | Vitest（单元 + 端到端） |
| 代码检查 | oxlint、Prettier |

## 后台登录与 HTTPS

生产环境请在网关终止 TLS，前端和后台接口全程使用 HTTPS。仅开放网关，禁止公网直连 Nest 监听端口。网关应拒收明文凭据请求，覆盖客户端传入的转发头，并将真实外部协议写入 `X-Forwarded-Proto`。按实际受控代理层数配置 `TRUST_PROXY`，例如仅经过一层受控代理时设为 `1`。检查 `AUTH_ADMIN_ORIGINS` 中的每个来源都使用 HTTPS。生产后台接口对不安全的连接返回 403，健康检查仍可用于内网探活。

账号密码登录默认使用会话 Cookie。选择保持登录时，服务端仅允许不超过 `AUTH_REFRESH_TTL_DAYS` 的 1、7、30 天选项。默认上限 7 天，只有上限达到 30 天才显示 30 天。刷新和切换组织不会重置期限。空闲退出、改密和主动注销仍可提前结束会话。共用设备请主动退出，浏览器恢复窗口时可能同时恢复会话 Cookie。

## 快速开始

准备 Git、Node.js 22.13+、pnpm 10.28.0，启动本机 MySQL 8、Redis，并在 MySQL 准备独立空库 `jim_admin_local`。仅首次配置使用以下步骤。

Use Node.js 22.13+, pnpm 10.28.0, local MySQL 8 and Redis. Prepare an empty `jim_admin_local` database for development. Run these steps once in a fresh checkout.

```bash
git clone https://github.com/Jim-NestJS-Admin/server.git
git clone https://github.com/Jim-NestJS-Admin/admin.git
cd server
pnpm install --frozen-lockfile
pnpm setup:local
```

输入 MySQL 和 Redis 的端口及凭据，向导只读检查本机空库和 Redis PING，生成 `server/.env`、`admin/.env.local`。已有配置不会覆盖。还没有两项服务时，改用[可选 Docker 方式](https://jim-nestjs-admin.github.io/doc/guide/start.html)。确认是独立开发空库后运行：

Enter local ports and credentials. The wizard checks for an empty database, pings Redis and creates both configuration files with random application secrets. For new containers see the [optional Docker instructions](https://jim-nestjs-admin.github.io/doc/en/guide/start.html). Confirm the database is isolated and empty before initializing it.

```bash
pnpm bootstrap:local
pnpm start:dev
```

打开 [接口文档](http://127.0.0.1:3000/docs)。按[前端快速开始](https://github.com/Jim-NestJS-Admin/admin#快速开始)启动同级 admin，从本机 `server/.env` 查看 `BOOTSTRAP_PASSWORD`，使用租户 `default`、账号 `admin` 登录。初始化不会重置已有密码。保管好密码，勿提交配置。再次启动只需运行 `pnpm start:dev` 和前端 `pnpm dev`，并保持 MySQL 和 Redis 运行。

Leave the API running. In the sibling admin directory run `pnpm install --frozen-lockfile` and `pnpm dev`. Use tenant `default`, account `admin` and the private `BOOTSTRAP_PASSWORD` in `server/.env`. Never commit credentials.

## 常用命令

生产启动禁止开启 `SWAGGER_ENABLED`、`CODEGEN_ENABLED` 或 `OPENAPI_EXPORT`。升级前移除旧的显式开关。开发 CLI、开发 MCP、OpenAPI 导出和 E2E 在独立副本使用。进程或项目 `.env` 标为生产时拒绝开发命令，仅保留 Jim 帮助、`pnpm jim deployment` 及不带 `--live` 的 `pnpm jim runtime`。写入、压测及现场检查前显式声明开发或测试环境，另行核实目标、凭据和清理授权。

Production startup rejects Swagger, code generation and OpenAPI export flags. Remove these overrides before upgrading. Use a separate development or test checkout for tooling. When the process or project declares production, Jim only allows help, offline deployment checks and offline runtime checks.

| 命令 | 作用 |
| --- | --- |
| `pnpm start:dev` | 监听源码，自动编译并重启后端，保留终端历史输出 |
| `pnpm build` / `pnpm start:prod` | 构建 / 运行构建结果 |
| `pnpm bootstrap:local` | 本地库迁移 + 初始化数据 |
| `pnpm migration:local` | 只执行迁移 |
| `pnpm menus:local` | 生成新模块后只补菜单 |
| `pnpm lint` / `pnpm typecheck` | 代码检查 / 类型检查 |
| `pnpm test` / `pnpm test:e2e` | 单元测试 / 端到端测试 |
| `pnpm openapi:export` | 导出接口文档到 `openapi/admin.json` |

端到端测试使用 `<DB_NAME>_test` 库并会清空它，**不要**让它指向开发库。compose 首次启动时会自动建好测试库；已有数据卷时需手动创建，详见 [docs/开发记录.md](docs/开发记录.md)。

## 目录结构

```
src/
├── core/          # 框架底座：crud、auth、permission、field-perm、tenant、security、logger……
├── modules/       # 业务模块：system（系统管理）、system-log、file、codegen
└── scripts/       # 本地初始化脚本
deploy/            # 本地 Docker 环境
openapi/           # 导出的接口文档
```

## 按任务找模块

| 想做什么 | 从哪里开始 |
| --- | --- |
| 给业务单据加审批 | [表单](src/modules/form)、[审批流](src/modules/workflow) 支持节点字段规则、审批记录与结果回写。先按下方示例规划模块。 |
| 开发多语言网站和会员端 | [CMS](src/modules/cms) 管理站点、菜单与内容，[会员](src/modules/member) 管理独立身份与设备会话。 |
| 接入第三方应用 | [企业集成](src/modules/integration)、[OAuth](src/modules/oauth) 和[运行时 MCP](src/modules/mcp) 按租户和权限开放能力。 |
| 配置通知与后台任务 | [站内信](src/modules/notify)、[定时任务](src/modules/task) 和[可选实时推送](src/modules/realtime)。 |

开发新模块时使用 [Skills](https://github.com/Jim-NestJS-Admin/skills)、离线 CLI 和本地开发 MCP。先用 `plan` 查看计划，再用 `inspect_module` 核对权限。确认本机开发库和生成目录后，在 `NODE_ENV=development`、`CODEGEN_ENABLED=true` 下去掉 `--offline` 并重连，用 `validate_spec` 和 `preview_spec` 检查文件差异。生成后运行 `audit` 或 `audit_module`，最后登录隔离环境验证。业务系统中的 MCP 设置仅用于运行时接入。

## 业务单据审批与历次送审

单表审批从 [设备领用规格](.agents/skills/jim-approval/references/access.json) 开始。在 server 目录运行以下命令检查将要生成的文件和权限。

```bash
pnpm build
node dist/scripts/jim.js plan .agents/skills/jim-approval/references/access.json --approval
```

生成后先注册模块和迁移，重新导出 OpenAPI 并同步客户端。在已授权的环境初始化菜单、分配角色并发布匹配业务来源的流程。申请人需要单据详情、送审、流程发起权限。审批人需要当前业务单据的读取权限和相应任务权限。

驳回修正后重提会创建新实例。使用 `POST /admin/workflow/instance/submission-history`，请求体中的 `id` 是已知流程实例编号。接口要求 `workflow:instance:info`，按当前租户、来源、单据编号和人员参与范围过滤，每次最多返回 20 条摘要。若 `more` 为真，下一页传上页最后一个实例编号作为 `before`。展开任一实例时调用 `workflowInstanceDocument` 重新核对详情和字段权限。切勿用当前行替代历史快照。

[业务单据开发指南](https://jim-nestjs-admin.github.io/doc/starter.html) · [本地开发 MCP 与 CLI](https://jim-nestjs-admin.github.io/doc/codegen.html)

### 物资领用与本机诊断

[领用单规格](.agents/skills/jim-approval/references/supply.json) 演示用 `masterDetail`、`reviewFields` 和 `reviewLines` 生成一张主单和一张明细表。保存时校验 1–200 行，按分计算，审批通过后按实例与版本回写总额和状态。申请人不能办理自己的明细单。普通审批可在节点选择「禁止申请人自审」。驳回后从业务列表改量重提，历史金额保持原值。

```sh
pnpm build
pnpm jim plan .agents/skills/jim-approval/references/supply.json
pnpm jim doctor
pnpm jim doctor .agents/skills/jim-approval/references/supply.json --grants grants.json --evidence evidence.json --live
```

前两项诊断参数文件请按[生成器指南](https://jim-nestjs-admin.github.io/doc/codegen.html#module-audit)准备。开发 MCP 的 `project_doctor` 共用离线检查。CLI 还检查 Git，`--live` 仅允许 development 下的回环 IP，只读取迁移表并向 Redis 发送 PING。不会自动补授权、执行迁移或发布流程。

## 模块规划和 MCP

构建后在 server 目录试用。下列操作不需要业务令牌。

```bash
node dist/scripts/jim.js modules member
node dist/scripts/jim.js docs approval --lang en
node dist/scripts/jim.js read approval
node dist/scripts/jim.js plan .agents/skills/jim-approval/references/supply.json
```

先看 `dependencies` 和 `installation.steps`。按顺序登记模块和迁移、生成客户端、处理导航、语言包、菜单和审批。计划不会执行变更。用 `node dist/scripts/codegen-mcp.js --offline` 启动只读 stdio 服务，提供指南、依赖、计划和诊断。完整开发模式的 `run_checks` 会运行本地项目脚本，先核实工作区可信。它不执行迁移和端到端测试。

业务 MCP 在每个 HTTP 请求上按应用授权、租户限制和用户权限过滤工具。调用仍走原有授权和审计。自定义只读动作可标注 `@Perms('asset:device:info', { effect: 'read' })`，高风险优先。用 `workflow.compare_submissions` 对照同一单据的两次送审，需有两次流程及来源单据的读取权限。成功结果提供 `structuredContent.data`，同时保留文本 JSON。

## 参与贡献

欢迎提交 Issue 和 Pull Request，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。发现安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 许可证

[MIT](LICENSE) © 2026-present Jimmy


### 编码字段登记与绑定诊断

开发时用`pnpm start:dev`，不要用`node dist/main.js`替代监听模式。每次自动重启会输出`CodeUsageDiagnostics`结构化日志：`registered`/`catalog_checked`说明声明登记与变更，`registration_failed`说明具体声明校验失败，`declaration_missing`说明上次声明本次缺失；`binding_checked`/`bindings_summary`按租户列出有效、待绑定、目标/规则缺失、规则停用及不兼容状态。保存规则、绑定、动态表单设计后，会在事务提交后重新检查并输出；回滚单独标明，诊断失败不影响已提交操作的结果。

这些日志只读诊断，不自动删除或停用绑定。开发环境的`logs/code-usage-manifest.json`仅用于watch重启前后的代码声明差异；不是数据库注册表，`logs/`不纳入Git。直接运行开发命令时查看当前终端；本机由后台watch运行时，当前输出路径见`logs/dev-watch-current.json`，不同启动保留独立的`dev-watch-*.stdout.log`和stderr文件。未绑定是待配置告警，不等于登记失败。完整状态及验收步骤见文档仓库`contracts/code-rule.md`、`acceptance/T45-T46-business-code-fields-20261113.md`。

## 连接 MCP 开发模块

从 [MCP 开发入门](https://jim-nestjs-admin.github.io/doc/connect.html) 开始。在 server 执行 `pnpm build`，将编辑器的 stdio 命令设为 `node dist/scripts/codegen-mcp.js --offline`，工作目录选 server。先用 search_guide、inspect_module 做离线规划。完整开发模式在本地生成文件，业务 MCP 使用独立的 OAuth 授权。

新模块写入后核对 `.jim.json`，用 `preview_module_sync` 和 `pnpm jim sync` 查看整批变化。确认后使用 `pnpm jim sync --apply DIGEST`，再用 `pnpm jim sync --check` 复查。没有声明的旧模块先调用 `preview_install`，再从 server 运行 `pnpm jim install spec.json`。核对摘要及三个登记文件后，才用相同参数加 --apply <digest>。--requires area/item 声明其他已安装组件，--disable 停用且保留数据。重建前后端再重启。数据库迁移、菜单同步和授权独立确认。

用 `pnpm jim workflow` 查看送审步骤。外部客户端可导入 `dist/scripts/review-assistant.js`，仅向模型传指定字段。workflow.preview_submission → 人工复核 → workflow.request_submission → 后台确认 → operation_status。通用 invoke_action 不能绕过已注册单据的预览。

### 存量模块和业务分析

在 server 使用 `pnpm jim upgrade before.json after.json` 或本地 MCP 的 `plan_upgrade`。复检加 `--preview fresh.json --check`，检查 preview_spec 的最新文件状态。先停用再用 `jim install spec.json --uninstall` 归档登记，保留源码和数据库。成功变更通过 diagnostics_channel 的 jim.module.lifecycle 在本进程发布。

业务 MCP 新增 permission.explain、data.aggregate 和 workflow.analyze_bottlenecks。权限诊断限定本人，审批分析限定本人待办和已办。可信客户端用 `pnpm jim workflow policy.json` 校验策略，导入 review-workflow.js 组合授权、模型复核、条件暂停和后台人工确认。[示例与限制](https://jim-nestjs-admin.github.io/doc/connect.html)

## 审批交接与重审

- [流程设计与工作台](https://jim-nestjs-admin.github.io/doc/workflow.html#continuity)支持管理员逐项交接、异常接管、候选人独占认领、字段重审与节点通知。沿用原任务、参与者、发件箱和投递记录，无新增依赖或数据库迁移。
- [本地 MCP 配置示例](https://jim-nestjs-admin.github.io/doc/mcp-development.html#check-workflow)可直接交给 `check_workflow`，或在构建后运行 `pnpm jim workflow-check flow.json`。离线校验只检查结构。联调时另验组织、角色、操作权限和渠道绑定。
- `POST /admin/workflow/task/queue` 仅提供队列摘要。认领与交接分别使用 `claim`、`handover`，带任务编号、版本和幂等键，交接还需接收人与原因。本人投递状态从 `POST /admin/notify/message/deliveries` 读取。

### 模块协作与身份退出

- 在 server 构建后用 `pnpm jim install spec.json --optional stock/item` 查看可选模块就绪状态。用 `--adopt` 预览接管已有的独立静态登记，核对三份旧文件和三份生成文件后才追加 `--apply DIGEST`。不迁移数据库或授予权限。
- `pnpm jim pipeline plan.json` 与开发 MCP 的 `plan_pipeline` 校验跨模块只读步骤。可信宿主用 `McpPipeline` 绑定用户、组织、租户、客户端和独立密钥。Redis 保存进度摘要 24 小时。恢复会重新走业务 MCP 的 get 和字段权限。[编排示例](https://jim-nestjs-admin.github.io/doc/mcp-development.html#pipeline)
- 本人调用 `POST /admin/oauth/grant/sign-out-apps` 须带幂等键。身份应用每次校验 `/oauth/userinfo`，收到 401 即销毁本地会话。该动作保留后台会话与业务 OAuth 授权。
- 隔离库回归用 `pnpm test:e2e stage6-smoke`。普通租户测试覆盖授权、字段隐藏和撤权，调岗测试检查原组织接管与新组织隔离。企微测试只替换渠道网络边界。

### 业务模块的发现与启停

在 server 构建后运行 `pnpm jim discover`，或让开发 MCP 调用 `discover_modules`。只读取模块声明，未登记代码不会自动执行。`*.menu.json` 旁可放同名 `*.plugin.json`，声明必选依赖、可选依赖、按钮降级规则和只读共享字典。查看 [采购与库存的完整示例](https://jim-nestjs-admin.github.io/doc/codegen.html#plugin-list)。

运行 `pnpm jim install spec.json` 预览，核对下游受影响的权限和差异，再用相同参数追加 `--apply DIGEST`。重建、重启生效。迁移、菜单同步和授权独立执行。停用不删表或撤销人工授权。

### 业务模块裁剪和事务编排

- 构建后执行 `pnpm jim profile` 查看当前内置模块。用 `pnpm jim profile member,file` 预览完整保留清单，会员自动保留 CMS，示例订单和供应商会被停用。开发 MCP 对应 `preview_profile`。核对后追加 `--apply DIGEST`，重建并重启。文件接口可关，内部存储保留。
- 生成模块先停用再归档。保留规格、源码、迁移和角色关联，恢复时复用原规格安装。升级时先审查迁移 1814906215546、1814906215547，在批准环境执行迁移并同步菜单，核对旧授权。
- `pnpm jim compose receive.json` 和开发 MCP 的 `plan_composition` 只读预览。可信后台任务通过 [CompositionRunner](src/core/composition/runner.ts) 使用同库事务或带补偿的分步事务。动作使用传入的事务管理器，检查数据范围。超时为协作式取消，暂停后按同一身份、业务键和输入恢复。禁止直接执行外部副作用。

### 批量登记模块与并行调拨

1. 保持 `server`、`admin` 同级。在 server 执行 `pnpm build`。生成器会自动输出声明，重新生成时保留目标状态。仅缺少声明的旧模块需把完整规格放进 `src/modules/<模块>/<业务>.jim.json` 的 `spec`，同级 `state` 取 `enabled`、`disabled` 或 `archived`。不删除未声明的登记。
2. 运行 `pnpm jim sync`，或用开发 MCP 的 `preview_module_sync` 检查整批依赖、菜单权限和字典。确认后用 `pnpm jim sync --apply DIGEST` 写登记，`pnpm jim sync --check` 检查是否还存在差异。迁移、同步菜单、授权和重启分开执行。
3. `pnpm jim compose transfer.json` 和 `plan_composition` 都返回执行批次 `waves`。仅 `saga` 支持显式 `after`，每批最多并行四项。动作与检查点在同一事务提交，外部调用须另行设计。
4. 升级时先执行迁移 `1814906215548` 并补菜单。业务模块导入 [CompositionModule](src/core/composition/composition.module.ts)，注册 [恢复器](src/core/composition/monitor.ts)。监控接口按本人、租户和组织过滤，恢复要求版本一致、原始输入一致及当前动作授权。详见[调拨示例](https://jim-nestjs-admin.github.io/doc/codegen.html#parallel-transfer)。

### 领用与库存的联调

- `pnpm jim sync --module warehouse/balance --state disabled` 预览停用影响。核对 `changedModules`、`dependents`、`blockedAdded`。原命令加 `--apply DIGEST` 只保存声明。再单独预览整批 `pnpm jim sync`，确认后用新摘要登记。开发 MCP 的 `preview_module_sync` 只读。
- [modulePlan](src/core/composition/plan.ts) 用宿主指定的模块和必经顺序约束配置。`pnpm jim compose plan.json --policy policy.json` 与 `plan_composition` 可提前验证条件、重试及依赖。
- 升级时在启动新代码前执行 `1814906215549`。步骤提交、重试、失败、补偿和恢复动作写入 `sys_composition_event`。本人可用 `POST /admin/task/composition/history` 按 `id` 和可选 `before` 查看历史。未记录的旧步骤不回填。

### 模块安装和编排运维

在 server 执行 `pnpm build`、`pnpm jim delivery`，或用开发 MCP 的 `diagnose_delivery` 只读预检。审核差异后用 `pnpm jim delivery --apply <摘要>` 登记源码。确认目标是本机开发库后，使用**登记后**的摘要执行 `pnpm jim delivery --local <新摘要>`，会重新编译、执行待办迁移和同步菜单。重启后另验套餐、角色、数据范围和真实接口。未声明的旧模块仅提示人工核对，不能据此卸载。

编排监控将 `task:composition:monitor`、`task:composition:request` 和 `task:composition:resume` 分离。运维按授权范围查看异常和申请恢复，只有原办理人能在原组织用最新版本恢复。业务服务必须登记恢复器，重新验证动作权限和原始输入。详见[开发指南](https://jim-nestjs-admin.github.io/doc/tasks.html)。

## 开发前检查与交付

在 `server` 构建后运行。要求同级有 `admin`。开发 MCP 的 `inspect_readiness` 与第一条命令共用离线检查，优先修复 `blockers` 里的第一项。核心层不能反向导入业务模块。

```sh
pnpm jim readiness
pnpm jim init ../my-project --setup
pnpm jim upgrade before.json after.json --from 1.2.0 --to 1.3.0
pnpm jim release-check .env.production
pnpm jim benchmark 3000
```

- init 为预览，确认新目录后加 `--apply`。生成两端本机配置和随机密钥，依赖安装、启动数据库和迁移分别确认。启动本地 Compose 时用独立项目名、未占用端口与新数据卷。
- 版本检查只接受正式三段版本。删改结构需人工复核。单模块最近一次独立提交可用 `pnpm jim rollback <完整提交号>` 预览，前端加 `--admin`。逐文件核对后追加 `--apply <digest>`，只在干净开发分支写反向补丁，不改历史、不回退库。
- release-check 检查候选生产配置、两端构建入口和 OpenAPI 摘要。benchmark 只请求指定回环端口的 /health，8 并发 200 次。部署前仍须确认迁移、备份恢复、鉴权、浏览器和业务负载。
- 先执行 Authenticator1814906215551 迁移。可选 `AUTH_TOTP_KEY` 为独立的随机 32 字节十六进制密钥，须备份并在实例间保持一致。启用后个人中心可绑定 OTPAuth 动态码。不要与全局 LoginFactor 混用，切换前先处理全部已有绑定。严禁记录二维码内容。
- 可选 `OAUTH_LOGOUT_TARGETS` 见 .env.example。仅身份应用可接收 oidc-provider 签名的后台退出通知，需与注册回调同源。接收方须验签和防重放，仍需检查 userinfo。失败记录为 `sso.logout.failed`，不会恢复已撤销的授权。

## 恢复码、退出投递与装配审计

先应用 `1814906215552-RecoveryDelivery`，再启动新版本。内置认证器绑定后可用当前密码和新动态码生成 8 个一次性恢复码，每个有 128 位随机量。按账号加锁替换摘要。使用后撤销旧后台会话，登录后的 10 分钟内可验证密码和新动态码换绑。接入自定义 AuthUserStore 时显式实现 updateRecovery，否则关闭恢复功能。不要记录或代理缓存恢复码响应。

SSO 撤销与每个目标的投递记录一起提交。进程每 15 秒扫描，首发失败后延迟 30、120、480 秒重试。地址变化、重获身份授权或次数耗尽时停止。接收方需幂等，不能依赖通知替代令牌校验。用 `GET /admin/oauth/grant/logout-deliveries` 查本人最近 50 条记录。

`pnpm jim readiness --check` 和开发 MCP `inspect_readiness` 共用只读装配报告。处理 `assembly.state` 后再执行构建、迁移及菜单同步，重启检查权限。工作流文档和附件查询在 WorkflowDocumentReader，写事务仍由 WorkflowRuntimeService 控制。生成器从 TableIntrospection 读取结构，写入继续经过安全路径与指纹检查。

## Excel 批量新增与发布检查

先迁移 `1814906215553-ImportJob`，确保 MySQL、Redis 和任务队列可用。参考 `purchasing/supplier`，为使用标准新增的单表控制器显式填写 `importFields: ['name', 'enabled']`。生成器使用 `options.importFields`，留空关闭。模板只提供可写列。异步执行逐行重新授权，复用新增校验、事务和钩子。仅为没有不可回滚外部副作用的资源开启。

- 在 server 构建后执行 `pnpm jim import-plan ./supplier.json` 或调用开发 MCP 的 `inspect_import`。离线规格示例 `supplier` 默认关闭导入，已接入的示例控制器单独声明了这两列。
- 在后台下载模板并预览。单工作表 XLSX 最多 2 MiB、10,000 行，超限需拆分。确认后每次派发最多处理 50 张单据或单表记录。成功行不回滚，失败行下载报告后单独修正。同一用户、组织、资源和相同规范化内容复用原任务。中断后 24 小时内可从断点继续，时间从创建计算。
- `node dist/scripts/jim.js benchmark 3000 > current.json` 保存回环样本。用 `pnpm jim release-check .env.production --compare baseline.json current.json` 同时核对配置、产物、契约和性能。P95 超出基线的 125% 且增加超过 5 ms，或样本不合格，命令失败。全程不部署。

主子表只开一个明细资源，使用 `options.importFields` 和 `options.importDetails` 明确两组可写列。模板每行一条明细，同单重复主表值和文本分组编号 `_group`。单据、明细和游标同事务。巡检类审批仅配置 `reviewLines.fields`，金额单据同时指定数量、单价。详见[巡检示例](https://jim-nestjs-admin.github.io/doc/crud.html#inspection)。

## 改动验收与底座升级

构建后在 server 下运行。开发 MCP 的 `inspect_impact` 只分析源码，`run_checks` 与 `jim verify` 共用固定命令，运行前确认两个项目可信。验收仍需隔离库及浏览器。

```sh
pnpm jim impact server/src/core/crud/base.service.ts
pnpm jim verify
pnpm jim upgrade-check origin/main origin/main
pnpm jim compare-business current.json baseline.json
```

最后两条分别检查本地已获取的前后端目标提交和同口径的隔离测试指标。升级预检不会合并、安装依赖或执行迁移。[操作步骤](https://jim-nestjs-admin.github.io/doc/testing.html#business-probe)

### 生成页面的操作列

`pnpm jim plan spec.json` 和开发 MCP 的 `inspect_module` 提供 `rowActions` 说明。普通页面沿用 `CrudPage`，送审页面沿用 `ReviewCrudPage`。自定义按钮必须核对权限和状态，服务端独立鉴权。见[开发指南](https://jim-nestjs-admin.github.io/doc/crud.html#row-actions)。

### 审查本地双仓

在相邻的 server 和 admin 准备好后运行 `pnpm build` 和 `pnpm jim review`。检查 `complete`、`review.findings` 和 `fileCycles`。用 `pnpm jim impact server/src/modules/workflow/service/workflow-drafts.service.ts` 追踪影响。开发 MCP 的 `inspect_readiness` 返回同一份结构化架构报告，`inspect_impact` 按路径复查。两者都不改文件。

草稿读写和归属校验由 WorkflowDraftsService 负责，提交仍在审批事务中锁草稿。MCP 事件通过 TenantRepository.append 写入，无需回读编号。回归要覆盖首次计数、月度上限、撤权、跨租户拒绝和审计完整性。[审查步骤](https://jim-nestjs-admin.github.io/doc/mcp-development.html#dependency-review)

在没有 Git 历史的导出项目中，`jim doctor` 会把 `git.clean` 标为跳过。非金额示例可运行 `pnpm jim plan .agents/skills/jim-crud/references/inspection.json --approval`，或读取开发 MCP 的 `jim://codegen/examples/inspection`。

### 区分检查失败和运行态问题

`pnpm jim verify` 和开发 MCP 的 `run_checks` 逐项返回命令、项目、开始时间和 `durationMs`。先按失败项的 `project` 切换目录，再单独复跑 `command`。例如后端单测失败时可运行 `pnpm test --reporter=verbose`。只分享诊断字段，不上传原始日志。全仓扫描用例有各自的时限，未启用自动重试。

`jim review` 的 `cycleEdges` 列出目录环内部的实际静态引用。结合 `fileCycles` 和 Nest 模块的 imports、providers、exports 核实。审批记录、查看人、待办锁、实例回写和发件箱由 WorkflowRuntimeStore 在调用方事务中执行。

`jim profile` 的 `fileCenter` 区分文件中心接口和内部附件存储。变更后仍要重建、同步菜单、重启并核对权限。[模块验收](https://jim-nestjs-admin.github.io/doc/modules.html) · [隔离基准与双并发](https://jim-nestjs-admin.github.io/doc/testing.html#paired-business)

### 隔离验收

在一次性项目按内置 `inspection.json` 生成并登记巡检模块。确认使用空的专用 `_test` 库、独立 Redis，禁用外发通知。在 server 临时设置 `JIM_INSPECTION_E2E=1`，运行 `pnpm test:e2e test/stage6-smoke.e2e-spec.ts -t T218`，随后移除开关。测试会创建模拟租户与账号，登录后验证自审拦截、越权拒绝、驳回修改、重提通过、历史快照和会话撤销。

在隔离测试库的 T198 命令中同时设置 `JIM_BUSINESS_BENCH=1`、`JIM_BUSINESS_LEVELS=1`，结束后清除两个变量。`levels` 按 1、2、5、10 并发各采集 5 批 MCP 查询。最后一档前等待 61 秒，让用户限流窗口自然到期，等待不计入延迟。分别查看 `p95Ms`、`maxQueries` 和整批 `batchP95Ms`、`maxBatchQueries`。两份报告须同档同批，`failures` 非零则对比失败。另验证跨租户撤权被拒和本人撤权后 10 个并发请求均返回 401。

`WorkflowAssignmentService` 在调用方事务中处理派单、委托和转交。用 [模块验收步骤](https://jim-nestjs-admin.github.io/doc/modules.html#inspection-state) 复测归档与恢复。冷启动失败时检查 `reason`、`durationMs` 与可选的 `suites`，后者仅列出可识别的内置测试套件。

## 巡检增量升级与独立验收

从 `.agents/skills/jim-crud/references/inspection.json` 复制一份 `inspection-v2.json`。仅在主表 `fields` 末尾追加下列字段，保留旧版规格。

```json
{"property":"location","column":"location","type":"string","label":"巡检地点","length":80,"nullable":true}
```

在 server 构建后执行以下只读对照。离线开发 MCP 的 `plan_upgrade` 接收两份 JSON 对象作为 `before`、`after`，并传入 `versions` 的 `from` 和 `to`。两端应返回相同的摘要、`minimumBump=minor`、`add:equipment_inspection.location` 和 `databaseChanged=false`。

```sh
pnpm jim upgrade .agents/skills/jim-crud/references/inspection.json inspection-v2.json --from 1.0.0 --to 1.1.0
node dist/scripts/codegen-mcp.js --offline
```

用完整开发 MCP 的 `preview_spec` 核对实际文件。出现 `skip-modified` 时先备份、人工合并或将定制移到扩展文件。核对 SQL 后，仅将 `spec` 和完整的文件清单（`files[].key`、`files[].action`）保存到本机 `preview.json`，不保存写入令牌。给上面的 CLI 升级命令追加 `--preview preview.json`，或将该对象作为 `plan_upgrade` 的 `preview` 参数。核对 `compatibility`。`migrationOrder` 只列出本次预览的迁移，可能只有 Update。

获准写入后，在 server 运行 `pnpm jim audit inspection-v2.json --approval`，核对完整的 `migrations` 清单依次为 CreateEquipmentInspection、CreateEquipmentLine、UpdateEquipmentInspection。审查 `pnpm jim sync` 的登记差异，再用当次摘要确认。重新预览并更新 `preview.json` 后，在升级命令上加 `--check`。生成器不执行迁移。文件全部 unchanged 仍须单独查迁移记录和旧数据。

**回退前**先验证旧代码能否在新表结构上运行。代码可以单独回退时保留已生效的迁移和新增列。恢复数据前要有已验证可还原的备份，处理迁移后的新增数据。不要直接执行会丢失新列数据的 down。

常规 CI 不生成业务模块。仅在 `jim init` 的一次性项目中先生成、登记第一版巡检，显式设置 `DB_HOST` 和 `REDIS_HOST` 为 `127.0.0.1`，提供独立端口、凭据及 `DB_TEST_NAME=inspection_demo_test`。禁止使用共享库，测试可清空数据。关闭外发和付费服务。

1. 在 server 运行 `pnpm test:inspection`。检查主子表并发写入仅一次成功、审批中禁止删除、重复删除、编号冲突回滚、按批次恢复和旧版本拒绝。用受限复核人检查列表、详情、历史、导入模板、MCP 和原授权。通过角色配置隐藏 `equipment:inspection.line` 的 `result` 后，旧快照应停止显示受限内容。
2. 浏览器验收先导出 OpenAPI 并重新生成 admin 客户端。在无 Git 副本使用 `node scripts/gen-api.mjs --source-revision REVISION`，记录实际来源版本和生成的契约摘要。为 admin 提供 Playwright 和本机 Chrome，在 server 进程设置 `JNA_BROWSER_CHANNEL=chrome`、`JIM_INSPECTION_BROWSER=1`，再执行上述专项。测试入口用真实网关、测试验证码和两个独立会话，覆盖中文桌面、英文窄屏、自审拦截、驳回、编辑重提、批准、旧快照、切组织与撤销会话。结束后移除开关。
3. 按升级步骤登记第二版并构建。保留第一版的测试库，**先不要运行自动建表测试**。仅在核准新增列迁移后，设置 `JIM_INSPECTION_UPGRADE=1`，运行 `node test/inspection-upgrade.mjs`。它在独立测试库直接验证单个迁移的 up，不登记迁移历史。检查旧值、新列为空、快照不变。开发库另按版本化迁移流程验证登记。重新生成客户端、复测并清理测试环境。

在独立库和 Redis 中临时设置 `JIM_BUSINESS_WINDOWS=1`，单独运行 `pnpm test:e2e test/stage6-smoke.e2e-spec.ts -t T229`。每个窗口连续 13 批，每批 5 次查询，窗口间等待 61 秒。核对每轮 60 次成功、5 次限流、无服务错误、撤权后 5 次拒绝和月度净增 180。分别报告成功请求 P95、单请求与整批 SQL 峰值、100 ms 以上慢查询和未释放的 QueryRunner。避免跨 UTC 月界运行。结果仅代表本机突发负载。

### 巡检连续升级与迁移历史

保留三份完整规格。V2 在主表追加可空字符串 `location`（长度 80，巡检地点）。V3 复制 V2，在 `children[0].fields` 末尾追加下面一列。核对中文与英文显示为「巡检备注」和「Remark」。

```json
{"property":"remark","column":"remark","type":"string","label":"巡检备注","length":120,"nullable":true}
```

分两次执行升级。每次先检查手改和生成差异，获准后再登记、构建和执行版本化迁移。用 `pnpm jim audit v3.json --approval` 核对本模块登记的迁移文件。未传 `--grants` 时，`checks.package` 为 `null`，即使登记完整也可能退出 1。单独核对 `checks.migrations` 和每条迁移的 `registered`，再逐项排除其他阻塞项，才能判定模块是否就绪。把已登记的完整文件名按时间戳顺序放入 `history.json` 的 `registered` 数组（含 `.ts`），把数据库迁移表中**仅本模块**的类名按实际执行顺序放入 `applied` 数组。分别保留主表和明细的 Create、主表和明细的 Update。不要把预计执行顺序当成实测历史。

```sh
pnpm jim upgrade v2.json v3.json --from 1.1.0 --to 1.2.0 --preview preview.json --history history.json --check
```

开发 MCP 的 `plan_upgrade` 传入相同的 `before`、`after`、`versions`、`preview`、`history` 和 `check: true`。两端应返回同一摘要。离线检查只核对所传清单。缺少历史时不能证明数据库已升级。若历史顺序分叉，先核实实际表结构和迁移记录。待执行文件见 `remainingMigrations`。重跑前确认没有部分生效的 DDL，禁止直接补写记录或覆盖手改文件。停用后再恢复应保留声明格式。

在专用副本上验证重复执行无变化、旧单据和审批快照不变、新列默认空和新值可写。备份后在另一空副本恢复，对照主表、明细、快照和迁移记录，并用旧版字段读取。代码回退前单独核对兼容性。

### 完整后台与审批恢复

在已生成并登记巡检模块的一次性项目中，按后端 README 设置独立 MySQL 测试库、Redis、Playwright 和本机 Chrome。重新导出 OpenAPI 并生成客户端。在 server 同时设置 `JIM_INSPECTION_BROWSER=1`、`JIM_INSPECTION_UI=1`、`JNA_BROWSER_CHANNEL=chrome`，运行 `pnpm test:inspection`。仅开第一个开关时仍使用组件测试入口。完整模式从正式登录表单进入，验证码由专用 Redis 提供。核对双账号、中文桌面和英文窄屏、菜单、待办、驳回、重提、审批、历史深链接、切换组织和撤权后返回。结束后清除开关并关闭临时服务。

复验重启投递时，先执行 `pnpm build`，再跑完整浏览器专项。专项进程退出后保留原本机 MySQL、Redis 地址、独立端口、凭据和 `DB_TEST_NAME`，不要重新初始化数据。在 `server` 设置 `JIM_INSPECTION_RECOVERY=1`，依次执行 `node test/inspection-recovery.mjs resume` 和 `node test/inspection-recovery.mjs repeat`。两个进程都禁用自动同步表结构和外部投递。核对首次消费 4 条待发事件，再次启动不重复生成回执或站内信。结束后清除开关。

巡检专项同时检查人工审批与过期计时器认领竞争、重复办理、重新创建通知工作器后的发件箱消费及站内信去重。另在已用临时凭据初始化的本机导出项目中，保留 `BOOTSTRAP_PASSWORD`，显式设置独立端口和 `JIM_INSPECTION_SESSION=1`，按模块启停步骤执行 `node test/inspection-state.mjs STATE`。检查当前账号的菜单、九个权限及实际路由。跨重启对照改用 `node test/inspection-session.mjs`，保持该进程运行。另一终端逐轮构建和同步菜单，每轮完成后在首个终端依次输入 enabled、disabled、archived、archived、enabled。父进程只在内存保留首次登录会话。若出现 expired，只能说明会话过期，应重新登录复验。

独立库中临时设置 `JIM_BUSINESS_BOUNDARY=1` 后执行 `pnpm test:e2e test/stage6-smoke.e2e-spec.ts -t T236 --disableConsoleIntercept`。仅在已授权的计费回调内控制日期。核对跨 UTC 月界两个窗口各消费最后一个额度，重试不超额，其他租户计数不变。撤权竞争中区分在途请求和撤权完成后的新请求。报告仅代表两批计费操作的观测值。

### 核对新增列与迁移记录

在导出项目的 server 中构建后执行。第一条命令未传 `--grants`，可能返回 1。继续前核实生成了当前模块的有效审计 JSON，逐项检查 `checks`。

```sh
node dist/scripts/jim.js audit v3.json --approval > audit.json
node dist/scripts/jim.js upgrade v2.json v3.json --history history.json --audit audit.json > report.json
```

在 `history.json` 的 `registered`、`applied` 旁可增加 `observed` 数组。每个新增列写一项，迁移文件名以本次登记为准。例中从 V2 到 V3 只新增明细备注。

```json
{
  "table": "equipment_line",
  "column": "remark",
  "migration": "1866886546296-UpdateEquipmentLine-48378d3b48.ts",
  "actual": { "type": "varchar(120)", "nullable": true }
}
```

仅在专用副本核对 `information_schema.columns` 的 `COLUMN_TYPE` 和 `IS_NULLABLE`。确定表存在而列不存在时传 `actual: null`。未查库时省略整个 `observed`。同时跨两版比较还要列出主表 location。开发 MCP 的 `plan_upgrade` 接收相同的 `history`、`audit` 对象。在向导的预览步骤展开“核对升级报告”，粘贴 CLI 的 JSON 或 MCP 的结构化报告，不含凭据和写入令牌。

- `grants_unknown` 表示缺少套餐授权材料。用授权清单重新审计，另验角色及字段权限。
- `registration`、`diverged` 分别提示登记或顺序异常。先核对真实文件、模块登记及数据库历史。
- `pending` 提示尚未记账。若同时出现 `schema` 或 `blocked`，停止重放。列已存在但没有执行记录时会出现 `schema:unrecorded`。保留现场，在另一空副本恢复上个版本的备份，用版本化迁移续跑，重复执行应无新增。用旧版构建读取原单据、明细和审批快照并比对。
- 新生成的增量迁移在第一条变更前核对所有待新增列。发现任一列已存在就停止，先核对备份和记账情况。旧迁移仍按原有逻辑执行。
- 离线比较仅检查提供的材料。即使 `valid` 为真也不代表可发布。工具不会改库、补写迁移记录或授予权限。

### 并行通知与授权边界

在仅本机可访问的导出项目，先构建并跑完整双语巡检。保留同一专用测试库、Redis 和 `JIM_INSPECTION_RECOVERY=1`。要复验进程中断，直接执行 `node test/inspection-recovery.mjs race`，随后执行 `node test/inspection-recovery.mjs repeat`。race 替代首次 resume，已消费过的夹具需重新生成。子进程在站内信写入但未提交时退出，再模拟投递租约提交后退出。主进程验证回滚、跨租户不可见、过期接管、两次认领和一次本机接收。测试替身不会发出外部消息。结束后移除开关并关闭专用服务。

巡检专项输出 T243。切换组织后，已有 PKCE 授权仍按签发组织和当前字段权限读取。仅替换计费月份，令牌时钟保持真实。两个月分别并发争取最后一次额度，核对重试、资源权限收回和 MCP 资格撤销后的拒绝与用量。核对请求 SQL 计数和 QueryRunner 释放。独立界面回归可在配置好 Playwright 的 admin 中执行 `node test/upgrade.browser.mjs`。

### 升级报告与执行前检查

用同一份目标规格生成预览，再将完整预览、登记历史与审计结果传给 `jim upgrade before.json after.json --preview preview.json --history history.json --audit audit.json`。开发 MCP 的 `plan_upgrade` 对应参数为 `before`、`after`、`preview`、`history`、`audit`。请在本机保管完整预览，其中包含写入确认值。

`diagnostics.version=3` 的 `target` 与 `preview` 分别为目标规格和预览指纹的摘要。向导仅在安全上下文中计算摘要。模块相同也要核对当前规格与最新预览。旧版报告、预览变化或缺少审计、历史和本次必需的观测时，请更新材料。报告不能证明实际库、授权或应用已就绪。

`jim upgrade` 和开发 MCP 的 `plan_upgrade` 共用 v3 报告。分别查看 `evidence.columns` 和 `evidence.indexes`。仅改标题或标签时两项均为 `not_applicable`。新增列使用 `history.observed`。增删唯一索引使用 `history.indexes`，每项填写登记文件名 `migration`、表名 `table`、列名 `column` 和 `actual`。索引不存在填 `null`，存在时提供 `{"unique":true,"columns":["tenant_id","code","active_guard"]}`，将 code 换成实际列名。混合变更同时提供两组材料。`missing` 需补证，`conflict` 停止重放，`verified` 仅说明所交材料一致。改列、增删唯一约束仍需人工审查。

新生成的增量迁移先在同一数据库连接申请表级命名锁，再核对结构和有效记录的重复值。锁仅协调遵守同一约定的执行者。执行前暂停其他写入，单独备份并演练恢复。若 DDL 已生效但未记账，暂停重放，核对审批快照、迁移表和备份。

新生成的增量迁移在第一条 DDL 前读取一次表结构，核对待新增列、待改列原定义、待建索引及待删索引的名称、列顺序和唯一性。发现差异后停止，核实登记与执行顺序，从独立备份恢复并验证旧单据、审批快照后再续跑。不要修改既有迁移或补造执行记录。预检无法回滚 MySQL DDL，也无法排除检查后的并发结构变化。

### 本机专项回归

在 server 执行 `pnpm test:local` 仅列出计划。按需选择一组或多组，例如 `pnpm test:local regular business`。结果列出实际执行、失败和跳过原因。已选组缺前提或失败时返回非零，后续组停止。请只使用隔离测试数据，将 MySQL 和 Redis 主机显式设为 `127.0.0.1`，提供专用端口、进程级凭据、不同的 `DB_NAME` 和 `DB_TEST_NAME`，后者以 `_test` 结尾。测试会写入专库。

- `regular` 跑常规 E2E，默认跳过五个专项。`business` 逐项执行 T198、T229 和 T236，包括真实限流窗口等待。
- `inspection` 仅用于按上文生成、登记并构建巡检模块的一次性导出项目。先同步前端接口并配置 Playwright，使用 `inspection` 开头的专用测试库。运行 T218、T226、双语 UI 和进程中断检查。业务 MCP 用 PKCE 授权，依次预览、请求送审、本人在原组织确认、查询状态。重试使用同一 requestId。角色、版本和授权在确认前复核。确认与本人撤权以授权行锁排序，已提交的流程保留。
- `browser` 按顺序运行 admin 下的浏览器脚本。服务由各脚本关闭。调用方负责结束专用数据库与 Redis 并清除临时凭据。入口不保存原始日志。

通知已领取但尚未发送时可在租约到期后接管。只有明确支持幂等的接收端可按同一投递键自动补发。其他渠道（含当前企业微信适配器）发送结果未知时在投递记录显示 `review`，暂停重试。人工按收件人、渠道和时间核对回执，先确认未送达再决定是否补发。旧租约回执不得改写新结果。

送审确认在写入事务中复核客户端、授权、账号、组织成员和角色。验证撤权先提交时拒绝写入，送审先提交时重试仍只有一条流程。菜单同步后按需授予 `notify:message:review`，同时要求本人消息详情权限。核对投递时区分未发出 `unsent`、明确拒绝 `rejected` 和结果未知 `review`。仅在核实回执后选择已收到、未收到并重试或停止。操作按记录版本互斥，原因与操作人随事务审计。重试前复核任务和收件权限。渠道失去去重能力时暂停自动重试。

按 `results` 逐项核对 `unit`、`passed`、`skipped`、`errors`、`elapsedMs` 和 `reason`。顶层 passed 统计成功步骤。浏览器和恢复脚本按脚本计，Vitest 按选中用例计。`unmatched` 表示未命中，`skipped` 需区分未选择、缺少前提或选中后跳过。超时或失败时停下。每步默认 600000 毫秒，可用 `JIM_LOCAL_TIMEOUT_MS` 调整。只保存汇总，不上传原始日志。

### 真实菜单验收

在同级 server 与 admin 使用专用空库、临时 Redis 和合成账号。先以 `DB_HOST=127.0.0.1`、`DB_NAME=jim_admin_local`、`DB_SYNCHRONIZE=false` 执行后端 `pnpm bootstrap:local`。只在隔离环境启动后端，允许来源 `http://127.0.0.1:18859`。前端设置 `VITE_ADMIN_PROXY_TARGET` 指向该后端的本机地址，用 `pnpm exec vite --host 127.0.0.1 --port 18859 --strictPort` 启动。确认端口归属和两个代理路径 `/admin`、`/admin/realtime/ws` 均指向同一进程。

在 admin 使用同一套本机数据库和 Redis 环境变量（显式设置 `REDIS_HOST=127.0.0.1`、`REDIS_PORT`、专用 `REDIS_KEY_PREFIX`，按需传入 `REDIS_PASSWORD`）、临时 `BOOTSTRAP_USERNAME` 和 `BOOTSTRAP_PASSWORD`。验收环境提供 Playwright，系统 Chrome 可设 `JNA_BROWSER_CHANNEL=chrome`。仅向测试进程传入 `JIM_LIVE_MENU=1` 后执行 `node test/live-menu.mjs`。脚本从专用 Redis 读取本次登录挑战并通过界面提交，预期初始 default、platform、demo 分别有 44、49、6 个页面。种子变化时先核对菜单差异。

分别检查中文桌面与英文窄屏下的路由、接口错误、页面内容、整页溢出、组织标题和列名。隐藏路由也计入访问次数。同一路径按账号和语言重复统计。新增、编辑、删除、导入导出、审批与撤权需另做操作验收。完成后关闭测试服务并清理临时凭据。

## 业务操作验收

用同一份规格比对 `pnpm jim import-plan spec.json` 和开发 MCP `inspect_import` 的 `valid`、`enabled`、`previewCounts` 与 `recovery`。计划只检查规格。实际预览有错时按非空数据行和错误数分别展示，全部有效时按将新增的记录数展示，主从单据按组计数。任务失败后先查历史和进度，确认原任务为 `failed` 再按原任务重试并回读，避免重复提交。

只在隔离环境使用合成账号和本机接收器。申请人首次催办后重复提交，检查一小时内只有一条提醒，待办数不变。将结果未知的投递分别处理为补发和停止，检查重复操作、过期版本与任务办结后的投递次数。撤销角色或 OAuth 授权后，用原会话或原令牌重试，并核对实际写入数。

## 单机和多实例部署

同一份后端构建支持三种启动方式。先执行 `pnpm build`，为每个进程设置环境变量，再分别运行 `pnpm jim runtime` 和 `pnpm start:prod`。

| APP_ROLE | HTTP 和 WebSocket | 队列、计时器与后台扫描 |
| --- | --- | --- |
| `all`（默认） | 开启 | 开启 |
| `api` | 开启 | 关闭 |
| `worker` | 不监听端口 | 开启 |

已有单机项目无需改配置。拆分时先启动一个 Worker、两个不同端口的 API。三个进程共用 MySQL、Redis 数据库和键前缀，以及签名密钥、加密配置和 OAuth 公开地址。负载均衡器转发 HTTP 和 WebSocket 升级请求，入口保持同一来源。不要把 Worker 加入 HTTP 探活列表。监控任务排队时长、执行记录和投递回执，单靠 API 正常无法判断后台消费正常。

拆分模式必须设置 `SHARED_FILE_ROOT`，指向各节点已挂载的同一私有可读写目录。使用绝对路径，不能经过符号链接或指向文件系统根目录。单机默认沿用 `deploy/data/files`。切换前备份并迁移原目录，保持相对对象名不变。租户现有云存储配置仍生效，本地历史文件和回退路径也须可用。检查目录存在无法证明跨机共享，需从 A 上传、B 下载并核对字节。

`pnpm jim runtime` 与开发 MCP `inspect_runtime` 只读核对本地配置。进程环境优先于项目的 `.env`。返回 `valid`、`role`、`http`、`background`、`storage` 和 `issues`，不返回密钥或目录。即使配置通过，`runtimeVerified` 仍为 false。

数据库升级使用独立迁移步骤。API 和 Worker 启动时不运行迁移。本机专库的 `pnpm migration:local` 按库加连接锁，竞争失败时先核对前一个执行者的迁移历史。不要直接重放已部分提交的 DDL。回退时先摘流、等待在途任务结束，保留相同数据源和共享目录，改回单个 `all` 进程并核对登录、文件和任务。

### 隔离验收

仅在一次性开发环境运行。使用专门启动的回环 MySQL、Redis 和随机凭据，禁止连接日常开发或生产资源。为每组 E2E 分配不同的 `DB_TEST_NAME`，Redis 测试前缀按测试库生成。使用同一测试库或固定浏览器端口的脚本仍需串行。

1. 在 server 以开发模式引导临时 `jim_admin_local`，保留本次临时引导凭据。设置 `DB_HOST` 和 `REDIS_HOST` 为 `127.0.0.1`，使用非默认端口。仅向验收进程传入 `JIM_CLUSTER_TEST=1`、独占的 `REDIS_KEY_PREFIX=cluster-local1:` 和已创建的私有 `SHARED_FILE_ROOT`。先停止同库其他消费者。
2. 构建后运行 `node test/runtime-cluster.mjs`。脚本会在临时库启用实时通信、创建合成文件和健康任务。它先测单机，再启动两个 API 与两个 Worker，检查跨节点票据与注销、文件、重复任务、节点退出和 Redis 短时断连。40 次请求的本地采样仅供比较。清理本次临时环境，切勿保留验证码、凭据或原始日志。
3. 单独进行浏览器验收时，可给本地测试代理的成功响应加 `X-Jim-Test-Node: a` 或 `b`。按真实菜单验收说明运行 admin 的 `node test/live-menu.mjs`，另传 `JIM_LIVE_NODES=2` 要求每个租户和宽度都访问到两台节点。仅验收代理添加标记，生产服务无需暴露拓扑。

### 摘流与消费者诊断

单机仍用 `APP_ROLE=all`。可选设置 `SHARED_VOLUME_ID`，并在共享目录根部预先放置内容相同的普通文件 `.jim-volume`。标识限 8–80 位英文字母、数字、下划线或短横线，不能使用凭据。缺失、符号链接或不匹配会阻止启动。相同标识只用于防止挂错卷，跨机共享还需在不同主机间上传、回读并核对文件字节和权限。

滚动升级前核对迁移是否向后兼容、会话密钥、队列载荷和文件路径。先从代理移除该节点，再发送 SIGTERM。HTTP 入口拒绝新请求并返回 503，停止接入新的实时连接，给已进入应用的 HTTP 请求最多 30 秒的等待时间，随后进入 Nest 关闭流程。Worker 沿用队列关闭机制，编排器还需为在途作业留出时间。新节点的 `/health` 恢复后才接流。旧版本无法读取新数据时停止混跑，先在隔离环境验证快照恢复。

在本机执行 `pnpm jim runtime --live` 或在非离线模式调用开发 MCP `inspect_runtime` 并传入 `{"live":true}`。两个入口只读本机 Redis 的聚合数据，不接受目标地址。无参数时仍离线。Worker 每 5 秒采样，心跳有效期 20 秒。

| worker.state | 可以确认的情况 |
| --- | --- |
| recent | 近期至少一个消费者采样成功。waiting 和 active 为队列计数，oldestMs 为队首等待作业自创建以来的毫秒数，failures 为该 Redis 前缀累计记录的处理失败事件数，重试可能产生多次事件 |
| missing | 可以读取 Redis，但心跳不存在。核对前缀、启动时间与消费者状态 |
| unknown | 配置无效、非回环地址、Redis 无法读取或样本格式错误，不能推断队列为空 |

心跳无法证明所有进程健康，也不覆盖尚未进入队列的数据库记录。检查业务表、发件箱和回执后再判断是否完成。外部结果未知时保留人工核对。

### 故障演练命令

沿用上方隔离验收条件，每条命令均在 server 运行。先构建一次，整个演练期间不要重建运行中的 dist。可使用现有 Compose 为每套环境指定独立项目名、端口和数据卷。真实菜单与混合负载使用全量示例模板，首次引导前开启开发代码生成。不要给已有租户自动增加菜单权限。

| 命令 | 验收要点 |
| --- | --- |
| `node test/runtime-cluster.mjs browser` | 设置 `JIM_LIVE_MENU=1`、`CODEGEN_ENABLED=true`、两个生成根目录及可选的独占端口 `JIM_LIVE_PORT`。同级 admin 需安装依赖并能使用 Playwright 和 Chrome。脚本启动双 API、双 Worker 与仅监听回环地址的 Vite 代理，自动检查两种语言、宽度和节点 |
| `node test/runtime-cluster.mjs recover` | 需要 supplier 示例。并发提交同一工作簿，分别在写入前、首行提交后和队列确认前终止执行者。验证剩余消费者接管、任务游标、行数、心跳过期与恢复、WebSocket 重新鉴权。先运行默认集群脚本启用实时通信 |
| `node test/runtime-cluster.mjs upgrade` | 将可信的旧版构建、package.json 和旧版 test/runtime-node.mjs 按原目录放入 node_modules/.jim-previous。仅用于两版共用依赖且数据兼容的场景。核对混跑、回退单机与积压导入 |
| `node test/runtime-cluster.mjs outage` | 阻断两个 API 和 Worker 到同一 MySQL 或 Redis 的连接，再恢复并回读业务结果 |
| `node test/runtime-cluster.mjs handover` | 仅在另有一次性本机副本时设置 `JIM_NEXT_DB_PORT` 和 `JIM_NEXT_REDIS_PORT`，两端使用相同测试凭据。看到 READY_FOR_HANDOVER 后核对复制位置、隔离原主并提升测试副本，180 秒内输入 PROMOTED。脚本只验证应用，不代做切换 |
| `node test/runtime-cluster.mjs load` | 只使用含 supplier 的全量合成快照，恢复到独立测试实例。DB_NAME 和 DB_USER 必须同名，例如 jimload123_test。账号只授权该测试库。使用独立 Redis、REDIS_KEY_PREFIX=cluster-jimload123: 和私有临时目录。长测命令拒绝开发库。默认每种模式 3 轮，每轮 1800 秒，可用 `JIM_SAMPLE_ROUNDS`、`JIM_SAMPLE_SECONDS` 缩短。测试令牌寿命应覆盖一轮，独立环境每分钟 IP 限额应容纳约 1200 次请求。ms 数组依次为 P50、P95、P99。请求按固定间隔发出，吞吐仅用于同负载对照，资源合计含消费者 |

构建后设置 `JIM_RECOVERY_E2E=1` 运行 `pnpm test:e2e` 可跨进程竞争审批认领。带已生成巡检模块的独立项目在同一开关下运行巡检专项，还可复验计时器竞争。常规安装无需上述测试开关。结束后停止专用服务，清理本轮临时凭据、旧版构建和隔离数据。

### 双节点专项验收

沿用 `.github/workflows/check.yml` 的 cluster 隔离配置。仅在一次性本机开发专库、非默认端口、专用 Redis 前缀和独立共享目录中运行。先构建、初始化并确认无其他写入方。

- 上传故障实验需要空附件表和空目录。设置 `JIM_UPLOAD_LAB=1`，执行 `node test/runtime-cluster.mjs uploads`。子进程会被强制中断，等待幂等锁自然过期，预期六条记录和两个故意留下的孤立对象。仅在销毁实验环境时一并清理。
- 送审竞争需要独立导出项目，先按设备示例登记 `asset/access`、同步菜单、授予默认租户套餐并发布流程，审批人为默认租户管理员。设置 `JIM_ACCESS_LAB=1`，执行 `node test/runtime-cluster.mjs access`。会创建临时申请人、角色和单据，交换两个 API 验证撤权与重试顺序。
