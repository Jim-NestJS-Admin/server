import { examples } from '../../../examples.js';
import type { ReferenceConfig } from '../dto/business-reference.dto.js';

/** 按业务资源登记可引用列。首列是必选标识，其他列只能在这里决定是否留存。 */
export interface BusinessSource {
  snapshot: string[];
  live: string[];
  enabled?: { key: string; value: string };
}
const registry = new Map<string, BusinessSource>([
  [
    'order/test',
    {
      snapshot: ['orderNo', 'unitPrice'],
      live: ['qty'],
      enabled: { key: 'state', value: '1' },
    },
  ],
  [
    'cms/site',
    { snapshot: ['name', 'code'], live: ['timezone', 'defaultLocale'] },
  ],
  ['cms/channel', { snapshot: ['name', 'slug'], live: ['type'] }],
]);
if (!examples.includes('order')) registry.delete('order/test');
export const businessSources: ReadonlyMap<string, BusinessSource> = registry;

export function validConfig(config: ReferenceConfig) {
  const rule = registry.get(config.source);
  return (
    !!rule &&
    Array.isArray(config.fields) &&
    config.fields.includes(rule.snapshot[0]) &&
    new Set(config.fields).size === config.fields.length &&
    config.fields.every((key) => [...rule.snapshot, ...rule.live].includes(key))
  );
}
