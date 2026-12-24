import 'reflect-metadata';
import { loadGenerated } from '../../../test/support/generated-code.js';
import { moduleDefinitionOf } from '../../core/module-runtime/definition.js';
import { validateCodegenConfig } from './codegen.types.js';
import {
  readSpec,
  specToConfig,
  validateSpec,
  type ModuleSpec,
} from './module-spec.js';
import { renderServer } from './render-server.js';
import { manualSteps, renderAdmin } from './render-admin.js';

const spec = {
  version: 1,
  moduleName: 'stock',
  businessName: 'pallet',
  title: '托盘',
  tableName: 'stock_pallet',
  permissionPrefix: 'stock:pallet',
  template: 'single',
  fields: [{ property: 'name', column: 'name', label: '名称', type: 'string' }],
} satisfies ModuleSpec;

describe('共享数据库的完整业务模块', () => {
  it('启用独立部署须显式布尔值，禁止系统控制器前缀，保留既有规格和生成结果', () => {
    for (const moduleEnabled of [1, 'yes', {}, null]) {
      const options = { moduleEnabled };
      expect(validateSpec({ ...spec, options })).toContainEqual(
        expect.objectContaining({ path: 'options.moduleEnabled' }),
      );
      expect(
        validateCodegenConfig({ ...specToConfig(spec), options }),
      ).toContainEqual(
        expect.objectContaining({ field: 'options.moduleEnabled' }),
      );
    }
    for (const area of ['platform', 'dev', 'mcp']) {
      expect(
        validateSpec({
          ...spec,
          permissionPrefix: area + ':pallet',
          options: { moduleEnabled: true },
        }),
      ).toContainEqual(expect.objectContaining({ path: 'permissionPrefix' }));
    }
    const before = specToConfig(spec);
    const off = specToConfig({ ...spec, options: { moduleEnabled: false } });
    expect(renderServer(before, 1)).toEqual(renderServer(off, 1));
    expect(manualSteps(before)).toEqual(manualSteps(off));
    expect(
      renderServer(before, 1).find((f) => f.path.endsWith('.module.ts'))!
        .content,
    ).not.toContain('JimModule');
  });

  it.each([false, true])(
    '实际编译生成模块和 CRUD，计算服务同时启用 = %s',
    (serviceEnabled) => {
      const input = {
        ...spec,
        options: { moduleEnabled: true, serviceEnabled, scopeEnabled: true },
      };
      expect(validateSpec(input)).toEqual([]);
      const config = specToConfig(input);
      expect(readSpec(config).options).toMatchObject(input.options);
      const files = renderServer(config, 1800000000000);
      const find = (suffix: string) =>
        files.find((f) => f.path.endsWith(suffix))!;
      const loaded = loadGenerated(
        [
          find('.entity.ts'),
          ...(serviceEnabled ? [find('.service.ts'), find('.dto.ts')] : []),
          find('.controller.ts'),
          find('.module.ts'),
        ],
        { module: true, calculation: serviceEnabled },
      );
      const def = moduleDefinitionOf(
        loaded.get(find('.module.ts').path)!.PalletModule,
      )!;
      expect(def).toMatchObject({
        name: 'stock-pallet',
        version: '1.0.0',
        contract: '1',
      });
      const writes = def.routes.filter((r) => !r.read);
      expect(writes.map((r) => r.permission).sort()).toEqual(
        ['add', 'delete', 'purge', 'restore', 'update'].map(
          (a) => 'stock:pallet:' + a,
        ),
      );
      expect(writes.every((r) => r.method === 'POST')).toBe(true);
      expect(def.routes).toContainEqual({
        method: 'GET',
        path: '/admin/stock/pallet/schema',
        permission: 'stock:pallet:page',
        read: true,
      });
      expect(def.routes.some((r) => r.permission.endsWith(':export'))).toBe(
        false,
      );
      expect(
        def.routes.some((r) => r.permission.endsWith(':calculate') && r.read),
      ).toBe(serviceEnabled);
      const page = renderAdmin(config, {
        page: 'generatedCrud({{operationPrefixJson}}, {{resourceJson}})',
      })[0];
      expect(page.content).toBe('generatedCrud("stockPallet", "stock:pallet")');
      for (const lang of ['zh', 'en'] as const) {
        const steps = manualSteps(config, undefined, lang).join(' ');
        expect(steps).toContain('/admin/stock/pallet/page');
        expect(steps).toContain('Idempotency-Key');
      }
    },
  );
});
