import { runJim } from './jim.js';
import { discoverPlugins } from './plugin-discovery.js';
import {
  inactiveMigrationNames,
  resolvePlugins,
} from '../core/plugin-contract.js';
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
import {
  installation,
  renderRegistry,
  lifecycle,
  syncModules,
} from './module-install.js';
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
  put('server/src/core/fixture.ts', 'export {};');
  put('server/src/scripts/bootstrap-local.ts', '...installedMigrations');
  put('admin/src/platform/navigation.ts', '...installedViews');
  const view = 'admin/src/views/studio/widget/index.vue';
  put(view, 'v1');
  const spec = Object.assign({}, supplier, {
    moduleName: 'studio',
    businessName: 'widget',
    title: '组件',
    tableName: 'studio_widget',
    permissionPrefix: 'studio:widget',
  });
  for (const f of renderServer(specToConfig(spec), 1814906215600))
    put('server/' + f.path, f.content);
  expect(discoverPlugins(server)[0]).toMatchObject({
    state: 'discovered',
    id: 'studio/widget',
  });
  const descriptor = 'server/src/modules/studio/widget.plugin.json';
  const config = {
    version: 1,
    optional: ['extras/stock'],
    gates: [{ permission: 'studio:widget:add', needs: 'extras/stock' }],
    dictionaries: [
      {
        code: 'sys.plugin.studio.widget.status',
        name: '状态',
        items: [{ value: 'a', label: '可用' }],
      },
    ],
  };
  put('server/src/modules/studio/broken.menu.json', '{bad');
  expect(discoverPlugins(server)).toMatchObject([
    { id: 'studio/broken', state: 'incomplete', permissions: [] },
    { id: 'studio/widget', state: 'discovered' },
  ]);
  rmSync(join(server, 'src/modules/studio/broken.menu.json'));
  const stalePlan = installation(server, spec);
  put(descriptor, JSON.stringify(config));
  expect(() => installation(server, spec, { apply: stalePlan.digest })).toThrow(
    /预览/,
  );
  expect(() => installation(server, spec, { optional: [] })).toThrow(/冲突/);
  const events: unknown[] = [];
  const record = (entry: unknown) => {
    events.push(entry);
  };
  lifecycle.subscribe(record);
  onTestFinished(() => {
    lifecycle.unsubscribe(record);
  });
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
  const registry = () =>
    resolvePlugins(JSON.parse(readFileSync(join(root, outputs[0]), 'utf8')));
  expect(discoverPlugins(server)[0]).toMatchObject({
    state: 'degraded',
    missing: ['extras/stock'],
    blocked: ['studio:widget:add'],
  });
  expect(registry().allows('studio:widget:add')).toBe(false);
  expect(registry().allows('studio:widget:page')).toBe(true);
  expect(registry().dictionaries.size).toBe(1);
  expect(discoverPlugins(server, () => false)[0].state).toBe('stale');
  expect(auditModule(spec, false, undefined, server)).toMatchObject({
    checks: { migrations: true, appModule: true },
  });
  expect(apply().changes).toEqual([]);
  expect(events).toEqual([
    expect.objectContaining({ event: 'installed', id: 'studio/widget' }),
  ]);
  expect(() =>
    installation(server, spec, { requires: ['studio/widget'] }),
  ).toThrow(/循环/);
  expect(() =>
    installation(server, spec, { requires: ['missing/item'] }),
  ).toThrow(/未知/);
  const update = '1814906215601-UpdateStudioWidget-a123456789';
  const path = 'server/src/database/migrations/' + update + '.ts';
  put(path, 'export class Wrong {}');
  expect(() => installation(server, spec)).toThrow(/迁移/);
  put(path, 'export class UpdateStudioWidgeta1234567891814906215601 {}');
  expect(apply().module.migrations).toEqual([
    '1814906215600-CreateStudioWidget',
    update,
  ]);
  expect(auditModule(spec, false, undefined, server)).toMatchObject({
    checks: { migrations: true },
  });
  expect(apply().changes).toEqual([]);
  expect(inactiveMigrationNames(registry().entries)).toEqual([]);
  expect(apply(true).module.enabled).toBe(false);
  expect(inactiveMigrationNames(registry().entries)).toEqual([
    'CreateStudioWidget1814906215600',
    'UpdateStudioWidgeta1234567891814906215601',
  ]);
  expect(registry().active).toEqual([]);
  expect(registry().allows('studio:widget:page')).toBe(false);
  expect(registry().dictionaries.size).toBe(0);
  expect(discoverPlugins(server)[0].state).toBe('disabled');
  expect(readFileSync(join(root, view), 'utf8')).toBe('v2');
  expect(auditModule(spec, false, undefined, server)).toMatchObject({
    checks: { migrations: false, appModule: false },
  });
  expect(apply().module.enabled).toBe(true);
  expect(registry().dictionaries.size).toBe(1);
  const item = registry().entries[0];
  const stock = {
    ...item,
    id: 'extras/stock',
    source: 'extras/stock',
    resources: undefined,
    optional: [],
    migrations: ['1814906215700-CreateStock'],
  };
  expect(resolvePlugins([item, stock]).allows('studio:widget:add')).toBe(true);
  expect(
    resolvePlugins([item, { ...stock, enabled: false }]).allows(
      'studio:widget:add',
    ),
  ).toBe(false);
  for (const bad of [
    { version: 2 },
    { ...config, script: 'test' },
    {
      ...config,
      gates: [{ permission: 'studio:widget:page', needs: 'extras/stock' }],
    },
    {
      ...config,
      dictionaries: [{ ...config.dictionaries[0], code: 'sys.common_status' }],
    },
  ]) {
    put(descriptor, JSON.stringify(bad));
    expect(() => installation(server, spec)).toThrow();
  }
  put(descriptor, JSON.stringify(config));
  expect(() => installation(server, spec, { uninstall: true })).toThrow(/停用/);
  expect(apply(true).event).toBe('disabled');
  const removal = installation(server, spec, { uninstall: true });
  expect(removal.event).toBe('uninstalled');
  expect(
    installation(server, spec, { uninstall: true, apply: removal.digest })
      .registered,
  ).toBe(false);
  expect(registry().entries[0].archived).toBe(true);
  expect(registry().entries[0].optional).toEqual(item.optional);
  expect(removal.module.archived).toBe(true);
  expect(installation(server, spec, { uninstall: true }).event).toBe(
    'unchanged',
  );
  expect(apply().event).toBe('installed');
  expect(registry().entries[0].archived).toBeUndefined();
  const manifest = 'server/src/modules/studio/widget.jim.json';
  const set = (state: string) => put(manifest, JSON.stringify({ state, spec }));
  set('enabled');
  const generated = readFileSync(join(root, manifest), 'utf8');
  expect(apply(true).event).toBe('disabled');
  expect(syncModules(server).files).toEqual([]);
  expect(apply().event).toBe('enabled');
  expect(syncModules(server).files).toEqual([]);
  expect(readFileSync(join(root, manifest), 'utf8')).toBe(generated);
  const target = { source: 'studio/widget', state: 'disabled' } as const;
  const impact = syncModules(server, undefined, target);
  expect(impact.affected).toEqual(['studio/widget']);
  expect(impact.changedDeclaration).toBe(manifest);
  expect(() =>
    syncModules(server, impact.digest, { ...target, state: 'enabled' }),
  ).toThrow(/预览/);
  expect(
    runJim(
      [
        'sync',
        '--module',
        target.source,
        '--state',
        target.state,
        '--apply',
        impact.digest,
      ],
      server,
    ),
  ).toMatchObject({ declarationOnly: true, applied: true });
  expect(readFileSync(join(root, manifest), 'utf8')).toBe(
    generated.replace('"state":"enabled"', '"state":"disabled"'),
  );
  expect(() => syncModules(server, impact.digest, target)).toThrow(/预览/);
  expect(() =>
    syncModules(server, undefined, { ...target, source: '../foo' }),
  ).toThrow();
  expect(
    discoverPlugins(server).find((x) => x.id === target.source),
  ).toMatchObject({ declaration: 'disabled' });
  const preview = syncModules(server);
  expect(runJim(['sync', '--check'], server)).toMatchObject({
    valid: false,
    applied: false,
  });
  expect(() =>
    runJim(['sync', '--check', '--apply', preview.digest], server),
  ).toThrow();
  expect(runJim(['readiness', '--check'], server)).toMatchObject({
    ready: false,
    runtimeVerified: false,
    assembly: { state: 'drift', affected: ['studio/widget'] },
  });
  expect(preview.blockedRemoved).toEqual(['studio:widget:add']);
  expect(preview.events[0].dictionaries).toEqual([
    'sys.plugin.studio.widget.status',
  ]);
  expect(registry().entries[0].enabled).toBe(true);
  set('archived');
  expect(() => syncModules(server, preview.digest)).toThrow(/停用/);
  set('enabled');
  expect(() => syncModules(server, preview.digest)).toThrow(/预览/);
  for (const state of ['disabled', 'archived', 'enabled']) {
    set(state);
    const plan = syncModules(server);
    expect(plan.files.length).toBeGreaterThan(0);
    expect(runJim(['delivery'], server)).toMatchObject({
      digest: plan.digest,
      databaseChanged: false,
      applied: false,
    });
    expect(() => runJim(['delivery', '--local', plan.digest], server)).toThrow(
      /登记/,
    );
    expect(() =>
      runJim(['delivery', '--check', '--apply', plan.digest], server),
    ).toThrow();
    expect(() => runJim(['delivery', '--apply', 'bad'], server)).toThrow(
      /预览/,
    );
    expect(runJim(['delivery', '--apply', plan.digest], server)).toMatchObject({
      files: [],
      applied: true,
      runtimeVerified: false,
    });
    expect(syncModules(server).files).toEqual([]);
    expect(runJim(['sync', '--check'], server)).toMatchObject({ valid: true });
    expect(registry().dictionaries.size).toBe(state === 'enabled' ? 1 : 0);
    expect(registry().allows('studio:widget:page')).toBe(state === 'enabled');
    expect(readFileSync(join(server, 'src/app.module.ts'), 'utf8')).toBe(
      '...installedModules',
    );
    expect(readFileSync(join(server, 'src/core/fixture.ts'), 'utf8')).toBe(
      'export {};',
    );
    if (state === 'archived') {
      const snapshot = outputs.map((path) =>
        readFileSync(join(root, path), 'utf8'),
      );
      set('archived');
      const again = syncModules(server);
      expect(again.files).toEqual([]);
      expect(again.events).toMatchObject([
        { source: 'studio/widget', state: 'archived', event: 'unchanged' },
      ]);
      expect(again.affected).toEqual([]);
      const published = events.length;
      syncModules(server, again.digest);
      expect(events).toHaveLength(published);
      expect(
        outputs.map((path) => readFileSync(join(root, path), 'utf8')),
      ).toEqual(snapshot);
    }
  }
  // 下方单独验证未登记旧项目的静态接管。
  renderRegistry([]).forEach((s, i) => put(outputs[i], s));
  expect(readFileSync(join(root, view), 'utf8')).toBe('v2');
  const name = plan.module.name;
  const file = plan.module.migrations[0]!;
  const cls = file.slice(14) + file.slice(0, 13);
  put(
    'server/src/app.module.ts',
    `import { ${name} } from './modules/studio/widget.module.js';\n  ${name},\n...installedModules`,
  );
  put(
    'admin/src/platform/navigation.ts',
    '  ["studio/widget", () => import("@/views/studio/widget/index.vue")],\n...installedViews',
  );
  put(
    'server/src/scripts/bootstrap-local.ts',
    `import { ${cls} } from '../database/migrations/${file}.js';\n  ${cls},\nimport { UpdateStudioWidgeta1234567891814906215601 } from '../database/migrations/${update}.js';\n  UpdateStudioWidgeta1234567891814906215601,\n...installedMigrations`,
  );
  expect(() => installation(server, spec)).toThrow(/手工/);
  const options = { adopt: true, optional: ['extras/stock'] };
  const legacy = installation(server, spec, options);
  expect(legacy.changes).toHaveLength(6);
  expect(legacy.optionalDependencies).toEqual([
    { module: 'studio/widget', id: 'extras/stock', available: false },
  ]);
  expect(
    installation(server, spec, { ...options, apply: legacy.digest }).applied,
  ).toBe(true);
  expect(installation(server, spec).event).toBe('unchanged');
  expect(readFileSync(join(root, 'server/src/app.module.ts'), 'utf8')).toBe(
    '...installedModules',
  );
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
  const withLines = renderRegistry([
    { ...a, lines: { title: '明细', itemName: '物品' } },
  ]);
  expect(withLines[2]).toContain('"itemName":"Item Name"');
  expect(renderRegistry(JSON.parse(withLines[0]))).toEqual(withLines);
  const b = {
    ...a,
    id: 'demo/two',
    source: 'demo/two',
    name: 'TwoModule',
    requires: [a.id],
    migrations: ['1814906215700-CreateDemoTwo'],
  };
  const opt = { ...a, optional: [b.id] };
  expect(renderRegistry([opt, { ...b, requires: [] }])[1]).toMatch(
    /TwoModule[^]*OneModule/,
  );
  expect(() => renderRegistry([opt, b])).toThrow(/循环/);
  expect(renderRegistry([opt, { ...b, enabled: false }])[1]).not.toContain(
    'TwoModule',
  );
  expect(renderRegistry([b, a])[1]).toMatch(/OneModule[^]*TwoModule/);
  expect(() => renderRegistry([b, { ...a, enabled: false }])).toThrow(/依赖/);
  expect(() =>
    renderRegistry([b, { ...a, source: '../../outside' }]),
  ).toThrow();
});
