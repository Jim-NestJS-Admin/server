import { createHash } from 'node:crypto';
import installed from '../installed.json' with { type: 'json' };
import { resolvePlugins } from './plugin-contract.js';
/** 与静态 imports 同一构建的登记快照，运行时不执行目录里的代码。 */
export const plugins = resolvePlugins(installed);
// 不同构建可能同时在线，授权缓存需要区分模块启停及降级范围。
export const pluginRevision = createHash('sha256')
  .update(JSON.stringify(installed))
  .digest('hex')
  .slice(0, 16);
