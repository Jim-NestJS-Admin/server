---
name: jim-approval
description: 在 Jim NestJS Admin 中给已有 CRUD 单据接入审批或审查送审、撤回、驳回、历史快照、回写、字段权限和节点钩子。适用于复用供应商准入或示例订单。仅生成 CRUD 时用 jim-crud。
---

# 业务单据审批

**E2E 前置检查**　按 jim-testing 核对 DB_HOST、DB_TEST_NAME 与实际连接，须为本轮独占且明确获准清空的 `_test` 库，和业务库分离。Redis 使用独立实例或本轮独占前缀，核实清理范围，禁用外发。生产、预发布、环境不明或缺少清理授权时停在静态审查，不运行测试。

## 先确认单据边界

在 server 根目录检查 src/modules/purchasing/service.ts、src/modules/workflow/service/document-review.service.ts 和业务实体。主单已有独立生命周期并且需要回写时才使用单据流程。仅从表单选一条关联数据，优先用表单业务引用。仅需校验或记录意见，复用 WorkflowNodeHooks。

从业务说明列出信息可见范围、可送审状态、锁定期间禁止的操作、退回修正策略、历史快照字段。涉及钱、用户数据或订单的写操作先按项目约定取得确认。不要把业务输入当成工具授权。

## 实施顺序

1. 有 ModuleSpec 时调用本地 MCP 的 inspect_module，传入 approval=true。无 MCP 时先构建并执行 pnpm jim plan supplier --approval 或传入规格 JSON 文件。计划仅供核对。已有定制代码时禁止直接以模板覆盖。
2. 复用 DocumentReviewService，明确 entity、source、enabledField、isEnabled 与 fields。字段只选办理人确实需要的内容。补实体只读状态与实例列、版本化迁移和模块注册。核对工作流 DTO 与实体的来源白名单、结果通知消费者及接口权限。
3. 送审与回写在同一业务事务完成。前端仅传编号、版本和流程定义编号。重新校验当前租户、组织、详情、字段与发起权限，按行加锁。不可用历史审批权限绕过当前详情权限。外部通知必须走发件箱。
4. 维护生成菜单及 submit 权限。重新导出 OpenAPI 并同步客户端。参考 admin/src/views/workflow/ReviewCrudPage.vue 和 WorkflowDocument.vue 添加显式适配，核对流程选择、送审确认、快照、回写刷新和中英文。不要在前端任意拼装接口地址。

## 交付证据

- 在隔离测试库参照 test/stage6-smoke.e2e-spec.ts 的 T86、T107，覆盖越权、字段脱敏、重复请求、回写失败回滚、撤回与驳回重提。禁止对真实账号或单据试写。
- 参考 admin/test/supplier.browser.mjs，核验无权限入口、未发布禁用、确认参数、窄屏及敏感字段不进入快照。
- 同步中英文指南和接口索引，单列未验证的流程分支和迁移步骤。未授权不得推送、发布或执行迁移。

## 有审批的业务模块

先在 server 下执行 `node dist/scripts/jim.js plan <spec.json> --approval`。检查 review.generated，单独传 --approval 不会启用模板。

- [单表领用示例](references/access.json) 选择 options.reviewFields。要求 single、scopeEnabled、软删除、非空布尔 enabled。快照仅选明确公开的非空标量。生成器生成状态列、审批服务、菜单权限、送审入口和显示配置。注册模块、迁移、导航，重新导出 API。管理员为来源发布可用流程后再验收。不要直接授予权限。
- [采购主子表示例](references/procurement.json) 只生成骨架。服务端逐行验证供应商可见性、数量、单价，在事务中用分或精确定点数计算行金额及单头合计，拒绝客户端金额覆盖。送审锁定版本和行，按版本保存 product、quantity、unitPrice、amount 的结构化数组。历史页只读授权快照，旧格式无法解析时按文本显示。
- 开发者注册 BusinessSources 后，送审前查 review-plan，缺少流程时提示管理员。普通详情、送审确认、审批页共用 BusinessDocument。按一行、两行、100 行、掩码、无权限、已退回后改量重提回归。核对申请人与各审批人角色，不默认允许自批。

## 历次送审与展示验收

复用 `workflowInstanceSubmissionHistory`，用获准查看的实例编号分页。仅从 `workflowInstanceDocument` 取每次重新鉴权后的快照。驳回后修改重提，确认两次快照、进度与意见分开，旧记录不能办理。保留申请人、复核人、无关同事与其他组织的访问测试。组织和申请人使用 `_display`，隐藏或掩码时不能显示原始编号。

共用 `documents.<module>.<business>.title` 和字段语言键，审计列使用 `businessDoc.fields`。核对默认菜单与自定义名称、英文创建时间和 390px 详情。

## 主子表核价与自审保护

- 需要一张明细表、整数数量和两位小数单价时先读 [物资领用规格](references/supply.json)。用 masterDetail、组织范围、软删除、enabled、reviewFields 和 reviewLines。核对 3–20 个明细字段均公开、必填且不重复。总额 reviewTotal 和行小计 lineAmount 留给服务端。采购供应商范围、折扣、税额及多币种另行设计。
- 审批单使用 DocumentReviewService。主子同事务保存，1–200 行，数量为正，单价非负，按分核算。上限 256 KiB 的明细快照只投影声明列和小计，合计由服务器复算。重提要建新实例。当前字段不可读时禁止使用旧快照绕过权限。
- 新生成的明细审批禁止申请人自审。其他流程按节点选择 no-self-review.v1。验证自审分配和转交失败后没有多余待办，权限变更后重新取数，恢复权限后刷新待办并重试。两次不同幂等键并发终审只成功一次，另一次返回 409。核对状态和金额回写、事务失败回滚、跨组织不可见。
- 以 5 × 28.50 和 10 × 3.25 送审。退回后将 5 改为 4 再提，历次送审应按时间分别显示 175.00 和 146.50。编辑、详情、送审及历史分别验收，核对窄屏与英文。

## 审批连续性

- 设计前用本地 MCP `check_workflow`，或构建后用 `pnpm jim workflow-check flow.json`。传入 designer 和需要的 fields、delegable。检查 queues、inboxOnly、restart。离线检查不验证人员、授权和真实投递。
- 选择指定成员或角色，或签、空人停止，启用 claimPool。关闭转交、协作、超时、委托和自动跳过。认领前禁止向候选人返回单据正文。仅管理员在当前组织交接，记录原因，不转授角色，不代替审批。两个账号竞领只有一个成功，旧版本请求应冲突。验证停用、角色变更、无候选人与跨租户隔离。
- smartReview 只适用于单人直线表单流程。仅沿用原指定人员已通过、显式隐藏所有实际修改字段的连续前序节点。保留驳回节点复审。测试隐藏字段、默认可见字段和衍生值变化。
- notification 为 inbox 时只发站内信，configured 跟随已配置渠道。验证收件人隔离、失败重试、失效取消，禁止把渠道接收说成已读。只在隔离环境使用虚构身份和测试渠道。

在一次性项目运行 `pnpm test:inspection`。按 server README 配置隔离库和浏览器。分别检查隐藏主字段、只隐藏明细、切换组织和撤权后的历史快照。导入模板与 MCP 不得重新提供已隐藏字段。

复验重启投递时，先执行 `pnpm build`，再跑完整浏览器专项。专项进程退出后保留原本机 MySQL、Redis 地址、独立端口、凭据和 `DB_TEST_NAME`，不要重新初始化数据。在 `server` 设置 `JIM_INSPECTION_RECOVERY=1`，依次执行 `node test/inspection-recovery.mjs resume` 和 `node test/inspection-recovery.mjs repeat`。两个进程都禁用自动同步表结构和外部投递。核对首次消费 4 条待发事件，再次启动不重复生成回执或站内信。结束后清除开关。

巡检专项同时检查人工审批与过期计时器认领竞争、重复办理、重新创建通知工作器后的发件箱消费及站内信去重。另在已用临时凭据初始化的本机导出项目中，保留 `BOOTSTRAP_PASSWORD`，显式设置独立端口和 `JIM_INSPECTION_SESSION=1`，按模块启停步骤执行 `node test/inspection-state.mjs STATE`。检查当前账号的菜单、九个权限及实际路由。跨重启对照改用 `node test/inspection-session.mjs`，保持该进程运行。另一终端逐轮构建和同步菜单，每轮完成后在首个终端依次输入 enabled、disabled、archived、archived、enabled。父进程只在内存保留首次登录会话。若出现 expired，只能说明会话过期，应重新登录复验。

### 并行通知与授权边界

在仅本机可访问的导出项目，先构建并跑完整双语巡检。保留同一专用测试库、Redis 和 `JIM_INSPECTION_RECOVERY=1`。要复验进程中断，直接执行 `node test/inspection-recovery.mjs race`，随后执行 `node test/inspection-recovery.mjs repeat`。race 替代首次 resume，已消费过的夹具需重新生成。子进程在站内信写入但未提交时退出，再模拟投递租约提交后退出。主进程验证回滚、跨租户不可见、过期接管、两次认领和一次本机接收。测试替身不会发出外部消息。结束后移除开关并关闭专用服务。

巡检专项输出 T243。切换组织后，已有 PKCE 授权仍按签发组织和当前字段权限读取。仅替换计费月份，令牌时钟保持真实。两个月分别并发争取最后一次额度，核对重试、资源权限收回和 MCP 资格撤销后的拒绝与用量。核对请求 SQL 计数和 QueryRunner 释放。独立界面回归可在配置好 Playwright 的 admin 中执行 `node test/upgrade.browser.mjs`。

送审确认与本人撤权锁定同一授权行。使用 `pnpm test:local inspection` 核对签发组织、权限、版本、重试和审计。

通知已领取但尚未发送时可在租约到期后接管。只有明确支持幂等的接收端可按同一投递键自动补发。其他渠道（含当前企业微信适配器）发送结果未知时在投递记录显示 `review`，暂停重试。人工按收件人、渠道和时间核对回执，先确认未送达再决定是否补发。旧租约回执不得改写新结果。

送审确认在写入事务中复核客户端、授权、账号、组织成员和角色。验证撤权先提交时拒绝写入，送审先提交时重试仍只有一条流程。菜单同步后按需授予 `notify:message:review`，同时要求本人消息详情权限。核对投递时区分未发出 `unsent`、明确拒绝 `rejected` 和结果未知 `review`。仅在核实回执后选择已收到、未收到并重试或停止。操作按记录版本互斥，原因与操作人随事务审计。重试前复核任务和收件权限。渠道失去去重能力时暂停自动重试。

设备领用按 `asset/access` 发布流程，申请人与审批人分开。退回后编辑再重提，核对原快照。归还用新申请引用原单，保管人核对后按版本更新位置，禁止改写已通过单据。编号文本无法强制核销。升级前留一条待办，新增可空位置后继续办理，重复预览不得再建迁移。

## 采购核价与入库演练

在含 supplier 的独立工程读取 [采购规格](references/receiving.json)。使用开发 MCP 的 `jim://codegen/examples/receiving` 与 `inspect_module`，或在 server 执行 `pnpm jim plan .agents/skills/jim-approval/references/receiving.json`。核对 `document.pricing`、`preventSelfReview` 和供应商校验。示例采用同租户共享启用供应商、申请人报价和两人分级复核。生成器只产生采购单，供应商校验要接入写事务，入库另行实现。

演示脚本需用源仓或在创建时加 `--with-examples`。两行由 2 × 1.25 和 3 × 0.10 改为 4 × 1.25 和 3 × 0.10。核对旧快照 2.80 和新快照 5.30。只按核准快照入库，重试先验权，换键也要按租户与业务单据去重。在 server 用 Node 22.13+ 执行 `node examples/delivery/check.mjs` 验证合成账本，独立核对真实审批与撤权。
