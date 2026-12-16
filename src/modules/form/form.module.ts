import { FormReference } from './entity/form-reference.entity.js';
import { BusinessReferences } from './service/business-references.js';
import { BusinessReferenceController } from './controller/admin/business-reference.controller.js';
import { FileUsageModule } from '../file/file-usage.module.js';
import { FormTaskService } from './service/form-task.service.js';
import { FormTaskEntry } from './entity/form-task-entry.entity.js';
import { FormReferences } from './service/form-references.js';
import { FormSubmission } from './entity/form-submission.entity.js';
import { FormSubmissionService } from './service/form-submission.service.js';
import { FormSubmissionController } from './controller/admin/form-submission.controller.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FormDefinition } from './entity/form-definition.entity.js';
import { FormDefinitionService } from './service/form-definition.service.js';
import { FormDefinitionController } from './controller/admin/form-definition.controller.js';
import { SystemModule } from '../system/system.module.js';

@Module({
  imports: [
    FileUsageModule,
    SystemModule,
    TypeOrmModule.forFeature([
      FormDefinition,
      FormSubmission,
      FormTaskEntry,
      FormReference,
    ]),
  ],
  providers: [
    BusinessReferences,
    FormTaskService,
    FormReferences,
    FormDefinitionService,
    FormSubmissionService,
  ],
  controllers: [
    BusinessReferenceController,
    FormDefinitionController,
    FormSubmissionController,
  ],
  exports: [
    FormTaskService,
    FormReferences,
    FormDefinitionService,
    FormSubmissionService,
  ],
})
export class FormModule {}
