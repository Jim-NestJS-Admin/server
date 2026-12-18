import { priceReviewLines } from './review-lines.js';
import { checkReviewer } from './node-hooks.js';
const config = {
  resource: 'items',
  quantity: 'qty',
  unitPrice: 'price',
  fields: ['name', 'qty', 'price'],
};
const row = {
  name: 'A',
  qty: 3,
  price: '0.10',
  secret: 'private',
  lineAmount: '999.99',
};
const price = (rows: unknown[]) => priceReviewLines(config, { items: rows });
it('只投影白名单，按分计算并忽略客户端小计', () => {
  const p = price([row, { ...row, price: '0.01' }]);
  expect(p.total).toBe('0.33');
  expect(JSON.parse(p.snapshot)[0]).toEqual({
    name: 'A',
    qty: '3',
    price: '0.10',
    lineAmount: '0.30',
  });
  expect(price(Array(200).fill(row))).toMatchObject({ total: '60.00' });
});
it('金额溢出、数量异常、隐藏字段和空明细均拒绝', () => {
  for (const rows of [
    [],
    Array(201).fill(row),
    ...[
      { price: '0.001' },
      { qty: 0 },
      { qty: 1.5 },
      { price: '-1' },
      { price: '99999999999999.99' },
      { _fieldState: { price: 'masked' } },
      { _fieldState: { name: 'hidden' } },
      { name: 'x'.repeat(262145) },
    ].map((patch) => [{ ...row, ...patch }]),
  ])
    expect(() => price(rows)).toThrow();
});
it('自审限制按办理人身份执行', () => {
  expect(() => checkReviewer('3', '3')).toThrow();
  expect(() => checkReviewer('3', '4')).not.toThrow();
});

it('非金额明细仅保留授权快照，半套核价配置拒绝', () => {
  const lines = { resource: 'items', fields: ['name'] };
  expect(priceReviewLines(lines, { items: [row] })).toEqual({
    snapshot: '[{"name":"A"}]',
    total: undefined,
  });
  expect(() =>
    priceReviewLines({ ...lines, quantity: 'qty' }, { items: [row] }),
  ).toThrow();
});
