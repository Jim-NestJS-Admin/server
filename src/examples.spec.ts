import { vi } from 'vitest';

it('生产隐藏测试订单和表单引用，保留原有迁移清单', async () => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  try {
    const { examples, migrationExamples } = await import('./examples.js');
    const { plugins } = await import('./core/plugins.js');
    const { businessSources } =
      await import('./modules/form/service/business-sources.js');
    expect(examples).toEqual(migrationExamples.filter((id) => id !== 'order'));
    expect(plugins.allows('order:test:page')).toBe(false);
    expect(businessSources.has('order/test')).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
