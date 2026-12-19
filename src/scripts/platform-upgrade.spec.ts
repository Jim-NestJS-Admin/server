import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { onTestFinished } from 'vitest';
import { platformUpgrade } from './platform-upgrade.js';
import { boundaries } from './readiness.js';
import { compareBusiness } from './business-metrics.js';
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'jim-upgrade-'));
  onTestFinished(() => rmSync(root, { force: true, recursive: true }));
  return root;
}
it('基线升级预检不改变工作区，识别业务冲突和重复迁移时间戳', () => {
  const root = fixture();
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: root, encoding: 'utf8', windowsHide: true },
    ).trim();
  git('init', '-b', 'main');
  const commit = (key: string) => {
    writeFileSync(join(root, 'business.ts'), key);
    if (key !== 'base')
      writeFileSync(
        join(root, 'src/database/migrations/1814906215554-' + key + '.ts'),
        key,
      );
    git('add', '.');
    git('commit', '-m', key);
  };
  mkdirSync(join(root, 'src/database/migrations'), { recursive: true });
  commit('base');
  git('switch', '-c', 'custom');
  commit('customer');
  git('switch', 'main');
  mkdirSync(join(root, 'src/database/migrations'), { recursive: true });
  commit('update');
  const before = git('rev-parse', 'HEAD');
  expect(platformUpgrade(root, 'custom')).toMatchObject({
    valid: false,
    dirty: false,
    conflicts: ['business.ts'],
    migrations: { collisions: expect.any(Array) },
  });
  expect(platformUpgrade(root, 'custom').migrations.collisions).toHaveLength(1);
  expect(git('status', '--porcelain')).toBe('');
  expect(git('rev-parse', 'HEAD')).toBe(before);
  expect(platformUpgrade(root, 'HEAD').valid).toBe(true);
  expect(() => platformUpgrade(root, '--help')).toThrow();
  writeFileSync(join(root, 'untracked.ts'), '');
  expect(platformUpgrade(root, 'HEAD').valid).toBe(false);
}, 25000);
it.each(['</script>', '</script >', '</ScRiPt\n>', '</script foo="bar">'])(
  'Vue 脚本以 %s 结束时只扫描脚本内的依赖',
  (endTag) => {
    const root = fixture();
    const src = join(root, 'admin/src');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'used.ts'), '');
    writeFileSync(join(src, 'ignored.ts'), '');
    writeFileSync(
      join(src, 'Page.vue'),
      `<script setup>import './used'${endTag}
       <template>import './ignored'</template>`,
    );
    const impact = (name: string) =>
      boundaries(join(root, 'server'), [`admin/src/${name}.ts`]).impact.files;
    expect(impact('used')).toContain('admin/src/Page.vue');
    expect(impact('ignored')).not.toContain('admin/src/Page.vue');
  },
);
it('模块静态环、跨目录 Vue 引用、重复实现和未知输入', () => {
  const root = fixture();
  for (const [file, src] of Object.entries({
    'server/src/modules/a/main.ts': "import '../b/main.js'",
    'server/src/modules/b/main.ts': "import '../a/main.js'",
    'admin/src/views/p/Page.vue':
      "<script setup>import '@/utils/a.mjs'</script>",
    'admin/src/utils/a.mjs': '//' + 'x'.repeat(560),
    'admin/src/utils/b.mjs': '//' + 'x'.repeat(560),
  })) {
    const p = join(root, file);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, src);
  }
  const report = boundaries(join(root, 'server'), [
    'admin/src/utils/a.mjs',
    'missing',
  ]);
  expect(report.impact).toMatchObject({ total: 2, missing: ['missing'] });
  expect(report.duplicateGroups).toBe(1);
  expect(report.cyclic).toHaveLength(2);
  expect(report.fileCycles).toEqual([
    [
      'server/src/modules/a/main.ts',
      'server/src/modules/b/main.ts',
      'server/src/modules/a/main.ts',
    ],
  ]);
  expect(report.review.findings.map((f) => f.rule)).toEqual([
    'unknown-path',
    'duplicate',
  ]);
});
it('拒绝不同负载、逐行追加查询和高延迟', () => {
  const x = { requests: 10, p50Ms: 4, p95Ms: 7, maxQueries: 5, slowQueries: 0 };
  const base = {
    scope: 'isolated-business-v1',
    login: x,
    crudOne: x,
    crudPage: x,
    mcp: x,
    workflow: x,
  };
  expect(compareBusiness(base, base).valid).toBe(true);
  const pair = {
    batches: 5,
    concurrency: 2,
    p50Ms: 4,
    p95Ms: 7,
    maxBatchQueries: 10,
    slowQueries: 0,
  };
  const levels = [1, 2, 5, 10].map((concurrency) => ({
    batches: 5,
    slowQueries: 0,
    maxBatchQueries: 5 * concurrency,
    p95Ms: 7,
    concurrency,
    requests: 5 * concurrency,
    failures: 0,
    errorRate: 0,
    batchP95Ms: 7,
    maxQueries: 5,
  }));
  const graded = {
    ...base,
    levels,
  };
  expect(compareBusiness(graded, graded).checks).toHaveLength(13);
  expect(() => compareBusiness(graded, base)).toThrow();
  expect(() =>
    compareBusiness({ ...graded, levels: graded.levels.toReversed() }, graded),
  ).toThrow();
  expect(
    compareBusiness(
      {
        ...graded,
        levels: graded.levels.map((v) => ({
          ...v,
          failures: 1,
          errorRate: 1 / v.requests,
        })),
      },
      graded,
    ).valid,
  ).toBe(false);
  const paired = {
    ...base,
    pairs: { crudPage: pair, workflow: pair, mcp: pair },
  };
  expect(compareBusiness(paired, paired).checks).toHaveLength(8);
  expect(() => compareBusiness(base, paired)).toThrow();
  for (const change of [{ batches: 6 }, { concurrency: 3 }])
    expect(() =>
      compareBusiness(
        { ...paired, pairs: { ...paired.pairs, mcp: { ...pair, ...change } } },
        paired,
      ),
    ).toThrow();
  expect(
    compareBusiness(
      {
        ...paired,
        pairs: { ...paired.pairs, mcp: { ...pair, maxBatchQueries: 13 } },
      },
      paired,
    ).valid,
  ).toBe(false);
  expect(() =>
    compareBusiness({ ...base, mcp: { ...x, requests: 20 } }, base),
  ).toThrow();
  for (const change of [{ maxQueries: 20 }, { p95Ms: 40 }, { slowQueries: 1 }])
    expect(
      compareBusiness({ ...base, crudPage: { ...x, ...change } }, base).valid,
    ).toBe(false);
});

it('显式类型、动态导入保留影响链，混合导入才形成静态值环', () => {
  const root = fixture();
  const server = join(root, 'server');
  for (const name of ['a', 'b'])
    mkdirSync(join(server, 'src/modules', name), { recursive: true });
  const target = 'server/src/modules/b/main.ts';
  writeFileSync(
    join(root, target),
    "import '../a/main.js'; export type T = number; export const n=1;",
  );
  const file = join(server, 'src/modules/a/main.ts');
  for (const code of [
    "import type { T } from '../b/main.js'",
    "export {type T} from '../b/main.js'",
    "import {type T} from '../b/main.js'",
    "type N=import('../b/main.js').T",
    "const load=()=>import('../b/main.js')",
  ]) {
    writeFileSync(file, code);
    const result = boundaries(server, [target]);
    expect(result.cyclic).toHaveLength(2);
    expect(result.impact.total).toBe(2);
    expect(result.valueCycles).toEqual([]);
    expect(result.fileCycles).toEqual([]);
    expect(result.references[code.startsWith('const') ? 'lazy' : 'type']).toBe(
      1,
    );
  }
  writeFileSync(file, "import { type T, n } from '../b/main.js'");
  expect(boundaries(server).review.findings.map((f) => f.rule)).toEqual([
    'value-cycle',
    'module-cycle',
  ]);
});

it('目录互引列出具体文件，排除两个环之间的单向引用和类型引用', () => {
  const root = fixture();
  for (const [name, src] of Object.entries({
    'a/entry':
      "import '../b/read.js';import '../c/read.js';import type { T } from '../b/types.js'",
    'b/read': 'export {}',
    'b/types': 'export type T = string',
    'b/entry': "import '../a/read.js'",
    'a/read': 'export {}',
    'c/entry': "import '../d/read.js'",
    'c/read': 'export {}',
    'd/entry': "import '../c/read.js'",
    'd/read': 'export {}',
  })) {
    const file = join(root, 'server/src/modules', name + '.ts');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, src);
  }
  const result = boundaries(join(root, 'server'));
  expect(result.fileCycles).toEqual([]);
  expect(result.cycleEdges).toHaveLength(4);
  expect(
    result.cycleEdges.filter((e) => e.from.endsWith('/a/entry.ts')),
  ).toEqual([
    {
      from: 'server/src/modules/a/entry.ts',
      to: 'server/src/modules/b/read.ts',
    },
  ]);
  expect(result.cycleEdgesTruncated).toBe(false);
});
