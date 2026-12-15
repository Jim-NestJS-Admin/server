import { PermissionService } from '../../../core/permission/permission.service.js';
import { Injectable } from '@nestjs/common';
import {
  BaseService,
  crudErrors,
  type CrudTx,
} from '../../../core/crud/index.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { canonicalTimeZone } from '../../../core/time/time-zones.js';
import { normalizeTenantDomain } from '../../tenant/entity/tenant.entity.js';
import { TenantQuotaService } from '../../tenant/service/tenant-quota.service.js';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
import { CmsChannel, CmsLocale, CmsSite } from '../entity/cms.entity.js';
import {
  CmsContent,
  CmsContentI18n,
  CmsMedia,
  CmsDelivery,
} from '../entity/content.entity.js';

function language(value: string) {
  try {
    const [tag] = Intl.getCanonicalLocales(value.trim());
    if (tag && tag.length <= 64) return tag;
  } catch {
    /* 统一返回字段提示 */
  }
  throw crudErrors.badRequest('请输入有效的语言代码，例如 en-AU 或 zh-CN');
}

@Injectable()
export class CmsCatalog {
  async memberSite(id: string) {
    const site = await this.repos
      .for(CmsSite)
      .query()
      .select(['e.domains', 'e.locales'])
      .andWhere('e.id=:id', { id })
      .getOne();
    return site && { domains: site.domains, locales: site.locales };
  }
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly quotas: TenantQuotaService,
    private readonly permissions: PermissionService,
  ) {}
  lock(tx: CrudTx) {
    return this.quotas.siteLimit(tx.ctx.tenantId, tx.manager);
  }
  // 完整性约束覆盖当前租户的整个站点，包括被数据范围隐藏的节点。仅供写入校验。
  channels(siteId: string, tx: CrudTx) {
    return this.repos
      .for(CmsChannel)
      .query('c', tx.manager)
      .andWhere('c.siteId = :siteId', { siteId });
  }
  async assertNoContent(rows: CmsChannel[], tx: CrudTx) {
    if (
      await this.repos
        .for(CmsContent)
        .query('e', tx.manager)
        .andWhere('e.channelId IN (:...ids)', { ids: rows.map((r) => r.id) })
        .setLock('pessimistic_read')
        .getOne()
    )
      throw crudErrors.badRequest('栏目已有内容，不能删除或更换类型');
  }
  async checkLanguages(id: string, locales: string[], tx: CrudTx) {
    if (
      await this.repos
        .for(CmsContentI18n)
        .query('e', tx.manager)
        .andWhere('e.siteId=:id AND e.locale NOT IN (:...locales)', {
          id,
          locales,
        })
        .setLock('pessimistic_read')
        .getOne()
    )
      throw crudErrors.badRequest('该语言已有内容，不能从站点移除');
  }
  async ensureLanguages(locales: string[], tx: CrudTx) {
    const existing = new Set((await this.locales(tx)).map((l) => l.code));
    const missing = locales.filter((l) => !existing.has(l));
    if (!missing.length) return;
    if (
      !(await this.permissions.permissions()).codes.includes('cms:locale:add')
    )
      throw crudErrors.badRequest('请联系管理员添加所选语言');
    const names = new Intl.DisplayNames(['zh-CN'], {
      type: 'language',
      fallback: 'none',
    });
    for (const code of missing) {
      const name = names.of(code);
      if (!name || name.length > 100)
        throw crudErrors.badRequest('请先在语言管理中添加所选语言');
      await this.repos
        .for(CmsLocale)
        .insert({ code, name, fallback: null }, tx.manager);
    }
  }
  async assertSitesEmpty(rows: CmsSite[], tx: CrudTx) {
    if (
      await this.repos
        .for(CmsContent)
        .query('c', tx.manager)
        .select('c.id')
        .andWhere('c.siteId IN (:...ids)', { ids: rows.map((r) => r.id) })
        .setLock('pessimistic_read')
        .getOne()
    )
      throw crudErrors.badRequest('站点仍有内容或菜单');
    const ids = rows.map((r) => r.id);
    if (
      await this.repos
        .for(CmsMedia)
        .query('e', tx.manager)
        .andWhere('e.siteId IN (:...ids)', { ids })
        .setLock('pessimistic_read')
        .getOne()
    )
      throw crudErrors.badRequest('站点仍有媒体文件');
    if (
      await this.repos
        .for(CmsDelivery)
        .query('e', tx.manager)
        .andWhere(
          'e.siteId IN (:...ids) AND (e.keyHash <> :empty OR e.workflowId IS NOT NULL OR e.webhook <> :empty)',
          { ids, empty: '' },
        )
        .setLock('pessimistic_read')
        .getOne()
    )
      throw crudErrors.badRequest('请先清空站点分发和审核设置');
    const used = await this.repos
      .for(CmsChannel)
      .query('c', tx.manager)
      .select('c.id')
      .andWhere('c.siteId IN (:...siteIds)', {
        siteIds: rows.map((row) => row.id),
      })
      .setLock('pessimistic_read')
      .limit(1)
      .getOne();
    if (used) throw crudErrors.badRequest('站点仍有栏目，请先处理栏目');
  }
  // 使用当前读，避免事务等待租户锁后仍读到旧快照。
  locales(tx: CrudTx) {
    return this.repos
      .for(CmsLocale)
      .query('l', tx.manager)
      .select(['l.code', 'l.fallback'])
      .setLock('pessimistic_read')
      .getMany();
  }
  sites(tx: CrudTx) {
    return this.repos
      .for(CmsSite)
      .query('s', tx.manager)
      .select(['s.id', 's.domains', 's.locales'])
      .setLock('pessimistic_read')
      .getMany();
  }
}

@Injectable()
export class CmsLocaleService extends BaseService<CmsLocale> {
  constructor(private readonly catalog: CmsCatalog) {
    super();
  }
  protected override async beforeAdd(data: Partial<CmsLocale>, tx: CrudTx) {
    data.code = language(data.code!);
    await this.validate(data, data.code, tx);
  }
  protected override async beforeUpdate(
    data: Partial<CmsLocale>,
    existing: CmsLocale,
    tx: CrudTx,
  ) {
    await this.validate(data, existing.code, tx);
  }
  private async validate(data: Partial<CmsLocale>, code: string, tx: CrudTx) {
    await this.catalog.lock(tx);
    if (data.fallback === undefined) return;
    if (data.fallback == null || data.fallback === '') {
      data.fallback = null;
      return;
    }
    data.fallback = language(data.fallback);
    const links = new Map(
      (await this.catalog.locales(tx)).map((l) => [l.code, l.fallback]),
    );
    const seen = new Set([code]);
    let next: string | null = data.fallback;
    while (next) {
      if (seen.has(next)) throw crudErrors.badRequest('回退语言不能形成循环');
      if (!links.has(next)) throw crudErrors.badRequest('回退语言不存在');
      seen.add(next);
      next = links.get(next) ?? null;
    }
  }
  protected override async beforeDelete(rows: CmsLocale[], tx: CrudTx) {
    await this.catalog.lock(tx);
    const removing = new Set(rows.map((l) => l.code));
    if (
      (await this.catalog.locales(tx)).some(
        (l) => !removing.has(l.code) && l.fallback && removing.has(l.fallback),
      )
    )
      throw crudErrors.badRequest('语言仍被其他语言用作回退，请先解除引用');
    if (
      (await this.catalog.sites(tx)).some((s) =>
        s.locales.some((code) => removing.has(code)),
      )
    )
      throw crudErrors.badRequest('语言仍被站点使用，请先修改站点');
  }
}

@Injectable()
export class CmsSiteService extends BaseService<CmsSite> {
  constructor(private readonly catalog: CmsCatalog) {
    super();
  }
  protected override beforeAdd(data: Partial<CmsSite>, tx: CrudTx) {
    return this.validate(data, tx);
  }
  protected override beforeUpdate(
    data: Partial<CmsSite>,
    existing: CmsSite,
    tx: CrudTx,
  ) {
    return this.validate(data, tx, existing);
  }
  async assertVisible(siteId: string, tx: CrudTx) {
    const site = await this.select(tx.manager, 'page')
      .select('e.id')
      .andWhere('e.id = :siteId', { siteId })
      .getOne();
    if (!site) throw crudErrors.badRequest('站点不存在或没有权限');
  }
  protected override async beforeDelete(rows: CmsSite[], tx: CrudTx) {
    await this.catalog.lock(tx);
    await this.catalog.assertSitesEmpty(rows, tx);
  }
  private async validate(
    data: Partial<CmsSite>,
    tx: CrudTx,
    existing?: CmsSite,
  ) {
    if (data.timezone !== undefined) {
      try {
        data.timezone = canonicalTimeZone(data.timezone);
      } catch {
        throw crudErrors.badRequest('请选择有效的站点时区');
      }
    }
    if (data.domains) {
      data.domains = data.domains.map((raw) => {
        const domain = normalizeTenantDomain(raw.trim());
        if (!domain)
          throw crudErrors.badRequest('请输入有效域名，不含协议或路径');
        return domain;
      });
      if (new Set(data.domains).size !== data.domains.length)
        throw crudErrors.badRequest('绑定域名不能重复');
    }
    if (data.locales) data.locales = data.locales.map(language);
    if (data.defaultLocale !== undefined)
      data.defaultLocale = language(data.defaultLocale);
    const locales = data.locales ?? existing?.locales;
    const primary = data.defaultLocale ?? existing?.defaultLocale;
    if (!locales?.length || !primary)
      throw crudErrors.badRequest('请选择支持语言和默认语言');
    const selected = new Set(locales);
    if (selected.size !== locales.length)
      throw crudErrors.badRequest('支持语言不能重复');
    if (!selected.has(primary))
      throw crudErrors.badRequest('默认语言必须在支持语言中');
    const limit = await this.catalog.lock(tx);
    if (existing && data.locales)
      await this.catalog.checkLanguages(existing.id, locales, tx);
    await this.catalog.ensureLanguages(locales, tx);
    if (data.domains) {
      const sites = await this.catalog.sites(tx);
      if (!existing && limit !== null && sites.length >= limit)
        throw crudErrors.badRequest('已达到套餐的站点数上限');
      const domains = new Set(data.domains);
      if (
        sites.some(
          (s) => s.id !== existing?.id && s.domains.some((d) => domains.has(d)),
        )
      )
        throw crudErrors.badRequest('域名已被其他站点使用');
    }
  }
}

@Injectable()
export class CmsChannelService extends BaseService<CmsChannel> {
  constructor(
    private readonly catalog: CmsCatalog,
    private readonly sites: CmsSiteService,
  ) {
    super();
  }

  protected override beforeDelete(rows: CmsChannel[], tx: CrudTx) {
    return this.catalog.assertNoContent(rows, tx);
  }
  override async tree(siteId?: string) {
    if (typeof siteId !== 'string' || !ID_PATTERN.test(siteId))
      throw crudErrors.badRequest('请选择站点');
    return this.readTree(
      this.select(this.crud.dataSource.manager, 'page').andWhere(
        'e.siteId = :siteId',
        { siteId },
      ),
    );
  }

  // 在读取父链和检查叶节点之前串行化同租户的栏目写入，与站点删除共用目录锁。
  protected override transaction<R>(fn: (tx: CrudTx) => Promise<R>) {
    return super.transaction(async (tx) => {
      await this.catalog.lock(tx);
      return fn(tx);
    });
  }

  protected override async checkTreePath(
    tx: CrudTx,
    id: string | null,
    parent: CmsChannel,
    values: Partial<CmsChannel>,
    bad: (message: string) => Error,
  ) {
    const wrongSite = () => bad('请选择同一站点下的上级栏目');
    if (!id && parent.siteId !== values.siteId) throw wrongSite();
    // 一次只取两列，避免按层查库。移动时也要计入被移动分支的高度。
    const rows = await this.catalog
      .channels(parent.siteId, tx)
      .select('c.id', 'id')
      .addSelect('c.parentId', 'parentId')
      .getRawMany<{ id: string; parentId: string | null }>();
    const parents = new Map(rows.map((row) => [row.id, row.parentId]));
    if (id && !parents.has(id)) throw wrongSite();
    let depth = 1;
    for (
      let cursor: string | null = parent.id;
      cursor;
      cursor = parents.get(cursor) ?? null
    ) {
      if (cursor === id) throw bad('不能把栏目移到它自己的下级');
      if (++depth > 100) throw bad('栏目层级不能超过 100 层');
    }
    if (!id) return;
    const children = new Map<string, string[]>();
    for (const row of rows) {
      if (!row.parentId) continue;
      const group = children.get(row.parentId);
      if (group) group.push(row.id);
      else children.set(row.parentId, [row.id]);
    }
    let level = children.get(id);
    while (level?.length) {
      if (++depth > 100) throw bad('移动后栏目层级超过 100 层');
      level = level.flatMap((key) => children.get(key) ?? []);
    }
  }
  protected override async beforeAdd(data: Partial<CmsChannel>, tx: CrudTx) {
    await this.validate(data, tx);
    if (
      (await this.catalog.channels(data.siteId!, tx).getCount()) >=
      BaseService.TREE_MAX_NODES
    )
      throw crudErrors.badRequest(
        '该站点栏目数已达到 ' + BaseService.TREE_MAX_NODES + ' 个上限',
      );
  }
  protected override beforeUpdate(
    data: Partial<CmsChannel>,
    existing: CmsChannel,
    tx: CrudTx,
  ) {
    return this.validate(data, tx, existing);
  }
  private async validate(
    data: Partial<CmsChannel>,
    tx: CrudTx,
    existing?: CmsChannel,
  ) {
    if (existing && data.type && data.type !== existing.type)
      await this.catalog.assertNoContent([existing], tx);
    const siteId = existing?.siteId ?? data.siteId;
    if (!siteId) throw crudErrors.badRequest('请选择站点');
    await this.sites.assertVisible(siteId, tx);
    if (data.name !== undefined) data.name = data.name.trim();
    if (data.slug !== undefined) data.slug = data.slug.toLowerCase();
    if (existing && existing.parentId === data.parentId) delete data.parentId;
    if ((data.type ?? existing?.type) === 'external') {
      const url = (
        data.linkUrl === undefined ? existing?.linkUrl : data.linkUrl
      )?.trim();
      const parsed = url && URL.canParse(url) ? new URL(url) : null;
      if (
        !url ||
        !/^https?:\/\/[^/\s]/i.test(url) ||
        /[\s\\]/.test(url) ||
        !parsed ||
        parsed.username ||
        parsed.password
      )
        throw crudErrors.badRequest(
          '请输入不含账号密码的 HTTP 或 HTTPS 外链地址',
        );
      if (data.linkUrl !== undefined) data.linkUrl = url;
    } else {
      if (data.linkUrl)
        throw crudErrors.badRequest('仅外链栏目可以填写外链地址');
      if (existing?.linkUrl || data.linkUrl === '') data.linkUrl = null;
    }
  }
}
