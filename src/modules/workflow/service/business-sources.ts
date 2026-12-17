import type { WorkflowInstance } from '../entity/workflow-runtime.entity.js';
import { ForbiddenException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type { WorkflowSource } from '../dto/workflow.dto.js';

export type DocumentResult = Pick<WorkflowInstance, 'id' | 'businessId'> & {
  reviewedTotal?: string;
  status: Exclude<WorkflowInstance['status'], 'running'>;
};
interface Source extends WorkflowSource {
  permission: string;
  previewSubmission?: (
    id: string,
    manager: EntityManager,
  ) => Promise<{
    id: string;
    version: number;
    definitionId: string;
    revision: number;
    name: string | null;
    fields: Record<string, unknown>;
    total?: string;
  }>;
  preventSelfReview?: boolean;
  read: (
    versionId: string,
    manager: EntityManager,
    reference: string,
  ) => Promise<Record<string, unknown>>;
  /** 由来源模块按当前详情权限裁剪历史值。 */
  history?: (
    recordId: string,
    values: Record<string, string>,
    manager: EntityManager,
  ) => Promise<Record<string, string> | undefined>;
  writeBack?: (result: DocumentResult, manager: EntityManager) => Promise<void>;
}

/** 业务模块注册固定的条件字段和读权限。流程不接受客户端给出的表名、查询或单据值。 */
@Injectable()
export class BusinessSources {
  private readonly sources = new Map<string, Source>();
  constructor(private readonly permissions: PermissionService) {}
  register(source: Source) {
    if (this.sources.has(source.businessType))
      throw new Error('单据类型重复注册');
    this.sources.set(source.businessType, source);
  }
  supportsSubmission(type: string) {
    return !!this.sources.get(type)?.previewSubmission;
  }
  async catalog() {
    const { codes } = await this.permissions.permissions();
    return {
      list: [...this.sources.values()]
        .filter((s) => codes.includes(s.permission))
        .map(({ businessType, fields }) => ({ businessType, fields })),
    };
  }
  async require(type: string) {
    const source = this.sources.get(type);
    if (!source) throw crudErrors.badRequest('未注册的业务单据');
    if (
      !(await this.permissions.permissions()).codes.includes(source.permission)
    )
      throw new ForbiddenException();
    return source;
  }
  version(id: string) {
    const version = /^([1-9]\d{0,19}):\d+$/.exec(id)?.[1];
    if (!version) throw crudErrors.badRequest('业务单据版本无效');
    return version;
  }
  preventsSelfReview(type: string) {
    return this.sources.get(type)?.preventSelfReview === true;
  }
  keepsSnapshot(type: string) {
    return !!this.sources.get(type)?.history;
  }
  async history(instance: WorkflowInstance, manager: EntityManager) {
    if (!instance.businessSnapshot) return;
    const source = this.sources.get(instance.businessType);
    if (
      !source?.history ||
      !(await this.permissions.permissions()).codes.includes(source.permission)
    )
      return;
    return source.history(
      this.version(instance.businessId),
      instance.businessSnapshot,
      manager,
    );
  }
  async writeBack(
    instance: Pick<
      WorkflowInstance,
      'businessId' | 'businessType' | 'id' | 'status'
    > &
      Partial<Pick<WorkflowInstance, 'businessSnapshot'>>,
    manager: EntityManager,
  ) {
    const { id, businessId, status, businessType } = instance;
    if (status === 'running' || businessType === 'form/submission') return;
    const source = this.sources.get(businessType);
    if (!source) throw crudErrors.badRequest('审批单据来源未注册');
    // CMS 仍沿用既有的定时发布机制，不在审批事务内发布。
    if (!source.writeBack && businessType !== 'cms/content')
      throw crudErrors.badRequest('单据未注册审批回写');
    await source.writeBack?.(
      {
        id,
        businessId,
        status,
        reviewedTotal: instance.businessSnapshot?.reviewTotal,
      },
      manager,
    );
  }
  async values(
    type: string,
    id: string,
    manager: EntityManager,
    snapshot?: Record<string, string>,
  ) {
    const source = await this.require(type);
    const row = await source.read(this.version(id), manager, id);
    if (snapshot && source.history && typeof row._reviewLines === 'string')
      snapshot._reviewLines = row._reviewLines;
    return Object.fromEntries(
      source.fields.map(({ field }) => [field, row[field]]),
    );
  }
}
