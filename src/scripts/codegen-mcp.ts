import { APP_VERSION } from '../app.version.js';
import { incompleteResult } from './codegen-result.js';
import { assertDevelopmentTool } from './development-context.js';
import { registerGuide } from './codegen-guide.js';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import {
  LOCAL_TOOLS,
  type LocalCodegenTools,
  type LocalTool,
} from '../modules/codegen/local-tools.js';
import type { ModuleSpec } from '../modules/codegen/module-spec.js';
import { pathToFileURL } from 'node:url';
import { openLocalCodegen } from './codegen-runtime.js';

export async function callCodegenTool(
  tools: LocalCodegenTools,
  name: LocalTool,
  args: {
    spec?: unknown;
    lang?: 'zh' | 'en';
    table?: string;
    fingerprint?: string;
    overwrite?: string[];
  },
) {
  const result = await tools.call(
    name,
    args as {
      spec?: ModuleSpec;
      lang?: 'zh' | 'en';
      table?: string;
      fingerprint?: string;
      overwrite?: string[];
    },
  );
  const failed = incompleteResult(result);
  return {
    structuredContent: { result },
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    ...(failed ||
    (name === 'run_checks' &&
      Array.isArray(result) &&
      result.some((check) => 'ok' in check && !check.ok))
      ? { isError: true }
      : {}),
  };
}

export function createCodegenMcp(tools?: LocalCodegenTools) {
  const server = new McpServer({
    name: 'jim-local-codegen',
    version: APP_VERSION,
  });
  registerGuide(server, !!tools);
  if (!tools) return server;
  const lang = z.enum(['zh', 'en']).optional();
  for (const name of LOCAL_TOOLS) {
    const inputSchema =
      name === 'describe_table'
        ? z
            .object({ table: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/) })
            .strict()
        : name === 'write_spec'
          ? z
              .object({
                spec: z.record(z.string(), z.unknown()),
                lang,
                fingerprint: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
                overwrite: z.array(z.string()).max(50).optional(),
              })
              .strict()
          : name === 'preview_spec'
            ? z
                .object({ spec: z.record(z.string(), z.unknown()), lang })
                .strict()
            : name === 'validate_spec'
              ? z.object({ spec: z.record(z.string(), z.unknown()) }).strict()
              : z.object({}).strict();
    server.registerTool(
      name,
      {
        description:
          name === 'run_checks'
            ? '在受信任项目中执行固定前后端和契约检查，需要执行权限。逐项返回 startedAt、durationMs，失败时附 reason 和复查建议，不回传日志，不执行迁移或端到端测试。'
            : name === 'write_spec'
              ? '仅本地开发：携带 preview_spec 指纹写入白名单目录；不执行迁移或提交'
              : `仅本地开发的代码生成工具：${name}`,
        inputSchema,
        annotations: {
          readOnlyHint: name !== 'write_spec' && name !== 'run_checks',
          destructiveHint: name === 'write_spec',
          openWorldHint: false,
        },
      },
      async (args) => {
        try {
          return await callCodegenTool(tools, name, args);
        } catch (error) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ error: (error as Error).message }),
              },
            ],
          };
        }
      },
    );
  }
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    assertDevelopmentTool(process.cwd(), !process.argv.includes('--offline'));
    if (process.argv.slice(2).some((arg) => arg !== '--offline'))
      throw Error('仅支持 --offline');
    const runtime = process.argv.includes('--offline')
      ? undefined
      : await openLocalCodegen();
    const handle = serveStdio(() => createCodegenMcp(runtime?.tools), {
      onerror: (e) => console.error(e.message),
    });
    const close = async () => {
      await handle.close();
      await runtime?.close();
    };
    process.stdin.once('end', () => {
      void close();
    });
    process.once('SIGINT', () => {
      void close();
    });
    process.once('SIGTERM', () => {
      void close();
    });
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
