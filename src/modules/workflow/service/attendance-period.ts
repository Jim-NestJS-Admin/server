import type {
  WorkflowInstance,
  WorkflowOutbox,
} from '../entity/workflow-runtime.entity.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
export function attendancePeriod(
  instance: WorkflowInstance,
  submission: () => string,
  values: Record<string, unknown>,
): WorkflowOutbox['attendance'] {
  const { attendanceDateField: start, attendanceEndDateField: end } =
    instance.designer;
  if (!start) return null;
  const readDate = (field: string) => {
    const date = values[field];
    if (
      typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      date < '1000-01-01'
    )
      throw crudErrors.badRequest('请填写有效的考勤日期');
    return date;
  };
  const period = values[start];
  if (
    period &&
    typeof period === 'object' &&
    'automatic' in period &&
    'start' in period &&
    'end' in period &&
    typeof period.start === 'string' &&
    typeof period.end === 'string'
  ) {
    return {
      date: period.start.slice(0, 10),
      endDate: period.end.slice(0, 10),
      applicantId: instance.applicantId,
      submissionId: submission(),
      orgId: instance.applicantOrgId,
    };
  }
  const date = readDate(start);
  const endDate = end ? readDate(end) : undefined;
  if (endDate && endDate < date)
    throw crudErrors.badRequest('请假结束日期不能早于开始日期');
  return {
    date,
    ...(endDate ? { endDate } : {}),
    applicantId: instance.applicantId,
    submissionId: submission(),
    orgId: instance.applicantOrgId,
  };
}
