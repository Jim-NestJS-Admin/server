import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  descriptor,
  menuSchema,
  pair,
  resolvePlugins,
  validateResources,
} from '../core/plugin-contract.js';

function localFile(server: string, path: string) {
  const file = join(server, path);
  const info = statSync(file);
  if (
    realpathSync(file) !== file ||
    info.nlink !== 1 ||
    !info.isFile() ||
    info.size > 524288
  )
    throw Error('不支持链接或超出限制的声明');
  return readFileSync(file, 'utf8');
}
export function readPlugin(
  server: string,
  source: string,
  read = (path: string) => localFile(server, path.slice(7)),
) {
  const base = 'server/src/modules/' + pair.parse(source);
  const menu = menuSchema.parse(JSON.parse(read(base + '.menu.json')));
  const file = base + '.plugin.json';
  const config = descriptor.parse(
    existsSync(join(server, file.slice(7)))
      ? JSON.parse(read(file))
      : { version: 1 },
  );
  const id = menu.page.component;
  const resources = {
    path: menu.page.path,
    permissions: [
      menu.page.permission,
      ...menu.buttons.map((b) => b.permission),
    ],
    dictionaries: config.dictionaries ?? [],
    gates: config.gates ?? [],
  };
  return {
    id,
    title: menu.page.title,
    requires: config.requires,
    optional: config.optional,
    resources,
  };
}

/** 只扫描一层业务目录，不加载未登记的 JS，也不向客户端返回路径或源码。 */
export function discoverPlugins(
  root: string,
  registered?: (code: string) => boolean,
) {
  const server = realpathSync(root);
  const dir = join(server, 'src/modules');
  if (realpathSync(dir) !== dir) throw Error('不支持模块目录链接');
  const registry = resolvePlugins(
    JSON.parse(localFile(server, 'src/installed.json')),
  );
  const active = new Set(registry.active.map((m) => m.id));
  const seen = new Set<string>();
  const rows = [];
  for (const folder of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!folder.isDirectory() || folder.isSymbolicLink()) continue;
    const files = readdirSync(join(dir, folder.name)).sort();
    for (const file of files.filter((f) => f.endsWith('.menu.json'))) {
      const key = file.slice(0, -10);
      const source = pair.parse(folder.name + '/' + key);
      let plugin: ReturnType<typeof readPlugin>;
      try {
        plugin = readPlugin(server, source);
        const prior = registry.entries.find((m) => m.id === plugin.id);
        validateResources({
          ...plugin,
          requires: plugin.requires ?? prior?.requires ?? [],
          optional: plugin.optional ?? prior?.optional,
        });
      } catch {
        // 单个草稿写坏时仍能检查其他模块，不把文件内容和磁盘路径带回客户端。
        const original = registry.entries.find((m) => m.source === source);
        const id = original?.id ?? source;
        if (seen.has(id)) throw Error('重复模块 ' + id);
        seen.add(id);
        rows.push({
          id,
          title: original?.labels.title ?? key,
          state: 'incomplete',
          requires: [],
          optional: [],
          missing: [],
          blocked: [],
          permissions: [],
          dictionaries: [],
          path: '',
        });
        continue;
      }
      const { id, title, resources } = plugin;
      if (seen.has(id)) throw Error('重复模块 ' + id);
      seen.add(id);
      const installed = registry.entries.find((m) => m.id === id);
      if (installed && installed.source !== source)
        throw Error('组件标识冲突 ' + id);
      const requires = plugin.requires ?? installed?.requires ?? [];
      const optional = plugin.optional ?? installed?.optional ?? [];
      const missing = [...requires, ...optional].filter(
        (dep) => !active.has(dep),
      );
      const enabled =
        registered?.(resources.permissions[0]) ?? installed?.enabled;
      const state = installed?.archived
        ? 'archived'
        : !files.includes(key + '.module.ts') ||
            requires.some((dep) => !active.has(dep))
          ? 'incomplete'
          : !installed
            ? enabled
              ? 'manual'
              : 'discovered'
            : installed.enabled !== enabled ||
                JSON.stringify(installed.requires) !==
                  JSON.stringify(requires) ||
                JSON.stringify(installed.optional ?? []) !==
                  JSON.stringify(optional) ||
                JSON.stringify(installed.resources) !==
                  JSON.stringify(resources)
              ? 'stale'
              : !installed.enabled
                ? 'disabled'
                : missing.length
                  ? 'degraded'
                  : 'enabled';
      let declaration: string | undefined;
      if (files.includes(key + '.jim.json')) {
        try {
          const parsed = JSON.parse(
            localFile(server, 'src/modules/' + source + '.jim.json'),
          );
          if (['enabled', 'disabled', 'archived'].includes(parsed.state))
            declaration = parsed.state;
        } catch {
          /* 无效声明不暴露文件内容 */
        }
      }
      rows.push({
        ...(declaration ? { source, declaration } : {}),
        id,
        title,
        state,
        requires,
        optional,
        missing,
        blocked: resources.gates
          .filter((g) => missing.includes(g.needs))
          .map((g) => g.permission),
        permissions: resources.permissions,
        dictionaries: resources.dictionaries.map((d) => d.code),
        path: resources.path,
      });
    }
  }
  for (const m of registry.entries)
    if (!seen.has(m.id))
      rows.push({
        id: m.id,
        title: m.labels.title,
        state: m.archived ? 'archived' : 'incomplete',
        requires: m.requires,
        optional: m.optional ?? [],
        missing: [],
        blocked: [],
        permissions: [],
        dictionaries: [],
        path: '',
      });
  return rows;
}
