import { catalog, resolveModules } from './core/module-catalog.js';
// 创建项目时选择模块。OpenAPI 保留全量类型，避免未启用页面失去编译契约。
// prettier-ignore
export const selected: readonly string[] = ['file', 'cms', 'member', 'order', 'supplier'];
// 已交付的迁移仍需核对历史，生产不装配订单示例。
export const migrationExamples =
  process.env.OPENAPI_EXPORT === 'true' || process.env.NODE_ENV === 'test'
    ? catalog.map((m) => m.id)
    : resolveModules([...selected]).order;
export const examples =
  process.env.NODE_ENV === 'production'
    ? migrationExamples.filter((id) => id !== 'order')
    : migrationExamples;
