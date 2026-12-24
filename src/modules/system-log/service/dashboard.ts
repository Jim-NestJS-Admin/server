import { Injectable } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, Matches, IsInt, Max, Min } from 'class-validator';
import { BaseService } from '../../../core/crud/base.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { rawVisibleToAll } from '../../../core/field-perm/field-policy.js';
import {
  SystemLoginLog,
  SystemOperationLog,
} from '../entity/system-log.entity.js';

export class DashboardRange {
  @ApiProperty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  start: string;
  @ApiProperty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  end: string;
  @ApiProperty() @IsInt() @Min(-720) @Max(840) offset: number;
}
class Rank {
  @ApiProperty() resource: string;
  @ApiProperty() count: number;
}
export class DashboardSeries {
  @ApiProperty() available: boolean;
  @ApiProperty() today: number;
  @ApiProperty() yesterday: number;
  @ApiProperty({ type: [Number] }) daily: number[];
  @ApiProperty({ type: [Rank] }) ranking: Rank[];
}
const day = 86400000;
export function bounds(
  { start, end, offset }: DashboardRange,
  now = Date.now(),
) {
  const shift = offset * 60000;
  const today = Math.floor((now + shift) / day) * day;
  const first = Date.parse(start),
    last = Date.parse(end);
  if (
    !Number.isFinite(first + last) ||
    first > last ||
    last > today ||
    last - first > 30 * day ||
    first < Date.UTC(1970, 0, 1)
  )
    throw crudErrors.badRequest('请选择截至今天的连续 1 至 31 天');
  return { first, last, today, shift };
}
class AuditSeries<
  T extends SystemLoginLog | SystemOperationLog,
> extends BaseService<T> {
  async summary(range: DashboardRange): Promise<DashboardSeries> {
    const { first, last, today, shift } = bounds(range);
    const auth = this.crud.authz.get();
    const visible = (key: string) =>
      auth &&
      rawVisibleToAll(auth, this.meta.permPrefix, this.meta.entity, key);
    const login = this.meta.entity === SystemLoginLog;
    if (
      !visible('createdAt') ||
      (login && !['event', 'success', 'username'].every(visible))
    )
      return {
        available: false,
        today: 0,
        yesterday: 0,
        daily: [],
        ranking: [],
      };
    const from = new Date(first - shift),
      until = new Date(last + day - shift),
      previous = new Date(today - day - shift),
      now = new Date();
    const base = () =>
      this.select(this.crud.dataSource.manager, 'page').andWhere(
        'e.createdAt <= :now',
        { now },
      );
    const q = base().andWhere(
      '((e.createdAt >= :from AND e.createdAt < :until) OR e.createdAt >= :previous)',
      { from, until, previous },
    );
    if (login)
      q.andWhere('e.event = :event AND e.success = 1', { event: 'login' });
    const bucket =
      "DATE_FORMAT(TIMESTAMPADD(MINUTE, :offset, e.createdAt), '%Y-%m-%d')";
    const rows = await q
      .select(bucket, 'bucket')
      .setParameter('offset', range.offset)
      .addSelect(login ? 'COUNT(DISTINCT e.username)' : 'COUNT(*)', 'amount')
      .groupBy('bucket')
      .getRawMany<{ bucket: string; amount: string }>();
    const byDay = new Map(rows.map((row) => [row.bucket, Number(row.amount)]));
    const get = (d: number) =>
      byDay.get(new Date(d).toISOString().slice(0, 10)) ?? 0;
    const ranking: Rank[] = [];
    if (!login && visible('resource')) {
      const top = await base()
        .andWhere('e.createdAt >= :from AND e.createdAt < :until', {
          from,
          until,
        })
        .select('e.resource', 'resource')
        .addSelect('COUNT(*)', 'amount')
        .groupBy('e.resource')
        .orderBy('amount', 'DESC')
        .addOrderBy('e.resource', 'ASC')
        .limit(5)
        .getRawMany<{ resource: string; amount: string }>();
      for (const row of top)
        ranking.push({ resource: row.resource, count: Number(row.amount) });
    }
    return {
      available: true,
      today: get(today),
      yesterday: get(today - day),
      daily: Array.from({ length: (last - first) / day + 1 }, (_, i) =>
        get(first + i * day),
      ),
      ranking,
    };
  }
}
@Injectable()
export class LoginSeries extends AuditSeries<SystemLoginLog> {}
@Injectable()
export class OperationSeries extends AuditSeries<SystemOperationLog> {}
