/** 仅渠道能证明未发出或明确拒绝时使用，网络异常仍按未知结果处理。 */
export class DeliveryFailure extends Error {
  constructor(
    readonly outcome: 'unsent' | 'rejected',
    message: string,
  ) {
    super(message);
  }
}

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
  /** 仅在接收端保证同一投递键去重时声明支持。 */
  supportsIdempotency?(channel: string): boolean;
  abstract send(
    channel: string,
    message: NotificationReference,
    deliveryKey?: string,
  ): Promise<string | null>;
}
