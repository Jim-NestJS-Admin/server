import { ApiProperty } from '@nestjs/swagger';
export class CodeTimeZoneItem {
  @ApiProperty() value!: string;
  @ApiProperty() labelZh!: string;
  @ApiProperty() labelEn!: string;
  @ApiProperty() common!: boolean;
}
export class CodeTimeZoneResult {
  @ApiProperty({ type: [CodeTimeZoneItem] }) list!: CodeTimeZoneItem[];
}
