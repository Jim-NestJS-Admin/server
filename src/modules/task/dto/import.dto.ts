import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, IsBase64 } from 'class-validator';

export class ImportResource {
  @ApiProperty() @IsString() @MaxLength(128) resource: string;
}
export class ImportFile extends ImportResource {
  @ApiProperty()
  @IsString()
  @MaxLength(2796204)
  @IsBase64()
  workbookBase64: string;
}
export class ImportSubmit extends ImportFile {
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) digest: string;
}
export class ImportReference extends ImportResource {
  @ApiProperty() @Matches(/^[1-9]\d{0,19}$/) id: string;
}
export class ImportDownload {
  @ApiProperty() workbookBase64: string;
}
export class ImportProblem {
  @ApiProperty() line: number;
  @ApiProperty() field: string;
  @ApiProperty() reason: string;
}
export class ImportPreview {
  @ApiProperty() total: number;
  @ApiProperty() invalid: number;
  @ApiProperty() digest: string;
  @ApiProperty({ type: [String] }) headers: string[];
  @ApiProperty({
    type: 'array',
    items: { type: 'array', items: { type: 'string' } },
  })
  sample: string[][];
  @ApiProperty({ type: [ImportProblem] }) issues: ImportProblem[];
  @ApiPropertyOptional() report?: string;
}
export class ImportReceipt {
  @ApiProperty() id: string;
  @ApiProperty() state: string;
  @ApiProperty() total: number;
  @ApiProperty() processed: number;
  @ApiProperty() failed: number;
  @ApiProperty({ type: [ImportProblem] }) issues: ImportProblem[];
}
export class ImportHistory {
  @ApiProperty({ type: [ImportReceipt] }) list: ImportReceipt[];
}
