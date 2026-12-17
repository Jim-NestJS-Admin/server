import { resolveModules } from './module-catalog.js';
import { runJim } from './jim.js';
it('依赖闭包有序、去重、未知与环失败', () => {
  expect(runJim(['modules', 'member,member'])).toMatchObject({
    order: ['cms', 'member'],
    added: ['cms'],
  });
  expect(() => resolveModules(['missing'])).toThrow();
  expect(() =>
    resolveModules(
      ['a'],
      [
        { id: 'a', requires: ['b'], description: '' },
        { id: 'b', requires: ['a'], description: '' },
      ],
    ),
  ).toThrow();
});
it('中英文指南只允许固定主题和有效偏移，计划不执行', () => {
  expect(runJim(['docs', '审批'])).toMatchObject({
    language: 'zh',
    results: expect.arrayContaining([
      expect.objectContaining({ id: 'approval' }),
    ]),
  });
  expect(runJim(['read', 'approval', '--lang', 'en'])).toMatchObject({
    text: expect.stringContaining('reviewLines'),
  });
  expect(() => runJim(['read', '../.env'])).toThrow();
  expect(() => runJim(['read', 'approval', '--offset', '-2'])).toThrow();
  expect(runJim(['plan', 'supplier'])).toMatchObject({
    installation: {
      mode: 'preview',
      steps: expect.arrayContaining([
        expect.objectContaining({
          id: 'contract',
          beforeClient: expect.stringContaining('Git'),
        }),
        expect.objectContaining({
          id: 'migrations',
          requiresConfirmation: true,
        }),
      ]),
    },
  });
});
