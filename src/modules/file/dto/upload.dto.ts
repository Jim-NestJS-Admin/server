import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Matches, Min } from 'class-validator';

export class UploadStart {
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @Matches(/^[a-z0-9]{1,10}$/)
  extension?: string;

  @ApiProperty({ type: String })
  @Matches(/^[0-9a-f]{64}$/)
  sha256: string;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  bytes: number;
}

export class UploadSession {
  @ApiProperty({ type: String })
  @IsUUID('4')
  uploadId: string;
}

export class UploadPart extends UploadSession {
  @ApiProperty({ type: Number })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number;

  @ApiProperty({ type: String })
  @Matches(/^[0-9a-f]{64}$/)
  checksum: string;
}

export class UploadProgress extends UploadSession {
  @ApiProperty({ type: Number }) offset: number;
  @ApiProperty({ type: Number }) partSize: number;
}
