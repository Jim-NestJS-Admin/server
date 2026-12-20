import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertDevelopmentTool,
  assertJimCommand,
} from './development-context.js';

describe('开发工具环境限制', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'jim-mode-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('命令和文件中任一生产标识均阻止执行，允许只读部署检查', () => {
    writeFileSync(join(root, '.env'), 'NODE_ENV="production"\n');
    for (const args of [
      ['sync', '--apply=abc'],
      ['profile', 'none'],
      ['rollback', 'head'],
      ['init', 'app', '--apply'],
      ['delivery', '--local', 'abc'],
      ['benchmark', '3000'],
      ['verify'],
      ['runtime', '--live'],
    ])
      expect(() => assertJimCommand(args, root)).toThrow(/NODE_ENV/);
    expect(() => assertJimCommand(['deployment'], root)).not.toThrow();
    expect(() => assertJimCommand(['runtime'], root)).not.toThrow();
    expect(readdirSync(root)).toEqual(['.env']);
  });
  it('未知环境不能写入，隔离副本允许执行，干净检出可离线预览', () => {
    expect(() => assertDevelopmentTool(root, false, {})).not.toThrow();
    expect(() => assertDevelopmentTool(root, true, {})).toThrow(/NODE_ENV/);
    for (const mode of ['production', 'staging', '', 'unknown'])
      expect(() =>
        assertDevelopmentTool(root, false, { NODE_ENV: mode }),
      ).toThrow(/NODE_ENV/);
    for (const mode of ['development', 'test'])
      expect(() =>
        assertDevelopmentTool(root, true, { NODE_ENV: mode }),
      ).not.toThrow();
    writeFileSync(join(root, '.env.test.local'), 'NODE_ENV=production');
    expect(() =>
      assertDevelopmentTool(root, true, { NODE_ENV: 'test' }, [
        '.env.test.local',
      ]),
    ).toThrow(/NODE_ENV/);
  });
});
