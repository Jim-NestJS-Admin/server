import { z } from 'zod';
import { crudErrors } from '../../../core/crud/crud.errors.js';

// 输入只接受沿现有 document 接口重新授权、重新投影的快照，不能直接传数据库实体。
const document = z.object({
  instance: z.object({ businessType: z.string().min(1) }),
  businessVersionId: z.string().regex(/^[1-9]\d{0,19}$/),
  businessSnapshot: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean()]),
  ),
});
export function compareSubmissions(previous: unknown, current: unknown) {
  const a = document.safeParse(previous),
    b = document.safeParse(current);
  if (
    !a.success ||
    !b.success ||
    a.data.instance.businessType !== b.data.instance.businessType ||
    a.data.businessVersionId !== b.data.businessVersionId
  )
    throw crudErrors.notFound();
  const left = a.data.businessSnapshot,
    right = b.data.businessSnapshot;
  const changes = Object.keys(left)
    .filter(
      (k) =>
        k !== '_reviewLines' && Object.hasOwn(right, k) && left[k] !== right[k],
    )
    .map((field) => ({ field, previous: left[field], current: right[field] }));
  const rows = (value: unknown) =>
    z
      .array(z.record(z.string(), z.unknown()))
      .max(200)
      .parse(JSON.parse(String(value)));
  // 无稳定行标识时不根据名称、位置或价格配对。
  const lines =
    left._reviewLines && right._reviewLines
      ? {
          mode: 'side-by-side' as const,
          previous: rows(left._reviewLines),
          current: rows(right._reviewLines),
        }
      : undefined;
  const money = /^\d{1,14}\.\d{2}$/;
  let delta: string | undefined;
  if (
    lines &&
    money.test(String(left.reviewTotal)) &&
    money.test(String(right.reviewTotal))
  ) {
    const cents = (v: unknown) => BigInt(String(v).replace('.', ''));
    const diff = cents(right.reviewTotal) - cents(left.reviewTotal);
    const abs = diff < 0n ? -diff : diff;
    delta =
      (diff < 0n ? '-' : '') +
      String(abs / 100n) +
      '.' +
      String(abs % 100n).padStart(2, '0');
  }
  return {
    source: a.data.instance.businessType,
    changes,
    ...(lines ? { lines } : {}),
    ...(delta !== undefined ? { delta } : {}),
  };
}
