---
name: nestjs-official-practices
description: Use NestJS official documentation when designing, implementing, reviewing, or testing the jim-nestjs-admin backend. Covers module boundaries, API and authentication, multitenancy, OAuth2/OIDC and MCP, transactions, and backend tests.
---

# NestJS 官方开发实践

原项目先读 `docs/AGENTS.md`、`docs/ARCHITECTURE.md`、`docs/TASKS.md`、`docs/FEATURES.md` 和 `server/AGENTS.md`。若为 `jim init` 导出的独立项目，根目录有 `jim-project.json` 且未附带 `docs/`，先读根目录的 `START.md`、`server/AGENTS.md` 和 `server/README.md`。

核对 `server/package.json` 与锁文件的实际版本。按本次改动查对应官方页面。涉及框架 API、模块行为或新增依赖时，核对官方文档和项目版本的兼容性。需要实现细节时，查看官方包源码或官方示例。

官方教程用于核对设计和验证方法。项目继续沿用已确认的 TypeORM、MySQL、租户上下文和权限机制。教程里的替代数据库、ORM、校验库或认证栈，只有在当前任务确实需要切换时才评估。

## 按任务查阅

| 场景 | 优先查阅 |
| --- | --- |
| 模块与依赖注入 | [Modules](https://docs.nestjs.com/modules)、[Providers](https://docs.nestjs.com/providers) |
| API 入参、配置、登录与会话 | [Validation](https://docs.nestjs.com/techniques/validation)、[Configuration](https://docs.nestjs.com/techniques/configuration)、[生产级 JWT REST API](https://docs.nestjs.com/tutorials/rest-api-jwt-authentication) |
| 租户、组织与资源授权 | [多租户 SaaS](https://docs.nestjs.com/tutorials/multi-tenant-saas)、[Authorization](https://docs.nestjs.com/security/authorization) |
| MCP 集成与令牌校验 | [官方 MCP 教程](https://docs.nestjs.com/tutorials/mcp-server)、[MCP 模块](https://docs.nestjs.com/mcp/overview)、[工具和资源可见性](https://docs.nestjs.com/mcp/primitives) |
| OAuth2 / OIDC 签发、SSO | [oidc-provider 官方仓库](https://github.com/panva/node-oidc-provider) |
| 写入重试、事务与事件投递 | [幂等键](https://docs.nestjs.com/reliability/idempotency)、[事务发件箱](https://docs.nestjs.com/reliability/outbox) |
| 验证与测试 | [Testing](https://docs.nestjs.com/fundamentals/testing)、相关教程的测试和生产检查清单 |

## 项目中的应用

- 模块间通过导出的 Service 协作。新入口复用现有请求上下文、CRUD、DTO、权限、会话和审计机制。配置接入与测试入口遵循 `server/AGENTS.md`。
- OAuth2 / MCP 优先验证 NestJS 官方 `@nestjs/mcp`。把固定的通用工具作为声明式入口，资源和字段目录仍按调用人的权限计算。由现有 `oidc-provider` 签发令牌，MCP 逐次校验授权、组织、资源动作、数据范围、字段和 scope。工具列表过滤与实际执行授权分别验证。已有服务端确认、审计和限额行为是迁移验收要求。
- 涉及权限时，用实际入口验证允许与拒绝分支，包括跨租户或组织、隐藏字段、授权撤销。涉及写入重试或事件投递时，按改动验证重复提交、并发与事务回滚。按项目约定在隔离测试环境运行验证，并记录未验证的边界。
