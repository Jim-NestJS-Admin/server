import { readFileSync } from 'node:fs';
import { exportPlugin } from './export-plugin.js';
import { pluginManifest } from '../../core/plugins/format.js';
import type { ModuleSpec } from './module-spec.js';

const spec = JSON.parse(
  readFileSync('.agents/skills/jim-crud/references/module.json', 'utf8'),
) as ModuleSpec;
it('普通单表导出独立插件声明，不复用数据库表和源码授权', () => {
  const out = exportPlugin(spec);
  expect(out.filename).toBe('plugin.json');
  const manifest = pluginManifest.parse(JSON.parse(out.content));
  expect(manifest).toMatchObject({
    id: 'fulfillment',
    version: '1.0.0',
    title: spec.title,
    resources: [
      {
        key: 'order',
        search: ['orderNo', 'remark'],
        fields: [
          { key: 'orderNo', type: 'string', required: true },
          { key: 'quantity', type: 'integer', required: true },
          { key: 'remark', type: 'string', required: false },
          { key: 'enabled', type: 'boolean', required: true },
        ],
      },
    ],
  });
  expect(out.content).not.toMatch(
    /tableName|permissionPrefix|column|defaultValue|tenantId|unique/,
  );
});
it('不导出非法声明、敏感字段、计算服务和无法转换的类型', () => {
  for (const diff of [
    { template: 'tree' },
    { moduleName: 'bad_name' },
    { fields: [] },
    { options: { serviceEnabled: true } },
    {
      fields: [
        Object.assign({}, spec.fields[0], { fieldPerm: { default: 'hidden' } }),
      ],
    },
    { fields: [Object.assign({}, spec.fields[0], { type: 'money' })] },
  ])
    expect(() => exportPlugin(Object.assign({}, spec, diff))).toThrow();
});
