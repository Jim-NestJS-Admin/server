// 创建项目时选择模块。OpenAPI 保留全量类型，避免未启用页面失去编译契约。
export const selected: readonly string[] = [
  'cms',
  'member',
  'order',
  'supplier',
];
export const examples =
  process.env.OPENAPI_EXPORT === 'true' || process.env.NODE_ENV === 'test'
    ? ['cms', 'member', 'order', 'supplier']
    : selected;
