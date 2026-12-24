import 'reflect-metadata';
import type { Type } from '@nestjs/common';
import { validate } from 'class-validator';
import { loadGenerated } from '../../../test/support/generated-code.js';
import { PERMS_KEY } from '../../core/permission/perms.decorator.js';
import { definitionOf, runPure } from '../../core/services/definition.js';
import { validateCodegenConfig, serviceName } from './codegen.types.js';
import {
  migrateLegacyConfig,
  readSpec,
  specToConfig,
  validateSpec,
  type ModuleSpec,
} from './module-spec.js';
import { manualSteps } from './render-admin.js';
import { renderServer } from './render-server.js';

const spec = {
  version: 1,
  moduleName: 'stock',
  businessName: 'package_item',
  tableName: 'stock_package_item',
  title: '物料',
  permissionPrefix: 'stock:package-item',
  template: 'single',
  fields: [
    { property: 'name', column: 'name', label: '名称', type: 'string' },
    { property: 'enabled', column: 'enabled', label: '启用', type: 'boolean' },
  ],
} satisfies ModuleSpec;
const config = specToConfig({ ...spec, options: { serviceEnabled: true } });
const files = renderServer(config, 1800000000000);
const find = (suffix: string) => files.find((f) => f.path.endsWith(suffix))!;

describe('显式生成可独立运行的试算服务', () => {
  it('默认与显式关闭生成相同文件，错误类型不能开启服务', () => {
    const original = renderServer(specToConfig(spec), 1800000000000);
    expect(
      renderServer(
        specToConfig({ ...spec, options: { serviceEnabled: false } }),
        1800000000000,
      ),
    ).toEqual(original);
    expect(original.map((f) => f.content).join('')).not.toContain('calculate');
    for (const serviceEnabled of ['true', null, 1, {}]) {
      const options = { serviceEnabled };
      expect(validateSpec({ ...spec, options })).toContainEqual(
        expect.objectContaining({ path: 'options.serviceEnabled' }),
      );
      expect(validateCodegenConfig({ ...config, options })).toContainEqual(
        expect.objectContaining({ field: 'options.serviceEnabled' }),
      );
    }
    expect(
      validateSpec({
        ...spec,
        moduleName: 'then',
        options: { serviceEnabled: true },
      }),
    ).toContainEqual(expect.objectContaining({ path: 'moduleName' }));
  });

  it('规格与旧配置双向保留开关，权限清单和双语部署步骤一致', () => {
    const migrated = migrateLegacyConfig(config);
    expect(validateSpec(migrated)).toEqual([]);
    expect(specToConfig(readSpec(migrated)).options?.serviceEnabled).toBe(true);
    expect(readSpec(config).options?.serviceEnabled).toBe(true);
    expect(serviceName(config)).toBe('stock-package_item');
    expect(find('.service.ts').path).toBe(
      'src/modules/stock/service/stock-package_item.service.ts',
    );
    expect(find('.module.ts').content).toContain(
      'providers:[StockPackageItemService]',
    );
    expect(JSON.parse(find('.menu.json').content).buttons).toContainEqual({
      title: '试算合计',
      permission: 'stock:package-item:calculate',
    });
    for (const lang of ['en', 'zh'] as const) {
      const last = manualSteps(config, undefined, lang).at(-1);
      expect(last).toContain('stock:package-item:calculate');
      expect(last).toContain('POST /admin/stock/package-item/calculate');
    }
  });

  it('实际加载生成的 DTO、服务和控制器，校验权限、只读行为、输入边界和唯一远程方法', async () => {
    const loaded = loadGenerated(
      [
        find('.entity.ts'),
        find('.service.ts'),
        find('.dto.ts'),
        find('.controller.ts'),
      ],
      { calculation: true },
    );
    const Service = loaded.get(find('.service.ts').path)!
      .StockPackageItemService as Type;
    const Body = loaded.get(find('.dto.ts').path)!
      .StockPackageItemCalculationBody as Type<object>;
    const Controller = loaded.get(find('.controller.ts').path)!
      .PackageItemController as Type<{
      calculate: (input: unknown) => Promise<{ total: number }>;
    }>;
    const definition = definitionOf(Service)!;
    expect(definition).toMatchObject({
      name: 'stock-package_item',
      version: '1.0.0',
      contract: '1',
    });
    expect([...definition.methods.keys()]).toEqual(['calculate']);
    const method = definition.methods.get('calculate')!;
    expect(await runPure(method, method.sample, '1')).toEqual({ total: 375 });
    const route = new Controller(new Service());
    expect(Reflect.getMetadata(PERMS_KEY, route.calculate)).toMatchObject({
      code: 'stock:package-item:calculate',
    });
    expect(Reflect.getMetadata('jna:action-effect', route.calculate)).toBe(
      'read',
    );
    expect(
      Reflect.getMetadata('swagger/apiOperation', route.calculate),
    ).toMatchObject({ operationId: 'stockPackageItemCalculate' });
    expect(await route.calculate({ quantity: 4, unitValue: 6 })).toEqual({
      total: 24,
    });
    const max = { quantity: 1_000_000, unitValue: 1_000_000 };
    expect(await validate(Object.assign(new Body(), max))).toEqual([]);
    expect(await runPure(method, max, '2')).toEqual({
      total: 1_000_000_000_000,
    });
    for (const invalid of [
      { quantity: 0 },
      { unitValue: 1.5 },
      { quantity: 1_000_001 },
      { unitValue: '1' },
      { tenantId: 'other' },
    ]) {
      const input = { ...max, ...invalid };
      expect(
        (
          await validate(Object.assign(new Body(), input), {
            whitelist: true,
            forbidNonWhitelisted: true,
          })
        ).length,
      ).toBeGreaterThan(0);
      await expect(runPure(method, input, '1')).rejects.toThrow();
    }
  });

  it('和送审共用同一个控制器构造器，两项服务都注册', () => {
    const combined = renderServer(
      specToConfig({
        ...spec,
        options: {
          serviceEnabled: true,
          scopeEnabled: true,
          reviewFields: ['name'],
        },
      }),
      1800000000000,
    );
    const controller = combined.find((f) =>
      f.path.endsWith('.controller.ts'),
    )!.content;
    expect(controller.match(/constructor\(/g)).toHaveLength(1);
    expect(controller).toContain('this.review.submit');
    expect(controller).toContain('this.calculator.calculate');
    expect(
      combined.find((f) => f.path.endsWith('.module.ts'))!.content,
    ).toContain('providers:[PackageItemReview,StockPackageItemService]');
  });
});
