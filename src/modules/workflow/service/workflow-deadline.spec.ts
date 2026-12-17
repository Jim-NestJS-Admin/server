import { it, expect } from 'vitest';
import { nextReminder } from './workflow-deadline.js';
it('到期提醒后跳过错过的提醒，限制总次数', () => {
  const config = {
    minutes: 20,
    action: 'remind' as const,
    repeatCount: 2,
    repeatMinutes: 5,
  };
  expect(nextReminder(config, 0, 0)?.getTime()).toBe(300000);
  expect(nextReminder(config, 0, 450000)?.getTime()).toBe(600000);
  expect(nextReminder(config, 0, 600000)).toBeNull();
  expect(nextReminder({ ...config, action: 'supervisor' }, 0, 0)).toBeNull();
});
