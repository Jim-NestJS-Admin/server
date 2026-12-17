import type { WorkflowTimeout } from '../dto/workflow.dto.js';
// 由原截止时间推导下一次提醒，扫描滞后时跳过已经错过的时段，避免重启后集中补发。
export function nextReminder(
  config: WorkflowTimeout,
  deadline: number,
  now: number,
): Date | null {
  if (
    config.action !== 'remind' ||
    !config.repeatCount ||
    !config.repeatMinutes
  )
    return null;
  const step = config.repeatMinutes * 60000;
  const index = Math.floor((now - deadline) / step) + 1;
  return index > 0 && index <= config.repeatCount
    ? new Date(deadline + index * step)
    : null;
}
