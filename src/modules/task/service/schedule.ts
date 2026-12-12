import { CronExpressionParser } from 'cron-parser';
import { DateTime, IANAZone } from 'luxon';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type { ScheduleRule } from '../dto/schedule.dto.js';

const fail = (text: string): never => {
  throw crudErrors.badRequest(text);
};
const units = { second: 1000, minute: 60000, hour: 3600000, day: 86400000 };
const labels = { second: '秒', minute: '分钟', hour: '小时', day: '天' };
const week = ['', '一', '二', '三', '四', '五', '六', '日'];
export function describe(r: ScheduleRule) {
  const times = [...r.times].sort().join('、');
  const step = r.step === 1 ? '' : String(r.step);
  switch (r.mode) {
    case 'once':
      return r.start.replace('T', ' ');
    case 'interval':
      return (
        (r.afterFinish ? '完成后等待 ' : '每隔 ') +
        r.step +
        ' ' +
        labels[r.unit]
      );
    case 'daily':
      return '每' + step + '天 ' + times;
    case 'weekly':
      return (
        '每' +
        step +
        '周' +
        r.weekdays.map((d) => week[d]).join('、') +
        ' ' +
        times
      );
    case 'monthly':
      return (
        '每' +
        step +
        '月' +
        (r.ordinal
          ? '第' + r.ordinal + '个周' + week[r.weekdays[0]]
          : r.dates.map((d) => (d ? d + '日' : '末日')).join('、')) +
        ' ' +
        times
      );
    case 'cron':
      return 'Cron · ' + r.cron;
  }
}
export function schedule(r: ScheduleRule) {
  if (!IANAZone.isValidZone(r.zone)) fail('时区无效');
  const local = (s: string) => {
    const d = DateTime.fromISO(s, { zone: r.zone });
    if (!d.isValid || d.toFormat("yyyy-MM-dd'T'HH:mm:ss") !== s)
      fail('本地时间不存在');
    return d;
  };
  const anchor = local(r.start),
    start = anchor.toMillis(),
    end = r.end ? local(r.end).toMillis() : Infinity;
  if (end < start) fail('结束时间早于开始时间');
  if (r.afterFinish && r.mode !== 'interval') fail('仅固定间隔支持完成后计时');
  if (['daily', 'weekly', 'monthly'].includes(r.mode) && !r.times.length)
    fail('请选择执行时间');
  if (r.mode === 'weekly' && !r.weekdays.length) fail('请选择重复日期');
  if (
    r.mode === 'monthly' &&
    (r.ordinal ? r.weekdays.length !== 1 : !r.dates.length)
  )
    fail('请选择每月的日期或星期');
  const period = units[r.unit] * r.step;
  const times = [...r.times].sort().map((t) => t.split(':').map(Number));
  function calendar(from: number) {
    const current = DateTime.fromMillis(from, { zone: r.zone });
    const unit =
      r.mode === 'monthly' ? 'month' : r.mode === 'weekly' ? 'week' : 'day';
    const base = anchor.startOf(unit);
    const gap = Math.round(current.startOf(unit).diff(base, unit).get(unit));
    let cursor = base.plus({ [unit]: Math.floor(gap / r.step) * r.step });
    for (
      let i = 0;
      i < 100 && cursor.isValid && cursor.toMillis() <= end;
      i++, cursor = cursor.plus({ [unit]: r.step })
    ) {
      let days = [1];
      if (unit === 'week') days = [...r.weekdays].sort((a, b) => a - b);
      if (unit === 'month') {
        const max = cursor.daysInMonth!;
        days = r.ordinal
          ? [
              1 +
                ((r.weekdays[0] - cursor.weekday + 7) % 7) +
                7 * (r.ordinal - 1),
            ]
          : r.dates.map((d) => (d === 0 || (r.clamp && d > max) ? max : d));
        days = days.filter((d) => d <= max).sort((a, b) => a - b);
      }
      for (const d of days) {
        const day = cursor.plus({ days: d - 1 });
        for (const [hour, minute] of times) {
          const candidate = day.set({ hour, minute });
          // 夏令时跳过的本地时间不挪到另一个时刻，重复的墙上时间只触发一次。
          if (candidate.hour !== hour || candidate.minute !== minute) continue;
          const instant = candidate.getPossibleOffsets()[0].toMillis();
          if (instant >= from) return instant;
        }
      }
    }
    return Infinity;
  }
  function next(after: number, completed = false): Date | null {
    const from = Math.max(start, after + 1);
    if (from > end) return null;
    let value: number;
    switch (r.mode) {
      case 'once':
        value = from <= start ? start : Infinity;
        break;
      case 'interval':
        value =
          r.afterFinish && completed
            ? after + period
            : start + Math.ceil((from - start) / period) * period;
        break;
      case 'cron': {
        try {
          const pattern = r.cron.trim().replace(/\s+/g, ' ');
          if (
            !/^[0-9*/, -]+$/.test(pattern) ||
            ![5, 6].includes(pattern.split(' ').length)
          )
            return fail('请填写五或六段 Cron 表达式');
          value = CronExpressionParser.parse(pattern, {
            currentDate: new Date(from - 1),
            tz: r.zone,
          })
            .next()
            .getTime();
        } catch {
          return fail('Cron 表达式无效或无法产生执行日期');
        }
        break;
      }
      default:
        value = calendar(from);
    }
    return Number.isFinite(value) && value <= end && value < 253402300800000
      ? new Date(value)
      : null;
  }
  function preview(now = Date.now(), minimum = 10) {
    if (r.mode === 'interval' && period < minimum * 1000) fail('执行间隔过短');
    // Cron 的秒字段必须覆盖所有间距，不能只检查预览中的头几个时间点。
    if (r.mode === 'cron') {
      next(start - 1);
      const seconds = CronExpressionParser.parse(r.cron.trim(), { tz: r.zone })
        .fields.second.values;
      if (
        seconds.some(
          (s, i) => (seconds[i + 1] ?? seconds[0] + 60) - s < minimum,
        )
      )
        fail('Cron 执行间隔过短');
    }
    const dates: string[] = [];
    let cursor = now - 1;
    for (let i = 0; i < Math.min(r.limit ?? 5, 5); i++) {
      const date = next(cursor);
      if (!date) break;
      dates.push(date.toISOString());
      cursor = date.getTime();
    }
    return { summary: describe(r), dates };
  }
  return { next, preview, start, end };
}
export function nightly(): Readonly<ScheduleRule> {
  return {
    mode: 'daily',
    zone: 'Asia/Shanghai',
    start: '2020-01-01T00:00:00',
    times: ['02:00'],
    step: 1,
    unit: 'minute',
    afterFinish: false,
    weekdays: [],
    dates: [],
    ordinal: 0,
    clamp: false,
    cron: '',
  };
}
