import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { crudErrors } from '../../../core/crud/index.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { TenantQuotaService } from '../../tenant/service/tenant-quota.service.js';
import { FormDefinitionService } from '../../form/service/form-definition.service.js';
import { validateFormValues } from '../../form/service/form-rules.js';
import { AuthzContext } from '../../../core/permission/authz-context.js';
import { fieldVerdict } from '../../../core/field-perm/field-policy.js';
import { dynamicFieldResource } from '../../../core/field-perm/dynamic-fields.js';
import { WorkflowDefinitionService } from '../../workflow/service/workflow-definition.service.js';
import { FileAssetEntity } from '../../file/entity/file-asset.entity.js';
import { assertPublicUrl } from '../../../core/security/ssrf.js';
import { CmsSite } from '../entity/cms.entity.js';
import {
  CmsContentType,
  CmsMedia,
  CmsDelivery,
  CmsContentI18n,
} from '../entity/content.entity.js';
import type {
  CmsMediaSave,
  CmsDeliverySave,
  CmsTypeSave,
  CmsContentQuery,
} from '../content.dto.js';

export const bad = (message: string) => crudErrors.badRequest(message);
export function checkVersion(
  existing: { version: number } | null,
  version?: number,
) {
  if ((existing?.version ?? 0) !== (version ?? 0))
    throw bad('数据已经变更，请刷新后重试');
}
export function dictionary(value: Record<string, string>, allowed: string[]) {
  for (const [key, v] of Object.entries(value))
    if (!allowed.includes(key) || typeof v !== 'string' || v.length > 500)
      throw bad('多语言或搜索摘要字段无效');
  return value;
}
export function mediaItem(m: CmsMedia) {
  const { id, version, fileId, name, mime, bytes, folder, alt } = m;
  return { id, version, fileId, name, mime, bytes, folder, alt };
}
@Injectable()
export class CmsEditor {
  constructor(
    readonly repos: TenantRepositoryFactory,
    readonly db: DataSource,
    private readonly quota: TenantQuotaService,
    readonly context: RequestContext,
    private readonly ledger: IdempotencyLedger,
    private readonly forms: FormDefinitionService,
    private readonly auth: AuthzContext,
    private readonly workflows: WorkflowDefinitionService,
  ) {}
  onModuleInit() {
    this.forms.registerCmsReferences(
      async (formId, manager) =>
        !!(await this.repos
          .for(CmsContentType)
          .query('t', manager)
          .select('t.id')
          .andWhere('t.formId = :formId', { formId })
          .setLock('pessimistic_read')
          .getOne()),
    );
  }
  write<T>(fn: (m: EntityManager) => Promise<T>) {
    return this.ledger.transaction(async (m) => {
      await this.quota.siteLimit(this.context.current().tenantId, m);
      return fn(m);
    });
  }
  async site(id: string, m = this.db.manager) {
    const row = await this.repos
      .for(CmsSite)
      .query('s', m)
      .andWhere('s.id=:id', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async type(id: string, m = this.db.manager) {
    const row = await this.repos
      .for(CmsContentType)
      .query('t', m)
      .andWhere('t.id=:id', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async form(formId: string, m: EntityManager, write: boolean) {
    const row = await this.forms.forSubmission(formId, m);
    const auth = this.auth.get();
    if (
      !auth ||
      row.fields.some((f) => {
        const state = fieldVerdict(
          auth,
          this.context.current().userId,
          dynamicFieldResource('form', row.code),
          CmsContentI18n,
          f.field,
          false,
          null,
        ).state;
        return state !== 'editable' && (write || state !== 'readonly');
      })
    )
      throw bad('当前操作需要完整的自定义字段权限');
    if (row.fields.some((f) => f.reference || f.business))
      throw bad('公开内容模型不允许嵌入后台审批引用');
    if (
      row.fields.some(
        (f) => f.component === 'attachments' || f.component === 'detailTable',
      )
    )
      throw bad('审批附件和明细表格不能用于 CMS 内容模型');
    if (row.fields.some((f) => f.generated))
      throw bad('内容类型暂不支持自动编号字段');
    return row;
  }
  schema(id: string) {
    return this.db.transaction(async (m) => {
      const type = await this.type(id, m);
      if (!type.formId) return { fields: [] };
      const { fields, designer } = await this.form(type.formId, m, false);
      return { fields, designer };
    });
  }
  async validateExtra(
    type: CmsContentType,
    extra: Record<string, unknown>,
    m: EntityManager,
  ) {
    if (Buffer.byteLength(JSON.stringify(extra)) > 65536)
      throw bad('自定义字段内容过大');
    if (type.mode === 'menu') return;
    if (type.formId)
      validateFormValues(await this.form(type.formId, m, true), extra);
    else if (Object.keys(extra).length) throw bad('内容类型没有自定义字段');
  }
  saveType(b: CmsTypeSave) {
    return this.write(async (m) => {
      const repo = this.repos.for(CmsContentType);
      const row = b.id ? await this.type(b.id, m) : null;
      checkVersion(row, b.version);
      if (!b.name.trim()) throw bad('请输入类型名称');
      const data = {
        code: b.code.toLowerCase(),
        name: b.name.trim(),
        mode: b.mode ?? row?.mode ?? 'collection',
        formId: b.formId ?? null,
        enabled: b.enabled,
      };
      if (row) {
        if (
          row.mode === 'menu' ||
          row.mode !== data.mode ||
          row.code !== data.code ||
          row.formId !== data.formId
        )
          throw bad('编码和表单版本已固定，请新建内容类型');
        await repo.update(
          [row.id],
          { name: data.name, enabled: data.enabled },
          m,
        );
        return { id: row.id };
      }
      if (data.formId) await this.form(data.formId, m, true);
      if (
        await repo
          .query('t', m)
          .andWhere('t.code=:code', { code: data.code })
          .getOne()
      )
        throw bad('类型编码已存在');
      return { id: await repo.insert(data, m) };
    });
  }
  async library(b: CmsContentQuery) {
    await this.site(b.siteId);
    const types = await this.repos
      .for(CmsContentType)
      .query('t')
      .andWhere("t.mode <> 'menu'")
      .orderBy('t.id', 'DESC')
      .getMany();
    const q = this.repos
      .for(CmsMedia)
      .query('m')
      .andWhere('m.siteId=:id', { id: b.siteId });
    if (b.keyword)
      q.andWhere('(m.folder LIKE :kw OR m.name LIKE :kw)', {
        kw: '%' + b.keyword + '%',
      });
    const [media, mediaTotal] = await q
      .orderBy('m.id', 'DESC')
      .skip(Math.max(0, (b.page ?? 1) - 1) * 24)
      .take(24)
      .getManyAndCount();
    return {
      types: types.map(
        ({ id, version, code, name, formId, enabled, mode }) => ({
          mode,
          id,
          version,
          code,
          name,
          formId: formId ?? undefined,
          enabled,
        }),
      ),
      media: media.map(mediaItem),
      mediaTotal,
    };
  }
  async media(siteId: string, ids: string[], m: EntityManager) {
    if (!ids.length) return [];
    const rows = await this.repos
      .for(CmsMedia)
      .query('a', m)
      .andWhere('a.siteId=:siteId AND a.id IN (:...ids)', { siteId, ids })
      .getMany();
    if (rows.length !== ids.length) throw bad('媒体不存在或不属于当前站点');
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => mediaItem(byId.get(id)!));
  }
  saveMedia(b: CmsMediaSave) {
    return this.write(async (m) => {
      const site = await this.site(b.siteId, m);
      if (!b.name.trim()) throw bad('请输入媒体名称');
      const repo = this.repos.for(CmsMedia);
      const row = await repo
        .query('e', m)
        .andWhere('e.siteId=:siteId AND e.fileId=:fileId', {
          siteId: site.id,
          fileId: b.fileId,
        })
        .getOne();
      if ((row?.id ?? undefined) !== b.id) throw bad('文件已入库或记录不存在');
      checkVersion(row, b.version);
      const data = {
        name: b.name.trim(),
        folder: b.folder.trim(),
        alt: dictionary(b.alt, site.locales),
      };
      if (row) {
        await repo.update([row.id], data, m);
        return { id: row.id };
      }
      const file = await this.repos
        .for(FileAssetEntity)
        .query('f', m)
        .andWhere('f.formAttachment = 0 AND f.id=:id AND f.createdBy=:uid', {
          id: b.fileId,
          uid: this.context.current().userId,
        })
        .setLock('pessimistic_read')
        .getOne();
      if (!file) throw bad('只能关联本人上传的文件');
      return {
        id: await repo.insert(
          {
            ...data,
            fileId: file.id,
            mime: file.mime,
            bytes: file.bytes,
            siteId: site.id,
          },
          m,
        ),
      };
    });
  }
  settings(siteId: string, m = this.db.manager) {
    return this.repos
      .for(CmsDelivery)
      .query('d', m)
      .andWhere('d.siteId=:siteId', { siteId })
      .getOne();
  }
  async config(siteId: string) {
    await this.site(siteId);
    const row = await this.settings(siteId);
    return {
      tenantId: this.context.current().tenantId,
      version: row?.version ?? 0,
      hasKey: !!row?.keyHash,
      workflowId: row?.workflowId ?? undefined,
      webhook: row?.webhook ?? '',
    };
  }
  async saveConfig(b: CmsDeliverySave) {
    if (b.webhook) {
      try {
        const { url } = await assertPublicUrl(b.webhook);
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.search ||
          url.hash
        )
          throw bad('地址无效');
      } catch {
        throw bad('请使用不含凭据和查询参数的公网 HTTPS 地址');
      }
    }
    return this.write(async (m) => {
      await this.site(b.siteId, m);
      const row = await this.settings(b.siteId, m);
      checkVersion(row, b.version);
      if (b.workflowId && b.workflowId !== row?.workflowId) {
        const flow = await this.workflows.publishedVersion(b.workflowId, m);
        if (!flow.formDefinitionId && flow.businessType !== 'cms/content')
          throw bad('流程审批对象与内容不匹配');
        const form = flow.formDefinitionId
          ? await this.forms.forSubmission(flow.formDefinitionId, m)
          : undefined;
        if (
          form &&
          !form.fields.some(
            (f) =>
              (f.field === 'title' || f.reference === 'cms/content') &&
              f.visible,
          )
        )
          throw bad('审核流程需要可见的标题或关联内容字段');
      }
      const values = {
        siteId: b.siteId,
        workflowId: b.workflowId ?? null,
        keyHash: b.keyHash ?? row?.keyHash ?? '',
        webhook: b.webhook,
      };
      const repo = this.repos.for(CmsDelivery);
      if (row) {
        await repo.update([row.id], values, m);
        return { id: row.id };
      }
      return { id: await repo.insert(values, m) };
    });
  }
}
