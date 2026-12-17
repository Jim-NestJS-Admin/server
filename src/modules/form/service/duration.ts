import type { DurationRule } from '../dto/form.dto.js';

export interface Period {
  start: string;
  end: string;
  automatic: number;
  total: number;
  adjusted?: number;
  reason?: string;
}

// 使用填报的日历时间，避免 Node 与浏览器本地时区、夏令时造成差异。
function stamp(value: unknown, hours: boolean) {
  if (
    typeof value !== 'string' ||
    !(
      hours ? /^[1-9]\d{3}-\d\d-\d\d \d\d:\d\d$/ : /^[1-9]\d{3}-\d\d-\d\d$/
    ).test(value)
  )
    return NaN;
  const iso = hours
    ? value.replace(' ', 'T') + ':00.000Z'
    : value + 'T00:00:00.000Z';
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso
    ? time
    : NaN;
}

export function automaticDuration(
  mode: DurationRule['mode'],
  start: unknown,
  end: unknown,
) {
  const hours = mode === 'hours';
  const a = stamp(start, hours),
    b = stamp(end, hours);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a || (hours && b === a))
    return;
  if (hours) return Math.round((b - a) / 36000) / 100;
  const days = (b - a) / 86400000 + 1;
  if (mode === 'calendar') return days;
  let count = Math.floor(days / 7) * 5;
  const mondayIndex = (new Date(a).getUTCDay() + 6) % 7;
  for (let i = 0; i < days % 7; i++) if ((mondayIndex + i) % 7 < 5) count++;
  return count;
}

export function durationIssue(rule: DurationRule, value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (k) =>
        !['start', 'end', 'automatic', 'adjusted', 'reason', 'total'].includes(
          k,
        ),
    )
  )
    return '时长格式错误';
  const { start, end, automatic, adjusted, reason, total } = value as Period;
  const calculated = automaticDuration(rule.mode, start, end);
  if (calculated === undefined) return '请检查起止日期和时间';
  if (automatic !== calculated || total !== (adjusted ?? calculated))
    return '时长已变化，请重新计算';
  if (adjusted === undefined)
    return reason !== undefined ? '未调整时长不能提交原因' : undefined;
  if (
    !rule.adjustable ||
    !Number.isFinite(adjusted) ||
    adjusted <= 0 ||
    adjusted === calculated ||
    adjusted > 100000000 ||
    (rule.mode === 'hours'
      ? Number(adjusted.toFixed(2)) !== adjusted
      : !Number.isInteger(adjusted * 2))
  )
    return '调整值无效，天数以半天为单位，小时最多两位小数';
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 300)
    return '调整时长须填写原因，最多300字';
}
