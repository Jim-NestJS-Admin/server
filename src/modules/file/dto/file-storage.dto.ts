import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  providers,
  type StorageProvider,
} from '../entity/file-storage.entity.js';
export class StorageSaveBody {
  @ApiProperty({ enum: [...providers] })
  @IsIn(providers)
  provider!: StorageProvider;
  @ApiProperty() @IsInt() @Min(0) @Max(4294967294) revision!: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  region?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  bucket?: string;
  @ApiPropertyOptional({ writeOnly: true })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  secretId?: string;
  @ApiPropertyOptional({ writeOnly: true })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  secretKey?: string;
}
export class StorageInfo {
  @ApiProperty({ enum: [...providers] }) provider!: StorageProvider;
  @ApiProperty() revision!: number;
  @ApiProperty() region!: string;
  @ApiProperty() bucket!: string;
  @ApiProperty() encryptionReady!: boolean;
}
