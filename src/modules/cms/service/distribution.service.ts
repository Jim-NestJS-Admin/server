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
  async contents(
    code: string,
    locale: string,
    slug?: string,
    page = '1',
    channel?: string,
  ) {
    if (!/^[1-9]\d{0,5}$/.test(page)) throw bad('页码无效');
    const site = await this.site(code);
    const chain = await this.locales(site, locale);
    const visible = this.repos
      .for(CmsContentI18n)
      .query('i')
      .select('i.contentId')
      .andWhere('i.liveId IS NOT NULL AND i.locale IN (:...langs)', {
        langs: chain,
      });
    const query = this.repos
      .for(CmsContent)
      .query('c')
      .andWhere('c.siteId=:siteId AND c.id IN (' + visible.getQuery() + ')', {
        siteId: site.id,
        langs: chain,
      });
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
              '/open/v1/' +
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
  async detail(code: string, locale: string, slug: string) {
    const row = (await this.contents(code, locale, slug)).list[0];
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async file(code: string, locale: string, slug: string, id: string) {
    const row = await this.detail(code, locale, slug);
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
