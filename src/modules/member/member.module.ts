import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MemberAuth } from '../../core/endpoint/member-auth.js';
import { IntegrationModule } from '../integration/integration.module.js';
import { NotifyModule } from '../notify/notify.module.js';
import { CmsModule } from '../cms/cms.module.js';
import {
  MemberClient,
  MemberAccount,
  MemberIdentity,
} from './entity/member.entity.js';
import { MemberAccess } from './service/access.js';
import { MemberVerification } from './service/verification.js';
import { MemberLogin, WechatExchange } from './service/login.js';
import {
  MemberClientService,
  MemberAccountService,
  ClientVault,
} from './service/admin.js';
import {
  MemberAccountController,
  MemberClientController,
} from './controller/admin/member.controller.js';
import {
  AppMemberLogin,
  AppMemberProfile,
} from './controller/app/member.controller.js';
import {
  WebMemberLogin,
  WebMemberProfile,
} from './controller/web/member.controller.js';
@Global()
@Module({
  imports: [
    CmsModule,
    IntegrationModule,
    NotifyModule,
    TypeOrmModule.forFeature([MemberClient, MemberAccount, MemberIdentity]),
  ],
  providers: [
    MemberClientService,
    MemberAccountService,
    MemberAccess,
    MemberLogin,
    WechatExchange,
    ClientVault,
    MemberVerification,
    { provide: MemberAuth, useExisting: MemberAccess },
  ],
  controllers: [
    MemberAccountController,
    MemberClientController,
    WebMemberLogin,
    WebMemberProfile,
    AppMemberLogin,
    AppMemberProfile,
  ],
  exports: [MemberAuth],
})
export class MemberModule {}
