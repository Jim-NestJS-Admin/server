import { Global, Module } from '@nestjs/common';
import * as content from './entity/content.entity.js';
import { OpenAuth } from '../../core/endpoint/open-auth.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import { FormModule } from '../form/form.module.js';
import { CmsEditor } from './service/editor.service.js';
import { CmsContentService } from './service/content.service.js';
import { CmsDistribution } from './service/distribution.service.js';
import { CmsPublicationWorker } from './service/publication.worker.js';
import { CmsContentController } from './controller/admin/content.controller.js';
import {
  CmsDistributionController,
  CmsSiteDistributionController,
} from './controller/open/distribution.controller.js';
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

@Global()
@Module({
  imports: [
    WorkflowModule,
    FormModule,
    TypeOrmModule.forFeature([
      CmsSite,
      CmsLocale,
      CmsChannel,
      ...Object.values(content),
    ]),
  ],
  controllers: [
    CmsSiteController,
    CmsLocaleController,
    CmsChannelController,
    CmsContentController,
    CmsDistributionController,
    CmsSiteDistributionController,
  ],
  providers: [
    CmsSiteService,
    CmsLocaleService,
    CmsCatalog,
    CmsChannelService,
    CmsEditor,
    CmsContentService,
    CmsDistribution,
    CmsPublicationWorker,
    { provide: OpenAuth, useExisting: CmsDistribution },
  ],
  exports: [OpenAuth, CmsCatalog, CmsSiteService],
})
export class CmsModule {}
