import { WorkflowModule } from '../workflow/workflow.module.js';
import { visibility } from './service/mcp-visibility.js';
import { APP_VERSION } from '../../app.version.js';
import { Module } from '@nestjs/common';
import { McpModule as NestMcpModule } from '@nestjs/mcp';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OAuthModule } from '../oauth/oauth.module.js';
import { SystemModule } from '../system/system.module.js';
import { NotifyModule } from '../notify/notify.module.js';
import { TenantQuotaModule } from '../tenant/tenant-quota.module.js';
import {
  McpSetting,
  McpOperation,
  McpUsage,
  McpEvent,
  McpExempt,
  McpApprover,
} from './entity/mcp.entity.js';
import { McpService } from './service/mcp.service.js';
import { McpRuntimeService } from './service/mcp-runtime.service.js';
import { McpPrimitivesService } from './service/mcp-primitives.service.js';
import { McpOperationListService } from './service/mcp-operation-list.service.js';
import { McpOperationListController } from './controller/admin/mcp-operation-list.controller.js';
import {
  McpOperationController,
  McpConfigController,
  McpEventController,
} from './controller/admin/mcp.controller.js';
@Module({
  imports: [
    NestMcpModule.forRoot({
      name: 'jim-admin',
      version: APP_VERSION,
      // 现有入口负责精确 Origin 白名单、OAuth 校验和限流，再交给官方传输服务。
      path: false,
      include: [McpModule],
      filter: (all, serving) => {
        const scope = visibility(serving.request);
        return {
          tools: all.tools.filter((t) => scope?.tools.has(t.name)),
          prompts: scope?.canWrite
            ? all.prompts.filter(
                (p) =>
                  p.name !== 'review-submission' ||
                  scope.tools.has('workflow.preview_submission'),
              )
            : [],
          resourceTemplates: scope?.tools.has('describe_resource')
            ? all.resourceTemplates
            : [],
        };
      },
      http: { allowedOrigins: false, maxRequestBodySize: 1024 * 1024 },
    }),
    WorkflowModule,
    OAuthModule,
    SystemModule,
    NotifyModule,
    TenantQuotaModule,
    TypeOrmModule.forFeature([
      McpSetting,
      McpOperation,
      McpUsage,
      McpEvent,
      McpExempt,
      McpApprover,
    ]),
  ],
  providers: [
    McpService,
    McpRuntimeService,
    McpPrimitivesService,
    McpOperationListService,
  ],
  controllers: [
    McpOperationController,
    McpConfigController,
    McpEventController,
    McpOperationListController,
  ],
  exports: [McpRuntimeService],
})
export class McpModule {}
