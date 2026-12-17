import { toolset, visibility, expose } from './mcp-visibility.js';
it('不同请求隔离可见动作，撤销后不保留上一次工具', () => {
  const a = {},
    b = {};
  const release = expose(a, [
    { action: 'page', read: true, resource: 'purchase.order' },
  ]);
  expose(b, [{ action: 'add', read: false, resource: 'supply.request' }]);
  expect(visibility(a)?.tools.has('query')).toBe(true);
  expect(visibility(a)?.tools.has('create')).toBe(false);
  expect(visibility(b)?.tools.has('create')).toBe(true);
  expect(visibility(b)?.tools.has('query')).toBe(false);
  release();
  expect(visibility(a)).toBeUndefined();
  expect(
    toolset([
      { action: 'document', read: true, resource: 'workflow.instance' },
    ]).tools.has('workflow.compare_submissions'),
  ).toBe(true);
});
