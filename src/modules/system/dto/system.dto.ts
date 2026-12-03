import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateIf,
  Length,
  Matches,
  Min,
} from 'class-validator';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';

export class CreateSystemUser {
  @ApiProperty() @Matches(/^[a-z][a-z0-9_.-]{2,63}$/) username: string;
  @ApiProperty({
    writeOnly: true,
    description: '初始密码，按普通用户密码规则检查',
  })
  @IsString()
  password: string;
  @ApiProperty() @IsString() @Length(1, 100) nickname: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Matches(ID_PATTERN)
  defaultOrgId?: string | null;
}
export class ResetSystemPassword {
  @ApiProperty({ type: String }) @Matches(ID_PATTERN) id: string;
  @ApiProperty() @IsInt() @Min(1) version: number;
  @ApiProperty({ writeOnly: true }) @IsString() password: string;
}
export class ChangeSystemPassword {
  @ApiProperty() @IsInt() @Min(1) version: number;
  @ApiProperty({ writeOnly: true }) @IsString() oldPassword: string;
  @ApiProperty({ writeOnly: true }) @IsString() password: string;
}
export class ChangeSystemAvatar {
  @ApiProperty() @IsInt() @Min(1) version: number;
  @ApiProperty({ type: String, nullable: true })
  @ValidateIf((_object, value) => value !== null)
  @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true })
  @MaxLength(500)
  avatar: string | null;
}
export const SELF_AVATAR_PATH = '/admin/system/user/avatar';
export const MAX_AVATAR_BYTES = 256 * 1024;

export class UploadSystemAvatar {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version: number;
}

export class UpdateSystemProfile {
  @ApiProperty() @IsInt() @Min(1) version: number;
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  nickname: string;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Matches(/^[^\p{Cc}\p{Cs}]+$/u)
  fullName?: string | null;
  @ApiProperty({ type: String, nullable: true })
  @ValidateIf((_object, value) => value !== null)
  @IsEmail()
  @MaxLength(254)
  email: string | null;
  @ApiProperty({ type: String, nullable: true })
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @Matches(/^\+?[0-9][0-9 ()-]{5,24}$/)
  phone: string | null;
  @ApiProperty({ type: String, nullable: true })
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(250)
  bio: string | null;
}

export class SystemMutationResult {
  @ApiProperty({ type: String }) id: string;
}
export class SystemSelfAccount {
  @ApiProperty({ type: String }) id: string;
  @ApiProperty() username: string;
  @ApiProperty() nickname: string;
  @ApiProperty({ type: String, nullable: true }) fullName: string | null;
  @ApiProperty({ type: String, nullable: true }) email: string | null;
  @ApiProperty({ type: String, nullable: true }) phone: string | null;
  @ApiProperty({ type: String, nullable: true }) bio: string | null;
  @ApiProperty({ type: String, nullable: true }) avatar: string | null;
  @ApiProperty() version: number;
}
