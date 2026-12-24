// 只读演示使用两份固定夹具。真实租户必须由认证上下文提供。
const quantities = new Map([
  ['alpha', 12],
  ['beta', 2],
]);

export function stock(tenant, revision) {
  if (!quantities.has(tenant)) throw Error('未知测试租户');
  const quantity = quantities.get(tenant);
  const result = { tenant, revision, sku: 'DEMO-01', quantity };
  if (revision === 1) return result;
  if (revision === 2) return { ...result, lowStock: quantity < 5 };
  throw Error('未知库存版本');
}

export function localInventory(revision = 1) {
  return {
    revision,
    read: async (tenant) => stock(tenant, revision),
    close: async () => {},
  };
}
