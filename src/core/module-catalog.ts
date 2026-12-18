/** 可选业务示例按依赖展开。基础模块随底座启用，不根据文档或客户端输入动态加载代码。 */
export const catalog = [
  { id: 'file', requires: [], description: '文件中心（保留内部存储服务）' },
  { id: 'cms', requires: [], description: '内容、站点与语言' },
  { id: 'member', requires: ['cms'], description: '按站点隔离会员与多端登录' },
  { id: 'order', requires: [], description: '示例订单' },
  { id: 'supplier', requires: [], description: '供应商与单据审批示例' },
];
export function resolveModules(requested: string[], entries = catalog) {
  const selected = new Set<string>(),
    visiting = new Set<string>();
  const dependencies: { module: string; requires: string }[] = [];
  function visit(id: string) {
    if (selected.has(id)) return;
    const entry = entries.find((m) => m.id === id);
    if (!entry)
      throw Error('未知模块，可选 ' + entries.map((m) => m.id).join(', '));
    if (visiting.has(id)) throw Error('模块循环依赖 ' + id);
    visiting.add(id);
    for (const dep of entry.requires) {
      dependencies.push({ module: id, requires: dep });
      visit(dep);
    }
    visiting.delete(id);
    selected.add(id);
  }
  const roots = [...new Set(requested)].sort();
  roots.forEach(visit);
  return {
    requested: roots,
    order: [...selected],
    added: [...selected].filter((x) => !roots.includes(x)),
    dependencies,
  };
}
