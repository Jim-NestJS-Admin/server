import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
export class DeliveryState {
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
