import { schedule, nightly } from './schedule.js';
import type { ScheduleRule } from '../dto/schedule.dto.js';
const make = (fields: Partial<ScheduleRule>) =>
  schedule({
    ...nightly(),
    zone: 'UTC',
    start: '2026-01-01T09:00:00',
    ...fields,
  });
const at = Date.parse('2026-01-01T09:00:00Z');
it('固定间隔按起点对齐或按完成时刻计算', () => {
  for (const afterFinish of [true, false]) {
    const clock = make({ mode: 'interval', afterFinish, step: 10 });
    expect(clock.next(at + 180000, true)?.getTime()).toBe(
      at + (afterFinish ? 13 : 10) * 60000,
    );
  }
});
it('多时点、隔周星期和月末不会重复', () => {
  expect(
    make({ times: ['19:00', '09:00'], limit: 2 }).preview(at).dates,
  ).toEqual(['2026-01-01T09:00:00.000Z', '2026-01-01T19:00:00.000Z']);
  expect(
    make({ mode: 'weekly', step: 2, weekdays: [1] })
      .next(at)
      ?.toISOString(),
  ).toBe('2026-01-12T02:00:00.000Z');
  expect(
    make({ mode: 'monthly', dates: [0, 31], clamp: true, limit: 2 }).preview(at)
      .dates,
  ).toEqual(['2026-01-31T02:00:00.000Z', '2026-02-28T02:00:00.000Z']);
  expect(
    make({ mode: 'monthly', ordinal: 2, weekdays: [1] })
      .next(at)
      ?.toISOString(),
  ).toBe('2026-01-12T02:00:00.000Z');
  expect(make({ mode: 'monthly', dates: [31] }).preview(at).dates[1]).toContain(
    '2026-03-31',
  );
});
it('单次计划、结束边界与时区正确', () => {
  expect(
    make({ mode: 'once', zone: 'Asia/Shanghai' })
      .next(at - 86400000)
      ?.toISOString(),
  ).toBe('2026-01-01T01:00:00.000Z');
  expect(make({ mode: 'once' }).next(at)).toBeNull();
  expect(make({ end: '2026-01-01T09:00:00' }).next(at)).toBeNull();
  expect(() => make({ zone: 'invalid' })).toThrow();
  expect(
    make({ zone: 'America/New_York' })
      .next(Date.parse('2026-03-08T06:59Z'))
      ?.toISOString(),
  ).toBe('2026-03-09T06:00:00.000Z');
});
it('Cron 校验与预览不接受无效表达式和过高频率', () => {
  expect(make({ mode: 'cron', cron: '0 0 2 * * *' }).preview(at).dates[0]).toBe(
    '2026-01-02T02:00:00.000Z',
  );
  for (const cron of ['invalid', '* * * * * *', '0 0 0 31 2 *'])
    expect(() => make({ mode: 'cron', cron }).preview(at)).toThrow();
});
