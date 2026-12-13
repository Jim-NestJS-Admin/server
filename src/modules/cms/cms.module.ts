import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CmsSite, CmsLocale, CmsChannel } from './entity/cms.entity.js';
import {
  CmsChannelController,
  CmsSiteController,
  CmsLocaleController,
} from './controller/admin/cms.controller.js';
import {
  CmsChannelService,
  CmsSiteService,
  CmsLocaleService,
  CmsCatalog,
} from './service/cms.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([CmsSite, CmsLocale, CmsChannel])],
  controllers: [CmsSiteController, CmsLocaleController, CmsChannelController],
  providers: [CmsSiteService, CmsLocaleService, CmsCatalog, CmsChannelService],
})
export class CmsModule {}
