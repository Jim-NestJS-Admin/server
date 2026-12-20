import { randomBytes } from 'node:crypto';
import { assertDevelopmentTool } from './src/scripts/development-context.js';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { resolveTestDatabase } from './test/support/test-database.js';

// 端到端测试连真实 MySQL 的测试库（<DB_NAME>_test，compose 首次启动时建好）。
// 账号、密码、端口和开发一样从 .env 读；这里只把库名换成测试库，并允许测试环境自动建表。
assertDevelopmentTool(process.cwd(), true, process.env, [
  '.env',
  '.env.local',
  '.env.test',
  '.env.test.local',
]);
const fileEnv = loadEnv('test', process.cwd(), '');
// 不是独立测试库（不以 _test 结尾、或和应用库同名）就在这里直接失败，不会连库、建表或删数据
const testDb = resolveTestDatabase({
  appDb: process.env.DB_NAME ?? fileEnv.DB_NAME,
  testDb: process.env.DB_TEST_NAME ?? fileEnv.DB_TEST_NAME,
});

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: process.env.LOG_LEVEL ?? 'silent',
      DB_NAME: testDb,
      DB_SYNCHRONIZE: 'true',
      // Redis 和开发共用同一个服务，测试只用自己的前缀，清理时也只删这个前缀下的键
      APP_ROLE: 'all',
      SHARED_FILE_ROOT: '',
      SHARED_VOLUME_ID: '',
      REDIS_KEY_PREFIX: `jna-test:${testDb}:`,
      // 测试会在一分钟里发很多请求：IP 总闸调高；接口级限流的计数随 clearTestRedis 清掉
      RATE_LIMIT_IP_PER_MINUTE: '100000',
      AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
      AUTH_ADMIN_ORIGINS: 'http://localhost:8848',
      // 不继承开发机认证器密钥和退出通知地址，相关用例自行注入本次夹具。
      AUTH_TOTP_KEY: '',
      OAUTH_LOGOUT_TARGETS: '',
    },
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // 各测试文件共用一个测试库，串行执行，避免自动建表互相打架
    fileParallelism: false,
  },
});
