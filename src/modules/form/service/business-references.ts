import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import type { EntityManager } from 'typeorm';
import { CrudRuntime } from '../../../core/crud/crud.runtime.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import type { FormFieldDto } from '../dto/form.dto.js';
import type {
  ReferenceConfig,
  ReferenceRow,
  ReferenceSearch,
  ReferenceRead,
  ReferenceSources,
  ReferenceResult,
} from '../dto/business-reference.dto.js';
import { FormReference } from '../entity/form-reference.entity.js';
import {
  businessSources,
  validConfig,
  type BusinessSource,
} from './business-sources.js';

type Reader = NonNullable<ReturnType<CrudRuntime['reader']>>;
type Row = Awaited<ReturnType<Reader['referenceRows']>>[number];
const selection = /^([1-9]\d{0,19})@([1-9]\d{0,9})$/;
const receipt = /^ref:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/;
const invalid = () =>
  crudErrors.badRequest('引用的数据已变更、停用或无权访问，请重新选择');

function cell(row: Row, key: string) {
  const data = row as Record<string, unknown>;
  const state = (data._fieldState as Record<string, string> | undefined)?.[key];
  if (state === 'masked' || state === 'hidden' || !Object.hasOwn(data, key))
    return;
  const v = data[key];
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    return String(v);
}
function project(
  row: Row,
  rule: BusinessSource,
  fields: string[],
  saved?: FormReference,
) {
  if (rule.enabled && cell(row, rule.enabled.key) !== rule.enabled.value)
    return;
  const cells: Record<string, string> = {};
  for (const key of fields) {
    const now = cell(row, key);
    if (now === undefined) continue;
    const shown =
      saved && rule.snapshot.includes(key) ? saved.snapshot[key] : now;
    if (shown !== undefined) cells[key] = shown;
  }
  return cells[rule.snapshot[0]] ? cells : undefined;
}
@Injectable()
export class BusinessReferences {
  constructor(
    private readonly runtime: CrudRuntime,
    private readonly permissions: PermissionService,
    private readonly context: RequestContext,
    private readonly cls: ClsService,
    private readonly repos: TenantRepositoryFactory,
  ) {}
  async sources(): Promise<ReferenceSources> {
    const { codes } = await this.permissions.permissions();
    const list = [];
    for (const [source, rule] of businessSources) {
      const meta = this.runtime.get(source);
      if (
        !meta ||
        !this.runtime.reader(source) ||
        !codes.includes(meta.permPrefix + ':page')
      )
        continue;
      const columns = [...rule.snapshot, ...rule.live].map((key) => ({
        key,
        label: meta.fields.find((f) => f.property === key)?.label ?? key,
        live: rule.live.includes(key),
      }));
      list.push({ source, label: meta.label, columns });
    }
    return { list };
  }
  // 重新建立后台请求身份，不能带入审批单临时授权，也不能使用跳过字段裁剪的 system 上下文。
  private async authorized<T>(
    config: ReferenceConfig,
    fn: (reader: Reader, rule: BusinessSource) => Promise<T>,
  ) {
    const actor = this.context.current();
    const rule = businessSources.get(config.source);
    const meta = this.runtime.get(config.source);
    const reader = this.runtime.reader(config.source);
    if (!actor.userId || !rule || !meta || !reader || !validConfig(config))
      throw invalid();
    return this.cls.runWith({}, async () => {
      this.context.establish('admin', actor);
      await this.permissions.authorize(meta.permPrefix + ':page');
      return fn(reader, rule);
    });
  }
  search(body: ReferenceSearch): Promise<ReferenceResult> {
    return this.authorized(body, async (reader, rule) => {
      const { list, total, size } = await reader.page({
        keyword: body.keyword,
        page: body.page ?? 1,
        size: 10,
        eq: rule.enabled
          ? { [rule.enabled.key]: rule.enabled.value }
          : undefined,
      });
      return {
        total,
        size,
        list: list.flatMap((row) => {
          const cells = project(row, rule, body.fields);
          return cells
            ? [{ value: row.id + '@' + row.version, changed: false, cells }]
            : [];
        }),
      };
    });
  }
  private async load(values: string[], source: string, m: EntityManager) {
    const handles = values.flatMap((v) => receipt.exec(v)?.[1] ?? []);
    const snapshots = handles.length
      ? await this.repos
          .for(FormReference)
          .query('r', m)
          .andWhere('r.source=:source AND r.handle IN (:...handles)', {
            source,
            handles,
          })
          .getMany()
      : [];
    const byHandle = new Map(
      snapshots.map((row) => ['ref:' + row.handle, row]),
    );
    return values.map((v) => {
      const saved = byHandle.get(v);
      if (saved) return { id: saved.recordId, version: saved.revision, saved };
      const parts = selection.exec(v);
      if (!parts) throw invalid();
      return { id: parts[1], version: Number(parts[2]), saved: undefined };
    });
  }
  read(body: ReferenceRead): Promise<ReferenceRow> {
    return this.authorized(body, async (reader, rule) => {
      const m = this.runtime.dataSource.manager;
      const [ref] = await this.load([body.value], body.source, m);
      const [row] = await reader.referenceRows(m, [ref.id], false);
      const cells = row && project(row, rule, body.fields, ref.saved);
      if (!cells) throw crudErrors.notFound();
      return { value: body.value, changed: ref.version !== row.version, cells };
    });
  }
  async bind(
    fields: FormFieldDto[],
    values: Record<string, unknown>,
    manager: EntityManager,
  ) {
    const groups = new Map<
      string,
      { field: string; config: ReferenceConfig; value: string }[]
    >();
    for (const { field, business } of fields) {
      const value = values[field];
      if (!business || value == null || value === '') continue;
      if (
        typeof value !== 'string' ||
        value.length > 64 ||
        !validConfig(business)
      )
        throw invalid();
      const items = groups.get(business.source) ?? [];
      items.push({ field, config: business, value });
      groups.set(business.source, items);
    }
    for (const [source, items] of groups) {
      await this.authorized(items[0].config, async (reader, rule) => {
        const refs = await this.load(
          items.map((i) => i.value),
          source,
          manager,
        );
        const rows = await reader.referenceRows(
          manager,
          [...new Set(refs.map((r) => r.id))],
          true,
        );
        const byId = new Map(rows.map((row) => [row.id, row]));
        for (const [i, { field, config }] of items.entries()) {
          const ref = refs[i],
            row = byId.get(ref.id);
          const cells = row && project(row, rule, config.fields);
          if (
            !row ||
            !cells ||
            ref.version !== row.version ||
            config.fields.some((k) => cells[k] === undefined)
          )
            throw invalid();
          if (ref.saved) continue;
          const handle = randomUUID();
          const snapshot = Object.fromEntries(
            Object.entries(cells).filter(([key]) =>
              rule.snapshot.includes(key),
            ),
          );
          await this.repos.for(FormReference).insert(
            {
              source,
              recordId: row.id,
              revision: row.version,
              handle,
              snapshot,
            },
            manager,
          );
          values[field] = 'ref:' + handle;
        }
      });
    }
  }
}
