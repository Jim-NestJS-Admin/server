import type { DetailColumnDto } from '../dto/form.dto.js';

// 只收原始单元格。按分计算，任何客户端提供的小计或合计都会作为未知列被拒绝。
export function validateRows(
  rows: unknown[],
  columns: DetailColumnDto[],
  issue: (path: string, message: string) => void,
) {
  const keys = new Set(columns.map((c) => c.field));
  let total = 0n;
  rows.forEach((raw, i) => {
    const prefix = `第 ${i + 1} 行`;
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      ![Object.prototype, null].includes(
        Object.getPrototypeOf(raw) as object | null,
      )
    ) {
      issue(String(i), prefix + '必须为明细对象');
      return;
    }
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).some((key) => !keys.has(key)))
      issue(String(i), prefix + '存在未定义的列');
    let quantity = 0n,
      cents = 0n,
      filled = false;
    for (const column of columns) {
      const key = column.field,
        value = Object.hasOwn(row, key) ? row[key] : null;
      const error = (reason: string) =>
        issue(i + '.' + key, prefix + ' · ' + column.title + ' ' + reason);
      if (
        value == null ||
        value === '' ||
        (typeof value === 'string' && !value.trim())
      ) {
        if (column.required) error('不能为空');
        continue;
      }
      filled = true;
      if (column.kind === 'text') {
        if (typeof value !== 'string' || value.length > 200)
          error('只允许最多 200 个字符');
      } else if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        Math.abs(value) > 100000000
      ) {
        error('必须为绝对值不超过一亿的数字');
      } else if (column.kind === 'quantity') {
        if (!Number.isInteger(value) || value < 1 || value > 99999)
          error('应为 1 至 99999 的整数');
        else quantity = BigInt(value);
      } else if (column.kind === 'price') {
        if (value < 0 || Number(value.toFixed(2)) !== value)
          error('应为非负数，最多两位小数');
        else cents = BigInt(value.toFixed(2).replace('.', ''));
      }
    }
    if (!filled) issue(String(i), prefix + '不能为空行');
    total += quantity * cents;
  });
  return total;
}
