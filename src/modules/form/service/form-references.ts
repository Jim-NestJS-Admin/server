import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { BusinessReferences } from './business-references.js';
import { FileUsageService } from '../../file/service/file-usage.service.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type { FormFieldDto } from '../dto/form.dto.js';

type Resolver = (ids: string[], manager: EntityManager) => Promise<void>;

/** 业务模块登记允许引用的资源。客户端只能提供版本编号，不能指定表名或查询语句。 */
@Injectable()
export class FormReferences {
  constructor(
    private readonly business: BusinessReferences,
    private readonly files: FileUsageService,
    private readonly context: RequestContext,
  ) {}
  private readonly sources = new Map<string, Resolver>();

  register(source: NonNullable<FormFieldDto['reference']>, resolve: Resolver) {
    if (this.sources.has(source)) throw new Error('重复的表单引用资源');
    this.sources.set(source, resolve);
  }

  async display(config: NonNullable<FormFieldDto['business']>, value: string) {
    try {
      const { cells } = await this.business.read({
        source: config.source,
        fields: config.fields,
        value,
      });
      return config.fields
        .map((key) => cells[key])
        .filter(Boolean)
        .join(' · ');
    } catch (error) {
      if (
        error instanceof BusinessException &&
        [400, 403, 404].includes(error.getStatus())
      )
        return '—';
      throw error;
    }
  }

  async validate(
    fields: FormFieldDto[],
    values: Record<string, unknown>,
    manager: EntityManager,
    previous: Record<string, unknown> = {},
  ) {
    await this.business.bind(fields, values, manager);
    const ids = new Set<string>();
    for (const f of fields) {
      if (f.component !== 'attachments' || !Array.isArray(values[f.field]))
        continue;
      const existing = previous[f.field];
      for (const id of values[f.field] as string[]) {
        if (!Array.isArray(existing) || !existing.includes(id)) ids.add(id);
      }
    }
    if (ids.size) {
      const { userId, orgId } = this.context.current();
      if (
        !userId ||
        !(await this.files.formFiles([...ids], userId, orgId, manager))
      )
        throw crudErrors.badRequest(
          '附件不可用，请重新上传本人在当前组织的文件',
        );
    }
    const groups = new Map<string, Set<string>>();
    for (const { field, reference } of fields) {
      if (!reference || !Object.hasOwn(values, field)) continue;
      const id = values[field];
      if (id === null || id === '') continue;
      if (typeof id !== 'string' || !ID_PATTERN.test(id))
        throw crudErrors.badRequest('请选择有效的关联数据');
      const group = groups.get(reference) ?? new Set<string>();
      group.add(id);
      groups.set(reference, group);
    }
    for (const [source, group] of groups) {
      const resolve = this.sources.get(source);
      if (!resolve) throw crudErrors.badRequest('关联资源不可用');
      await resolve([...group], manager);
    }
  }
}
