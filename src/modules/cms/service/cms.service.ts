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
import { CmsLocale, CmsSite } from '../entity/cms.entity.js';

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
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly quotas: TenantQuotaService,
  ) {}
  lock(tx: CrudTx) {
    return this.quotas.siteLimit(tx.ctx.tenantId, tx.manager);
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
  protected override async beforeDelete(_rows: CmsSite[], tx: CrudTx) {
    await this.catalog.lock(tx);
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
    const known = new Set((await this.catalog.locales(tx)).map((l) => l.code));
    if (locales.some((code) => !known.has(code)))
      throw crudErrors.badRequest('请先在语言管理中添加所选语言');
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
