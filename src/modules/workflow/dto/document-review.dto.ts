import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Matches, Min } from 'class-validator';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';

export class OrderReviewBody {
  @ApiProperty() @Matches(ID_PATTERN) id!: string;
  @ApiProperty() @Min(1) @IsInt() version!: number;
  @ApiProperty() @Matches(ID_PATTERN) definitionId!: string;
}
export class OrderReviewPlan {
  @ApiProperty({ type: String, nullable: true }) definitionId!: string | null;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: Number, nullable: true }) revision!: number | null;
}
export class OrderReviewReceipt {
  @ApiProperty() instanceId!: string;
}
