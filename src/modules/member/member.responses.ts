import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MemberProfile } from './member.dto.js';
export class LoginOptions {
  @ApiProperty() name!: string;
  @ApiProperty() signup!: boolean;
  @ApiProperty() sms!: boolean;
  @ApiProperty() wechat!: boolean;
}
export class SmsChallenge {
  @ApiProperty({ type: 'object', additionalProperties: true })
  parameters!: Record<string, unknown>;
  @ApiProperty() signature!: string;
}
export class SmsReceipt {
  @ApiProperty() retryAfter!: number;
  @ApiProperty() expiresIn!: number;
}
export class MemberTokens {
  @ApiProperty() accessToken!: string;
  @ApiProperty() expiresIn!: number;
  @ApiPropertyOptional({
    description: '仅 APP 和小程序。网站使用同源 HttpOnly Cookie',
  })
  refreshToken?: string;
}
export class WechatStart {
  @ApiProperty() state!: string;
  @ApiPropertyOptional() url?: string;
}
export class PendingBinding {
  @ApiProperty() requiresPhone!: boolean;
  @ApiProperty() binding!: string;
}
export class BoundResult {
  @ApiProperty() bound!: boolean;
}
export class MyProfile extends MemberProfile {
  @ApiProperty() id!: string;
  @ApiProperty({ description: '脱敏手机号' }) phone!: string;
  @ApiProperty() wechat!: boolean;
}
export class SignOut {
  @ApiProperty() revoked!: number;
}
