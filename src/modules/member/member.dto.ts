import {
  IsString,
  IsInt,
  IsBoolean,
  IsIn,
  Matches,
  IsOptional,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
export class AccountRef {
  @ApiProperty() @Matches(/^[1-9]\d{0,19}$/) id!: string;
}
export class MemberState extends AccountRef {
  @ApiProperty() @IsInt() @Min(1) version!: number;
  @ApiProperty() @IsBoolean() enabled!: boolean;
}
export class RevokeDevice extends AccountRef {
  @ApiProperty() @Matches(/^[a-f0-9-]{36}$/) sessionId!: string;
}
export class ClientInput {
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @Matches(/^[1-9]\d{0,19}$/)
  id?: string;
  @ApiPropertyOptional()
  @ValidateIf((o) => !!o.id)
  @IsInt()
  @Min(1)
  version?: number;
  @ApiProperty() @Matches(/^[a-z][a-z0-9_-]{1,39}$/) code!: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(64) name!: string;
  @ApiProperty({ enum: ['web', 'app', 'mini'] })
  @IsIn(['web', 'app', 'mini'])
  channel!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[1-9]\d{0,19}$/)
  siteId?: string;
  @ApiProperty() @IsString() @MaxLength(260) origin!: string;
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiProperty() @IsBoolean() signup!: boolean;
  @ApiProperty() @Matches(/^(?:wx[a-zA-Z0-9]{16})?$/) appId!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-zA-Z0-9]{16,128}$/)
  appSecret?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^AC[a-fA-F0-9]{32}$/)
  sid?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-zA-Z0-9]{20,128}$/)
  token?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\+[1-9]\d{6,14}$/)
  sender?: string;
}
export class MemberDevice {
  @ApiProperty() sessionId!: string;
  @ApiProperty() client!: string;
  @ApiProperty() channel!: string;
  @ApiProperty() since!: string;
}
export class MemberOverview {
  @ApiProperty({ type: [String] }) bindings!: string[];
  @ApiProperty({ type: [MemberDevice] }) devices!: MemberDevice[];
}
export class PhoneInput {
  @ApiProperty() @Matches(/^\+[1-9]\d{6,14}$/) phone!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,3}$/)
  locale?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-f0-9-]{36}$/)
  binding?: string;
}
export class SmsInput extends PhoneInput {
  @ApiProperty() @IsString() @MaxLength(5000) proof!: string;
}
export class VerifyInput extends PhoneInput {
  @ApiProperty() @Matches(/^\d{6}$/) code!: string;
  @ApiProperty() @IsBoolean() consent!: boolean;
}
export class WxInput {
  @ApiProperty() @Matches(/^[A-Za-z0-9_-]{4,256}$/) code!: string;
  @ApiProperty() @Matches(/^[a-f0-9-]{36}$/) state!: string;
}
export class MemberProfile {
  @ApiProperty() @Matches(/\S/) @MaxLength(64) nickname!: string;
  @ApiProperty()
  @Matches(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,3}$/)
  locale!: string;
}
export class RefreshInput {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-f0-9-]{36}\.[a-f0-9]{64}$/)
  refreshToken?: string;
}
