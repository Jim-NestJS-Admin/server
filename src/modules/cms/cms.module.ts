import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CmsSite, CmsLocale } from './entity/cms.entity.js';
import {
  CmsSiteController,
  CmsLocaleController,
} from './controller/admin/cms.controller.js';
import {
  CmsSiteService,
  CmsLocaleService,
  CmsCatalog,
} from './service/cms.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([CmsSite, CmsLocale])],
  controllers: [CmsSiteController, CmsLocaleController],
  providers: [CmsSiteService, CmsLocaleService, CmsCatalog],
})
export class CmsModule {}
