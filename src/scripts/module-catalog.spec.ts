import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profile } from './profile.js';
import { resolveModules } from './module-catalog.js';
import { runJim } from './jim.js';
it('完整保留清单需要新鲜摘要，会员自动保留 CMS，重复应用无变更', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(
      join(dir, 'src/examples.ts'),
      "export const selected: readonly string[] = ['file'];",
    );
    const preview = profile(dir, ['member']);
    expect(preview.added).toEqual(['cms']);
    expect(preview).toMatchObject({
      runtimeVerified: false,
      fileCenter: { endpoints: false, internalStorage: true },
    });
    expect(profile(dir).fileCenter.endpoints).toBe(true);
    expect(preview.disabled).toContain('file');
    expect(() => profile(dir, [], preview.digest)).toThrow(/预览/);
    expect(profile(dir, ['member'], preview.digest).applied).toBe(true);
    expect(profile(dir, ['member']).changed).toBe(false);
    expect(() => profile(dir, ['member'], preview.digest)).toThrow(/预览/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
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
