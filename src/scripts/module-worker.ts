import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Server } from 'node:http';
import { Logger } from 'nestjs-pino';
import {
  applicationCore,
  businessInfrastructure,
} from '../application-infrastructure.js';
import { HttpDrain } from '../core/health/drain.js';
import { requestIdMiddleware } from '../core/context/request-id.js';
import { createValidationPipe } from '../core/validation.js';
import {
  createModuleWorker,
  type ModuleDefinition,
  type ModuleEntry,
} from '../core/module-runtime/index.js';
import { TenantQuotaModule } from '../modules/tenant/tenant-quota.module.js';
import { WorkflowModule } from '../modules/workflow/workflow.module.js';

/** 仅在专用 CLI 子进程启动。避免挂载主站的任务、管理入口、示例及其他已安装模块。 */
export async function startModuleWorker(
  def: ModuleDefinition,
  entry: ModuleEntry,
  target: string,
) {
  const slot = entry.targets[target];
  if (
    !slot ||
    process.env.APP_ROLE !== 'api' ||
    process.env.DB_SYNCHRONIZE !== 'false'
  )
    throw Error('独立模块启动配置无效');
  const url = new URL(slot.origin);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port)
    throw Error('独立模块仅允许监听本机指定端口');
  @Module({
    imports: [
      ...applicationCore(),
      TenantQuotaModule,
      WorkflowModule,
      ...businessInfrastructure(false),
      def.module,
    ],
  })
  class ModuleApplication {}
  const app = await NestFactory.create<NestExpressApplication>(
    ModuleApplication,
    { logger: false, abortOnError: false },
  );
  const drain = app.get(HttpDrain);
  let server: Server | undefined;
  const close = async () => {
    // 先停止接受新流量，等在途请求结束后再释放数据库与 Redis 连接。
    if (server?.listening)
      await new Promise<void>((done) => server!.close(() => done()));
    await drain.begin();
    await app.close();
  };
  try {
    app.useLogger(app.get(Logger));
    app.use(drain.handle);
    app.use(requestIdMiddleware);
    app.useBodyParser('json', { limit: '1mb' });
    app.useGlobalPipes(createValidationPipe());
    const listener = await createModuleWorker(def, entry.secret, app);
    server = listener;
    await new Promise<void>((done, fail) => {
      listener.once('error', fail);
      listener.listen(Number(url.port), '127.0.0.1', () => {
        listener.off('error', fail);
        done();
      });
    });
    return { close };
  } catch (error) {
    await close();
    throw error;
  }
}
