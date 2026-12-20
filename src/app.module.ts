import { installedModules } from './installed.js';
import { CompositionModule } from './core/composition/composition.module.js';
import { examples } from './examples.js';
import { SupplierModule } from './modules/purchasing/supplier.module.js';
import { AttendanceModule } from './modules/attendance/attendance.module.js';
import { MemberModule } from './modules/member/member.module.js';
import { CmsModule } from './modules/cms/cms.module.js';
import { TestModule as OrderTestModule } from './modules/order/test.module.js';
import { Module } from '@nestjs/common';
import { RealtimeModule } from './modules/realtime/realtime.module.js';
import { TaskModule } from './modules/task/task.module.js';
import { McpModule } from './modules/mcp/mcp.module.js';
import { AiModule } from './modules/ai/ai.module.js';
import { OAuthModule } from './modules/oauth/oauth.module.js';
import { NotifyModule } from './modules/notify/notify.module.js';
import { resolve } from 'node:path';
import { FileModule } from './modules/file/file.module.js';
import { LocalBlobStore } from './modules/file/storage/local.store.js';
import { AuthModule } from './core/auth/auth.module.js';
import { CoreModule } from './core/core.module.js';
import { TenantCoreModule } from './core/tenant/tenant-core.module.js';
import { TenantModule } from './modules/tenant/tenant.module.js';
import { FormModule } from './modules/form/form.module.js';
import { WorkflowModule } from './modules/workflow/workflow.module.js';
import { WorkflowDefinition } from './modules/workflow/entity/workflow-definition.entity.js';
import { CodeRuleModule } from './modules/code-rule/code-rule.module.js';
import { FormDefinition } from './modules/form/entity/form-definition.entity.js';
import { TenantDirectoryModule } from './modules/tenant/tenant-directory.module.js';
import { TenantDirectorySource } from './modules/tenant/service/tenant-directory.source.js';
import { SystemPlatformAuditSink } from './modules/system-log/service/platform-audit.service.js';
import { PreferenceModule } from './core/preference/preference.controller.js';
import { PageConfigModule } from './core/page-config/page-config.module.js';
import { ConditionalModule } from '@nestjs/config';
import { CodegenModule } from './modules/codegen/codegen.module.js';
import { PermissionModule } from './core/permission/permission.module.js';
import { SystemModule } from './modules/system/system.module.js';
import { SystemFieldSource } from './modules/system/service/system-field.source.js';
import { SystemLogModule } from './modules/system-log/system-log.module.js';
import { SystemAuthEvents } from './modules/system-log/service/system-audit.service.js';
import {
  SystemAuthUserStore,
  SystemPermissionSource,
} from './modules/system/service/system-auth.adapters.js';

@Module({
  imports: [
    CoreModule,
    // 多租户（阶段 2）：租户模块（T31）接入后改为 forRoot({ source, imports })
    TenantCoreModule.forRoot({
      source: TenantDirectorySource,
      auditSink: SystemPlatformAuditSink,
      imports: [TenantDirectoryModule, SystemLogModule],
    }),
    TenantModule,
    FormModule,
    CompositionModule,
    WorkflowModule,
    NotifyModule,
    AttendanceModule,
    AiModule,
    OAuthModule,
    McpModule,
    RealtimeModule,
    TaskModule,
    ...installedModules,
    ...(examples.includes('order') ? [OrderTestModule] : []),
    ...(examples.includes('supplier') ? [SupplierModule] : []),
    ...(examples.includes('cms') ? [CmsModule] : []),
    ...(examples.includes('member') ? [MemberModule] : []),
    CodeRuleModule.forRoot({
      usages: [
        {
          key: 'workflow_definition_code',
          entity: WorkflowDefinition,
          name: '流程定义编码',
          resource: 'workflow/definition',
          field: 'code',
          maxLength: 64,
          minLength: 2,
          charset: 'lower_slug',
          uniqueScope: 'tenant',
          allowRuleSwitch: true,
        },
        {
          key: 'form_definition_code',
          entity: FormDefinition,
          name: '表单定义编码',
          resource: 'form/definition',
          field: 'code',
          maxLength: 64,
          minLength: 2,
          charset: 'lower_slug',
          uniqueScope: 'tenant',
          allowRuleSwitch: true,
        },
      ],
    }),
    FileModule.register({
      configurableStorage: true,
      endpoints: examples.includes('file'),
      store: (config, health) => {
        const store = new LocalBlobStore(
          config.fileRoot || resolve(process.cwd(), 'deploy/data/files'),
          config.volumeId,
        );
        if (config.volumeId)
          health.register('storage', () => store.checkVolume());
        return store;
      },
      policy: {
        maxBytes: 10 * 1024 * 1024,
        mimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'],
      },
      access: 'session',
      catalog: 'database',
    }),
    AuthModule.forRoot({
      userStore: SystemAuthUserStore,
      events: SystemAuthEvents,
      imports: [SystemModule, SystemLogModule],
    }),
    PermissionModule.forRoot({
      source: SystemPermissionSource,
      fieldSource: SystemFieldSource,
      imports: [SystemModule],
    }),
    PreferenceModule,
    PageConfigModule,
    // 代码生成只在开发环境、且明确打开时装配；生产环境整个模块不存在（T21）
    ConditionalModule.registerWhen(
      CodegenModule,
      (env) => env.NODE_ENV === 'development' && env.CODEGEN_ENABLED === 'true',
    ),
  ],
})
export class AppModule {}
