import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// 只接受一次独立模块提交。保留索引、历史与数据库，撤销内容留在工作区供审查。
export function rollback(root: string, head: string, apply?: string) {
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  if (!/^[a-f0-9]{40}$/.test(head) || git('rev-parse', 'HEAD').trim() !== head)
    throw Error('请明确指定当前提交完整哈希');
  const branch = git('branch', '--show-current').trim();
  if (
    !branch ||
    ['main', 'master'].includes(branch) ||
    git('status', '--porcelain')
  )
    throw Error('请使用干净的开发分支');
  const parents = git('rev-list', '--parents', '-1', head).trim().split(' ');
  if (parents.length !== 2) throw Error('不支持根提交或合并提交');
  const files = git(
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    head,
    parents[1],
  )
    .split('\0')
    .filter(Boolean);
  const prefix = files[0]?.match(
    /^src\/(modules|views)\/[a-z][a-z0-9-]*\//,
  )?.[0];
  if (
    !prefix ||
    files.some(
      (p) =>
        !p.startsWith(prefix) ||
        !/^[-a-zA-Z0-9_./]+\.(ts|vue|json)$/.test(p) ||
        /migration|\.env/i.test(p),
    )
  )
    throw Error('仅支持单模块源码提交，不得包含迁移或跨模块文件');
  const patch = git(
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--binary',
    head,
    parents[1],
  );
  if (
    /^(?:(?:old|new|deleted file|new file) mode (?!100644)|GIT binary patch|Binary files )/m.test(
      patch,
    )
  )
    throw Error('拒绝特殊文件及二进制变更');
  const digest = createHash('sha256')
    .update(branch + '\n' + head + '\n' + patch)
    .digest('hex');
  const applyPatch = (args: string[]) =>
    execFileSync('git', ['apply', '--whitespace=nowarn', ...args, '-'], {
      cwd: root,
      input: patch,
      windowsHide: true,
      stdio: 'pipe',
    });
  applyPatch(['--check']);
  if (apply !== undefined) {
    if (
      apply !== digest ||
      git('rev-parse', 'HEAD').trim() !== head ||
      git('status', '--porcelain')
    )
      throw Error('回退计划失效');
    applyPatch([]);
  }
  return {
    head,
    branch,
    files,
    digest,
    applied: apply !== undefined,
    databaseChanged: false,
  };
}
