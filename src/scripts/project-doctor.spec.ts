import {
  apiHash,
  registeredMigrations,
  localChecks,
  projectDoctor,
} from './project-doctor.js';
import { readFileSync } from 'node:fs';
import { modulePlan } from './module-plan.js';
import { renderServer } from '../modules/codegen/render-server.js';
import {
  specToConfig,
  validateSpec,
  type ModuleSpec,
} from '../modules/codegen/module-spec.js';
const supply = JSON.parse(
  readFileSync('.agents/skills/jim-approval/references/supply.json', 'utf8'),
) as ModuleSpec;
it('契约忽略对象键顺序，保留数组顺序', () => {
  expect(apiHash('{"b":0,"a":[1,2]}')).toBe(apiHash('{"a":[1,2],"b":0}'));
  expect(apiHash('[1,2]')).not.toBe(apiHash('[2,1]'));
});
it('缺少本机环境时报告修复指引，不连接数据库', async () => {
  expect(projectDoctor('missing-server').ready).toBe(false);
  expect(await localChecks('missing-server')).toEqual([
    expect.objectContaining({ name: 'live.guard', status: 'fail' }),
  ]);
  const text = readFileSync('src/scripts/bootstrap-local.ts', 'utf8');
  const names = registeredMigrations(text, '');
  expect(names).toContain('InitialSystem1793926800000');
  expect(names).not.toContain('CreateOrderTest1814906215522');
  expect(names.filter((name) => /^(Cms|Members)/.test(name))).toEqual([]);
  const content = registeredMigrations(text, "['cms']");
  expect(content.filter((name) => name.startsWith('Cms'))).toHaveLength(4);
  expect(content).not.toContain('Members1814906215534');
  expect(registeredMigrations(text, "['cms','member']")).toContain(
    'Members1814906215534',
  );
  expect(registeredMigrations(text, "['order']")).toContain(
    'CreateOrderTest1814906215522',
  );
});
it('检查启用模块的建表与升级迁移，忽略未登记的导入，无法解析时不放行', () => {
  const source = readFileSync('src/scripts/bootstrap-local.ts', 'utf8');
  const create = 'CreateEntry1839584010798';
  const update = 'UpdateEntry4f2799cb2f1839584010799';
  const registrations = `import { CreateUnused1839584010797 } from './unused.js';
    export const installedMigrations = [${create}, ${update}] as const;`;
  const names = registeredMigrations(source, '', registrations);
  expect(names).toContain(create);
  expect(names).toContain(update);
  expect(names).not.toContain('CreateUnused1839584010797');
  expect(registeredMigrations(source, '', 'invalid')).toEqual([]);
  expect(
    registeredMigrations(source, '', 'export const installedMigrations = [];'),
  ).toEqual(registeredMigrations(source, ''));
});
it('领用单生成与离线规划共用明细和核价契约', () => {
  expect(validateSpec(supply)).toEqual([]);
  expect(modulePlan(supply)).toMatchObject({
    rowActions: { inline: 2, compact: 1, danger: 'more' },
    valid: true,
    document: {
      total: 'reviewTotal',
      preventSelfReview: true,
      lines: { resource: 'line' },
    },
  });
  const files = renderServer(specToConfig(supply), 0);
  expect(files.find((f) => f.path.endsWith('.review.ts'))?.content).toContain(
    'readonly lines',
  );
  expect(files.some((f) => f.content.includes('review_total'))).toBe(true);
  for (const line of [
    { fields: ['quantity', 'unitPrice'] },
    { quantity: 'item' },
    { unitPrice: 'quantity' },
  ]) {
    const invalid = structuredClone(supply);
    Object.assign(invalid.options!.reviewLines!, line);
    expect(validateSpec(invalid).length).toBeGreaterThan(0);
  }
});

it('巡检类明细不强制生成金额，拒绝漏填必填子项', () => {
  const spec = structuredClone(supply);
  spec.options!.reviewLines = { fields: ['item'] };
  expect(validateSpec(spec)).toEqual([]);
  expect(modulePlan(spec)).toMatchObject({
    valid: true,
    document: { preventSelfReview: true },
  });
  expect(
    renderServer(specToConfig(spec), 0).some((f) =>
      f.content.includes('review_total'),
    ),
  ).toBe(false);
  spec.options!.importFields = ['subject', 'purpose'];
  spec.options!.importDetails = ['item'];
  expect(validateSpec(spec).length).toBeGreaterThan(0);
});
