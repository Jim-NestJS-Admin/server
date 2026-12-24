import { localInventory } from './inventory.mjs';
import replenishment from './replenishment.plugin.json' with { type: 'json' };

// 与正式 *.plugin.json 共用 version、requires 格式。示例只装配两个固定能力。
const requirements = new Map([
  ['stock/inventory', []],
  ['stock/replenishment', replenishment.requires],
]);

// 适配器使用相同的读契约。切换前后都核对租户和响应，错误时拒绝返回。
async function checkedRead(service, tenant) {
  const result = await service.read(tenant);
  if (
    !result ||
    result.tenant !== tenant ||
    result.sku !== 'DEMO-01' ||
    !Number.isSafeInteger(result.quantity) ||
    result.quantity < 0 ||
    ![1, 2].includes(service.revision) ||
    result.revision !== service.revision ||
    (result.revision === 2 && typeof result.lowStock !== 'boolean')
  )
    throw Error('库存响应不符合约定');
  return result;
}

function route(service) {
  const pending = new Set();
  return {
    read(tenant) {
      const request = checkedRead(service, tenant);
      pending.add(request);
      const done = () => pending.delete(request);
      request.then(done, done);
      return request;
    },
    async retire() {
      await Promise.allSettled(pending);
      await service.close();
    },
  };
}

// 进程内演示开关，无持久化。每次调用拿到当前版本的引用，旧请求可继续完成。
export function inventoryHost() {
  let current = route(localInventory());
  let switching = false;
  const tenants = new Map([
    ['alpha', { inventory: true, replenishment: true }],
    ['beta', { inventory: false, replenishment: false }],
  ]);
  function settings(tenant) {
    if (!current) throw Error('宿主已停止');
    if (!tenants.has(tenant)) throw Error('未知测试租户');
    return tenants.get(tenant);
  }
  async function read(tenant) {
    const snapshot = settings(tenant);
    if (!snapshot.inventory) throw Error('当前租户未启用库存');
    const value = await current.read(tenant);
    // 切换服务不改变准入。租户开关变化时，已发出的结果也需要重新核对。
    if (snapshot !== tenants.get(tenant))
      throw Error('租户配置已变化，请重新查询');
    return value;
  }
  return {
    toggle(tenant, feature, enabled) {
      const flags = settings(tenant);
      if (
        typeof enabled !== 'boolean' ||
        typeof feature !== 'string' ||
        !Object.hasOwn(flags, feature)
      )
        throw Error('开关参数无效');
      if (flags[feature] === enabled) return;
      const next = { ...flags, [feature]: enabled };
      const active = new Set(
        Object.keys(next)
          .filter((key) => next[key])
          .map((key) => 'stock/' + key),
      );
      for (const key of active) {
        if (requirements.get(key).some((dep) => !active.has(dep)))
          throw Error('补货依赖库存');
      }
      tenants.set(tenant, next);
    },
    read,
    async needsRestock(tenant) {
      if (!settings(tenant).replenishment) throw Error('当前租户未启用补货');
      const { lowStock, quantity } = await read(tenant);
      return lowStock ?? quantity < 5;
    },
    async switchTo(create) {
      if (!current || switching) throw Error('当前无法切换');
      switching = true;
      try {
        const candidate = await create();
        const next = route(candidate);
        try {
          // 固定测试样本用于上线前探针，任何一个失败都继续使用旧版本。
          await next.read('alpha');
          await next.read('beta');
        } catch (error) {
          await next.retire();
          throw error;
        }
        const previous = current;
        current = next;
        await previous.retire();
      } finally {
        switching = false;
      }
    },
    async close() {
      if (switching) throw Error('切换尚未完成');
      const previous = current;
      current = null;
      await previous?.retire();
    },
  };
}
