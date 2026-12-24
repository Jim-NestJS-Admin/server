import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  Max,
  Min,
} from 'class-validator';
import { SUPPORTED } from '../upload-formats.js';
export class UploadPolicySaveBody {
  @ApiProperty({ minimum: 1, maximum: 1024 })
  @IsInt()
  @Min(1)
  @Max(1024)
  maxMiB!: number;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SUPPORTED.length)
  @ArrayUnique()
  @IsIn(SUPPORTED, { each: true })
  extensions!: string[];
}
export class UploadPolicyInfo {
  @ApiProperty() maxMiB!: number;
  @ApiProperty({ type: [String] }) extensions!: string[];
  @ApiProperty({ type: [String] }) supported!: string[];
}
