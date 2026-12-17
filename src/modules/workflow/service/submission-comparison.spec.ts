import { compareSubmissions } from './submission-comparison.js';
const doc = (total: string, id = '7') => ({
  instance: { businessType: 'supply/request' },
  businessVersionId: id,
  businessSnapshot: { reviewTotal: total, _reviewLines: '[{"item":"A4"}]' },
});
it('只比较共同可见字段，不推断行身份，金额按分计算', () => {
  const old = doc('175.00');
  const result = compareSubmissions(
    { ...old, businessSnapshot: { ...old.businessSnapshot, hidden: '秘密' } },
    doc('146.50'),
  );
  expect(result.delta).toBe('-28.50');
  expect(result.lines?.mode).toBe('side-by-side');
  expect(JSON.stringify(result)).not.toContain('hidden');
  expect(
    compareSubmissions(doc('99999999999999.99'), doc('99999999999999.98'))
      .delta,
  ).toBe('-0.01');
});
it('拒绝不同来源、主单或缺少任一投影', () => {
  const current = doc('1.00');
  for (const other of [
    null,
    doc('1.00', '17'),
    { ...current, instance: { businessType: 'other/request' } },
    { ...current, businessSnapshot: undefined },
  ])
    expect(() => compareSubmissions(other, current)).toThrow();
});
