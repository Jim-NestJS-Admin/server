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
