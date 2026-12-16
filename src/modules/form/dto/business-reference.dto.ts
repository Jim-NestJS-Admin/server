import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ReferenceConfig {
  @ApiProperty() @IsString() @MaxLength(96) source!: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  fields!: string[];
}
export class ReferenceSearch extends ReferenceConfig {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  keyword?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  page?: number;
}
export class ReferenceRead extends ReferenceConfig {
  @ApiProperty() @IsString() @MaxLength(64) value!: string;
}
export class ReferenceColumn {
  @ApiProperty() key!: string;
  @ApiProperty() label!: string;
  @ApiProperty() live!: boolean;
}
export class ReferenceSource {
  @ApiProperty() source!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ type: [ReferenceColumn] }) columns!: ReferenceColumn[];
}
export class ReferenceSources {
  @ApiProperty({ type: [ReferenceSource] }) list!: ReferenceSource[];
}
export class ReferenceRow {
  @ApiProperty() value!: string;
  @ApiProperty() changed!: boolean;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  cells!: Record<string, string>;
}
export class ReferenceResult {
  @ApiProperty({ type: [ReferenceRow] }) list!: ReferenceRow[];
  @ApiProperty() total!: number;
  @ApiProperty() size!: number;
}
