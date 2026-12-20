import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { request } from 'node:https';
import { assertPublicUrl } from '../../../core/security/ssrf.js';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { TenantSource } from '../../../core/tenant/tenant-source.js';
import { PLATFORM_TENANT_ID } from '../../../core/tenant/tenant.constants.js';
import { CmsContentI18n, CmsEvent } from '../entity/content.entity.js';
import { WorkflowRuntimeService } from '../../workflow/service/workflow-runtime.service.js';
import { CmsContentService } from './content.service.js';
import { CmsEditor } from './editor.service.js';

@Injectable()
export class CmsPublicationWorker {
  private running = false;
  private readonly logger = new Logger('CmsPublication');
  constructor(
    private readonly tenants: TenantSource,
    private readonly config: AppConfigService,
    private readonly editor: CmsEditor,
    private readonly content: CmsContentService,
    private readonly workflow: WorkflowRuntimeService,
  ) {}
  @Interval(15000)
  async scan() {
    if (
      this.running ||
      this.config.role === 'api' ||
      this.config.openApiExport ||
      this.config.nodeEnv === 'test'
    )
      return;
    this.running = true;
    try {
      const ids = new Set([
        PLATFORM_TENANT_ID,
        ...(await this.tenants.activeTenantIds()),
      ]);
      for (const tenantId of ids) {
        if (!(await this.tenants.byId(tenantId))?.enabled) continue;
        await this.editor.context
          .run({ tenantId }, () => this.tick())
          .catch(() => this.logger.error('站点发布扫描失败，下轮重试'));
      }
    } finally {
      this.running = false;
    }
  }
  async tick() {
    const rows = await this.editor.repos
      .for(CmsContentI18n)
      .query('i')
      .select(['i.id', 'i.status', 'i.reviewId'])
      .andWhere(
        '(i.status=:review OR (i.status=:scheduled AND i.publishAt <= :now))',
        { review: 'review', scheduled: 'scheduled', now: new Date() },
      )
      .getMany();
    // 等待审批时批量读取状态，只有已办结或定时到点的版本才进事务锁行复核。
    for (let i = 0; i < rows.length; i += 200) {
      const batch = rows.slice(i, i + 200);
      const reviews = batch.flatMap((r) =>
        r.status === 'review' && r.reviewId ? [r.reviewId] : [],
      );
      const completed = reviews.length
        ? await this.workflow.completedContentReviews(reviews)
        : new Set<string>();
      for (const row of batch) {
        if (
          row.status === 'review' &&
          (!row.reviewId || !completed.has(row.reviewId))
        )
          continue;
        await this.content
          .due(row.id)
          .catch(() => this.logger.error('内容发布失败，下轮重试'));
      }
    }
    const repo = this.editor.repos.for(CmsEvent);
    const batch = await this.editor.db.transaction(async (m) => {
      const events = await repo
        .query('e', m)
        .andWhere('e.nextAt <= :now', { now: new Date() })
        .orderBy('e.nextAt', 'ASC')
        .limit(5)
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getMany();
      for (const event of events)
        await repo.update(
          [event.id],
          {
            nextAt: new Date(Date.now() + 60000),
            attempts: event.attempts + 1,
          },
          m,
        );
      return events;
    });
    for (const event of batch) {
      try {
        const target = (await this.editor.settings(event.siteId))?.webhook;
        if (target) await this.notify(target, event);
        await repo.remove([event.id]);
      } catch {
        await repo.update([event.id], {
          nextAt:
            event.attempts >= 4
              ? null
              : new Date(Date.now() + 30000 * 2 ** event.attempts),
        });
        this.logger.warn('内容刷新通知失败，已记录投递次数');
      }
    }
  }
  private async notify(target: string, event: CmsEvent) {
    const { url, address, family } = await assertPublicUrl(target);
    if (url.protocol !== 'https:') throw new Error('通知地址无效');
    const { id, siteId, slug, locale, action } = event;
    const code = (await this.editor.site(siteId)).code;
    await new Promise<void>((resolve, reject) => {
      const req = request(
        url,
        {
          method: 'POST',
          family,
          agent: false,
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(5000),
          lookup: (_host, _options, done) => done(null, address, family),
        },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300)
            resolve();
          else reject(new Error('推送未成功'));
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify({ id, site: code, slug, locale, action }));
    });
  }
}
