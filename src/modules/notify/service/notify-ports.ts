import { BusinessSources } from '../../workflow/service/business-sources.js';
import { Injectable, Optional } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

export interface NotificationReference {
  eventKey: string;
  event: string;
  recipientId: string;
  instanceId: string;
  taskId: string | null;
  title: string;
}

/** 渠道只接收已裁剪的固定提示，平台 API 由 integration 实现。 */
export abstract class NotificationChannel {
  abstract channels(recipientId: string): Promise<string[]>;
  abstract send(
    channel: string,
    message: NotificationReference,
  ): Promise<string | null>;
}

export interface ApprovedLeave {
  instanceId: string;
  submissionId: string;
  applicantId: string;
  date: string;
  endDate?: string;
  orgId: string | null;
}
export interface WorkflowBusinessConsumer {
  type: string;
  approved(
    input: { eventKey: string; businessId: string; leave?: ApprovedLeave },
    manager: EntityManager,
  ): Promise<void>;
}

@Injectable()
export class NotificationBusinessRegistry {
  constructor(@Optional() private readonly sources?: BusinessSources) {}
  private readonly consumers = new Map<string, WorkflowBusinessConsumer>();
  register(consumer: WorkflowBusinessConsumer) {
    if (this.consumers.has(consumer.type))
      throw new Error('审批业务回调重复注册');
    this.consumers.set(consumer.type, consumer);
  }
  async approved(
    type: string,
    businessId: string,
    eventKey: string,
    manager: EntityManager,
    leave?: ApprovedLeave,
  ) {
    // 仅显式绑定的主表单产生考勤记录。
    if (type === 'form/submission') {
      if (!leave) return;
      type = 'attendance/leave';
    }
    const consumer = this.consumers.get(type);
    // 旧业务单据已通过审批事务回写，CMS 使用独立发布任务。
    if (
      !consumer &&
      (type === 'cms/content' ||
        type === 'order/test' ||
        type === 'purchasing/supplier' ||
        this.sources?.keepsSnapshot(type))
    )
      return;
    if (!consumer) throw new Error('审批业务回调尚未注册');
    await consumer.approved({ businessId, eventKey, leave }, manager);
  }
}
