import { crudErrors } from '../../core/crud/crud.errors.js';
import { pluginManifest, type PluginField } from '../../core/plugins/format.js';
import { validateSpec, type ModuleSpec } from './module-spec.js';

// 只把已支持的字段转成独立插件。表、权限、默认值、索引与数据库连接不会进入下载内容。
export function exportPlugin(spec: ModuleSpec) {
  const errors = validateSpec(spec);
  if (errors.length)
    throw crudErrors.badRequest(
      '模块规格不合法',
      errors.map((e) => ({ field: e.path, messages: [e.message] })),
    );
  if (
    spec.template !== 'single' ||
    spec.options?.reviewFields?.length ||
    spec.options?.importFields?.length ||
    spec.options?.serviceEnabled
  )
    throw crudErrors.badRequest(
      '仅支持普通单表，不能同时导出审批、导入或计算服务',
    );
  const fields = spec.fields.map((field): PluginField => {
    if (
      field.fieldPerm ||
      field.dictCode ||
      field.codeCharset ||
      !['string', 'text', 'int', 'boolean'].includes(field.type)
    )
      throw crudErrors.badRequest(
        '插件仅支持普通文本、整数和布尔字段，不支持字段权限、字典和自动编码',
      );
    return {
      key: field.property,
      title: field.label,
      type:
        field.type === 'int'
          ? 'integer'
          : field.type === 'boolean'
            ? 'boolean'
            : 'string',
      required: !field.nullable,
    };
  });
  try {
    const manifest = pluginManifest.parse({
      id: spec.moduleName,
      title: spec.title,
      version: '1.0.0',
      resources: [
        {
          key: spec.businessName,
          title: spec.title,
          fields,
          search: fields
            .filter((f) => f.type === 'string')
            .slice(0, 2)
            .map((f) => f.key),
        },
      ],
    });
    return {
      filename: 'plugin.json',
      content: JSON.stringify(manifest, null, 2) + '\n',
    };
  } catch {
    throw crudErrors.badRequest(
      '插件名和资源名需为 2–20 位小写字母数字且字母开头，请同时核对标题和字段名',
    );
  }
}
