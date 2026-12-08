import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
} from 'class-validator';
import {
  socialPlatforms,
  type SocialPlatform,
} from '../entity/social-login.entity.js';

export class SocialPlatformBody {
  @ApiProperty({ enum: socialPlatforms })
  @IsIn(socialPlatforms)
  platform!: SocialPlatform;
}

export class SocialConfigBody extends SocialPlatformBody {
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,100}$/)
  companyId!: string;
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,100}$/)
  clientId!: string;
  @ApiProperty() @IsString() @Length(1, 255) origin!: string;
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional({ writeOnly: true })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  secret?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) version?: number;
}

export class SocialAppView extends SocialPlatformBody {
  @ApiProperty() companyId!: string;
  @ApiProperty() clientId!: string;
  @ApiProperty() origin!: string;
  @ApiProperty() callback!: string;
  @ApiProperty() bindCallback!: string;
  @ApiProperty() enabled!: boolean;
  @ApiProperty() version!: number;
}

export class SocialAppsResult {
  @ApiProperty({ type: [SocialAppView] }) list!: SocialAppView[];
}

export class SocialOptionsResult {
  @ApiProperty({ enum: socialPlatforms, isArray: true })
  platforms!: SocialPlatform[];
  @ApiProperty() legacyWecom!: boolean;
}

export class SocialSavedResult {
  @ApiProperty() ok!: boolean;
}

export class SocialBindingView extends SocialPlatformBody {
  @ApiProperty() enabled!: boolean;
  @ApiProperty() linked!: boolean;
  @ApiProperty() directoryManaged!: boolean;
}

export class SocialBindingsResult {
  @ApiProperty({ type: [SocialBindingView] }) list!: SocialBindingView[];
}

export class SocialStartBody extends SocialPlatformBody {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() embedded?: boolean;
}

export class SocialStartResult {
  @ApiProperty() url!: string;
}

export class SocialExchangeBody extends SocialPlatformBody {
  @ApiProperty() @Matches(/^[A-Za-z0-9_-]{43}$/) state!: string;
  @ApiProperty() @IsString() @Length(1, 1024) code!: string;
}
