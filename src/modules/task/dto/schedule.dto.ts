import { ApiProperty as P, ApiPropertyOptional as O } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
  IsDefined,
  IsObject,
} from 'class-validator';

const modes = [
  'once',
  'interval',
  'daily',
  'weekly',
  'monthly',
  'cron',
] as const;
const units = ['second', 'minute', 'hour', 'day'] as const;
const optional = () => ValidateIf((_o, v) => v !== undefined);
export class ScheduleRule {
  @P({ enum: modes }) @IsIn(modes) mode!: (typeof modes)[number];
  @P() @IsString() @MaxLength(70) zone!: string;
  @P({ description: '指定时区的本地起点' })
  @Matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/)
  start!: string;
  @O() @optional() @Matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/) end?: string;
  @O() @optional() @IsInt() @Min(1) @Max(1000000) limit?: number;
  @P() @IsInt() @Min(1) @Max(9999) step!: number;
  @P({ enum: units }) @IsIn(units) unit!: (typeof units)[number];
  @P() @IsBoolean() afterFinish!: boolean;
  @P({ type: [String] })
  @IsArray()
  @ArrayMaxSize(24)
  @ArrayUnique()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { each: true })
  times!: string[];
  @P({ type: [Number] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays!: number[];
  @P({ type: [Number], description: '0 表示月末' })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(32)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(31, { each: true })
  dates!: number[];
  @P() @IsInt() @Min(0) @Max(5) ordinal!: number;
  @P() @IsBoolean() clamp!: boolean;
  @P() @IsString() @MaxLength(120) cron!: string;
}
export class PlanInput {
  @O() @optional() @Matches(/^[1-9]\d{0,19}$/) id?: string;
  @O() @optional() @IsInt() @Min(1) version?: number;
  @P() @IsString() @Matches(/\S/) @MaxLength(64) name!: string;
  @P() @IsString() @MaxLength(48) kind!: string;
  @P({ type: ScheduleRule })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ScheduleRule)
  rule!: ScheduleRule;
  @P() @IsBoolean() enabled!: boolean;
  @P({ enum: ['skip', 'once'] }) @IsIn(['skip', 'once']) missed!:
    'skip' | 'once';
  @P({ enum: ['skip', 'parallel'] }) @IsIn(['skip', 'parallel']) overlap!:
    'skip' | 'parallel';
  @P() @IsInt() @Min(0) @Max(5) retries!: number;
  @P() @IsInt() @Min(5) @Max(86400) retryDelay!: number;
  @P() @IsInt() @Min(5) @Max(3600) timeout!: number;
  @P() @IsBoolean() notify!: boolean;
}
export class PlanRef {
  @P() @Matches(/^[1-9]\d{0,19}$/) id!: string;
  @P() @IsInt() @Min(1) version!: number;
}
export class PlanDetail extends PlanInput {
  @P() declare id: string;
  @P() declare version: number;
}
export class PlanResult {
  @P() id!: string;
}
export class SchedulePreview {
  @P() summary!: string;
  @P({ type: [String] }) dates!: string[];
}
export class JobOption {
  @P() kind!: string;
  @P() title!: string;
  @P() minSeconds!: number;
  @P() parallel!: boolean;
}
export class JobOptions {
  @P({ type: [JobOption] }) items!: JobOption[];
}
export class QueueStats {
  @P() queued!: number;
  @P() running!: number;
  @P() failed!: number;
  @P() succeeded!: number;
  @P() skipped!: number;
}
