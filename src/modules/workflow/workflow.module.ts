import { WorkflowTimeoutService } from './service/workflow-timeout.service.js';
import { WorkflowAssignmentService } from './service/workflow-assignment.service.js';
import { WorkflowRuntimeStore } from './service/workflow-runtime.store.js';
import { WorkflowDraftsService } from './service/workflow-drafts.service.js';
import { WorkflowDocumentReader } from './service/workflow-document-reader.js';
import { WorkflowDelegation } from './entity/workflow-delegation.entity.js';
import { WorkflowDelegationService } from './service/workflow-delegation.service.js';
import { BusinessSources } from './service/business-sources.js';
import { Module } from '@nestjs/common';
import { WorkflowNodeHooks } from './service/node-hooks.js';
import { WorkflowOutboxService } from './service/workflow-outbox.service.js';
import { WorkflowDirectoryController } from './controller/admin/workflow-directory.controller.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FormModule } from '../form/form.module.js';
import { SystemModule } from '../system/system.module.js';
import { WorkflowDefinition } from './entity/workflow-definition.entity.js';
import { WorkflowApplicationDraft } from './entity/workflow-application-draft.entity.js';
import { WorkflowDefinitionService } from './service/workflow-definition.service.js';
import { WorkflowDefinitionController } from './controller/admin/workflow-definition.controller.js';
import { WORKFLOW_RUNTIME_ENTITIES } from './entity/workflow-runtime.entity.js';
import { FileUsageModule } from '../file/file-usage.module.js';
import { WorkflowTimer } from './entity/workflow-timer.entity.js';
import { WorkflowTimerService } from './service/workflow-timer.service.js';
import { WorkflowQueue } from './service/workflow-queue.js';
import { WorkflowPlanner } from './service/workflow-plan.js';
import { WorkflowRuntimeService } from './service/workflow-runtime.service.js';
import {
  WorkflowInstanceService,
  WorkflowTaskService,
  WorkflowRecordService,
} from './service/workflow-runtime-views.service.js';
import {
  WorkflowInstanceController,
  WorkflowTaskController,
  WorkflowRecordController,
} from './controller/admin/workflow-runtime.controller.js';

@Module({
  imports: [
    FormModule,
    FileUsageModule,
    SystemModule,
    TypeOrmModule.forFeature([
      WorkflowDefinition,
      WorkflowApplicationDraft,
      WorkflowTimer,
      WorkflowDelegation,
      ...WORKFLOW_RUNTIME_ENTITIES,
    ]),
  ],
  providers: [
    WorkflowNodeHooks,
    BusinessSources,
    WorkflowOutboxService,
    WorkflowDefinitionService,
    WorkflowPlanner,
    WorkflowQueue,
    WorkflowDelegationService,
    WorkflowTimerService,
    WorkflowTimeoutService,
    WorkflowDraftsService,
    WorkflowAssignmentService,
    WorkflowRuntimeStore,
    WorkflowRuntimeService,
    WorkflowDocumentReader,
    WorkflowInstanceService,
    WorkflowTaskService,
    WorkflowRecordService,
  ],
  controllers: [
    WorkflowDirectoryController,
    WorkflowDefinitionController,
    WorkflowInstanceController,
    WorkflowTaskController,
    WorkflowRecordController,
  ],
  exports: [
    WorkflowTaskService,
    WorkflowNodeHooks,
    BusinessSources,
    WorkflowDefinitionService,
    WorkflowRuntimeService,
    WorkflowOutboxService,
  ],
})
export class WorkflowModule {}
