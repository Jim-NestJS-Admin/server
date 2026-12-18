import { rewindPlan } from './workflow-rewind.js';

import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';

import { withDocumentAccess } from '../../../core/permission/document-access.js';
import {
  STATE_RANK,
  type FieldState,
} from '../../../core/field-perm/field-perm.decorator.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { FormSubmissionService } from '../../form/service/form-submission.service.js';

import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { SystemFieldCatalog } from '../../system/service/system-field.catalog.js';
import { SystemOperationRecorder } from '../../system-log/service/system-audit.service.js';

import { FileService } from '../../file/service/file.service.js';
import { WorkflowDefinitionService } from './workflow-definition.service.js';
import {
  WorkflowInstanceService,
  WorkflowRecordService,
} from './workflow-runtime-views.service.js';
import {
  WorkflowInstance,
  WorkflowTask,
  WorkflowRecord,
  WorkflowOutbox,
} from '../entity/workflow-runtime.entity.js';

import type { SubmissionHistoryBody } from '../dto/workflow-runtime.dto.js';

import {
  WorkflowPlanner,
  runtimeNodes,
  workflowProgress,
} from './workflow-plan.js';
import { FormTaskService } from '../../form/service/form-task.service.js';
import { workflowFailure } from './workflow-failure.js';

const documentTaskStates = [
  'pending',
  'approved',
  'rejected',
  'transferred',
  'copied',
];
@Injectable()
export class WorkflowDocumentReader {
  constructor(
    private readonly context: RequestContext,
    private readonly repos: TenantRepositoryFactory,
    private readonly definitions: WorkflowDefinitionService,
    private readonly submissions: FormSubmissionService,
    private readonly taskForms: FormTaskService,
    private readonly directory: SystemDirectory,
    private readonly instances: WorkflowInstanceService,
    private readonly records: WorkflowRecordService,
    private readonly planner: WorkflowPlanner,
    private readonly fields: SystemFieldCatalog,
    private readonly db: DataSource,
    private readonly files: FileService,
    private readonly audit: SystemOperationRecorder,
  ) {}
  async submissionHistory({ id, before }: SubmissionHistoryBody) {
    return this.reading(async (manager) => {
      const userId = this.currentUser();
      if (
        !(await this.directory.workflowEnabledUsers([userId], manager)).length
      )
        throw crudErrors.notFound();
      const tasks = this.repos
        .for(WorkflowTask)
        .query('ht', manager)
        .select('ht.instanceId')
        .andWhere('ht.assigneeId = :viewer AND ht.status IN (:...states)', {
          viewer: userId,
          states: documentTaskStates,
        });
      const visible = () =>
        this.instances.forParticipant(manager, userId, tasks);
      const anchor = await visible().andWhere('e.id = :id', { id }).getOne();
      if (!anchor || !(await this.definitions.sources.history(anchor, manager)))
        throw crudErrors.notFound();
      // 只用已授权实例的来源与完整编号前缀。切勿按流程定义或客户端传入的业务编号关联。
      const record = this.definitions.sources.version(anchor.businessId);
      const query = visible()
        .select(['e.id', 'e.status', 'e.createdAt'])
        .andWhere(
          'e.businessType = :type AND e.businessId LIKE :prefix AND e.businessSnapshot IS NOT NULL',
          { type: anchor.businessType, prefix: record + ':%' },
        );
      if (before) query.andWhere('e.id < :before', { before });
      const rows = await query.orderBy('e.id', 'DESC').take(21).getMany();
      await this.audit.configuration(
        manager,
        'workflow.document.history',
        'workflow/instance',
        null,
        { instanceId: id },
      );
      return {
        list: rows
          .slice(0, 20)
          .map(({ id, status, createdAt }) => ({ id, status, createdAt })),
        more: rows.length > 20,
      };
    });
  }

  async documentView(
    id: string,
    taskId?: string,
    previewValues?: Record<string, unknown>,
    taskValues?: Record<string, unknown>,
  ) {
    return this.reading((manager) =>
      this.readDocument(manager, id, taskId, previewValues, taskValues),
    );
  }

  private async readDocument(
    manager: EntityManager,
    id: string,
    taskId?: string,
    previewValues?: Record<string, unknown>,
    taskValues?: Record<string, unknown>,
  ) {
    await this.instances.available(id, manager);
    const userId = this.currentUser();
    if (!(await this.directory.workflowEnabledUsers([userId], manager)).length)
      throw crudErrors.notFound();
    const own = await this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.instanceId = :id AND t.assigneeId = :userId', {
        id,
        userId,
      })
      .orderBy('t.id', 'ASC')
      .setLock('pessimistic_read')
      .getMany();
    const instance = await this.instances.shared(id, manager);
    const eligible = own.filter((t) => documentTaskStates.includes(t.status));
    if (userId !== instance.applicantId && !eligible.length)
      throw crudErrors.notFound();
    const selected = taskId
      ? eligible.find((task) => task.id === taskId)
      : undefined;
    if (taskId && !selected) throw crudErrors.notFound();
    const cap = await this.fields.delegationLimit(
      'form:submission',
      'values',
      manager,
    );
    const requested = Object.create(null) as Record<string, FieldState>;
    for (const task of selected ? [selected] : eligible)
      for (const [field, state] of Object.entries(task.fieldPermissions)) {
        const effective =
          state === 'editable' &&
          (!selected ||
            task.status !== 'pending' ||
            task.round !== instance.round ||
            instance.status !== 'running')
            ? 'readonly'
            : state;
        if (
          !requested[field] ||
          STATE_RANK[effective] > STATE_RANK[requested[field]!]
        )
          requested[field] = effective;
      }
    const applicant = userId === instance.applicantId && !selected;
    const access = {
      fields: requested,
      cap,
      applicant,
      changes: instance.formChanges,
      editable:
        instance.businessType !== 'form/submission'
          ? false
          : applicant
            ? instance.status === 'returned'
            : Boolean(
                selected &&
                selected.status === 'pending' &&
                selected.round === instance.round &&
                instance.status === 'running',
              ),
    };
    const nodes = runtimeNodes(instance.designer);
    const activeNode =
      selected &&
      selected.kind === 'approve' &&
      selected.status === 'pending' &&
      selected.round === instance.round &&
      instance.status === 'running'
        ? nodes.find((n) => n.id === selected.nodeId)
        : undefined;
    const collaboration = activeNode?.allowCollaboration
      ? await this.collaboration(instance, activeNode.id, manager)
      : undefined;
    const bound = activeNode?.taskFormId;
    const mainAccess = {
      ...access,
      requiredFields: activeNode?.requiredFields,
    };
    if (taskValues && !bound)
      throw crudErrors.badRequest('当前待办没有可填的办理表单');
    const taskForm = bound
      ? await this.taskForms.preview(bound, taskValues ?? {}, manager)
      : undefined;
    const review = (selected ? [selected] : eligible).some(
      (task) =>
        task.round === instance.round &&
        task.kind === 'approve' &&
        ['pending', 'approved'].includes(task.status) &&
        nodes.some((node) => node.id === task.nodeId && node.reviewForms),
    );
    const history =
      nodes.some((node) => node.taskFormId) && !previewValues
        ? await this.taskForms.history(
            id,
            review ? instance.round : undefined,
            manager,
          )
        : [];
    if (
      !instance.submissionId &&
      previewValues &&
      Object.keys(previewValues).length
    )
      throw crudErrors.badRequest('业务单据只读');
    const form = !instance.submissionId
      ? undefined
      : await this.document(instance, async () => {
          if (previewValues)
            mainAccess.changes = await this.submissions.workflowPatch(
              this.formSubmission(instance),
              previewValues,
              mainAccess,
              manager,
              false,
            );
          return this.submissions.workflowView(
            this.formSubmission(instance),
            mainAccess,
            manager,
          );
        });
    if (form) {
      const bound = nodes.filter(
        (n) =>
          n.actor?.field &&
          ['readonly', 'editable'].includes(
            form.fieldStates[n.actor.field] ?? '',
          ),
      );
      if (bound.length) {
        const options = await this.planner.choices(
          bound,
          instance.applicantId,
          instance.applicantOrgId,
          manager,
        );
        for (const node of bound) {
          const field = form.fields.find((f) => f.field === node.actor!.field);
          if (!field) continue;
          const mayChoose =
            applicant && form.fieldStates[field.field] === 'editable';
          field.options = (options.get(node.id) ?? [])
            .filter((o) => mayChoose || o.id === form.values[field.field])
            .map((o) => ({ label: o.name, value: o.id }));
          field.component = 'select';
        }
      }
    }
    await this.audit.configuration(
      manager,
      'workflow.document.view',
      'workflow/instance',
      null,
      { instanceId: id, submissionId: instance.submissionId },
    );
    const visible = await this.instances.result(id, manager);
    const allTasks = await this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.instanceId = :id AND t.round = :round', {
        id,
        round: instance.round,
      })
      .orderBy('t.id', 'ASC')
      .getMany();
    const members = await this.directory.workflowMemberSummaries(
      [
        ...new Set([
          ...allTasks.map((task) => task.assigneeId),
          ...history.map((item) => item.actorId),
        ]),
      ],
      manager,
    );
    const rewind =
      selected && !previewValues
        ? rewindPlan(instance, selected, allTasks)
        : undefined;
    const progress = workflowProgress(instance.designer.nodes, (node) => {
      const descendants = runtimeNodes({
        schemaVersion: 1,
        nodes: [node],
      }).map((n) => n.id);
      const related = allTasks.filter((t) => descendants.includes(t.nodeId));
      const status = related.some((t) => t.status === 'pending')
        ? 'pending'
        : related.some((t) => t.status === 'rejected')
          ? 'returned'
          : node.minApprovals &&
              new Set(
                related
                  .filter((t) => t.status === 'approved')
                  .map((t) => t.assigneeId),
              ).size >= node.minApprovals
            ? 'approved'
            : related.some((t) => t.status === 'cancelled')
              ? 'cancelled'
              : node.type === 'condition' &&
                  Object.hasOwn(instance.decisions, node.id)
                ? 'taken'
                : node.type === 'copy' &&
                    Object.hasOwn(instance.actors, node.id)
                  ? 'copied'
                  : descendants.some((id) => Object.hasOwn(instance.actors, id))
                    ? 'approved'
                    : 'waiting';
      const direct = related.filter((task) => task.nodeId === node.id);
      return {
        status,
        chosenBranch: instance.decisions[node.id],
        members:
          node.actor &&
          [...new Set(direct.map((task) => task.assigneeId))].map(
            (id) => members.get(id) ?? { id, name: '成员不可用' },
          ),
      };
    });
    return {
      instance: visible,
      ...(rewind?.action === 'recall' ? { recallUntil: rewind.until } : {}),
      ...(rewind?.action === 'rework'
        ? { reworkTarget: rewind.target.name }
        : {}),
      ...(instance.designer.smartReview ? { smartReview: true } : {}),
      ...(instance.designer.resumeRejected ? { resumeRejected: true } : {}),
      ...(activeNode
        ? {
            allowCollaboration: collaboration?.available,
            collaboration: collaboration?.mode,
            allowTransfer:
              !collaboration?.mode &&
              !activeNode.claimPool &&
              !instance.designer.smartReview &&
              activeNode.allowTransfer !== false,
            ...(!collaboration?.mode &&
            activeNode.hooks?.includes('require-comment.v1')
              ? { requireApproveComment: true }
              : {}),
            requireRejectComment: activeNode.requireRejectComment === true,
          }
        : {}),
      ...(taskForm ? { taskForm } : {}),
      ...(!previewValues && history.length
        ? {
            taskForms: history.map(({ actorId, nodeId, ...item }) => ({
              ...item,
              actorName: members.get(actorId)?.name ?? '成员不可用',
              nodeName:
                nodes.find((node) => node.id === nodeId)?.name ?? nodeId,
            })),
          }
        : {}),
      ...(instance.designer.attendanceDateField &&
      instance.status === 'approved'
        ? {
            attendanceStatus: (await this.repos
              .for(WorkflowOutbox)
              .query('o', manager)
              .andWhere(
                'o.instanceId = :id AND o.event = :event AND o.recipientId IS NULL AND o.status = :status',
                { id, event: 'instance.approved', status: 'sent' },
              )
              .getExists())
              ? ('recorded' as const)
              : ('pending' as const),
          }
        : {}),
      ...(form
        ? { form }
        : {
            businessSnapshot: await this.definitions.sources.history(
              instance,
              manager,
            ),
            businessVersionId: this.definitions.sources.version(
              instance.businessId,
            ),
          }),
      progress,
    };
  }

  async formAttachment(
    body: import('../dto/workflow-runtime.dto.js').FormAttachmentBody,
  ) {
    return this.reading(async (manager) => {
      const { id, taskId, field, fileId, entryId } = body;
      // 仅以数据库中已提交的值为准，重新核对待办、轮次和字段可见性。
      const doc = await this.readDocument(manager, id, taskId);
      const form = entryId
        ? doc.taskForms?.find((item) => item.form.id === entryId)?.form
        : 'form' in doc
          ? doc.form
          : undefined;
      const ids = form?.values[field];
      if (
        !form ||
        !['readonly', 'editable'].includes(form.fieldStates[field]) ||
        !form.fields.some(
          (f) => f.field === field && f.component === 'attachments',
        ) ||
        !Array.isArray(ids) ||
        !ids.includes(fileId)
      )
        throw crudErrors.notFound();
      const file = await withDocumentAccess(
        this.context.current(),
        'file:asset',
        fileId,
        () => this.files.workflowDownload(fileId, true),
      );
      await this.audit.configuration(
        manager,
        'workflow.form-attachment.read',
        'workflow/instance',
        null,
        { instanceId: id, entryId: entryId ?? null, field, fileId },
      );
      return file;
    });
  }

  async attachment(id: string, recordId: string, fileId: string) {
    return this.reading(async (manager) => {
      await this.instances.shared(id, manager);
      await this.records.attachment(recordId, id, fileId, manager);
      const file = await withDocumentAccess(
        this.context.current(),
        'file:asset',
        fileId,
        () => this.files.workflowDownload(fileId),
      );
      await this.audit.configuration(
        manager,
        'workflow.attachment.read',
        'workflow/instance',
        null,
        { instanceId: id, recordId, fileId },
      );
      return file;
    });
  }
  async collaboration(
    instance: WorkflowInstance,
    nodeId: string,
    manager: EntityManager,
  ) {
    const rows = await this.repos
      .for(WorkflowRecord)
      .query('r', manager)
      .andWhere(
        'r.instanceId=:id AND r.round=:round AND r.nodeId=:nodeId AND r.action IN (:...actions)',
        {
          id: instance.id,
          round: instance.round,
          nodeId,
          actions: ['pre_sign', 'consult', 'sign_ok', 'reply'],
        },
      )
      .orderBy('r.id', 'DESC')
      .limit(1)
      .getMany();
    const last = rows[0];
    if (!last) return { available: true };
    if (last.action === 'reply' || last.action === 'sign_ok')
      return { available: false };
    if (!last.actorId) throw this.conflict('协作记录不完整');
    return {
      available: false,
      mode:
        last.action === 'consult' ? ('consult' as const) : ('sign' as const),
      owner: last.actorId,
    };
  }
  formSubmission(instance: WorkflowInstance) {
    if (!instance.submissionId)
      throw crudErrors.badRequest('业务单据不支持表单操作');
    return instance.submissionId;
  }
  document<T>(instance: WorkflowInstance, fn: () => Promise<T>) {
    return withDocumentAccess(
      this.context.current(),
      'form:submission',
      this.formSubmission(instance),
      fn,
    );
  }
  private reading<R>(fn: (manager: EntityManager) => Promise<R>): Promise<R> {
    return this.db.transaction('READ COMMITTED', fn).catch(workflowFailure);
  }
  private currentUser() {
    const ctx = this.context.current();
    if (!ctx.userId || ctx.ignoreTenant) throw crudErrors.notFound();
    return ctx.userId;
  }
  private conflict(message: string) {
    return new BusinessException(ErrorCode.Conflict, message, 409);
  }
}
