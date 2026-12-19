// 显式选择一次性项目，普通 CI 不要求仓库中存在生成后的设备巡检模块。
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const { DB_HOST, REDIS_HOST, DB_NAME, DB_TEST_NAME } = process.env;
if (
  !existsSync('../jim-project.json') ||
  !existsSync('src/modules/equipment/inspection.jim.json') ||
  DB_HOST !== '127.0.0.1' ||
  REDIS_HOST !== '127.0.0.1' ||
  !/^inspection\w*_test$/.test(DB_TEST_NAME ?? '') ||
  DB_TEST_NAME === DB_NAME
)
  throw Error(
    '仅允许已登记巡检的临时导出项目，请显式设置本机独立 MySQL、Redis 和 inspection 开头的专用 _test 库',
  );
const result = spawnSync(
  process.execPath,
  [
    'node_modules/vitest/vitest.mjs',
    'run',
    '--config',
    'vitest.config.e2e.ts',
    'test/stage6-smoke.e2e-spec.ts',
    '-t',
    'T218|T226',
  ],
  { stdio: 'inherit', env: { ...process.env, JIM_INSPECTION_E2E: '1' } },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
