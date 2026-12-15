import { Injectable, ForbiddenException } from '@nestjs/common';
import { BusinessSources } from '../../workflow/service/business-sources.js';
import { FormReferences } from '../../form/service/form-references.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import type { EntityManager } from 'typeorm';
import { crudErrors } from '../../../core/crud/index.js';
import { sanitizeRichText } from '../../../core/security/sanitize.js';
import { WorkflowRuntimeService } from '../../workflow/service/workflow-runtime.service.js';
import { WorkflowDefinitionService } from '../../workflow/service/workflow-definition.service.js';
import { FormDefinitionService } from '../../form/service/form-definition.service.js';
import {
  CmsContent,
  CmsContentType,
  CmsContentI18n,
  CmsContentVersion,
  CmsEvent,
  type Edition,
} from '../entity/content.entity.js';
import { CmsChannel } from '../entity/cms.entity.js';
import type {
  CmsContentQuery,
  CmsDraftSave,
  CmsEditionQuery,
  CmsAction,
  CmsMenuNode,
  CmsMenuSave,
  CmsMenuQuery,
} from '../content.dto.js';
import { checkMenu, menuTargets } from './menu.js';
import { bad, checkVersion, CmsEditor, dictionary } from './editor.service.js';

@Injectable()
export class CmsContentService {
  constructor(
    readonly editor: CmsEditor,
    private readonly workflows: WorkflowRuntimeService,
    private readonly definitions: WorkflowDefinitionService,
    private readonly forms: FormDefinitionService,
    private readonly permissions: PermissionService,
    private readonly references: FormReferences,
    private readonly sources: BusinessSources,
  ) {}
  onModuleInit() {
    this.sources.register({
      businessType: 'cms/content',
      permission: 'cms:content:info',
      fields: Object.entries({
        title: '标题',
        locale: '语言',
        summary: '摘要',
        translateStatus: '翻译状态',
      }).map(([field, title]) => ({
        field,
        title,
        type: 'string',
        component: 'input',
        visible: true,
        queryable: true,
        multiple: false,
        required: false,
        multilingual: false,
        options: [],
        validation: {},
      })),
      read: async (id, m) => {
        const row = await this.readReference(id, m);
        if (!row.current) throw bad('送审稿已变更');
        return row;
      },
    });
    this.references.register('cms/content', async (ids, m) => {
      if (
        !(await this.permissions.permissions()).codes.includes(
          'cms:content:info',
        )
      )
        throw new ForbiddenException();
      const versions = await this.repos
        .for(CmsContentVersion)
        .query('v', m)
        .select(['v.id', 'v.contentId', 'v.locale'])
        .andWhere('v.id IN (:...ids)', { ids })
        .getMany();
      if (versions.length !== ids.length) throw bad('关联内容不可用');
      const contents = await this.repos
        .for(CmsContent)
        .query('c', m)
        .andWhere('c.id IN (:...ids)', {
          ids: versions.map((v) => v.contentId),
        })
        .getMany();
      if (!contents.length) throw bad('关联内容不可用');
      const types = await this.repos
        .for(CmsContentType)
        .query('t', m)
        .andWhere('t.id IN (:...ids)', { ids: contents.map((c) => c.typeId) })
        .andWhere('t.enabled = true')
        .getMany();
      for (const formId of new Set(types.map((t) => t.formId)))
        if (formId) await this.editor.form(formId, m, false);
      // 使用内容及语言索引锁定当前稿，不能用历史版本或已停用资源发起新申请。
      const drafts = await this.repos
        .for(CmsContentI18n)
        .query('i', m)
        .select(['i.id', 'i.siteId', 'i.contentId', 'i.locale', 'i.draftId'])
        .andWhere('i.contentId IN (:...ids)', {
          ids: versions.map((v) => v.contentId),
        })
        .andWhere('i.draftId IN (:...versions)', { versions: ids })
        .orderBy('i.id', 'ASC')
        .setLock('pessimistic_read')
        .getMany();
      for (const version of versions) {
        const c = contents.find((entry) => entry.id === version.contentId);
        if (
          !c ||
          !types.some((t) => t.id === c.typeId) ||
          !drafts.some(
            (d) =>
              d.contentId === c.id &&
              d.siteId === c.siteId &&
              d.locale === version.locale &&
              d.draftId === version.id,
          )
        )
          throw bad('关联内容已变更或停用，请重新选择');
      }
    });
  }

  async reference(versionId: string) {
    return this.editor.db.transaction((m) => this.readReference(versionId, m));
  }
  private async readReference(versionId: string, m: EntityManager) {
    const version = await this.repos
      .for(CmsContentVersion)
      .query('v', m)
      .andWhere('v.id=:versionId', { versionId })
      .getOne();
    if (!version) throw crudErrors.notFound();
    const entry = await this.repos
      .for(CmsContent)
      .query('c', m)
      .andWhere('c.id=:id', { id: version.contentId })
      .getOne();
    if (!entry) throw crudErrors.notFound();
    const site = await this.editor.site(entry.siteId, m);
    const model = await this.editor.type(entry.typeId, m);
    const fields = model.formId
      ? (await this.editor.form(model.formId, m, false)).fields
      : [];
    const row = await this.editions(entry.id, m)
      .andWhere('i.locale=:locale', { locale: version.locale })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return {
      ...version.snapshot,
      extraLabels: Object.fromEntries(
        fields.map((field) => [field.field, field.title]),
      ),
      versionId,
      siteId: site.id,
      siteName: site.name,
      contentId: entry.id,
      slug: entry.slug,
      locale: version.locale,
      createdAt: version.createdAt.toISOString(),
      current: row.draftId === versionId,
      media: await this.editor.media(site.id, version.snapshot.mediaIds, m),
    };
  }
  private get repos() {
    return this.editor.repos;
  }
  private editions(contentId: string, m: EntityManager) {
    return this.repos
      .for(CmsContentI18n)
      .query('i', m)
      .andWhere('i.contentId=:contentId', { contentId });
  }
  private versions(contentId: string, locale: string, m: EntityManager) {
    return this.repos
      .for(CmsContentVersion)
      .query('v', m)
      .andWhere('v.contentId=:contentId AND v.locale=:locale', {
        contentId,
        locale,
      });
  }
  async page(b: CmsContentQuery) {
    const q = this.repos
      .for(CmsContent)
      .query('c')
      .andWhere('c.siteId=:siteId', { siteId: b.siteId });
    q.andWhere("c.slug NOT IN ('_header','_footer')");
    if (b.typeId) q.andWhere('c.typeId=:typeId', { typeId: b.typeId });
    if (b.filter) {
      if (!b.locale) throw bad('请选择语言');
      const matches = this.repos
        .for(CmsContentI18n)
        .query('f')
        .select('f.contentId')
        .andWhere('f.siteId=:siteId AND f.locale=:lang');
      if (b.filter === 'published') matches.andWhere('f.liveId IS NOT NULL');
      if (b.filter === 'stale') matches.andWhere("f.translateStatus='stale'");
      q.andWhere(
        'c.id ' +
          (b.filter === 'missing' ? 'NOT ' : '') +
          'IN (' +
          matches.getQuery() +
          ')',
        { lang: b.locale },
      );
    }
    if (b.channelId)
      q.andWhere('c.channelId=:channelId', { channelId: b.channelId });
    if (b.keyword) {
      const sub = this.repos
        .for(CmsContentI18n)
        .query('i')
        .select('i.contentId')
        .andWhere('i.siteId=:siteId AND i.title LIKE :kw', {
          siteId: b.siteId,
          kw: '%' + b.keyword + '%',
        });
      q.andWhere('(c.slug LIKE :kw OR c.id IN (' + sub.getQuery() + '))', {
        kw: '%' + b.keyword + '%',
      });
    }
    const size = b.size ?? 20;
    const [items, total] = await q
      .orderBy('c.id', 'DESC')
      .skip(Math.max(0, (b.page ?? 1) - 1) * size)
      .take(size)
      .getManyAndCount();
    const translations = items.length
      ? await this.repos
          .for(CmsContentI18n)
          .query('i')
          .select([
            'i.contentId',
            'i.locale',
            'i.title',
            'i.status',
            'i.translateStatus',
            'i.version',
            'i.liveId',
            'i.publishAt',
            'i.reviewId',
            'i.draftId',
          ])
          .andWhere('i.contentId IN (:...ids)', { ids: items.map((c) => c.id) })
          .getMany()
      : [];
    return {
      total,
      list: items.map(({ id, slug, channelId, typeId, sort }) => ({
        id,
        slug,
        channelId: channelId ?? undefined,
        typeId,
        sort,
        editions: translations
          .filter((row) => row.contentId === id)
          .map((r) => ({
            locale: r.locale,
            title: r.title,
            status: r.status,
            translateStatus: r.translateStatus,
            version: r.version,
            online: !!r.liveId,
            publishAt: r.publishAt?.toISOString(),
            reviewId: r.reviewId ?? undefined,
            draftId: r.draftId,
          })),
      })),
    };
  }
  private async entry(siteId: string, id: string, m: EntityManager) {
    const row = await this.repos
      .for(CmsContent)
      .query('c', m)
      .andWhere('c.id=:id AND c.siteId=:siteId', { id, siteId })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async detail(b: CmsEditionQuery) {
    return this.editor.db.transaction(async (m) => {
      const entry = await this.entry(b.siteId, b.contentId, m);
      const type = await this.editor.type(entry.typeId, m);
      if (type.formId) await this.editor.form(type.formId, m, false);
      const row = await this.editions(entry.id, m)
        .andWhere('i.locale=:locale', { locale: b.locale })
        .getOne();
      if (!row) throw crudErrors.notFound();
      const revision = await this.versions(entry.id, b.locale, m)
        .andWhere('v.id=:id', { id: b.versionId ?? row.draftId })
        .getOne();
      if (!revision) throw crudErrors.notFound();
      const history = await this.versions(entry.id, b.locale, m)
        .select(['v.id', 'v.createdAt', 'v.createdBy'])
        .orderBy('v.id', 'DESC')
        .limit(100)
        .getMany();
      return {
        ...revision.snapshot,
        translateStatus: b.versionId
          ? revision.snapshot.translateStatus
          : row.translateStatus,
        history: history.map((v) => ({
          id: v.id,
          createdAt: v.createdAt.toISOString(),
          createdBy: v.createdBy ?? undefined,
        })),
        draftId: row.draftId,
        version: row.version,
        media: await this.editor.media(b.siteId, revision.snapshot.mediaIds, m),
      };
    });
  }
  private navigation(b: CmsMenuQuery, m: EntityManager) {
    return this.repos
      .for(CmsContent)
      .query('c', m)
      .andWhere('c.siteId=:site AND c.slug=:slug', {
        site: b.siteId,
        slug: '_' + b.slot,
      })
      .getOne();
  }
  async menu(b: CmsMenuQuery) {
    const site = await this.editor.site(b.siteId);
    const entry = await this.navigation(b, this.editor.db.manager);
    const row = entry
      ? await this.editions(entry.id, this.editor.db.manager).getOne()
      : null;
    return {
      siteId: b.siteId,
      slot: b.slot,
      contentId: entry?.id,
      locale: row?.locale ?? site.defaultLocale,
      items: row?.extra.items ?? [],
      version: row?.version ?? 0,
      translation: row
        ? {
            locale: row.locale,
            title: row.title,
            version: row.version,
            status: row.status,
            online: !!row.liveId,
            translateStatus: row.translateStatus,
          }
        : undefined,
    };
  }
  private async validateMenu(
    siteId: string,
    items: CmsMenuNode[],
    m: EntityManager,
    publish: boolean,
  ) {
    const site = await this.editor.site(siteId, m);
    checkMenu(items, site, publish);
    const ids = menuTargets(items);
    if (!ids.length) return;
    const pages = this.repos
      .for(CmsContent)
      .query('c', m)
      .andWhere(
        "c.siteId=:site AND c.id IN (:...ids) AND c.slug NOT IN ('_header','_footer')",
        { site: siteId, ids },
      );
    if (publish) {
      const online = this.repos
        .for(CmsContentI18n)
        .query('i', m)
        .select('i.contentId')
        .andWhere(
          'i.siteId=:site AND i.liveId IS NOT NULL AND i.locale IN (:...langs)',
        );
      pages.andWhere('c.id IN (' + online.getQuery() + ')', {
        langs: site.locales,
      });
    }
    if ((await pages.getCount()) !== ids.length)
      throw bad('菜单目标必须属于本站，发布前须先发布目标页面');
  }
  saveMenu(b: CmsMenuSave) {
    return this.editor.write(async (m) => {
      const site = await this.editor.site(b.siteId, m);
      const types = this.repos.for(CmsContentType);
      const model = await types
        .query('t', m)
        .andWhere("t.code='_navigation'")
        .getOne();
      const entry = await this.navigation(b, m);
      const typeId =
        model?.id ??
        (await types.insert(
          {
            name: '站点菜单',
            code: '_navigation',
            mode: 'menu',
            enabled: true,
            formId: null,
          },
          m,
        ));
      const slug = '_' + b.slot;
      const id =
        entry?.id ??
        (await this.repos
          .for(CmsContent)
          .insert(
            { slug, typeId, channelId: null, siteId: site.id, sort: 0 },
            m,
          ));
      const row = await this.editions(id, m)
        .setLock('pessimistic_write')
        .getOne();
      checkVersion(row, b.version);
      const snapshot: Edition = {
        title: b.slot === 'header' ? '页头导航' : '页脚导航',
        summary: '站点菜单 · 全部语言',
        body: b.items
          .map((n) => Object.values(n.labels).join(' / '))
          .join('\n'),
        seo: {},
        extra: { items: b.items },
        mediaIds: [],
        translateStatus: 'reviewed',
      };
      await this.snapshot(
        id,
        site.id,
        row?.locale ?? site.defaultLocale,
        site.defaultLocale,
        row,
        snapshot,
        m,
      );
      return { id };
    });
  }
  save(b: CmsDraftSave) {
    return this.editor.write(async (m) => {
      const site = await this.editor.site(b.siteId, m);
      if (!site.locales.includes(b.locale) || !b.title.trim())
        throw bad('请选择站点语言并填写标题');
      const type = await this.editor.type(b.typeId, m);
      if (!type.enabled) throw bad('内容类型已停用');
      if (type.mode === 'menu') throw bad('请在站点菜单中编辑');
      const repo = this.repos.for(CmsContent);
      const slug = b.slug.toLowerCase();
      let id = b.contentId;
      if (!id) {
        if (
          type.mode === 'single' &&
          (await repo
            .query('c', m)
            .andWhere('c.siteId=:site AND c.typeId=:type', {
              site: site.id,
              type: type.id,
            })
            .getOne())
        )
          throw bad('本站已有该单例，请编辑现有记录');
        const channel = b.channelId
          ? await this.repos
              .for(CmsChannel)
              .query('c', m)
              .andWhere('c.siteId=:siteId AND c.id=:id', {
                siteId: site.id,
                id: b.channelId,
              })
              .getOne()
          : null;
        if (b.channelId && (!channel || channel.type === 'external'))
          throw bad('请选择本站的列表或单页栏目');
        if (
          await repo
            .query('c', m)
            .andWhere('c.siteId=:siteId AND c.slug=:slug', {
              siteId: site.id,
              slug,
            })
            .getOne()
        )
          throw bad('路径标识在本站已存在');
        if (
          channel?.type === 'page' &&
          (await repo
            .query('c', m)
            .andWhere('c.channelId=:channelId', { channelId: channel.id })
            .getOne())
        )
          throw bad('单页栏目只能创建一条内容，请在已有记录中增加翻译');
        id = await repo.insert(
          {
            slug,
            siteId: site.id,
            typeId: type.id,
            channelId: channel?.id ?? null,
            sort: b.sort,
          },
          m,
        );
      } else {
        const old = await this.entry(site.id, id, m);
        if (
          old.channelId !== (b.channelId ?? null) ||
          old.slug !== slug ||
          old.typeId !== b.typeId ||
          old.sort !== b.sort
        )
          throw bad('共享属性不可通过语言版本修改');
      }
      const row = await this.editions(id, m)
        .andWhere('i.locale=:locale', { locale: b.locale })
        .setLock('pessimistic_write')
        .getOne();
      checkVersion(row, b.version);
      const snapshot: Edition = {
        title: b.title.trim(),
        summary: b.summary,
        body: sanitizeRichText(b.body),
        seo: dictionary(b.seo, ['title', 'description', 'keywords']),
        extra: b.extra,
        mediaIds: b.mediaIds,
        translateStatus: b.translateStatus,
      };
      await this.snapshot(
        id,
        site.id,
        b.locale,
        site.defaultLocale,
        row,
        snapshot,
        m,
      );
      return { id };
    });
  }
  private async snapshot(
    contentId: string,
    siteId: string,
    locale: string,
    primary: string,
    row: CmsContentI18n | null,
    snapshot: Edition,
    m: EntityManager,
  ) {
    if (row?.status === 'review' || row?.status === 'scheduled')
      throw bad('请先结束审核或取消定时发布');
    const entry = await this.entry(siteId, contentId, m);
    const model = await this.editor.type(entry.typeId, m);
    if (model.mode === 'menu')
      await this.validateMenu(
        siteId,
        snapshot.extra.items as CmsMenuNode[],
        m,
        false,
      );
    await this.editor.validateExtra(model, snapshot.extra, m);
    await this.editor.media(siteId, snapshot.mediaIds, m);
    const draftId = await this.repos
      .for(CmsContentVersion)
      .insert({ contentId, locale, snapshot }, m);
    const repo = this.repos.for(CmsContentI18n);
    const values = {
      ...snapshot,
      siteId,
      contentId,
      locale,
      status: 'draft',
      publishAt: null,
      reviewId: null,
      draftId,
    };
    if (row) await repo.update([row.id], values, m);
    else await repo.insert({ ...values, liveId: null }, m);
    if (locale === primary) {
      const other = await this.editions(contentId, m)
        .select('i.id')
        .andWhere('i.locale <> :locale', { locale })
        .setLock('pessimistic_write')
        .getMany();
      await repo.update(
        other.map((i) => i.id),
        { translateStatus: 'stale' },
        m,
      );
    }
  }
  async action(b: CmsAction) {
    if (
      b.action === 'restore' &&
      !(await this.permissions.permissions()).codes.includes('cms:content:edit')
    )
      throw new ForbiddenException('还原版本需要内容编辑权限');
    return this.editor.write(async (m) => {
      const entry = await this.entry(b.siteId, b.contentId, m);
      const site = await this.editor.site(b.siteId, m);
      const row = await this.editions(entry.id, m)
        .andWhere('i.locale=:locale', { locale: b.locale })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      checkVersion(row, b.version);
      const repo = this.repos.for(CmsContentI18n);
      if (b.action === 'restore') {
        const version = await this.versions(entry.id, row.locale, m)
          .andWhere('v.id=:id', { id: b.versionId ?? '0' })
          .getOne();
        if (!version) throw crudErrors.notFound();
        await this.snapshot(
          entry.id,
          site.id,
          row.locale,
          site.defaultLocale,
          row,
          version.snapshot,
          m,
        );
      } else if (b.action === 'offline') {
        if (row.status === 'review') throw bad('请先在审批工作台撤回申请');
        if (row.status === 'scheduled')
          await repo.update([row.id], { status: 'draft', publishAt: null }, m);
        else if (row.liveId) await this.release(row, entry.slug, false, m);
        else throw bad('没有在线版本');
      } else {
        if (!['draft', 'offline', 'returned'].includes(row.status))
          throw bad('当前版本已提交');
        const type = await this.editor.type(entry.typeId, m);
        if (!type.enabled) throw bad('内容类型已停用');
        if (type.mode === 'menu')
          await this.validateMenu(
            site.id,
            row.extra.items as CmsMenuNode[],
            m,
            true,
          );
        await this.editor.validateExtra(type, row.extra, m);
        const publishAt = b.publishAt ? new Date(b.publishAt) : null;
        if (publishAt && publishAt.getTime() <= Date.now())
          throw bad('发布时间必须晚于当前时间');
        const config = await this.editor.settings(entry.siteId, m);
        if (config?.workflowId) {
          const workflow = await this.definitions.publishedVersion(
            config.workflowId,
            m,
          );
          const form = workflow.formDefinitionId
            ? await this.forms.forSubmission(workflow.formDefinitionId, m)
            : undefined;
          if (!form && workflow.businessType !== 'cms/content')
            throw bad('流程审批对象与内容不匹配');
          const values: Record<string, unknown> = {
            title: row.title,
            slug: entry.slug,
            locale: row.locale,
            summary: row.summary,
            body: row.body,
          };
          if (
            form &&
            !form.fields.some(
              (f) =>
                (f.field === 'title' || f.reference === 'cms/content') &&
                f.visible,
            )
          )
            throw bad('审核流程需要可见的标题或关联内容字段');
          for (const field of form?.fields ?? [])
            if (field.reference === 'cms/content' && field.visible)
              values[field.field] = row.draftId;
          const reviewId = await this.workflows.startContentReview(
            workflow.id,
            // 固定送审稿和本次提交版本。退回重送可以产生新实例，旧实例仍引用原稿。
            `${row.draftId}:${row.version}`,
            Object.fromEntries(
              (form?.fields ?? [])
                .filter((f) => Object.hasOwn(values, f.field))
                .map((f) => [f.field, values[f.field]]),
            ),
            m,
          );
          await repo.update(
            [row.id],
            { reviewId, status: 'review', publishAt },
            m,
          );
        } else if (publishAt)
          await repo.update([row.id], { status: 'scheduled', publishAt }, m);
        else await this.release(row, entry.slug, true, m);
      }
      return { id: entry.id };
    });
  }
  async due(id: string) {
    return this.editor.db.transaction(async (m) => {
      const repo = this.repos.for(CmsContentI18n);
      const row = await repo
        .query('i', m)
        .andWhere('i.id=:id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!row || !['review', 'scheduled'].includes(row.status)) return;
      if (row.status === 'review') {
        const status =
          row.reviewId &&
          (await this.workflows.contentReviewStatus(
            row.reviewId,
            m,
            row.draftId,
          ));
        if (!status || status === 'running') return;
        if (status !== 'approved') {
          await repo.update([id], { status: 'returned', publishAt: null }, m);
          return;
        }
      }
      if (row.publishAt && row.publishAt > new Date()) {
        if (row.status === 'review')
          await repo.update([id], { status: 'scheduled' }, m);
        return;
      }
      const entry = await this.entry(row.siteId, row.contentId, m);
      await this.release(row, entry.slug, true, m);
    });
  }
  private async release(
    row: CmsContentI18n,
    slug: string,
    online: boolean,
    m: EntityManager,
  ) {
    if (online && ['_header', '_footer'].includes(slug))
      await this.validateMenu(
        row.siteId,
        row.extra.items as CmsMenuNode[],
        m,
        true,
      );
    await this.repos.for(CmsContentI18n).update(
      [row.id],
      {
        status: online ? 'published' : 'offline',
        fallbackBlocked: !online,
        liveId: online ? row.draftId : null,
        publishAt: online ? new Date() : null,
      },
      m,
    );
    if ((await this.editor.settings(row.siteId, m))?.webhook)
      await this.repos.for(CmsEvent).insert(
        {
          siteId: row.siteId,
          slug,
          locale: row.locale,
          action: online ? 'published' : 'offline',
          nextAt: new Date(),
          attempts: 0,
        },
        m,
      );
  }
}
