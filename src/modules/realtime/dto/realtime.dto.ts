import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, Max, Min, IsUUID } from 'class-validator';
export class RealtimeConfig {
  @ApiProperty() @IsBoolean() enabled: boolean = false;
  @ApiProperty() @IsBoolean() messages: boolean = true;
  @ApiProperty() @IsBoolean() approvals: boolean = true;
  @ApiProperty() @IsBoolean() tasks: boolean = true;
  @ApiProperty() @IsBoolean() reconnect: boolean = true;
  @ApiProperty() @IsInt() @Min(10) @Max(60) heartbeat: number = 30;
  @ApiProperty() @IsInt() @Min(0) version: number = 0;
}
export class RealtimeStatus {
  @ApiProperty() running!: boolean;
  @ApiProperty() subscribed!: boolean;
  @ApiProperty() connections!: number;
}
export class TestPush {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') connectionId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') requestId!: string;
}
export class PushAccepted {
  @ApiProperty() accepted!: boolean;
}
export class SocketTicket {
  @ApiProperty() connectionId!: string;
  @ApiProperty() ticket!: string;
  @ApiProperty() reconnect!: boolean;
  @ApiProperty() messages!: boolean;
  @ApiProperty() approvals!: boolean;
}
