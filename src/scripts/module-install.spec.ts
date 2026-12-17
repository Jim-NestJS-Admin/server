import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { onTestFinished } from 'vitest';
import { installation, renderRegistry } from './module-install.js';
import { auditModule } from './module-audit.js';
import { supplier } from './codegen-guide.js';
import { specToConfig } from '../modules/codegen/module-spec.js';
import { renderServer } from '../modules/codegen/render-server.js';

it('安装预览不写入，过期摘要不生效，重复安装与停用保留源码和迁移', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-install-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const server = join(root, 'server');
  function put(file: string, value: string) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }
  const outputs = [
    'server/src/installed.json',
    'server/src/installed.ts',
    'admin/src/platform/installed.ts',
  ];
  renderRegistry([]).forEach((s, i) => put(outputs[i], s));
  put('server/src/app.module.ts', '...installedModules');
  put('server/src/scripts/bootstrap-local.ts', '...installedMigrations');
  put('admin/src/platform/navigation.ts', '...installedViews');
  const view = 'admin/src/views/studio/widget/index.vue';
  put(view, 'v1');
  const spec = {
    ...supplier,
    moduleName: 'studio',
    businessName: 'widget',
    title: '组件',
    tableName: 'studio_widget',
    permissionPrefix: 'studio:widget',
  };
  for (const f of renderServer(specToConfig(spec), 1814906215600))
    put('server/' + f.path, f.content);
  const plan = installation(server, spec);
  expect(plan.changes).toHaveLength(3);
  expect(readFileSync(join(root, outputs[0]), 'utf8')).toBe('[]\n');
  put(view, 'v2');
  expect(() => installation(server, spec, { apply: plan.digest })).toThrow(
    /预览/,
  );
  const apply = (disable = false) =>
    installation(server, spec, {
      disable,
      apply: installation(server, spec, { disable }).digest,
    });
  expect(apply().applied).toBe(true);
  expect(auditModule(spec, false, undefined, server)).toMatchObject({
    checks: { migrations: true, appModule: true },
  });
  expect(apply().changes).toEqual([]);
  expect(() =>
    installation(server, spec, { requires: ['studio/widget'] }),
  ).toThrow(/循环/);
  expect(() =>
    installation(server, spec, { requires: ['missing/item'] }),
  ).toThrow(/未知/);
  expect(apply(true).module.enabled).toBe(false);
  expect(readFileSync(join(root, view), 'utf8')).toBe('v2');
  expect(auditModule(spec, false, undefined, server)).toMatchObject({
    checks: { migrations: false, appModule: false },
  });
  expect(apply().module.enabled).toBe(true);
  put(outputs[1], 'custom');
  expect(() => installation(server, spec)).toThrow(/人工变更/);
});
it('依赖先于模块，仍有依赖方时拒绝停用', () => {
  const a = {
    id: 'demo/one',
    source: 'demo/one',
    requires: [],
    name: 'OneModule',
    enabled: true,
    migrations: ['1814906215699-CreateDemoOne'],
    labels: { title: '一' },
  };
  const b = {
    ...a,
    id: 'demo/two',
    source: 'demo/two',
    name: 'TwoModule',
    requires: [a.id],
    migrations: ['1814906215700-CreateDemoTwo'],
  };
  expect(renderRegistry([b, a])[1]).toMatch(/OneModule[^]*TwoModule/);
  expect(() => renderRegistry([b, { ...a, enabled: false }])).toThrow(/依赖/);
  expect(() =>
    renderRegistry([b, { ...a, source: '../../outside' }]),
  ).toThrow();
});
