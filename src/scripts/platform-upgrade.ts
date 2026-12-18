import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';

// 只处理本地已有提交。merge-tree 写 Git 临时对象，不改索引、工作树或引用。
export function platformUpgrade(root: string, ref: string) {
  if (!/^[a-zA-Z0-9][\w./-]{0,159}$/.test(ref) || ref.includes('..'))
    throw Error('请传入本地分支名或提交号');
  function git(args: string[], merge = false) {
    const out = spawnSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (out.status !== 0 && !(merge && out.status === 1))
      throw Error('Git 预检失败，请检查本地引用、共同祖先和 Git 版本');
    return out;
  }
  const read = (...args: string[]) => git(args).stdout.trim();
  if (realpathSync(read('rev-parse', '--show-toplevel')) !== realpathSync(root))
    throw Error('请在项目仓库根目录预检');
  const head = read('rev-parse', 'HEAD'),
    target = read(
      'rev-parse',
      '--verify',
      '--end-of-options',
      ref + '^{commit}',
    );
  const base = read('merge-base', head, target);
  const dirty = !!read('status', '--porcelain');
  const result = git(
    [
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      '-z',
      head,
      target,
    ],
    true,
  );
  const [tree, ...files] = result.stdout.split('\0');
  const conflicts = files.filter(Boolean);
  const diff = (end: string) =>
    git(['diff', '--no-renames', '--name-only', '-z', base, end])
      .stdout.split('\0')
      .filter(Boolean);
  const incoming = diff(target),
    local = new Set(diff(head)),
    overlap = incoming.filter((p) => local.has(p));
  const migrations = 'src/database/migrations';
  const list = (rev: string) =>
    git(['ls-tree', '--name-only', '-r', '-z', rev, '--', migrations])
      .stdout.split('\0')
      .filter((p) => p.endsWith('.ts'));
  const existing = list(head),
    merged = list(tree),
    stamps = new Set<string>();
  const changedHistory = git([
    'diff',
    '--no-renames',
    '--diff-filter=MD',
    '--name-only',
    '-z',
    head,
    tree,
    '--',
    migrations,
  ])
    .stdout.split('\0')
    .filter(Boolean);
  const collisions = merged.filter((file) => {
    const id = file.match(/\/(\d{13})-/)?.[1];
    if (!id || stamps.has(id)) return true;
    stamps.add(id);
    return false;
  });
  const planned = merged.filter((p) => !existing.includes(p));
  const valid =
    !dirty && !result.status && !changedHistory.length && !collisions.length;
  return {
    valid,
    head,
    target,
    base,
    dirty,
    conflicts,
    overlap,
    changedFiles: incoming.length,
    dependencies: incoming.filter((p) =>
      ['package.json', 'pnpm-lock.yaml'].includes(p),
    ),
    migrations: { planned, changedHistory, collisions },
    runtimeVerified: false,
    next: valid
      ? ['review diff', 'backup', 'isolated migration', 'verify', 'browser']
      : ['resolve blockers', 'rerun upgrade-check'],
  };
}
export function upgradePair(
  server: string,
  serverRef: string,
  adminRef?: string,
) {
  const api = platformUpgrade(server, serverRef);
  const ui = adminRef
    ? platformUpgrade(join(server, '..', 'admin'), adminRef)
    : undefined;
  return { valid: api.valid && (!ui || ui.valid), server: api, admin: ui };
}
