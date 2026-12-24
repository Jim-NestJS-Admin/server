import { Module } from '@nestjs/common';
import { IntegrationWorkerService } from './service/integration-worker.service.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import { IntegrationCard } from './entity/integration.entity.js';
import { IntegrationCallbackService } from './service/integration-callback.service.js';
import { IntegrationCallbackController } from './controller/admin/integration-callback.controller.js';
import { OfficialCallbackController } from './controller/admin/official-callback.controller.js';
import { OfficialCallbackService } from './service/official-callback.service.js';
import { IntegrationSyncService } from './service/integration-sync.service.js';
import { IntegrationLoginService } from './service/integration-login.service.js';
import { IntegrationLoginController } from './controller/admin/integration-login.controller.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemModule } from '../system/system.module.js';
import {
  IntegrationApp,
  UserSocial,
  OrgSocial,
  IntegrationInbox,
  IntegrationSyncLog,
} from './entity/integration.entity.js';
import { IntegrationAppService } from './service/integration-app.service.js';
import { IntegrationCrypto } from './service/integration-crypto.js';
import { WecomAdapter } from './service/wecom-adapter.js';
import {
  IntegrationAppController,
  IntegrationSyncLogService,
  IntegrationSyncLogController,
} from './controller/admin/integration.controller.js';
import { IntegrationNotificationChannel } from './service/integration-channel.js';
import { NotificationChannel } from './service/notification-channel.js';
import {
  SocialLoginApp,
  SocialLoginLink,
} from './entity/social-login.entity.js';
import { SocialLoginService } from './service/social-login.service.js';
import { SocialLoginAdapter } from './service/social-login-adapter.js';
import {
  SocialBindingController,
  SocialConfigController,
  SocialLoginController,
} from './controller/admin/social-login.controller.js';

@Module({
  imports: [
    WorkflowModule,
    SystemModule,
    TypeOrmModule.forFeature([
      IntegrationApp,
      UserSocial,
      OrgSocial,
      IntegrationInbox,
      IntegrationSyncLog,
      IntegrationCard,
      SocialLoginApp,
      SocialLoginLink,
    ]),
  ],
  controllers: [
    IntegrationSyncLogController,
    IntegrationCallbackController,
    OfficialCallbackController,
    IntegrationAppController,
    IntegrationLoginController,
    SocialBindingController,
    SocialConfigController,
    SocialLoginController,
  ],
  providers: [
    IntegrationSyncLogService,
    IntegrationWorkerService,
    IntegrationCallbackService,
    OfficialCallbackService,
    IntegrationSyncService,
    IntegrationLoginService,
    IntegrationAppService,
    IntegrationCrypto,
    WecomAdapter,
    SocialLoginService,
    SocialLoginAdapter,
    { provide: NotificationChannel, useClass: IntegrationNotificationChannel },
  ],
  exports: [
    IntegrationCrypto,
    NotificationChannel,
    IntegrationSyncService,
    IntegrationAppService,
  ],
})
export class IntegrationModule {}
