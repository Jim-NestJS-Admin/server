import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { PassThrough } from 'node:stream';
import { setupLocalProject } from './local-setup.js';
import { askConnections } from './setup-local.js';
import { bootstrapCredentials } from './bootstrap-credentials.js';

const mocks = vi.hoisted(() => ({
  mysql: vi.fn(),
  query: vi.fn(),
  destroy: vi.fn(),
  redis: vi.fn(),
  ping: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock('mysql2/promise', () => ({ createConnection: mocks.mysql }));
vi.mock('ioredis', () => ({
  Redis: class {
    constructor(options: unknown) {
      mocks.redis(options);
    }
    on() {}
    async connect() {}
    ping = mocks.ping;
    disconnect = mocks.disconnect;
  },
}));

function fixture() {
  vi.clearAllMocks();
  mocks.mysql.mockResolvedValue({ query: mocks.query, destroy: mocks.destroy });
  mocks.query.mockResolvedValue([[]]);
  mocks.ping.mockResolvedValue('PONG');
  const root = mkdtempSync(join(tmpdir(), 'jim-setup-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['server', 'admin']) {
    mkdirSync(join(root, dir));
    writeFileSync(join(root, dir, 'package.json'), '{}');
  }
  const server = join(root, 'server');
  copyFileSync('.env.example', join(server, '.env.example'));
  return {
    server,
    backend: join(server, '.env'),
    frontend: join(root, 'admin/.env.local'),
  };
}

const answers = {
  DB_PORT: '13306',
  DB_USER: 'jim_dev',
  DB_PASSWORD: ' a#b="x" $ test ',
  REDIS_PORT: '16379',
  REDIS_PASSWORD: '',
};
const ask = async () => answers;

it('交互终端保留默认值，输入两端密码均不回显', async () => {
  const input = Object.assign(new PassThrough(), { isTTY: true });
  const output = Object.assign(new PassThrough(), { isTTY: true });
  const replies = ['', '', 'mysql-test-pass', '', 'redis-test-pass'];
  const result = askConnections(input, output);
  for (const reply of replies) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    input.write(reply + '\r');
  }
  expect(await result).toEqual({
    DB_USER: 'jim_admin',
    DB_PORT: '3306',
    DB_PASSWORD: replies[2],
    REDIS_PORT: '6379',
    REDIS_PASSWORD: replies[4],
  });
  const transcript = output.read().toString();
  expect(transcript).toContain('MySQL 密码');
  expect(transcript).toContain('Redis 密码');
  expect(transcript).not.toContain('test-pass');
});

it('现有 MySQL 和 Redis 仅检查表清单和 PING，保留特殊字符和空 Redis 密码', async () => {
  const { server, backend, frontend } = fixture();
  await setupLocalProject(server, ask, {});
  const source = readFileSync(backend, 'utf8');
  const env = parseEnv(source);
  expect(env).toMatchObject({
    ...answers,
    DB_NAME: 'jim_admin_local',
    NODE_ENV: 'development',
  });
  expect(source.match(/BOOTSTRAP_PASSWORD=/g)).toHaveLength(1);
  expect(bootstrapCredentials(env).password).toHaveLength(66);
  expect(env.AUTH_TOTP_KEY).not.toEqual(env.AUTH_JWT_SECRET);
  expect(mocks.mysql).toHaveBeenCalledWith(
    expect.objectContaining({
      user: answers.DB_USER,
      port: 13306,
      host: '127.0.0.1',
      password: answers.DB_PASSWORD,
    }),
  );
  expect(mocks.query).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sql: 'SHOW TABLES' }),
  );
  expect(mocks.destroy).toHaveBeenCalledOnce();
  expect(mocks.redis).toHaveBeenCalledWith(
    expect.objectContaining({
      host: '127.0.0.1',
      password: undefined,
      port: 16379,
    }),
  );
  expect(mocks.ping).toHaveBeenCalledOnce();
  expect(mocks.disconnect).toHaveBeenCalledOnce();
  expect(parseEnv(readFileSync(frontend, 'utf8'))).toEqual({
    VITE_PORT: '8851',
    VITE_ADMIN_PROXY_TARGET: 'http://127.0.0.1:3000',
  });
});

it('全新 Compose 离线生成独立凭据且不重写已有配置', async () => {
  const { server, backend, frontend } = fixture();
  await setupLocalProject(server, undefined, {});
  const current = readFileSync(backend, 'utf8');
  const env = parseEnv(current);
  const secrets = [
    env.DB_PASSWORD,
    env.MYSQL_ROOT_PASSWORD,
    env.REDIS_PASSWORD,
    env.AUTH_JWT_SECRET,
    env.AUTH_TOTP_KEY,
  ];
  expect(secrets.every((s) => /^[a-f0-9]{64}$/.test(s ?? ''))).toBe(true);
  expect(new Set(secrets).size).toBe(secrets.length);
  expect(existsSync(frontend)).toBe(true);
  await expect(setupLocalProject(server, ask, {})).rejects.toThrow('已存在');
  expect(readFileSync(backend, 'utf8')).toBe(current);
  expect(mocks.mysql).not.toHaveBeenCalled();
  expect(mocks.redis).not.toHaveBeenCalled();
});

it('前端已有配置时不创建后端文件，也不询问凭据', async () => {
  const { server, frontend, backend } = fixture();
  writeFileSync(frontend, 'untouched');
  const prompt = vi.fn(ask);
  await expect(setupLocalProject(server, prompt, {})).rejects.toThrow('已存在');
  expect(prompt).not.toHaveBeenCalled();
  expect(existsSync(backend)).toBe(false);
  expect(readFileSync(frontend, 'utf8')).toBe('untouched');
});

it.each(['mysql', 'redis', 'occupied'])(
  '检查失败时不生成文件或回显凭据 %s',
  async (mode) => {
    const { server, backend, frontend } = fixture();
    if (mode === 'mysql')
      mocks.mysql.mockRejectedValueOnce(new Error(answers.DB_PASSWORD));
    if (mode === 'redis')
      mocks.ping.mockRejectedValueOnce(new Error(answers.DB_PASSWORD));
    if (mode === 'occupied') mocks.query.mockResolvedValueOnce([[{}]]);
    const result = setupLocalProject(server, ask, {});
    await expect(result).rejects.toThrow(/MySQL|Redis|独立空库/);
    await expect(result).rejects.not.toThrow(answers.DB_PASSWORD);
    expect(existsSync(backend) || existsSync(frontend)).toBe(false);
  },
);

it('生产环境、外部覆盖、无效端口及换行注入在联网前拒绝', async () => {
  const { server, backend, frontend } = fixture();
  for (const env of [{ NODE_ENV: 'production' }, { DB_HOST: 'remote.invalid' }])
    await expect(setupLocalProject(server, ask, env)).rejects.toThrow();
  for (const update of [
    { DB_PORT: '65536' },
    { DB_PASSWORD: 'a\nNODE_ENV=production' },
    { DB_PASSWORD: '' },
  ])
    await expect(
      setupLocalProject(server, async () => ({ ...answers, ...update }), {}),
    ).rejects.toThrow();
  expect(mocks.mysql).not.toHaveBeenCalled();
  expect(mocks.redis).not.toHaveBeenCalled();
  expect(existsSync(backend) || existsSync(frontend)).toBe(false);
});
