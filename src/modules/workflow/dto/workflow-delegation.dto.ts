import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Min, Matches, IsBoolean } from 'class-validator';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
export class DelegationView {
  @ApiProperty() version!: number;
  @ApiPropertyOptional() delegateId?: string;
  @ApiPropertyOptional() startsAt?: number;
  @ApiPropertyOptional() endsAt?: number;
}
export class DelegationBody {
  @ApiProperty() @IsInt() @Min(0) version!: number;
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional() @IsOptional() @Matches(ID_PATTERN) delegateId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() startsAt?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() endsAt?: number;
}
