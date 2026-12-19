import { PermissionService } from '../../../core/permission/permission.service.js';
import { SystemOperationRecorder } from '../../system-log/service/system-audit.service.js';
import type { DeliveryReviewBody } from '../dto/notify.dto.js';
import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { BaseService } from '../../../core/crud/base.service.js';
import type { CrudAction } from '../../../core/crud/crud.types.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { NotifyDelivery, NotifyMessage } from '../entity/notify.entity.js';

@Injectable()
export class NotifyMessageService extends BaseService<NotifyMessage> {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly ledger: IdempotencyLedger,
    private readonly db: DataSource,
    private readonly recorder: SystemOperationRecorder,
    private readonly permissions: PermissionService,
  ) {
    super();
  }
  protected override select(manager: EntityManager, action: CrudAction) {
    return super
      .select(manager, action)
      .andWhere('e.recipientId = :recipient', {
        recipient: this.crud.context.current().userId,
      });
  }
  async deliveries(id: string) {
    const message = await this.select(this.db.manager, 'info')
      .andWhere('e.id=:id', { id })
      .getOne();
    if (!message) throw crudErrors.notFound();
    const deliveries = await this.repos
      .for(NotifyDelivery)
      .query('d')
      .andWhere('d.messageId=:id', { id })
      .orderBy('d.id', 'ASC')
      .getMany();
    return {
      rows: [
        {
          deliveryId: null,
          version: 0,
          channel: 'inbox',
          status: message.readAt ? 'read' : 'sent',
          attempts: 1,
          retryAt: null,
        },
        ...deliveries.map((d) => ({
          deliveryId: d.id,
          version: d.version,
          channel: d.channel,
          status:
            d.status === 'key_retry'
              ? 'pending'
              : d.status === 'key_reserved'
                ? 'reserved'
                : d.status,
          attempts: d.attempts,
          retryAt:
            ['pending', 'key_retry'].includes(d.status) && d.attempts
              ? d.nextAttemptAt.toISOString()
              : null,
        })),
      ],
    };
  }
  async review({ id, deliveryId, version, resolution }: DeliveryReviewBody) {
    return this.ledger.transaction(async (manager) => {
      await this.permissions.recheck('notify:message:review', manager, [
        'notify:message:info',
      ]);
      const message = await this.select(manager, 'info')
        .andWhere('e.id=:id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!message) throw crudErrors.notFound();
      const jobs = this.repos.for(NotifyDelivery);
      const row = await jobs
        .query('d', manager)
        .andWhere('d.id=:deliveryId AND d.messageId=:id', { id, deliveryId })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      if (
        row.version !== version ||
        !['review', 'unsent', 'rejected'].includes(row.status) ||
        (resolution === 'received' && row.status !== 'review')
      )
        throw crudErrors.versionConflict();
      const status =
        resolution === 'received'
          ? 'confirmed'
          : resolution === 'stop'
            ? 'cancelled'
            : 'pending';
      await jobs.update(
        [deliveryId],
        {
          status,
          nextAttemptAt: new Date(),
          lastError: '',
          claimToken: null,
          claimedUntil: null,
        },
        manager,
      );
      await this.recorder.configuration(
        manager,
        'delivery.review',
        'notify/message',
        { id, deliveryId, version, status: row.status },
        {
          id,
          deliveryId,
          status,
          reason: resolution,
          operatorId: this.crud.context.current().userId,
        },
      );
      return { id };
    });
  }

  async markRead(id: string) {
    return this.ledger.transaction(async (manager) => {
      const row = await this.select(manager, 'info')
        .andWhere('e.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      if (!row.readAt)
        await this.repos
          .for(NotifyMessage)
          .update([id], { readAt: new Date() }, manager);
      return { id };
    });
  }
  async markAllRead() {
    return this.ledger.transaction(async (manager) => {
      const unread = () =>
        this.select(manager, 'info')
          .select('e.id')
          .andWhere('e.readAt IS NULL');
      // 有界遍历，批次之间新投递的更大编号留作未读。
      const last = await unread().orderBy('e.id', 'DESC').limit(1).getOne();
      if (!last) return { count: 0 };
      const readAt = new Date();
      let count = 0;
      let cursor = '0';
      const batch = 500;
      for (;;) {
        const rows = await unread()
          .andWhere('e.id > :cursor AND e.id <= :last', {
            cursor,
            last: last.id,
          })
          .orderBy('e.id', 'ASC')
          .limit(batch)
          .setLock('pessimistic_write')
          .getMany();
        if (!rows.length) break;
        count += await this.repos.for(NotifyMessage).update(
          rows.map((row) => row.id),
          { readAt },
          manager,
        );
        cursor = rows[rows.length - 1].id;
        if (rows.length < batch || cursor === last.id) break;
      }
      return { count };
    });
  }

  async unread() {
    return {
      count: await this.select(this.db.manager, 'page')
        .andWhere('e.readAt IS NULL')
        .getCount(),
    };
  }
}
