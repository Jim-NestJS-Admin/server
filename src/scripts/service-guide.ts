import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { serviceName } from '../core/services/definition.js';
import { pluginManifest } from '../core/plugins/format.js';
import {
  nextRoute,
  publicService,
  readManifest,
  type RouteAction,
  type RuntimeKind,
} from './service-manifest.js';

// 离线与在线共用：只读固定私有清单，不导入业务文件、不请求实例、不提供确认摘要。
export async function serviceOverview(
  root: string,
  name?: string,
  action?: RouteAction,
  kind: RuntimeKind = 'service',
) {
  const manifest = await readManifest(root, kind);
  const entries = manifest?.services ?? {};
  const meta = {
    readOnly: true,
    runtimeVerified: false,
    configured: !!manifest,
  };
  if (!action) {
    const services = Object.entries(entries)
      .filter(([key]) => !name || name === key)
      .map(([key, entry]) => publicService(key, entry));
    return kind === 'module'
      ? { ...meta, modules: services }
      : { ...meta, services };
  }
  if (!name || !Object.hasOwn(entries, name)) throw Error();
  const entry = entries[name];
  const target = nextRoute(entry, action);
  return {
    ...meta,
    name,
    active: entry.active,
    target,
    manualConfirmation: true,
    preview: 'pnpm jim ' + kind + ' switch ' + name + ' ' + action,
    requiresProbe: true,
    restartRequired: true,
  };
}

export function registerServiceGuide(server: McpServer) {
  const annotations = { readOnlyHint: true, openWorldHint: false };
  // 仅检查去除脚本后的声明。严格枚举接收的字段，不接受脚本、包、文件引用或操作参数。
  server.registerTool(
    'inspect_plugin',
    {
      description:
        '离线检查插件资源声明及权限清单。manifest 只提供公开结构，移除 validate、page 及文件引用，不传密钥、包或业务数据。操作步骤请读取 plugin 指南。',
      annotations,
      inputSchema: z.strictObject({
        manifest: z.strictObject({
          id: z.string(),
          version: z.string(),
          title: z.string(),
          resources: z.array(
            z.strictObject({
              key: z.string(),
              title: z.string(),
              search: z.array(z.string()),
              fields: z.array(
                z.strictObject({
                  key: z.string(),
                  title: z.string(),
                  type: z.enum(['string', 'integer', 'boolean']),
                  required: z.boolean(),
                }),
              ),
            }),
          ),
        }),
      }),
    },
    async ({ manifest }) => {
      const result = pluginManifest.safeParse(manifest);
      if (!result.success)
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: '插件声明不符合约定。Check the plugin declaration.',
            },
          ],
        };
      const { id, version, resources } = result.data;
      const data = {
        id,
        version,
        readOnly: true,
        scope: 'declaration',
        runtimeVerified: false,
        signatureVerified: false,
        guide: 'plugin',
        resources: resources.map(({ key }) => ({
          key,
          path: '/plugin/' + id + '/' + key,
          permissions: ['page', 'info', 'add', 'update', 'delete'].map(
            (action) => 'plugin-' + id + ':' + key + ':' + action,
          ),
        })),
      };
      return {
        structuredContent: data,
        content: [{ type: 'text' as const, text: JSON.stringify(data) }],
      };
    },
  );
  async function output(run: () => Promise<Record<string, unknown>>) {
    try {
      const data = await run();
      return {
        structuredContent: data,
        content: [{ type: 'text' as const, text: JSON.stringify(data) }],
      };
    } catch {
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: '请检查本机清单、服务名和切换方向。Check the local manifest, service name and target.',
          },
        ],
      };
    }
  }
  for (const kind of ['service', 'module'] as const) {
    server.registerTool(
      'inspect_' + kind + 's',
      {
        description:
          (kind === 'module' ? '整模块 CRUD' : '独立计算') +
          '：只读本地清单的部署目标、版本，不返回密钥和地址，不探测线上状态。read_guide 主题 ' +
          kind +
          ' 提供操作步骤。',
        annotations,
        inputSchema: z.strictObject({ name: serviceName.optional() }),
      },
      async ({ name }) =>
        output(() => serviceOverview(process.cwd(), name, undefined, kind)),
    );
    server.registerTool(
      'preview_' + kind + '_change',
      {
        description:
          (kind === 'module' ? '整模块 CRUD' : '独立计算') +
          '：仅预览独立进程或本机部署。由运维在 CLI 确认后重启主站生效。',
        annotations,
        inputSchema: z.strictObject({
          name: serviceName,
          action: z.enum(['remote', 'local']),
        }),
      },
      async ({ name, action }) =>
        output(() => serviceOverview(process.cwd(), name, action, kind)),
    );
  }
}
