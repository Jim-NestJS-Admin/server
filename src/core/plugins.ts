import { createHash } from 'node:crypto';
import { examples } from '../examples.js';
import installed from '../installed.json' with { type: 'json' };
import { resolvePlugins } from './plugin-contract.js';
/** 与静态 imports 同一构建的登记快照，运行时不执行目录里的代码。 */
const managed = resolvePlugins(installed);
const owners: Record<string, string> = {
  cms: 'cms',
  member: 'member',
  file: 'file',
  'order:test': 'order',
  'purchasing:supplier': 'supplier',
};
export const plugins = {
  ...managed,
  allows: (code: string) => {
    const owner =
      owners[code.split(':').slice(0, 2).join(':')] ??
      owners[code.split(':')[0]];
    return (!owner || examples.includes(owner)) && managed.allows(code);
  },
};
// 不同构建可能同时在线，授权缓存需要区分模块启停及降级范围。
export const pluginRevision = createHash('sha256')
  .update(JSON.stringify([installed, examples]))
  .digest('hex')
  .slice(0, 16);
