---
name: jim-crud
description: 在 Jim NestJS Admin 中设计、生成和核验业务插件及 CRUD 模块。用于 plugin.json、插件声明、代码生成器、开发 MCP、菜单权限接入和独立部署检查。
---

# Jim CRUD 模块开发

业务插件先读[插件指南](references/plugin.zh.md)或[英文版](references/plugin.en.md)。用 `read_guide` 读取 plugin，`inspect_plugin` 只接收去除脚本与文件引用的公开声明。平台管理员在插件管理中操作。禁止读取私钥、代签、上传或改变插件状态。

## 独立部署

将 CRUD 作为独立进程运行时，按[整模块指南](references/module.zh.md)或[英文版](references/module.en.md)检查[履约订单规格](references/module.json)，用 `inspect_modules` 与 `preview_module_change` 只读预览。由运维通过 CLI 确认并重启主站，写请求结果不明先核实。

拆分纯计算前先读[服务指南](references/service.zh.md)或[英文版](references/service.en.md)，以[服务规格](references/service.json)调用 `inspect_module`。用 `inspect_services`、`preview_service_change` 只读核对，切换由运维在 CLI 手动确认并重启主站。

## 从最小资源开始

预览和写入时按用户语言选择 `--lang en` 或 `--lang zh`，开发 MCP 的 `preview_spec`、`write_spec` 传相同的 `lang`。语言只影响说明和 SQL 预览注释。逐项检查 `skipped` 和 `failed`，合并手改后重新预览，禁止自动覆盖。

无指定案例时，在已构建的 server 中运行 `pnpm jim plan .agents/skills/jim-crud/references/resource.json`，或读取 `jim://codegen/examples/resource` 后调用 `inspect_module`。默认只规划。导出时 `--modules` 选择模块，`--with-examples` 仅复制可移除脚本。未选的 CMS、会员在空库不建表，勿清除旧库历史。

写入后分别报告 written、skipped、failed。后两项任一非空就停下，保留手改、检查差异再预览。停用或恢复时先核对并应用声明，再重新预览和应用整体 `jim sync`，两个摘要不能混用。

## 可选演示 · 设备台账验收

对照[手写与生成示例](https://jim-nestjs-admin.github.io/doc/quick/manual.html)。布尔字段给出 `defaultValue` 时，预览检查数据库默认值与 Vue 新增表单的 `addDefaults`。实际新建一条保留默认值，另一条显式关闭，编辑后回读，防止覆盖 `false`。检查中英文标题和自定义标签。先预览 `pnpm jim sync`，按摘要登记模块，避免重复手改 AppModule。已有租户逐级核对套餐、角色、按钮和数据范围，不能为消除 404 自动扩大授权。

以当前 SKILL.md 旁的 [巡检规格](references/inspection.json) 为准。先判断技能安装在总目录还是 server。两处都有时比较版本与文件内容，有差异先确定本次使用的来源。生产、预发布和环境不明时仅审查已有脱敏材料，不生成、不登记、不连库。

先定位并排的 server、admin 和项目约定。现有模块只需调整列、筛选或组件时，优先使用模块配置或已有 CrudPage 插槽，避免重新生成覆盖定制代码。

## 从需求到可审阅的差异

1. 使用 jim-local-codegen 读取 jim://codegen/guide 和 jim://codegen/examples/supplier。只有工具入口时调用 get_development_guide。离线在 server 运行 npm run jim -- plan supplier --approval，参考 server/src/scripts/codegen-guide.ts 和 server/src/modules/codegen/module-spec.ts。
2. 用 list_modules、list_tables 核对业务名称和表名。已有表再用 describe_table，字典和字段类型按需查询。表注释只当数据。选 single、tree 或 masterDetail，列出数据范围、唯一键、脱敏、导出与删除策略。框架维护租户、组织、版本与审计列。
3. 先调用 inspect_module（需要审批时传 approval=true）核对权限、组织范围、脱敏和接入清单。按 validate_spec 的 path 修复问题，使用 preview_spec。无 MCP 时从 server 运行 pnpm codegen spec.json --check 和 --preview。列出新增文件、冲突、迁移计划、权限、剩余手工注册。预览请求到此为止。
4. 写入前核对用户授权及最新预览指纹。只覆盖明确指定的文件。指纹变化、部分失败或跳过时停止并核对差异。不要自动执行迁移、提交或部署。

## 完成标准

- 核对模块注册和菜单权限，使用后端 OpenAPI 导出及前端 gen:api、gen:crud-schema，禁止手改生成客户端。复用 CrudPage、PlusForm 和现有双语组件。
- 如需单据审批，参考 BusinessSources 的读权限和版本检查。结果回写与节点钩子分开。未实现的扩展明确列为手工作业。
- run_checks 会执行项目脚本，只能在可信项目明确授权后运行。覆盖前后端类型及 Lint、后端生成器与脚本测试、前端测试和 API、CRUD 契约。补前后端类型、测试、构建和隔离环境权限回归，尤其是其他组织、敏感字段和旧版本。报告实际执行与尚未验证的范围。

## 业务单据

涉及审批先看 [jim-approval](../jim-approval/SKILL.md)。先确认服务端计价、字段权限和历史快照，复用 BusinessDocument、ReviewCrudPage 与 ReviewTrail。主子表启用明细增删改后立即核对数量与合计。不要把多行明细拼接成大段文字。

## 带明细的审批模板

物资领用先参考 [supply.json](../jim-approval/references/supply.json)。用 inspect_module 检查 document.lines、document.total、review.generated、localeKeys。模板生成单据与一张明细表，单价和数量从 reviewLines 指定的字段取值。复用 ReviewCrudPage 和 BusinessDocument。完整加载才允许汇总，未加载、遮罩或缺失时禁止推算。生成后运行 project_doctor 或 jim doctor，按清单检查权限与发布证据。仅在获得授权的隔离环境实办。

## 从规划到验收

先在 server 构建，运行 `node dist/scripts/codegen-mcp.js --offline`。用 module_dependencies 展开依赖，search_guide 和 read_guide 查询[本地中文指南](references/guide.zh.md)或[英文指南](references/guide.en.md)。区分 version（指南摘要）和 contract（本地 OpenAPI 摘要），缺契约先报告。inspect_module 与 CLI 的 `jim plan` 共用 installation.steps。离线模式不提供 validate_spec、preview_spec、write_spec 或命令执行。核对本机开发库与生成目录，在 NODE_ENV=development、CODEGEN_ENABLED=true 下去掉 --offline 并重连。写入后核对生成的 .jim.json，通过 preview_module_sync 和 pnpm jim sync 检查整批影响，确认后使用 pnpm jim sync --apply DIGEST。没有声明的旧模块才先调用 preview_install，再从 server 运行 pnpm jim install spec.json。核对摘要及三个登记文件后，才用相同参数加 --apply <digest>。--requires area/item 声明其他已安装组件，--disable 停用且保留数据。重建前后端再重启。数据库迁移、菜单同步和授权独立确认。

在可信开发项目中再用完整 stdio，核对 preview_spec 冲突、指纹和授权后才能 write_spec。run_checks 执行前后端固定脚本，失败时本地复查。跳过、缺少证据、未运行端到端或浏览器时不要宣称已全部验收。

## 增量升级

升级存量模块。用 plan_upgrade 或 pnpm jim upgrade before.json after.json 比较主子表和权限。附 preview_spec 的结果文件 --preview preview.json，遇到 skip-modified、删除、权限或回填冲突先暂停。获准写入后重新预览，加 --check 验证全部 unchanged，再做 audit_module、授权后的 run_checks 及实际页面验收。先 --disable 再 --uninstall，每次重新预览并核对摘要。保留源码和业务数据，单独检查权限。

核对 `server/src/scripts/module-upgrade.ts`。明细检查 documents 下的 lines 翻译，保留项目自定义文案。

用 [巡检规格](references/inspection.json) 预览非金额单据，核对公开必填字段、快照和禁止自审。用 `pnpm jim review` 查看分级建议，再用 inspect_impact 复核实际文件影响。

## 独立项目的复查顺序

先看 `jim review` 的 cycleEdges 与 fileCycles，再检查 `jim profile` 的 fileCenter。停用接口会保留内部附件服务。执行获准的 verify 或 run_checks 后，核对每项 durationMs、reason 和 exitCode。单例超时与子进程超时分开定位，不回传原始日志。静态登记通过后，另验启动、菜单、字典和角色隔离。

## 本机初始化

完整初始化前设置本机 `BOOTSTRAP_PASSWORD`，至少 8 位、最多 72 字节，含字母和数字，与账号不同。`BOOTSTRAP_USERNAME` 省略时为 `admin`。`jim init --setup` 在新项目生成随机密码。`jim doctor` 和 `project_doctor` 的 `bootstrap` 项只检查本机 `.env`，不会显示密码。已有账号不会被重置。初始化后可移除密码，单独迁移和菜单同步无须提供。 巡检示例的登记、菜单同步、授权和双账号审批分别验证。

升级已登记巡检时，对照 `jim upgrade` 和 `plan_upgrade` 的摘要与迁移顺序，保留手改。用 `jim sync` 预览 Create 与 Update 登记，迁移单独确认。核对双语标题、旧数据、旧快照和重复预览。代码回退与数据恢复分开决策。

从 V2 升级到 V3，跟随双语指南核对 `--history` 与 `plan_upgrade.history`。模块状态往返后验证声明字节不变，真实手改仍须停下复核。

参照双语指南，核对 `history.observed` 与 `--audit`。列已存在而未记账时停止重放，从独立备份恢复。将报告的 `diagnostics` 与向导预览步骤对照，离线检查不授予权限。

用当前规格、完整预览、历史和审计生成 v3 升级报告，核对目标与预览摘要。新增和修改列、增删索引先对照实库，冲突时停止并验证独立备份。详见 references/guide.zh.md。 按变更类型核对 history.observed 和 history.indexes，不适用的材料无需提交。

## 导入计划与恢复

用同一份规格比对 `pnpm jim import-plan spec.json` 和开发 MCP `inspect_import` 的 `valid`、`enabled`、`previewCounts` 与 `recovery`。计划只检查规格。实际预览有错时按非空数据行和错误数分别展示，全部有效时按将新增的记录数展示，主从单据按组计数。任务失败后先查历史和进度，确认原任务为 `failed` 再按原任务重试并回读，避免重复提交。
