import type { INestApplication } from '@nestjs/common';
import type { HttpDrain } from './core/health/drain.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { requestIdMiddleware } from './core/context/request-id.js';
import { OAuthRuntimeService } from './modules/oauth/service/oauth-runtime.service.js';
import { McpRuntimeService } from './modules/mcp/service/mcp-runtime.service.js';
import { createValidationPipe } from './core/validation.js';
import { AppConfigService } from './core/config/app-config.service.js';
import {
  corsDelegate,
  requireAdminHttps,
  securityHeaders,
} from './core/security/http-security.js';

/**
 * main.ts、端到端测试、接口文档导出共用的应用配置，保证三处行为一致。
 * 全局拦截器和异常过滤在 CoreModule 里注册（APP_INTERCEPTOR / APP_FILTER）。
 */
export function configureApp(
  app: INestApplication,
  drain?: HttpDrain,
): INestApplication {
  if (drain) app.use(drain.handle);
  // 只信任配置的受控代理层数（T25）：直连时不信 X-Forwarded-For，伪造的来源 IP 绕不过限流
  const security = app.get(AppConfigService).security;
  const instance = app.getHttpAdapter().getInstance() as {
    set(k: string, v: unknown): void;
    disable(k: string): void;
  };
  instance.set(
    'trust proxy',
    security.trustProxy > 0 ? security.trustProxy : false,
  );
  instance.disable('x-powered-by');
  // 安全响应头 + 按端跨域白名单（T25，安全基线第 6、10 条）
  app.use(securityHeaders({ hsts: security.hsts, docsPrefix: 'docs' }));
  if (app.get(AppConfigService).isProduction) app.use(requireAdminHttps);
  app.enableCors(corsDelegate(security.cors));
  app.use(requestIdMiddleware);
  // 协议库读取原始表单流，必须在Express/Nest请求体解析器之前挂载。
  app.get(OAuthRuntimeService).mount(app);
  // 请求体上限（T25）：JSON / 表单 1MB；文件上传由文件模块自己的限制控制
  const express = app as NestExpressApplication;
  if (typeof express.useBodyParser === 'function') {
    // 仅工作簿入口容纳 2 MiB XLSX 的 Base64 编码，其余接口仍限制为 1 MiB。
    express.useBodyParser('json', {
      limit: '3mb',
      type: (req) =>
        req.method === 'POST' &&
        ['/admin/task/import/preview', '/admin/task/import/submit'].includes(
          req.url ?? '',
        ) &&
        /^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''),
    });
    express.useBodyParser('json', { limit: '1mb' });
    express.useBodyParser('text', {
      type: ['application/xml', 'text/xml'],
      limit: '1mb',
    });
    express.useBodyParser('urlencoded', { limit: '1mb', extended: true });
  }
  app.useLogger(app.get(Logger));
  app.get(McpRuntimeService).mount(app);
  app.useGlobalPipes(createValidationPipe());
  return app;
}
