import { checkReviewer, NO_SELF_REVIEW } from './node-hooks.js';
import { rewindPlan } from './workflow-rewind.js';
import { WorkflowDelegationService } from './workflow-delegation.service.js';
import type { DelegationBody } from '../dto/workflow-delegation.dto.js';
import { nextReminder } from './workflow-deadline.js';
import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { withDocumentAccess } from '../../../core/permission/document-access.js';
import {
  STATE_RANK,
  type FieldState,
} from '../../../core/field-perm/field-perm.decorator.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { FormSubmissionService } from '../../form/service/form-submission.service.js';
import { reviewPrefix } from './workflow-review.js';
import { WorkflowQueue } from './workflow-queue.js';
import type {
  QueueQuery,
  ClaimBody,
  HandoverBody,
} from '../dto/workflow-runtime.dto.js';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { SystemFieldCatalog } from '../../system/service/system-field.catalog.js';
import { SystemOperationRecorder } from '../../system-log/service/system-audit.service.js';
import { FileUsageService } from '../../file/service/file-usage.service.js';
import { FileService } from '../../file/service/file.service.js';
import { WorkflowDefinitionService } from './workflow-definition.service.js';
import {
  WorkflowInstanceService,
  WorkflowTaskService,
  WorkflowRecordService,
} from './workflow-runtime-views.service.js';
import {
  WorkflowInstance,
  WorkflowTask,
  WorkflowRecord,
  WorkflowOutbox,
} from '../entity/workflow-runtime.entity.js';
import { WorkflowTimer } from '../entity/workflow-timer.entity.js';
import { WorkflowApplicationDraft } from '../entity/workflow-application-draft.entity.js';
import type {
  SubmissionHistoryBody,
  StartWorkflowBody,
  ApplicationInput,
  ApproveWorkflowBody,
  TransferWorkflowBody,
  WorkflowInstanceActionBody,
  RewindWorkflowBody,
  ResubmitWorkflowBody,
} from '../dto/workflow-runtime.dto.js';
import {
  advanceWorkflow,
  type WorkflowAdvance,
  type WorkflowWait,
} from './workflow-engine.js';
import {
  WorkflowPlanner,
  runtimeNodes,
  validateWorkflowSelections,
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
export class WorkflowRuntimeService {
  constructor(
    private readonly context: RequestContext,
    private readonly delegations: WorkflowDelegationService,
    private readonly ledger: IdempotencyLedger,
    private readonly repos: TenantRepositoryFactory,
    private readonly definitions: WorkflowDefinitionService,
    private readonly submissions: FormSubmissionService,
    private readonly taskForms: FormTaskService,
    private readonly directory: SystemDirectory,
    private readonly instances: WorkflowInstanceService,
    private readonly tasks: WorkflowTaskService,
    private readonly records: WorkflowRecordService,
    private readonly planner: WorkflowPlanner,
    private readonly queues: WorkflowQueue,
    private readonly fields: SystemFieldCatalog,
    private readonly db: DataSource,
    private readonly attachments: FileUsageService,
    private readonly files: FileService,
    private readonly audit: SystemOperationRecorder,
  ) {}

  /** 业务模块可传入固定业务版本引用；HTTP只接收正式表单提交，不接受客户端自报业务归属。 */
  start(body: StartWorkflowBody, business?: { type: string; id: string }) {
    return this.transaction((manager) =>
      this.startInTx(body, manager, business),
    );
  }

  /** 业务版本与审批单必须一起提交，业务标识只能由服务端生成。 */
  async startDocument(
    type: string,
    definitionId: string,
    id: string,
    version: number,
    manager: EntityManager,
  ) {
    const result = await this.startInTx({ definitionId }, manager, {
      type,
      id: id + ':' + version,
    });
    return String(result.id);
  }
  async startContentReview(
    definitionId: string,
    editionId: string,
    values: Record<string, unknown>,
    manager: EntityManager,
  ) {
    const result = await this.startInTx(
      { definitionId },
      manager,
      { type: 'cms/content', id: editionId },
      values,
    );
    return String(result.id);
  }
  async completedContentReviews(ids: string[]) {
    const rows = await this.repos
      .for(WorkflowInstance)
      .query('i')
      .select('i.id')
      .andWhere(
        'i.id IN (:...ids) AND i.businessType = :type AND i.status <> :running',
        {
          ids,
          type: 'cms/content',
          running: 'running',
        },
      )
      .getMany();
    return new Set(rows.map((row) => row.id));
  }
  async contentReviewStatus(
    id: string,
    manager: EntityManager,
    draftId: string,
  ) {
    const instance = await this.repos
      .for(WorkflowInstance)
      .query('i', manager)
      .select(['i.id', 'i.status', 'i.businessId'])
      .andWhere('i.id=:id AND i.businessType=:type', {
        id,
        type: 'cms/content',
      })
      .getOne();
    // 历史 UUID 仍由原 reviewId 关联。新版必须匹配送审稿。
    if (
      instance?.businessId.includes(':') &&
      instance.businessId.split(':')[0] !== draftId
    )
      return undefined;
    return instance?.status;
  }
  private ownedDrafts(manager: EntityManager) {
    return this.repos
      .for(WorkflowApplicationDraft)
      .query('d', manager)
      .andWhere('d.createdBy = :owner AND d.orgId <=> :org', {
        owner: this.currentUser(),
        org: this.context.current().orgId,
      });
  }

  async applicationDrafts(page: number) {
    const [rows, total] = await this.ownedDrafts(this.db.manager)
      .select(['d.id', 'd.name', 'd.updatedAt'])
      .andWhere('d.instanceId IS NULL')
      .orderBy('d.updatedAt', 'DESC')
      .addOrderBy('d.id', 'DESC')
      .skip((page - 1) * 20)
      .take(20)
      .getManyAndCount();
    return {
      list: rows.map(({ id, name, updatedAt }) => ({ id, name, updatedAt })),
      total,
    };
  }

  async applicationDraft(id: string) {
    const row = await this.ownedDrafts(this.db.manager)
      .andWhere('d.id = :id AND d.instanceId IS NULL', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return this.draftView(row);
  }

  private draftView({
    id,
    version,
    definitionId,
    name,
    values,
    selections,
  }: WorkflowApplicationDraft) {
    return { id, version, definitionId, name, values, selections };
  }

  private checkApplication(body: ApplicationInput) {
    if (Boolean(body.draftId) !== Boolean(body.version))
      throw crudErrors.badRequest('请提供草稿及其版本');
    if (
      Buffer.byteLength(JSON.stringify([body.values, body.selections])) > 65536
    )
      throw crudErrors.badRequest('填写内容最多64KiB');
  }

  private async lockApplicationDraft(
    body: ApplicationInput,
    manager: EntityManager,
  ) {
    if (!body.draftId) return;
    const row = await this.ownedDrafts(manager)
      .andWhere('d.id = :id', { id: body.draftId })
      .setLock('pessimistic_write')
      .getOne();
    if (!row || row.definitionId !== body.definitionId)
      throw crudErrors.notFound();
    if (!row.instanceId && row.version !== body.version)
      throw crudErrors.versionConflict();
    return row;
  }

  saveApplicationDraft(body: ApplicationInput) {
    this.checkApplication(body);
    return this.transaction(async (manager) => {
      const existing = await this.lockApplicationDraft(body, manager);
      if (existing?.instanceId) throw this.conflict('草稿已经发起审批');
      const definition = await this.definitions.publishedVersion(
        body.definitionId,
        manager,
      );
      if (definition.businessType)
        throw crudErrors.badRequest('请从业务单据发起审批');
      validateWorkflowSelections(
        runtimeNodes(definition.designer),
        body.selections ?? {},
        'draft',
      );
      const repo = this.repos.for(WorkflowApplicationDraft);
      const data = {
        definitionId: definition.id,
        name: definition.name,
        values: body.values,
        selections: body.selections ?? {},
      };
      const id = existing?.id ?? (await repo.insert(data, manager));
      if (existing) await repo.update([id], data, manager);
      const row = await this.ownedDrafts(manager)
        .andWhere('d.id = :id', { id })
        .getOneOrFail();
      return this.draftView(row);
    });
  }

  startApplication(body: ApplicationInput) {
    this.checkApplication(body);
    return this.transaction(async (manager) => {
      const draft = await this.lockApplicationDraft(body, manager);
      if (draft?.instanceId)
        return this.instances.result(draft.instanceId, manager);
      const result = await this.startInTx(
        body,
        manager,
        undefined,
        body.values,
      );
      if (draft)
        await this.repos.for(WorkflowApplicationDraft).update(
          [draft.id],
          {
            instanceId: result.id,
            values: {},
            selections: {},
          },
          manager,
        );
      return result;
    });
  }

  private async startInTx(
    body: Omit<StartWorkflowBody, 'submissionId'> & { submissionId?: string },
    manager: EntityManager,
    business?: { type: string; id: string },
    values?: Record<string, unknown>,
  ) {
    const userId = this.currentUser();
    const ctx = this.context.current();
    const identity = await this.directory.workflowIdentity(
      userId,
      ctx.orgId,
      manager,
    );
    if (!identity) throw crudErrors.notFound();
    const definition = await this.definitions.publishedVersion(
      body.definitionId,
      manager,
    );
    if (
      definition.businessType &&
      (business?.type !== definition.businessType || body.submissionId)
    )
      throw crudErrors.badRequest('请从对应业务单据发起审批');
    if (
      business &&
      this.definitions.sources.keepsSnapshot(business.type) &&
      definition.businessType !== business.type
    )
      throw crudErrors.badRequest('单据与流程不匹配');
    if (!definition.formDefinitionId && !definition.businessType)
      throw crudErrors.badRequest('审批对象无效');
    const submission = !definition.formDefinitionId
      ? null
      : body.submissionId
        ? await this.submissions.forWorkflow(body.submissionId, userId, manager)
        : {
            id: (
              await this.submissions.createForWorkflow(
                definition.formDefinitionId,
                values ?? {},
                manager,
              )
            ).id,
            definitionId: definition.formDefinitionId,
          };
    if (submission && submission.definitionId !== definition.formDefinitionId)
      throw crudErrors.badRequest('提交记录与流程绑定的表单版本不一致');
    const businessType = business?.type ?? 'form/submission';
    const businessId = business?.id ?? submission?.id;
    if (
      !/^[a-z][a-z0-9/-]{1,63}$/.test(businessType) ||
      !businessId ||
      businessId.length > 64
    )
      throw crudErrors.badRequest('业务版本引用无效');
    const existing = await this.repos
      .for(WorkflowInstance)
      .query('i', manager)
      .andWhere(
        '(i.originSubmissionId = :id OR (i.businessType = :businessType AND i.businessId = :businessId))',
        { id: submission?.id ?? null, businessType, businessId },
      )
      .setLock('pessimistic_read')
      .getOne();
    if (existing)
      throw this.conflict('该提交或业务版本已经发起审批，请查看原申请');
    const snapshot: Partial<WorkflowInstance> = {
      definitionId: definition.id,
      originSubmissionId: submission?.id ?? null,
      submissionId: submission?.id ?? null,
      formDefinitionId: definition.formDefinitionId,
      code: definition.code,
      name: definition.name,
      revision: definition.revision,
      applicantId: userId,
      applicantOrgId: ctx.orgId,
      applicantRoles: identity.roleIds,
      selections: body.selections ?? {},
      actors: {},
      designer: definition.designer,
      bpmn: definition.bpmn,
      digest: definition.digest,
      compilerVersion: definition.compilerVersion,
      round: 1,
      viewerIds: [userId],
      decisions: {},
      formChanges: {},
      businessType,
      businessId,
      status: 'running',
      endedAt: null,
    };
    const instance = Object.assign(new WorkflowInstance(), snapshot);
    const advanced = await this.advance(instance, manager);
    if (!submission && advanced.ended)
      throw crudErrors.badRequest('业务单据不能跳过审批');
    instance.engineState = advanced.state;
    instance.status = advanced.ended ? 'approved' : 'running';
    instance.endedAt = advanced.ended ? new Date() : null;
    const id = await this.repos.for(WorkflowInstance).insert(instance, manager);
    instance.id = id;
    await this.record(instance, 'start', userId, null, '', [], manager);
    await this.sync(instance, advanced, manager);
    await this.save(instance, manager);
    return this.instances.result(id, manager);
  }

  approve(body: ApproveWorkflowBody) {
    return this.taskAction('approve', body);
  }

  /** 平台回调已验签、绑定身份并通过统一权限服务授权；回执与审批结果同事务提交。 */
  approveFromPlatform(
    body: ApproveWorkflowBody,
    completed: (manager: EntityManager) => Promise<void>,
  ) {
    if (
      this.context.current().endpoint !== 'system' ||
      !this.context.current().userId
    )
      throw crudErrors.notFound();
    return this.taskAction('approve', body, completed);
  }
  reject(body: ApproveWorkflowBody) {
    return this.taskAction('reject', body);
  }
  delegation() {
    return this.delegations.mine();
  }
  saveDelegation(body: DelegationBody) {
    return this.transaction((m) => this.delegations.save(body, m));
  }
  transfer(body: TransferWorkflowBody) {
    return this.taskAction('transfer', body);
  }

  // 单人节点每轮只开放一次协作，历史记录和派单在相同实例锁、相同事务内变更。
  private async collaboration(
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
  // 同一实例的并行办理、收回与取消均先按编号锁定本轮待办，锁后重新校验归属及版本。
  private async lockAction(
    id: string,
    instanceId: string,
    manager: EntityManager,
  ) {
    await this.pending(instanceId, manager);
    const task = await this.tasks.locked(id, manager);
    if (task.instanceId !== instanceId) throw crudErrors.versionConflict();
    return task;
  }
  private async taskAction(
    action: 'approve' | 'reject' | 'transfer',
    body: ApproveWorkflowBody | TransferWorkflowBody,
    completed?: (manager: EntityManager) => Promise<void>,
  ) {
    const instanceId = await this.tasks.instanceForAction(body.id);
    return this.transaction(async (manager) => {
      const userId = this.currentUser();
      const task = await this.lockAction(body.id, instanceId, manager);
      if (task.assigneeId !== userId || task.kind !== 'approve')
        throw crudErrors.notFound();
      if (task.status !== 'pending' || task.version !== body.version)
        throw this.conflict('待办已处理或已变化，请刷新列表');
      const instance = await this.instances.locked(task.instanceId, manager);
      if (instance.status !== 'running' || task.round !== instance.round)
        throw this.conflict('流程已结束或已重新提交');
      if (
        !(await this.directory.workflowEnabledUsers([userId], manager)).length
      )
        throw crudErrors.notFound();
      if (instance.actors[task.nodeId]?.[task.actorIndex] !== userId)
        throw this.conflict('待办与办理人快照不一致');
      const currentNode = runtimeNodes(instance.designer).find(
        (node) => node.id === task.nodeId,
      );
      if (!currentNode || currentNode.type !== 'approve')
        throw this.conflict('当前审批节点不存在');
      if (
        this.definitions.sources.preventsSelfReview(instance.businessType) ||
        currentNode.hooks?.includes(NO_SELF_REVIEW)
      )
        checkReviewer(instance.applicantId, userId);
      if (
        action === 'transfer' &&
        (currentNode.allowTransfer === false ||
          currentNode.claimPool ||
          instance.designer.smartReview)
      )
        throw crudErrors.badRequest('当前节点不允许手动转交');
      if (
        action === 'reject' &&
        currentNode.requireRejectComment &&
        !body.comment?.trim()
      )
        throw crudErrors.badRequest('驳回时请填写意见');
      const ids = body.attachmentIds ?? [];
      if (!(await this.attachments.owned(ids, userId, manager)))
        throw crudErrors.badRequest('附件必须是本人已上传且仍有效的文件');
      const request =
        action === 'transfer'
          ? (body as TransferWorkflowBody).collaboration
          : undefined;
      const coordination = currentNode.allowCollaboration
        ? await this.collaboration(instance, task.nodeId, manager)
        : undefined;
      if (
        request &&
        (!coordination?.available ||
          (body as TransferWorkflowBody).targetUserId === instance.applicantId)
      )
        throw crudErrors.badRequest('当前节点不支持再次协作或选择申请人');
      if (
        !instance.submissionId &&
        (action !== 'approve' || coordination?.mode)
      )
        await this.definitions.sources.values(
          instance.businessType,
          instance.businessId,
          manager,
        );
      if (coordination?.mode) {
        if (
          action === 'transfer' ||
          (action === 'reject' && coordination.mode === 'consult')
        )
          throw crudErrors.badRequest('协作期间不能转交，征询仅允许回复');
        if (Object.keys(body.values ?? {}).length || body.taskValues)
          throw crudErrors.badRequest('协作时不能修改表单');
        if (action === 'approve') {
          if (coordination.mode === 'consult' && !body.comment?.trim())
            throw crudErrors.badRequest('请填写回复意见');
          if (!coordination.owner) throw this.conflict('缺少原办理人');
          await this.reassign(
            instance,
            task,
            coordination.owner,
            userId,
            body.comment ?? '',
            body.attachmentIds ?? [],
            manager,
            coordination.mode === 'consult' ? 'reply' : 'sign_ok',
          );
          await this.save(instance, manager);
          await completed?.(manager);
          return this.instances.result(instance.id, manager);
        }
      }
      const decision =
        action === 'transfer' || !currentNode.hooks?.length
          ? undefined
          : {
              instanceId: instance.id,
              businessType: instance.businessType,
              businessId: instance.businessId,
              nodeId: task.nodeId,
              round: task.round,
              taskId: task.id,
              actorId: userId,
              applicantId: instance.applicantId,
              action: action as 'approve' | 'reject',
              comment: body.comment ?? '',
            };
      const { taskFormId, requiredFields } = currentNode;
      if (
        body.taskValues !== undefined &&
        (!taskFormId || action !== 'approve')
      )
        throw crudErrors.badRequest('只能在同意时提交本节点的办理表单');
      if (action === 'approve' && taskFormId) {
        if (!body.taskValues) throw crudErrors.badRequest('请填写本次办理表单');
        await this.taskForms.submit(
          {
            instanceId: instance.id,
            taskId: task.id,
            round: task.round,
            actorIndex: task.actorIndex,
            nodeId: task.nodeId,
            definitionId: taskFormId,
          },
          body.taskValues,
          manager,
        );
      }

      if (
        instance.businessType !== 'form/submission' &&
        Object.keys(body.values ?? {}).length
      )
        throw crudErrors.badRequest('送审单据只读，请退回原业务页面修改');
      if (action !== 'approve' && Object.keys(body.values ?? {}).length)
        throw crudErrors.badRequest('只有同意办理时才能保存节点可编辑字段');

      if (action === 'transfer') {
        await this.reassign(
          instance,
          task,
          (body as TransferWorkflowBody).targetUserId,
          userId,
          body.comment ?? '',
          ids,
          manager,
          request === 'sign'
            ? 'pre_sign'
            : request === 'consult'
              ? 'consult'
              : 'transfer',
        );
      } else if (action === 'reject') {
        await this.finishTask(task, 'rejected', manager);
        await this.record(
          instance,
          'reject',
          userId,
          task,
          body.comment ?? '',
          ids,
          manager,
        );
        await this.cancelPending(instance, manager);
        instance.status = 'returned';
        instance.endedAt = null;
        await this.event(
          instance,
          'instance.returned',
          null,
          instance.applicantId,
          manager,
        );
      } else {
        if (requiredFields?.length || Object.keys(body.values ?? {}).length)
          instance.formChanges = await this.document(instance, async () =>
            this.submissions.workflowPatch(
              this.formSubmission(instance),
              body.values ?? {},
              {
                ...(await this.access(instance, task, true, manager)),
                requiredFields,
              },
              manager,
            ),
          );
        if (decision)
          await this.definitions.hooks.run(
            currentNode.hooks!,
            'beforeApprove',
            decision,
            manager,
          );
        const advanced = await this.advance(
          instance,
          manager,
          {
            nodeId: task.nodeId,
            executionId: this.engineId(task.executionId),
            index: task.actorIndex,
          },
          userId,
        );
        await this.finishTask(task, 'approved', manager);
        await this.record(
          instance,
          'approve',
          userId,
          task,
          body.comment ?? '',
          ids,
          manager,
          undefined,
          null,
          body.values ?? {},
        );
        instance.engineState = advanced.state;
        instance.status = advanced.ended ? 'approved' : 'running';
        instance.endedAt = advanced.ended ? new Date() : null;
        await this.sync(instance, advanced, manager);
      }
      await this.save(instance, manager);
      if (decision)
        await this.definitions.hooks.run(
          currentNode.hooks!,
          'afterDecision',
          decision,
          manager,
        );
      await completed?.(manager);
      return this.instances.result(instance.id, manager);
    });
  }

  async rewind(action: 'recall' | 'rework', body: RewindWorkflowBody) {
    const instanceId = await this.tasks.instanceForAction(body.id);
    return this.transaction(async (manager) => {
      const userId = this.currentUser();
      const task = await this.lockAction(body.id, instanceId, manager);
      if (
        task.assigneeId !== userId ||
        task.kind !== 'approve' ||
        !(await this.directory.workflowEnabledUsers([userId], manager)).length
      )
        throw crudErrors.notFound();
      if (task.version !== body.version) throw crudErrors.versionConflict();
      const instance = await this.instances.locked(task.instanceId, manager);
      if (instance.version !== body.instanceVersion)
        throw crudErrors.versionConflict();
      const tasks = await this.repos
        .for(WorkflowTask)
        .query('t', manager)
        .andWhere('t.instanceId = :id AND t.round = :round', {
          id: instance.id,
          round: instance.round,
        })
        .orderBy('t.id', 'ASC')
        .setLock('pessimistic_write')
        .getMany();
      const plan = rewindPlan(instance, task, tasks);
      if (!plan || plan.action !== action)
        throw this.conflict('已超过收回时限或审批进度发生变化，请刷新后重试');
      const ids = body.attachmentIds ?? [];
      if (!body.comment?.trim())
        throw crudErrors.badRequest('请填写收回或退回原因');
      if (!(await this.attachments.owned(ids, userId, manager)))
        throw crudErrors.badRequest('附件必须是本人已上传且仍有效的文件');
      if (action === 'rework') await this.finishTask(task, 'rejected', manager);
      await this.record(
        instance,
        action,
        userId,
        task,
        body.comment.trim(),
        ids,
        manager,
      );
      await this.cancelPending(instance, manager);
      // 旧轮审批和表单变更保留在历史中。只有直线前缀沿用人员快照，目标及后续节点重新确定办理人。
      instance.round++;
      instance.actors = Object.fromEntries(
        plan.prefix.map((id) => [id, instance.actors[id]!]),
      );
      instance.decisions = {};
      const advanced = await this.advance(
        instance,
        manager,
        undefined,
        undefined,
        true,
        plan.prefix,
      );
      const expected =
        plan.target.type === 'parallel'
          ? plan.target.branches!.map((b) => b.nodes[0]!.id)
          : [plan.target.id];
      const waiting = new Set(advanced.waits.map((w) => w.nodeId));
      if (
        advanced.ended ||
        advanced.automatic.length ||
        advanced.copies.length ||
        waiting.size !== expected.length ||
        !expected.every((id) => waiting.has(id)) ||
        (action === 'recall' && instance.actors[task.nodeId]?.[0] !== userId)
      )
        throw this.conflict('重新派单位置与原审批不一致');
      instance.engineState = advanced.state;
      await this.sync(instance, advanced, manager);
      await this.save(instance, manager);
      return this.instances.result(instance.id, manager);
    });
  }

  withdraw(body: WorkflowInstanceActionBody) {
    return this.transaction(async (manager) => {
      const instance = await this.lockApplicant(body, manager);
      if (!['running', 'returned'].includes(instance.status))
        throw this.conflict('流程已结束，不能撤回');
      if (instance.status === 'returned' && instance.businessSnapshot)
        throw this.conflict('已退回，请从原单据重新送审');
      await this.cancelPending(instance, manager);
      instance.status = 'withdrawn';
      instance.endedAt = new Date();
      await this.record(
        instance,
        'withdraw',
        this.currentUser(),
        null,
        body.comment ?? '',
        [],
        manager,
      );
      // 仅入发件箱；已办理人和当前办理人都会收到撤回事件，实际投递由T39负责。
      for (const recipient of instance.viewerIds)
        await this.event(
          instance,
          'instance.withdrawn',
          null,
          recipient,
          manager,
          recipient,
        );
      await this.save(instance, manager);
      return this.instances.result(instance.id, manager);
    });
  }

  resubmit(body: ResubmitWorkflowBody) {
    return this.transaction(async (manager) => {
      const instance = await this.lockApplicant(body, manager);
      if (instance.status !== 'returned')
        throw this.conflict('只有退回申请人的申请可以重新提交');
      if (instance.businessType !== 'form/submission')
        throw this.conflict('请从原单据重新送审');
      if (instance.round >= 1000)
        throw crudErrors.badRequest('申请修改次数已达到上限，请联系管理员');
      const identity = await this.directory.workflowIdentity(
        instance.applicantId,
        instance.applicantOrgId,
        manager,
      );
      if (!identity) throw crudErrors.notFound();
      const previous = instance.formChanges;
      if (body.values)
        instance.formChanges = await this.document(instance, async () =>
          this.submissions.workflowPatch(
            this.formSubmission(instance),
            body.values!,
            await this.access(instance, null, true, manager),
            manager,
          ),
        );
      let prefix: string[] = [];
      if (instance.designer.smartReview && !body.selections) {
        const trail = await this.repos
          .for(WorkflowTask)
          .query('t', manager)
          .select(['t.nodeId', 't.status', 't.round', 't.assigneeId'])
          .andWhere('t.instanceId=:id', { id: instance.id })
          .orderBy('t.id', 'ASC')
          .getMany();
        prefix = reviewPrefix(instance, trail, previous, instance.formChanges);
      }
      // 普通返回策略仍只接受补充说明。
      const resume =
        instance.designer.resumeRejected &&
        !Object.keys(body.values ?? {}).length &&
        !body.selections;
      if (resume && !instance.engineState)
        throw this.conflict('缺少审批办理进度');
      instance.round++;
      instance.status = 'running';
      instance.endedAt = null;
      if (!resume) {
        instance.actors = Object.fromEntries(
          prefix.map((id) => [id, instance.actors[id]!]),
        );
        instance.decisions = {};
      }
      instance.applicantRoles = identity.roleIds;
      instance.selections = body.selections ?? instance.selections;
      const advanced = await this.advance(
        instance,
        manager,
        undefined,
        undefined,
        !resume,
        prefix,
      );
      if (resume && advanced.waits.length !== 1)
        throw this.conflict('无法恢复唯一驳回节点');
      instance.engineState = advanced.state;
      instance.status = advanced.ended ? 'approved' : 'running';
      instance.endedAt = advanced.ended ? new Date() : null;
      await this.record(
        instance,
        'resubmit',
        this.currentUser(),
        null,
        body.comment ?? '',
        [],
        manager,
        undefined,
        null,
        body.values ?? {},
      );
      await this.sync(instance, advanced, manager);
      await this.save(instance, manager);
      return this.instances.result(instance.id, manager);
    });
  }

  urge(body: WorkflowInstanceActionBody) {
    return this.transaction(async (manager) => {
      const instance = await this.lockApplicant(body, manager);
      if (instance.status !== 'running')
        throw this.conflict('当前申请没有可催办的待办');
      const pending = await this.pending(instance.id, manager);
      if (!pending.length) throw this.conflict('当前申请没有可催办的待办');
      if (
        pending.some(
          (t) =>
            t.lastUrgedAt && t.lastUrgedAt.getTime() > Date.now() - 3600000,
        )
      )
        throw this.conflict('同一待办每小时只能催办一次，请稍后再试');
      for (const task of pending) {
        await this.repos
          .for(WorkflowTask)
          .update([task.id], { lastUrgedAt: new Date() }, manager);
        await this.event(
          instance,
          'task.reminder',
          task.id,
          task.assigneeId,
          manager,
          `urge:${Date.now()}`,
        );
      }
      await this.record(
        instance,
        'urge',
        this.currentUser(),
        null,
        body.comment ?? '',
        [],
        manager,
      );
      await this.save(instance, manager);
      return this.instances.result(instance.id, manager);
    });
  }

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

  /** 被独立调度器调用，认领后办理仍按task → instance → timer，结果和计时器完成同事务提交。 */
  queue(input: QueueQuery) {
    return this.db.transaction((manager) => this.queues.page(input, manager));
  }
  takeTask(body: ClaimBody | HandoverBody, handover: boolean) {
    return this.transaction(async (manager) => {
      const operator = await this.queues.operator(manager);
      const request = handover && 'targetId' in body ? body : undefined;
      if (handover && (!operator.administrator || !request))
        throw crudErrors.notFound();
      const ref = await this.repos
        .for(WorkflowTask)
        .query('t', manager)
        .select(['t.instanceId'])
        .andWhere('t.id=:id', { id: body.id })
        .getOne();
      if (!ref) throw crudErrors.notFound();
      const task = (await this.pending(ref.instanceId, manager)).find(
        (t) => t.id === body.id,
      );
      if (!task || task.kind !== 'approve' || task.version !== body.version)
        throw crudErrors.versionConflict();
      const instance = await this.repos
        .for(WorkflowInstance)
        .query('i', manager)
        .andWhere(
          "i.id=:id AND i.applicantOrgId <=> :org AND i.status='running'",
          { id: task.instanceId, org: operator.orgId },
        )
        .setLock('pessimistic_write')
        .getOne();
      if (
        !instance ||
        instance.round !== task.round ||
        instance.actors[task.nodeId]?.[task.actorIndex] !== task.assigneeId
      )
        throw crudErrors.notFound();
      const target = request?.targetId ?? operator.userId;
      if (request && !request.comment.trim())
        throw crudErrors.badRequest('请填写交接原因');
      if (target === instance.applicantId)
        throw crudErrors.badRequest('不能交给申请人本人');
      if (
        !(
          await this.directory.workflowReviewers(
            [target],
            instance.applicantOrgId,
            manager,
          )
        ).length
      )
        throw crudErrors.badRequest('接收人已停用或在该组织无审批权限');
      if (task.assigneeId === '0') {
        const eligible = await this.queues.candidates(instance, task, manager);
        if (request ? eligible.length > 0 : !eligible.includes(target))
          throw crudErrors.notFound();
        if (
          !(await this.directory.workflowEnabledUsers([target], manager)).length
        )
          throw crudErrors.badRequest('接收人不可用');
        await this.repos
          .for(WorkflowTask)
          .update(
            [task.id],
            { assigneeId: target, viewerIds: [target] },
            manager,
          );
        instance.actors[task.nodeId]![task.actorIndex] = target;
        await this.record(
          instance,
          'transfer',
          operator.userId,
          task,
          request ? '异常接管：' + request.comment.trim() : '认领待办',
          [],
          manager,
          undefined,
          target,
        );
        await this.event(instance, 'task.created', task.id, target, manager);
      } else {
        if (!request) throw crudErrors.versionConflict();
        await this.reassign(
          instance,
          task,
          target,
          operator.userId,
          '管理员交接：' + request.comment.trim(),
          [],
          manager,
        );
      }
      await this.updateViewers(instance, manager);
      // 这里只变更受托人，不能让尚非参与者的管理员读取或回写单据。
      await this.repos
        .for(WorkflowInstance)
        .update(
          [instance.id],
          { actors: instance.actors, viewerIds: instance.viewerIds },
          manager,
        );
      return { taskId: task.id };
    });
  }
  async departed(userId: string) {
    if (
      this.context.current().endpoint !== 'system' ||
      this.context.current().userId
    )
      throw crudErrors.notFound();
    const candidates = await this.repos
      .for(WorkflowTask)
      .query('t')
      .andWhere('t.assigneeId = :userId AND t.status = :status', {
        userId,
        status: 'pending',
      })
      .getMany();
    for (const candidate of candidates)
      await this.transaction(async (manager) => {
        const task = await this.repos
          .for(WorkflowTask)
          .query('t', manager)
          .andWhere('t.id = :id', { id: candidate.id })
          .setLock('pessimistic_write')
          .getOne();
        if (!task || task.status !== 'pending') return;
        const instance = await this.instances.lockedIfPresent(
          task.instanceId,
          manager,
        );
        if (!instance || instance.status !== 'running') return;
        const supervisors = await this.directory.workflowActors(
          'supervisor',
          userId,
          instance.applicantOrgId,
          [],
          1,
          manager,
        );
        const target = supervisors.find(
          (id) =>
            id !== userId &&
            id !== instance.applicantId &&
            !instance.actors[task.nodeId]?.includes(id),
        );
        if (target) {
          await this.reassign(
            instance,
            task,
            target,
            null,
            '离职自动转交上级',
            [],
            manager,
          );
          await this.save(instance, manager);
        } else {
          for (const admin of await this.directory.workflowActors(
            'administrator',
            instance.applicantId,
            instance.applicantOrgId,
            [],
            1,
            manager,
          )) {
            const suffix = 'departed:' + userId + ':' + admin;
            const existing = await this.repos
              .for(WorkflowOutbox)
              .query('o', manager)
              .andWhere('o.eventKey = :eventKey', {
                eventKey: `task.reminder:${task.id}:r${instance.round}:${suffix}`,
              })
              .getOne();
            if (!existing)
              await this.event(
                instance,
                'task.reminder',
                task.id,
                admin,
                manager,
                suffix,
              );
          }
        }
      });
  }

  /** 被独立调度器调用，认领后办理仍按task → instance → timer，结果和计时器完成同事务提交。 */
  async timeout(timerId: string, claimToken: string) {
    if (
      this.context.current().endpoint !== 'system' ||
      this.context.current().userId !== null
    )
      throw crudErrors.notFound();
    return this.transaction(async (manager) => {
      const candidate = await this.repos
        .for(WorkflowTimer)
        .query('r', manager)
        .andWhere('r.id = :timerId', { timerId })
        .getOne();
      if (!candidate) return;
      const task = await this.repos
        .for(WorkflowTask)
        .query('t', manager)
        .andWhere('t.id = :id', { id: candidate.taskId })
        .setLock('pessimistic_write')
        .getOne();
      if (!task) {
        await this.cancelOrphanTimer(timerId, claimToken, manager);
        return;
      }
      const instance = await this.instances.lockedIfPresent(
        task.instanceId,
        manager,
      );
      if (!instance) {
        await this.cancelOrphanTimer(timerId, claimToken, manager);
        return;
      }
      const timer = await this.repos
        .for(WorkflowTimer)
        .query('r', manager)
        .andWhere('r.id = :timerId', { timerId })
        .setLock('pessimistic_write')
        .getOne();
      if (
        !timer ||
        timer.status !== 'claimed' ||
        timer.claimToken !== claimToken ||
        !timer.claimedUntil ||
        timer.claimedUntil.getTime() <= Date.now()
      )
        return;
      let next: Date | null = null;
      if (
        task.status === 'pending' &&
        instance.status === 'running' &&
        task.round === instance.round
      ) {
        const now = Date.now();
        const deadline = task.deadline?.getTime() ?? timer.dueAt.getTime();
        const node = runtimeNodes(instance.designer).find(
          (n) => n.id === task.nodeId,
        );
        let outcome = '超时提醒';
        if (now < deadline) {
          outcome = '截止前提醒';
          next = new Date(deadline);
          await this.event(
            instance,
            'task.reminder',
            task.id,
            task.assigneeId,
            manager,
            'advance:' + timer.id,
          );
        } else if (timer.action === 'supervisor') {
          const supervisors = await this.directory.workflowActors(
            'supervisor',
            task.assigneeId,
            instance.applicantOrgId,
            [],
            1,
            manager,
          );
          // 先按当前候选范围筛选，避免把无法派单的上级当成临时故障无限重试。
          const candidates =
            node && supervisors.length
              ? await this.planner.candidates(
                  node,
                  instance.applicantId,
                  instance.applicantOrgId,
                  manager,
                )
              : undefined;
          const target =
            node &&
            supervisors.find(
              (id) =>
                id !== task.assigneeId &&
                !instance.actors[task.nodeId]?.includes(id) &&
                (!candidates || candidates.includes(id)),
            );
          outcome = target
            ? '超时转交上级'
            : '无符合条件的上级，已提醒原办理人';
          if (target)
            await this.reassign(
              instance,
              task,
              target,
              null,
              '超时自动转交上级',
              [],
              manager,
            );
          else
            await this.event(
              instance,
              'task.reminder',
              task.id,
              task.assigneeId,
              manager,
              `timer:${timer.id}`,
            );
        } else {
          if (node?.timeout) next = nextReminder(node.timeout, deadline, now);
          await this.event(
            instance,
            'task.reminder',
            task.id,
            task.assigneeId,
            manager,
            'timer:' + timer.id + ':' + timer.dueAt.getTime(),
          );
        }
        await this.record(
          instance,
          'timeout',
          null,
          task,
          outcome,
          [],
          manager,
        );
        await this.save(instance, manager);
      }
      await this.repos.for(WorkflowTimer).update(
        [timer.id],
        {
          status: next ? 'pending' : 'done',
          ...(next ? { dueAt: next, attempts: 0 } : {}),
          claimToken: null,
          claimedUntil: null,
          lastError: null,
        },
        manager,
      );
    });
  }

  private async advance(
    instance: WorkflowInstance,
    manager: EntityManager,
    signal?: WorkflowWait,
    approver?: string,
    fresh = false,
    replayPrefix?: readonly string[],
  ) {
    const snapshot: Record<string, string> = {};
    const values = instance.submissionId
      ? (
          await this.document(instance, () =>
            this.submissions.workflowSnapshot(
              this.formSubmission(instance),
              manager,
            ),
          )
        ).row.values
      : await this.definitions.sources.values(
          instance.businessType,
          instance.businessId,
          manager,
          snapshot,
        );
    // 总额相同也可能换过明细，不能让审批人签署与送审稿不一致的单据。
    if (
      instance.id &&
      snapshot._reviewLines &&
      snapshot._reviewLines !== instance.businessSnapshot?._reviewLines
    )
      throw crudErrors.versionConflict();
    const actors = await this.planner.plan(
      {
        designer: instance.designer,
        applicantId: instance.applicantId,
        applicantOrgId: instance.applicantOrgId,
        selections: instance.selections,
        actors: instance.actors,
        mainValues: values,
      },
      manager,
    );
    if (
      !instance.id &&
      !instance.submissionId &&
      this.definitions.sources.keepsSnapshot(instance.businessType)
    ) {
      instance.businessSnapshot = {
        ...snapshot,
        ...Object.fromEntries(
          Object.entries(values).map(([key, v]) => [
            key,
            typeof v === 'string' ||
            typeof v === 'number' ||
            typeof v === 'boolean'
              ? String(v)
              : '',
          ]),
        ),
      };
    }
    const completed = await this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere(
        't.instanceId = :id AND t.round = :round AND t.status = :status',
        { id: instance.id ?? '0', round: instance.round, status: 'approved' },
      )
      .setLock('pessimistic_read')
      .getMany();
    const approvedBy = Object.create(null) as Record<string, string[]>;
    for (const task of completed)
      (approvedBy[task.nodeId] ??= []).push(task.assigneeId);
    if (signal && approver) (approvedBy[signal.nodeId] ??= []).push(approver);
    const effectiveValues = { ...values, ...instance.formChanges };
    const attendance = this.attendancePeriod(instance, effectiveValues);
    const advanced = await advanceWorkflow({
      code: instance.code,
      revision: instance.revision,
      designer: instance.designer,
      bpmn: instance.bpmn,
      digest: instance.digest,
      compilerVersion: instance.compilerVersion,
      actors,
      values: effectiveValues,
      applicantOrgId: instance.applicantOrgId,
      applicantRoles: instance.applicantRoles,
      approvedBy,
      decisions: structuredClone(instance.decisions),
      state: fresh ? undefined : instance.engineState,
      replayPrefix,
      signal,
    });
    instance.decisions = advanced.decisions;
    for (const nodeId of advanced.entered)
      instance.actors[nodeId] = actors[nodeId]!;
    return { ...advanced, attendance };
  }

  // 发起、重提和节点补填均使用这次推进的主单快照，避免回写时再读一版。
  private attendancePeriod(
    instance: WorkflowInstance,
    values: Record<string, unknown>,
  ): WorkflowOutbox['attendance'] {
    const { attendanceDateField: start, attendanceEndDateField: end } =
      instance.designer;
    if (!start) return null;
    const readDate = (field: string) => {
      const date = values[field];
      if (
        typeof date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date ||
        date < '1000-01-01'
      )
        throw crudErrors.badRequest('请填写有效的考勤日期');
      return date;
    };
    const period = values[start];
    if (
      period &&
      typeof period === 'object' &&
      'automatic' in period &&
      'start' in period &&
      'end' in period &&
      typeof period.start === 'string' &&
      typeof period.end === 'string'
    ) {
      return {
        date: period.start.slice(0, 10),
        endDate: period.end.slice(0, 10),
        applicantId: instance.applicantId,
        submissionId: this.formSubmission(instance),
        orgId: instance.applicantOrgId,
      };
    }
    const date = readDate(start);
    const endDate = end ? readDate(end) : undefined;
    if (endDate && endDate < date)
      throw crudErrors.badRequest('请假结束日期不能早于开始日期');
    return {
      date,
      ...(endDate ? { endDate } : {}),
      applicantId: instance.applicantId,
      submissionId: this.formSubmission(instance),
      orgId: instance.applicantOrgId,
    };
  }

  private async sync(
    instance: WorkflowInstance,
    advanced: WorkflowAdvance & { attendance: WorkflowOutbox['attendance'] },
    manager: EntityManager,
  ) {
    const tasks = await this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.instanceId = :id AND t.round = :round', {
        id: instance.id,
        round: instance.round,
      })
      .orderBy('t.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
    const waitKeys = new Set(
      advanced.waits.map((w) => this.taskKey(instance, w.executionId)),
    );
    for (const task of tasks)
      if (task.status === 'pending' && !waitKeys.has(task.executionId)) {
        await this.finishTask(task, 'cancelled', manager);
        await this.event(
          instance,
          'task.cancelled',
          task.id,
          task.assigneeId,
          manager,
        );
      }
    for (const wait of advanced.waits) {
      const key = this.taskKey(instance, wait.executionId);
      const previous = tasks.find((t) => t.executionId === key);
      if (previous) {
        if (previous.status !== 'pending')
          throw this.conflict('引擎出现已处理待办');
        continue;
      }
      const owner = instance.actors[wait.nodeId]![wait.index]!;
      const delegate = instance.designer.nodes.find((n) => n.id === wait.nodeId)
        ?.allowDelegation
        ? await this.delegations.resolve(
            owner,
            instance.applicantOrgId,
            instance.applicantId,
            manager,
          )
        : undefined;
      if (delegate) instance.actors[wait.nodeId]![wait.index] = delegate;
      const assigned = await this.createTask(
        instance,
        wait.nodeId,
        delegate ?? owner,
        wait.index,
        key,
        'pending',
        manager,
      );
      if (delegate)
        await this.record(
          instance,
          'delegate',
          owner,
          assigned,
          '',
          [],
          manager,
          undefined,
          delegate,
        );
    }
    for (const automatic of advanced.automatic) {
      let task: WorkflowTask | null = null;
      if (automatic.actorId)
        task = await this.createTask(
          instance,
          automatic.nodeId,
          automatic.actorId,
          automatic.index,
          this.taskKey(instance, automatic.executionId),
          'approved',
          manager,
        );
      await this.record(
        instance,
        automatic.reason,
        automatic.actorId,
        task,
        '',
        [],
        manager,
        automatic.nodeId,
      );
    }
    for (const copy of advanced.copies) {
      const ids = instance.actors[copy.nodeId] ?? [];
      for (const [index, userId] of ids.entries()) {
        const key = this.taskKey(instance, `${copy.executionId}:copy:${index}`);
        if (tasks.some((t) => t.executionId === key)) continue;
        await this.createTask(
          instance,
          copy.nodeId,
          userId,
          index,
          key,
          'copied',
          manager,
        );
      }
    }
    if (advanced.ended) {
      await this.event(
        instance,
        'instance.approved',
        null,
        null,
        manager,
        '',
        advanced.attendance,
      );
      await this.event(
        instance,
        'instance.approved',
        null,
        instance.applicantId,
        manager,
        'applicant',
      );
    }
  }

  private async createTask(
    instance: WorkflowInstance,
    nodeId: string,
    userId: string,
    actorIndex: number,
    executionId: string,
    status: 'pending' | 'approved' | 'copied',
    manager: EntityManager,
  ) {
    const node = runtimeNodes(instance.designer).find((n) => n.id === nodeId);
    if (
      !node ||
      !userId ||
      (!(node.claimPool && userId === '0') &&
        !(await this.directory.workflowEnabledUsers([userId], manager)).length)
    )
      throw crudErrors.badRequest('办理人已停用或删除，请联系管理员调整流程');
    if (
      status !== 'copied' &&
      (this.definitions.sources.preventsSelfReview(instance.businessType) ||
        node.hooks?.includes(NO_SELF_REVIEW))
    )
      checkReviewer(instance.applicantId, userId);
    const candidates = await this.planner.candidates(
      node,
      instance.applicantId,
      instance.applicantOrgId,
      manager,
    );
    if (candidates && !candidates.includes(userId))
      throw crudErrors.badRequest('办理人不在当前节点候选范围内');
    const deadline =
      status === 'pending' && node.timeout
        ? new Date(Date.now() + node.timeout.minutes * 60000)
        : null;
    const values: Partial<WorkflowTask> = {
      deadline,
      instanceId: instance.id,
      round: instance.round,
      nodeId,
      name: node.name,
      assigneeId: userId,
      actorIndex,
      executionId,
      status,
      kind: status === 'copied' ? 'copy' : 'approve',
      fieldPermissions: node.fieldPermissions ?? {},
      viewerIds: userId === '0' ? [] : [userId],
      completedAt: status === 'pending' ? null : new Date(),
      lastUrgedAt: null,
    };
    const id = await this.repos.for(WorkflowTask).insert(values, manager);
    const task = Object.assign(new WorkflowTask(), values, { id });
    if (userId === '0') return task;
    if (!instance.viewerIds.includes(userId)) instance.viewerIds.push(userId);
    if (status === 'pending') {
      await this.event(instance, 'task.created', id, userId, manager);
      if (node.timeout && deadline)
        await this.repos.for(WorkflowTimer).insert(
          {
            instanceId: instance.id,
            taskId: id,
            dueAt: new Date(
              deadline.getTime() - (node.timeout.advanceMinutes ?? 0) * 60000,
            ),
            action: node.timeout.action,
            status: 'pending',
            claimToken: null,
            claimedUntil: null,
            attempts: 0,
            lastError: null,
          },
          manager,
        );
    } else if (status === 'copied')
      await this.event(instance, 'task.copied', id, userId, manager);
    return task;
  }

  private async reassign(
    instance: WorkflowInstance,
    task: WorkflowTask,
    target: string,
    actor: string | null,
    comment: string,
    ids: string[],
    manager: EntityManager,
    kind:
      'transfer' | 'pre_sign' | 'consult' | 'sign_ok' | 'reply' = 'transfer',
  ) {
    if (
      target === task.assigneeId ||
      instance.actors[task.nodeId]?.includes(target)
    )
      throw crudErrors.badRequest('不能转交给本人或当前节点已有的办理人');
    if (!(await this.directory.workflowEnabledUsers([target], manager)).length)
      throw crudErrors.badRequest('接收人不存在、已停用或不在当前租户');
    await this.finishTask(task, 'transferred', manager);
    // 旧任务保留历史，释放同一引擎执行编号给新待办；节点参与人顺序只替换这一项。
    await this.repos
      .for(WorkflowTask)
      .update(
        [task.id],
        { executionId: `${task.executionId}:old:${task.id}` },
        manager,
      );
    instance.actors[task.nodeId]![task.actorIndex] = target;
    await this.createTask(
      instance,
      task.nodeId,
      target,
      task.actorIndex,
      task.executionId,
      'pending',
      manager,
    );
    await this.record(
      instance,
      kind,
      actor,
      task,
      comment,
      ids,
      manager,
      undefined,
      target,
    );
    await this.event(
      instance,
      'task.cancelled',
      task.id,
      task.assigneeId,
      manager,
    );
  }

  private async access(
    instance: WorkflowInstance,
    task: WorkflowTask | null,
    editable: boolean,
    manager: EntityManager,
  ) {
    return {
      fields: task?.fieldPermissions ?? {},
      cap: await this.fields.delegationLimit(
        'form:submission',
        'values',
        manager,
      ),
      changes: instance.formChanges,
      applicant:
        task === null && this.context.current().userId === instance.applicantId,
      editable,
    };
  }
  private formSubmission(instance: WorkflowInstance) {
    if (!instance.submissionId)
      throw crudErrors.badRequest('业务单据不支持表单操作');
    return instance.submissionId;
  }
  private document<T>(instance: WorkflowInstance, fn: () => Promise<T>) {
    return withDocumentAccess(
      this.context.current(),
      'form:submission',
      this.formSubmission(instance),
      fn,
    );
  }
  private async lockApplicant(
    body: WorkflowInstanceActionBody,
    manager: EntityManager,
  ) {
    await this.instances.available(body.id, manager);
    await this.pending(body.id, manager);
    const instance = await this.instances.locked(body.id, manager);
    if (instance.applicantId !== this.currentUser())
      throw crudErrors.notFound();
    if (instance.version !== body.version) throw crudErrors.versionConflict();
    return instance;
  }
  private pending(instanceId: string, manager: EntityManager) {
    return this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.instanceId = :instanceId AND t.status = :status', {
        instanceId,
        status: 'pending',
      })
      .orderBy('t.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
  }
  private async cancelPending(
    instance: WorkflowInstance,
    manager: EntityManager,
  ) {
    for (const task of await this.pending(instance.id, manager)) {
      await this.finishTask(task, 'cancelled', manager);
      await this.event(
        instance,
        'task.cancelled',
        task.id,
        task.assigneeId,
        manager,
      );
    }
  }
  private async finishTask(
    task: WorkflowTask,
    status: WorkflowTask['status'],
    manager: EntityManager,
  ) {
    await this.repos
      .for(WorkflowTask)
      .update([task.id], { status, completedAt: new Date() }, manager);
    const timers = await this.repos
      .for(WorkflowTimer)
      .query('r', manager)
      .andWhere('r.taskId = :id AND r.status IN (:...states)', {
        id: task.id,
        states: ['pending', 'claimed'],
      })
      .setLock('pessimistic_write')
      .getMany();
    for (const timer of timers)
      await this.repos
        .for(WorkflowTimer)
        .update(
          [timer.id],
          { status: 'cancelled', claimToken: null, claimedUntil: null },
          manager,
        );
  }
  private async record(
    instance: WorkflowInstance,
    action: WorkflowRecord['action'],
    actorId: string | null,
    task: WorkflowTask | null,
    comment: string,
    attachmentIds: string[],
    manager: EntityManager,
    nodeId?: string,
    targetUserId: string | null = null,
    formPatch: Record<string, unknown> = {},
  ) {
    return this.repos.for(WorkflowRecord).insert(
      {
        instanceId: instance.id,
        round: instance.round,
        taskId: task?.id ?? null,
        nodeId: nodeId ?? task?.nodeId ?? null,
        action,
        targetUserId,
        formPatch,
        actorId,
        comment,
        attachmentIds,
        submissionId: instance.submissionId,
        viewerIds: [...instance.viewerIds],
      },
      manager,
    );
  }
  private event(
    instance: WorkflowInstance,
    event: WorkflowOutbox['event'],
    taskId: string | null,
    recipientId: string | null,
    manager: EntityManager,
    suffix = '',
    attendance: WorkflowOutbox['attendance'] = null,
  ) {
    if (recipientId === '0') return;
    return this.repos.for(WorkflowOutbox).insert(
      {
        attendance,
        eventKey: `${event}:${taskId ?? instance.id}:r${instance.round}:${suffix}`,
        event,
        instanceId: instance.id,
        taskId,
        recipientId,
        status: 'pending',
      },
      manager,
    );
  }
  private async updateViewers(
    instance: WorkflowInstance,
    manager: EntityManager,
  ) {
    const tasks = await this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.instanceId = :id AND t.status IN (:...states)', {
        id: instance.id,
        states: ['pending', 'approved', 'rejected', 'transferred', 'copied'],
      })
      .getMany();
    instance.viewerIds = [
      ...new Set([
        instance.applicantId,
        ...tasks.map((t) => t.assigneeId).filter((id) => id !== '0'),
      ]),
    ];
    const records = await this.repos
      .for(WorkflowRecord)
      .query('r', manager)
      .andWhere('r.instanceId = :id', { id: instance.id })
      .getMany();
    if (records.length)
      await this.repos.for(WorkflowRecord).update(
        records.map((r) => r.id),
        { viewerIds: [...instance.viewerIds] },
        manager,
      );
  }
  private async save(instance: WorkflowInstance, manager: EntityManager) {
    if (
      instance.version !== undefined &&
      (await this.instances.locked(instance.id, manager)).version !==
        instance.version
    )
      throw crudErrors.versionConflict();
    await this.definitions.sources.writeBack(instance, manager);
    await this.updateViewers(instance, manager);
    return this.repos.for(WorkflowInstance).update(
      [instance.id],
      {
        status: instance.status,
        endedAt: instance.endedAt,
        engineState: instance.engineState,
        actors: instance.actors,
        decisions: instance.decisions,
        formChanges: instance.formChanges,
        viewerIds: instance.viewerIds,
        submissionId: instance.submissionId,
        round: instance.round,
        applicantRoles: instance.applicantRoles,
        selections: instance.selections,
      },
      manager,
    );
  }
  private taskKey(instance: WorkflowInstance, executionId: string) {
    return `r${instance.round}:${executionId}`;
  }
  private engineId(executionId: string) {
    return executionId.slice(executionId.indexOf(':') + 1);
  }
  private transaction<R>(
    fn: (manager: EntityManager) => Promise<R>,
  ): Promise<R> {
    return this.ledger.transaction(fn).catch(workflowFailure);
  }
  private async cancelOrphanTimer(
    id: string,
    claimToken: string,
    manager: EntityManager,
  ) {
    const row = await this.repos
      .for(WorkflowTimer)
      .query('r', manager)
      .andWhere('r.id = :id', { id })
      .setLock('pessimistic_write')
      .getOne();
    if (row?.status === 'claimed' && row.claimToken === claimToken)
      await this.repos.for(WorkflowTimer).update(
        [id],
        {
          status: 'cancelled',
          claimToken: null,
          claimedUntil: null,
          lastError: '关联实例或待办已不存在，计时器已取消',
        },
        manager,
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
