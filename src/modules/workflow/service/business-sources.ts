import { ForbiddenException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type { WorkflowSource } from '../dto/workflow.dto.js';

interface Source extends WorkflowSource {
  permission: string;
  read: (
    versionId: string,
    manager: EntityManager,
  ) => Promise<Record<string, unknown>>;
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
  async values(type: string, id: string, manager: EntityManager) {
    const source = await this.require(type);
    const row = await source.read(this.version(id), manager);
    return Object.fromEntries(
      source.fields.map(({ field }) => [field, row[field]]),
    );
  }
}
