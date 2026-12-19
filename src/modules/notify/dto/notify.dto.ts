import { ApiProperty } from '@nestjs/swagger';
import { Matches, IsInt, IsIn, Min } from 'class-validator';
export class DeliveryState {
  @ApiProperty({ type: String, nullable: true }) deliveryId!: string | null;
  @ApiProperty() version!: number;
  @ApiProperty() channel!: string;
  @ApiProperty() status!: string;
  @ApiProperty() attempts!: number;
  @ApiProperty({ type: String, nullable: true }) retryAt!: string | null;
}
export class DeliveryPage {
  @ApiProperty({ type: [DeliveryState] }) rows!: DeliveryState[];
}
export class NotifyReadBody {
  @ApiProperty({ description: '本人消息编号' })
  @Matches(/^[1-9]\d{0,19}$/)
  id!: string;
}
export class DeliveryReviewBody extends NotifyReadBody {
  @ApiProperty()
  @Matches(/^[1-9]\d{0,19}$/)
  deliveryId!: string;
  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;
  @ApiProperty({
    enum: ['received', 'missing', 'stop'],
    description: '已收到、确认未收到并请求重试、停止投递',
  })
  @IsIn(['received', 'missing', 'stop'])
  resolution!: 'received' | 'missing' | 'stop';
}
export class NotifyReadResult {
  @ApiProperty() id!: string;
}
export class NotifyUnreadResult {
  @ApiProperty() count!: number;
}
export class NotifyReadAllResult {
  @ApiProperty({ description: '本次标为已读的消息数' })
  count!: number;
}
