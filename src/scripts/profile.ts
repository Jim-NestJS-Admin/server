import { createHash } from 'node:crypto';
import {
  closeSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { catalog, resolveModules } from '../core/module-catalog.js';

const declaration =
  /export const selected: readonly string\[\] = \[([\s\S]*?)\];/;
export function profile(server: string, requested?: string[], apply?: string) {
  const root = realpathSync(server);
  const file = join(root, 'src/examples.ts'),
    lock = join(root, '.jim-install.lock');
  if (apply !== undefined) closeSync(openSync(lock, 'wx'));
  try {
    if (realpathSync(file) !== file || statSync(file).nlink !== 1)
      throw Error('不支持链接');
    const text = readFileSync(file, 'utf8');
    const list = text.match(declaration)?.[1];
    if (
      list === undefined ||
      !/^\s*(?:'[a-z]+'\s*,\s*)*(?:'[a-z]+'\s*)?$/.test(list)
    )
      throw Error('模块选择已手工修改，请核对');
    const before = resolveModules(
      [...list.matchAll(/'([a-z]+)'/g)].map((x) => x[1]),
    ).order;
    const plan = resolveModules(requested ?? before);
    const disabled = catalog
      .filter((m) => !plan.order.includes(m.id))
      .map((m) => m.id);
    const changed =
      plan.order.length !== before.length ||
      plan.order.some((x) => !before.includes(x));
    const after = changed
      ? text.replace(
          declaration,
          'export const selected: readonly string[] = [' +
            plan.order.map((x) => "'" + x + "'").join(', ') +
            '];',
        )
      : text;
    const digest = createHash('sha256')
      .update(JSON.stringify([text, after]))
      .digest('hex');
    if (apply !== undefined) {
      if (!requested || apply !== digest || readFileSync(file, 'utf8') !== text)
        throw Error('预览已变化，请重新核对');
      if (changed) writeFileSync(file, after);
    }
    return {
      before,
      ...plan,
      disabled,
      changed,
      digest,
      applied: apply !== undefined,
      requiresRestart: true,
      runtimeVerified: false,
      // file 仅控制三个对外控制器，不删除附件服务或历史文件。
      fileCenter: {
        endpoints: plan.order.includes('file'),
        internalStorage: true,
      },
    };
  } finally {
    if (apply !== undefined) unlinkSync(lock);
  }
}
