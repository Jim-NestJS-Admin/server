import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type { FormFieldDto } from '../dto/form.dto.js';

type Resolver = (ids: string[], manager: EntityManager) => Promise<void>;

/** 业务模块登记允许引用的资源。客户端只能提供版本编号，不能指定表名或查询语句。 */
@Injectable()
export class FormReferences {
  private readonly sources = new Map<string, Resolver>();

  register(source: NonNullable<FormFieldDto['reference']>, resolve: Resolver) {
    if (this.sources.has(source)) throw new Error('重复的表单引用资源');
    this.sources.set(source, resolve);
  }

  async validate(
    fields: FormFieldDto[],
    values: Record<string, unknown>,
    manager: EntityManager,
  ) {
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
