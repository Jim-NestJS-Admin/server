import {
  applicationCore,
  businessInfrastructure,
} from './application-infrastructure.js';
import { OAuthModule } from './modules/oauth/oauth.module.js';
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
import { NotifyModule } from './modules/notify/notify.module.js';
import { TenantModule } from './modules/tenant/tenant.module.js';
import { FormModule } from './modules/form/form.module.js';
import { WorkflowModule } from './modules/workflow/workflow.module.js';
import { PreferenceModule } from './core/preference/preference.controller.js';
import { PageConfigModule } from './core/page-config/page-config.module.js';
import { ConditionalModule } from '@nestjs/config';
import { CodegenModule } from './modules/codegen/codegen.module.js';
@Module({
  imports: [
    ...applicationCore(),
    TenantModule,
    FormModule,
    CompositionModule,
    WorkflowModule,
    NotifyModule,
    AttendanceModule,
    OAuthModule,
    McpModule,
    RealtimeModule,
    TaskModule,
    ...installedModules,
    ...(examples.includes('order') ? [OrderTestModule] : []),
    ...(examples.includes('supplier') ? [SupplierModule] : []),
    ...(examples.includes('cms') ? [CmsModule] : []),
    ...(examples.includes('member') ? [MemberModule] : []),
    ...businessInfrastructure(examples.includes('file')),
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
