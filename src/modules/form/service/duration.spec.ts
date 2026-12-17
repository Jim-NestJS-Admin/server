import { automaticDuration } from './duration.js';
import { parseFormDesigner, validateFormValues } from './form-rules.js';
import { matchesCondition } from '../../workflow/service/workflow-plan.js';

const period = {
  start: '2026-12-18',
  end: '2026-12-21',
  automatic: 2,
  adjusted: 1.5,
  total: 1.5,
  reason: '首日上午在岗',
};
function definition(adjustable = true, mode = 'weekdays') {
  return parseFormDesigner({
    schemaVersion: 1,
    rule: [
      {
        field: 'leave',
        type: 'duration',
        title: '请假',
        props: { mode, adjustable },
        $required: true,
      },
    ],
  });
}
it('自然日含首尾，工作日排除周末，小时跨日按墙上时间', () => {
  expect(automaticDuration('calendar', period.start, period.end)).toBe(4);
  expect(automaticDuration('weekdays', period.start, period.end)).toBe(2);
  expect(automaticDuration('weekdays', '2026-12-19', '2026-12-20')).toBe(0);
  expect(automaticDuration('weekdays', '2026-12-14', '2026-12-27')).toBe(10);
  expect(automaticDuration('calendar', '2024-02-28', '2024-03-01')).toBe(3);
  expect(
    automaticDuration('hours', '2026-03-08 01:30', '2026-03-08 03:00'),
  ).toBe(1.5);
  expect(
    automaticDuration('hours', '2026-12-31 22:30', '2027-01-01 01:15'),
  ).toBe(2.75);
  expect(
    automaticDuration('calendar', '2026-02-29', '2026-03-01'),
  ).toBeUndefined();
  expect(
    automaticDuration('hours', '2026-12-20 11:00', '2026-12-20 11:00'),
  ).toBeUndefined();
});
it('同一时长字段的调整影响条件，不能伪造计算值、审批值或附加属性', () => {
  validateFormValues(definition(), { leave: period });
  for (const patch of [
    { automatic: 4 },
    { total: 2 },
    { adjusted: 1.2, total: 1.2 },
    { reason: '  ' },
    { end: '2026-11-01' },
    { other: 1 },
  ])
    expect(() =>
      validateFormValues(definition(), { leave: { ...period, ...patch } }),
    ).toThrow();
  expect(() => definition(true, 'eval')).toThrow();
  expect(() =>
    validateFormValues(definition(false), { leave: period }),
  ).toThrow();
  expect(
    matchesCondition(
      { source: 'field', field: 'leave', operator: 'lt', value: 2 },
      { leave: period },
      null,
      [],
    ),
  ).toBe(true);
});
