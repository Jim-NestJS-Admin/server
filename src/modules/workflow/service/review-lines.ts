import { crudErrors } from '../../../core/crud/crud.errors.js';
export interface ReviewLines {
  readonly resource: string;
  readonly fields: readonly string[];
  readonly quantity?: string;
  readonly unitPrice?: string;
}
const amount = (n: bigint) =>
  (n / 100n).toString() + '.' + String(n % 100n).padStart(2, '0');

/** 从 CRUD 授权后的子表投影核价，始终以分运算，快照只包含显式声明的列。 */
export function priceReviewLines(config: ReviewLines, children: unknown) {
  const rows = (children as Record<string, unknown> | undefined)?.[
    config.resource
  ];
  if (!Array.isArray(rows) || !rows.length || rows.length > 200)
    throw crudErrors.badRequest('请填写 1 到 200 行审批明细');
  let total = 0n;
  const lines = rows.map((input: Record<string, unknown>, i) => {
    const states = input._fieldState as Record<string, string> | undefined;
    const row: Record<string, string> = {};
    for (const k of config.fields) {
      const v = input[k];
      if (
        !Object.hasOwn(input, k) ||
        ['hidden', 'masked'].includes(states?.[k] ?? '') ||
        (typeof v !== 'string' && typeof v !== 'number') ||
        !String(v).trim()
      )
        throw crudErrors.badRequest(
          '审批明细第 ' + (i + 1) + ' 行字段不可读取或为空',
        );
      row[k] = String(v);
    }
    if (config.quantity === undefined && config.unitPrice === undefined)
      return row;
    if (!config.quantity || !config.unitPrice)
      throw crudErrors.badRequest('数量和单价必须成对配置');
    const qty = row[config.quantity] ?? '',
      price = row[config.unitPrice] ?? '';
    if (!/^[1-9]\d{0,9}$/.test(qty) || !/^\d{1,14}(?:\.\d{1,2})?$/.test(price))
      throw crudErrors.badRequest(
        '审批明细第 ' + (i + 1) + ' 行需填写正整数数量和非负两位小数单价',
      );
    const [units, decimals = ''] = price.split('.');
    const cents = BigInt(qty) * BigInt(units + decimals.padEnd(2, '0'));
    total += cents;
    if (total > 9999999999999999n)
      throw crudErrors.badRequest('单据总额超出可保存范围');
    return { ...row, lineAmount: amount(cents) };
  });
  const snapshot = JSON.stringify(lines);
  if (Buffer.byteLength(snapshot) > 256 * 1024)
    throw crudErrors.badRequest('审批明细过长，请精简后重试');
  return { snapshot, total: config.quantity ? amount(total) : undefined };
}
