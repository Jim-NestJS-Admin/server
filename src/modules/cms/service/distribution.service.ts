import type { CmsMenuNode } from '../content.dto.js';
import { renderMenu, menuTargets } from './menu.js';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { OpenAuth } from '../../../core/endpoint/open-auth.js';
import { TenantSource } from '../../../core/tenant/tenant-source.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { crudErrors } from '../../../core/crud/index.js';
import { AuthzContext } from '../../../core/permission/authz-context.js';
import { withDocumentAccess } from '../../../core/permission/document-access.js';
import { FileService } from '../../file/service/file.service.js';
import { CmsSite, CmsLocale, CmsChannel } from '../entity/cms.entity.js';
import {
  CmsContent,
  CmsContentI18n,
  CmsContentVersion,
  CmsContentType,
  type Edition,
} from '../entity/content.entity.js';
import { CmsEditor, bad } from './editor.service.js';

@Injectable()
export class CmsDistribution extends OpenAuth {
  constructor(
    private readonly editor: CmsEditor,
    private readonly tenants: TenantSource,
    private readonly redis: RedisService,
    private readonly files: FileService,
    private readonly authz: AuthzContext,
  ) {
    super();
  }
  private get repos() {
    return this.editor.repos;
  }
  async authenticate(req: Request) {
    const match =
      /^Bearer cms\.(0|[1-9]\d{0,19})\.([1-9]\d{0,19})\.([a-f0-9]{64})$/.exec(
        req.get('authorization') ?? '',
      );
    if (!match || !(await this.tenants.byId(match[1]))?.enabled)
      throw new UnauthorizedException();
    const [, tenantId, siteId, secret] = match;
    const allowed = await this.editor.context.run({ tenantId }, async () => {
      const config = await this.editor.settings(siteId);
      if (
        !config?.keyHash ||
        !timingSafeEqual(
          Buffer.from(config.keyHash, 'hex'),
          createHash('sha256').update(secret).digest(),
        )
      )
        return false;
      const site = await this.editor.site(siteId);
      return (
        site.code === req.params.site &&
        site.locales.includes(String(req.params.locale))
      );
    });
    if (!allowed) throw new UnauthorizedException();
    return { tenantId, userId: null, orgId: null };
  }
  private async site(code: string) {
    const site = await this.repos
      .for(CmsSite)
      .query('s')
      .andWhere('s.code=:code', { code })
      .getOne();
    if (!site) throw crudErrors.notFound();
    return site;
  }
  async channels(code: string) {
    const site = await this.site(code);
    const rows = await this.repos
      .for(CmsChannel)
      .query('c')
      .andWhere('c.siteId=:id', { id: site.id })
      .orderBy('c.sort', 'ASC')
      .addOrderBy('c.id', 'ASC')
      .getMany();
    return rows.map(({ id, parentId, name, type, slug, linkUrl, sort }) => ({
      id,
      parentId,
      name,
      type,
      slug,
      linkUrl,
      sort,
    }));
  }
  private async locales(site: CmsSite, locale: string) {
    const rows = await this.repos.for(CmsLocale).query('l').getMany();
    const chain: string[] = [];
    let current: string | undefined | null = locale;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      if (site.locales.includes(current)) chain.push(current);
      current = rows.find((r) => r.code === current)?.fallback;
    }
    return chain;
  }
  // 每次先核对当前在线指针。不可变快照编号是缓存标签，下线、换版无需等待过期。
  private async snapshots(ids: string[]) {
    const tenant = this.editor.context.current().tenantId;
    const key = (id: string) => this.redis.tenantKey(tenant, 'cms', 'live', id);
    const snapshots = new Map<string, Edition>();
    if (!ids.length) return snapshots;
    const cached = await this.redis.call((r) => r.mget(...ids.map(key)));
    cached.forEach((v, i) => {
      if (v) snapshots.set(ids[i], JSON.parse(v) as Edition);
    });
    const missing = ids.filter((id) => !snapshots.has(id));
    if (missing.length) {
      const versions = await this.repos
        .for(CmsContentVersion)
        .query('v')
        .andWhere('v.id IN (:...ids)', { ids: missing })
        .getMany();
      await this.redis.call((r) => {
        const batch = r.pipeline();
        for (const v of versions) {
          snapshots.set(v.id, v.snapshot);
          batch.set(key(v.id), JSON.stringify(v.snapshot), 'EX', 300);
        }
        return batch.exec();
      });
    }
    return snapshots;
  }
  private languages(site: CmsSite, locale: string) {
    return site.fallbackToDefault && locale !== site.defaultLocale
      ? [locale, site.defaultLocale]
      : [locale];
  }
  private visible(site: CmsSite, locale: string, langs: string[], v2: boolean) {
    const visible = this.repos
      .for(CmsContentI18n)
      .query('i')
      .select('i.contentId')
      .andWhere(
        'i.siteId=:siteId AND i.liveId IS NOT NULL AND i.locale IN (:...langs)',
        { siteId: site.id, langs },
      );
    if (v2 && langs.length > 1) {
      const blocked = this.repos
        .for(CmsContentI18n)
        .query('b')
        .select('b.contentId')
        .andWhere(
          'b.siteId=:siteId AND b.locale=:requested AND b.fallbackBlocked=1',
        );
      visible.andWhere('i.contentId NOT IN (' + blocked.getQuery() + ')', {
        requested: locale,
      });
    }
    return visible;
  }
  async navigation(code: string, locale: string, slot: string) {
    if (!['header', 'footer'].includes(slot)) throw crudErrors.notFound();
    const site = await this.site(code);
    const entry = await this.repos
      .for(CmsContent)
      .query('c')
      .andWhere('c.siteId=:siteId AND c.slug=:slug', {
        siteId: site.id,
        slug: '_' + slot,
      })
      .getOne();
    if (!entry) throw crudErrors.notFound();
    const edition = await this.repos
      .for(CmsContentI18n)
      .query('i')
      .select(['i.id', 'i.liveId'])
      .andWhere('i.contentId=:id AND i.liveId IS NOT NULL', { id: entry.id })
      .getOne();
    if (!edition?.liveId) throw crudErrors.notFound();
    const snapshot = (await this.snapshots([edition.liveId])).get(
      edition.liveId,
    );
    if (!snapshot) throw crudErrors.notFound();
    const items = snapshot.extra.items as CmsMenuNode[];
    const ids = menuTargets(items),
      langs = this.languages(site, locale);
    const pages = new Map<string, { slug: string; locale: string }>();
    if (ids.length) {
      const visible = this.visible(site, locale, langs, true);
      const entries = await this.repos
        .for(CmsContent)
        .query('c')
        .select(['c.id', 'c.slug'])
        .andWhere(
          'c.siteId=:siteId AND c.id IN (:...ids) AND c.id IN (' +
            visible.getQuery() +
            ')',
          { ...visible.getParameters(), ids },
        )
        .getMany();
      const translations = await this.repos
        .for(CmsContentI18n)
        .query('t')
        .select(['t.id', 't.contentId', 't.locale'])
        .andWhere(
          't.siteId=:siteId AND t.contentId IN (:...ids) AND t.locale IN (:...langs) AND t.liveId IS NOT NULL',
          { siteId: site.id, ids, langs },
        )
        .getMany();
      for (const c of entries) {
        const lang = langs.find((l) =>
          translations.some((t) => t.contentId === c.id && t.locale === l),
        );
        if (lang) pages.set(c.id, { slug: c.slug, locale: lang });
      }
    }
    return {
      slot,
      requestedLocale: locale,
      items: renderMenu(items, locale, langs, pages),
    };
  }
  async contents(
    code: string,
    locale: string,
    slug?: string,
    page = '1',
    channel?: string,
    v2?: { type?: string; single?: boolean },
  ) {
    if (!/^[1-9]\d{0,5}$/.test(page)) throw bad('页码无效');
    const site = await this.site(code);
    const chain = v2
      ? this.languages(site, locale)
      : await this.locales(site, locale);
    const visible = this.visible(site, locale, chain, !!v2);
    const query = this.repos
      .for(CmsContent)
      .query('c')
      .andWhere(
        'c.siteId=:siteId AND c.id IN (' + visible.getQuery() + ')',
        visible.getParameters(),
      );
    if (v2) {
      query.andWhere("c.slug NOT IN ('_header','_footer')");
      if (!slug) {
        if (
          typeof v2.type !== 'string' ||
          !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(v2.type)
        )
          throw bad('请选择内容模型');
        const model = await this.repos
          .for(CmsContentType)
          .query('m')
          .andWhere('m.code=:code AND m.mode=:mode', {
            code: v2.type,
            mode: v2.single ? 'single' : 'collection',
          })
          .getOne();
        if (!model) throw crudErrors.notFound();
        query.andWhere('c.typeId=:typeId', { typeId: model.id });
      }
    } else query.andWhere('c.channelId IS NOT NULL');
    if (slug) query.andWhere('c.slug=:slug', { slug });
    if (channel) query.andWhere('c.channelId=:channel', { channel });
    const [rows, total] = await query
      .orderBy('c.sort', 'ASC')
      .addOrderBy('c.id', 'DESC')
      .skip((Number(page) - 1) * 20)
      .take(20)
      .getManyAndCount();
    if (!rows.length) return { list: [], total };
    const translations = await this.repos
      .for(CmsContentI18n)
      .query('i')
      .select(['i.id', 'i.contentId', 'i.locale', 'i.liveId'])
      .andWhere('i.contentId IN (:...ids) AND i.liveId IS NOT NULL', {
        ids: rows.map((c) => c.id),
      })
      .getMany();
    const types = await this.repos
      .for(CmsContentType)
      .query('t')
      .andWhere('t.id IN (:...ids)', { ids: rows.map((r) => r.typeId) })
      .getMany();
    const entries = rows.flatMap((row) => {
      const edition = chain
        .map((lang) =>
          translations.find((t) => t.contentId === row.id && t.locale === lang),
        )
        .find((t) => t?.liveId);
      return edition?.liveId
        ? [{ row, locale: edition.locale, version: edition.liveId }]
        : [];
    });
    const snapshots = await this.snapshots(entries.map((e) => e.version));
    const media = await this.editor.media(
      site.id,
      [...new Set([...snapshots.values()].flatMap((s) => s.mediaIds))],
      this.editor.db.manager,
    );
    const list = entries.map((e) => {
      const snapshot = snapshots.get(e.version);
      if (!snapshot) throw crudErrors.notFound();
      const { title, summary, seo, body, extra, mediaIds } = snapshot;
      return {
        ...(v2 ? { id: e.row.id, requestedLocale: locale } : {}),
        slug: e.row.slug,
        channelId: e.row.channelId,
        type: types.find((t) => t.id === e.row.typeId)?.code,
        locale: e.locale,
        title,
        summary,
        seo,
        body,
        extra,
        media: mediaIds.map((id) => {
          const asset = media.find((a) => a.id === id)!;
          return {
            id,
            name: asset.name,
            mime: asset.mime,
            bytes: asset.bytes,
            alt: asset.alt[e.locale] ?? '',
            url:
              (v2 ? '/open/v2/' : '/open/v1/') +
              site.code +
              '/' +
              locale +
              '/contents/' +
              e.row.slug +
              '/media/' +
              id,
          };
        }),
      };
    });
    return { total, list };
  }
  async detail(code: string, locale: string, slug: string, v2 = false) {
    const row = (
      await this.contents(
        code,
        locale,
        slug,
        undefined,
        undefined,
        v2 ? {} : undefined,
      )
    ).list[0];
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async file(
    code: string,
    locale: string,
    slug: string,
    id: string,
    v2 = false,
  ) {
    const row = await this.detail(code, locale, slug, v2);
    if (!row.media.some((m) => m.id === id)) throw crudErrors.notFound();
    const site = await this.site(code);
    const [media] = await this.editor.media(
      site.id,
      [id],
      this.editor.db.manager,
    );
    // 分发密钥没有后台角色，文件目录仅可命中当前已发布版本明确引用的那一条。
    this.authz.set({
      permission: 'file:asset:read',
      roles: [],
      roleIds: [],
      fields: { defaults: {}, roles: {} },
      dataScope: { all: false, self: false, orgIds: [] },
    });
    return withDocumentAccess(
      this.editor.context.current(),
      'file:asset',
      media.fileId,
      () => this.files.publishedDownload(media.fileId),
    );
  }
}
