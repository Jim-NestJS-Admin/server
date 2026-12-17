---
name: jim-approval
description: 在 Jim NestJS Admin 中给已有 CRUD 单据接入审批或审查送审、撤回、驳回、历史快照、回写、字段权限和节点钩子。适用于复用供应商准入或示例订单。仅生成 CRUD 时用 jim-crud。
---

# 业务单据审批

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
