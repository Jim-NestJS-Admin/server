import { assertDevelopmentTool } from './development-context.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { INestApplication } from '@nestjs/common';

/** 导出接口文档到 openapi/admin.json（相对 server 项目根目录）。改了接口必须运行并提交 */
export async function exportOpenApi(
  outFile = resolve(process.cwd(), 'openapi/admin.json'),
  excludedModules: string[] = [],
  reportOnly = false,
): Promise<string> {
  // 导出时不需要访问日志，也不连数据库；模块在设置环境变量之后再加载，配置校验才能读到。
  // 数据库配置给占位值，只为通过启动校验，导出过程不会用它们连接。
  assertDevelopmentTool(process.cwd());
  process.env.LOG_LEVEL ??= 'silent';
  process.env.OPENAPI_EXPORT = 'true';
  // 接口文档固定包含开发环境才有的代码生成器接口（前端生成器页面要用），本机和 CI 导出结果一致
  process.env.NODE_ENV = 'development';
  process.env.CODEGEN_ENABLED = 'true';
  process.env.DB_NAME ??= 'openapi_export';
  process.env.DB_USER ??= 'openapi_export';
  process.env.DB_PASSWORD ??= 'openapi_export';
  // 导出文档不签发令牌、不出题，密钥只为通过启动校验
  for (const k of ['AUTH_JWT_SECRET'])
    process.env[k] ??= 'openapi-export-placeholder-secret-0000';
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module.js');
  const { configureApp } = await import('../app.setup.js');
  const { APP_VERSION } = await import('../app.version.js');
  const { buildOpenApiDocument, stableStringify } =
    await import('../core/swagger/swagger.js');

  const app: INestApplication = await NestFactory.create(AppModule, {
    logger: false,
  });
  let json: string;
  try {
    configureApp(app);
    await app.init();
    const doc = buildOpenApiDocument(app, APP_VERSION, excludedModules);
    if (reportOnly) {
      // 按启动时实际登记结果比对，不能把 OpenAPI 路径或角色权限当作已开放工具。
      const { ActionRegistry } =
        await import('../core/endpoint/action-registry.js');
      const registry = app.get(ActionRegistry).all();
      const routes = new Map(
        registry.map((a) => [a.method + ' ' + a.path.replace(/\/$/, ''), a]),
      );
      const rows = [];
      for (const [path, item] of Object.entries(doc.paths)) {
        if (!path.startsWith('/admin/')) continue;
        for (const verb of ['get', 'post', 'put', 'patch', 'delete'] as const) {
          if (!item?.[verb]) continue;
          const route = verb.toUpperCase() + ' ' + path.replace(/\/$/, '');
          const a = routes.get(route);
          rows.push({
            route,
            operation: item[verb].operationId,
            registered: !!a,
            resource: a?.resource,
            action: a?.action,
            permission: a?.permission,
            read: a?.read,
          });
        }
      }
      const registered = rows.filter((r) => r.registered);
      console.log(
        JSON.stringify({
          adminOperations: rows.length,
          matched: registered.length,
          resources: new Set(registered.map((r) => r.resource)).size,
          rows,
        }),
      );
      return '';
    }
    const memberPaths = Object.fromEntries(
      Object.entries(doc.paths).filter(([p]) =>
        /^\/(app|web)\/member\//.test(p),
      ),
    );
    if (Object.keys(memberPaths).length) {
      const schemas = doc.components?.schemas ?? {};
      const selected: typeof schemas = {};
      function collect(value: unknown) {
        for (const [, name] of JSON.stringify(value).matchAll(
          /"#\/components\/schemas\/([^"]+)"/g,
        )) {
          if (!Object.hasOwn(selected, name) && Object.hasOwn(schemas, name)) {
            selected[name] = schemas[name];
            collect(schemas[name]);
          }
        }
      }
      collect(memberPaths);
      for (const p of Object.keys(memberPaths)) delete doc.paths[p];
      const member = {
        openapi: doc.openapi,
        info: { ...doc.info, title: '会员接口' },
        paths: memberPaths,
        components: {
          schemas: selected,
          securitySchemes: doc.components?.securitySchemes,
        },
      };
      if (outFile === resolve(process.cwd(), 'openapi/admin.json')) {
        mkdirSync(dirname(outFile), { recursive: true });
        writeFileSync(
          resolve(dirname(outFile), 'member.json'),
          stableStringify(member),
        );
      }
      const shared = JSON.stringify(doc.paths);
      for (const name of Object.keys(selected))
        if (
          !shared.includes('#/components/schemas/' + name + '"') &&
          !Object.entries(schemas).some(
            ([k, v]) =>
              !Object.hasOwn(selected, k) &&
              JSON.stringify(v).includes('#/components/schemas/' + name + '"'),
          )
        )
          delete schemas[name];
    }
    json = stableStringify(doc);
  } finally {
    await app.close();
  }
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, json);
  return outFile;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { values } = parseArgs({
    options: {
      output: { type: 'string' },
      'mcp-report': { type: 'boolean' },
      'exclude-module': { type: 'string', multiple: true },
    },
    strict: true,
  });
  const file = await exportOpenApi(
    values.output ? resolve(values.output) : undefined,
    values['exclude-module'],
    values['mcp-report'],
  );
  if (file) console.log(`接口文档已导出：${file}`);
}
