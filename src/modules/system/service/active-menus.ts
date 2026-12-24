import type { SystemMenu } from '../entity/system.entity.js';

/** 兼容旧库。仅识别原内置页和其直属按钮，不按路径前缀屏蔽用户模块。 */
export function activeMenus(
  rows: SystemMenu[],
  retained: readonly string[] = [],
) {
  const pages = new Set<string>();
  for (const row of rows) {
    if (
      row.type === 'page' &&
      row.component &&
      /^ai\/(task|template|reconciliation|config)$/.test(row.component) &&
      row.path === '/' + row.component &&
      row.permission ===
        row.component.replace('/', ':') +
          (row.component === 'ai/config' ? ':info' : ':page')
    )
      pages.add(row.id);
  }
  if (!pages.size) return rows;
  const retired = new Set(pages);
  for (const row of rows) {
    if (
      row.type === 'button' &&
      row.parentId &&
      pages.has(row.parentId) &&
      row.permission?.startsWith('ai:')
    )
      retired.add(row.id);
  }
  const root = rows.find(
    (row) => row.type === 'directory' && row.path === '/ai',
  );
  if (
    root &&
    rows.some((row) => row.parentId === root.id && pages.has(row.id)) &&
    !rows.some((row) => row.parentId === root.id && !retired.has(row.id))
  )
    retired.add(root.id);
  // 仅在修改旧套餐时允许保留其已有引用，菜单树和新授权均不返回这些条目。
  const keep = new Set(retained);
  return rows.filter((row) => !retired.has(row.id) || keep.has(row.id));
}
