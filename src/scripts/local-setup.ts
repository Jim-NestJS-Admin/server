import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { validateEnv } from '../core/config/env.validation.js';
import { assertDevelopmentTool } from './development-context.js';
import { localChecks } from './project-doctor.js';

export type LocalConnections = {
  DB_PORT: string;
  DB_USER: string;
  DB_PASSWORD: string;
  REDIS_PORT: string;
  REDIS_PASSWORD: string;
};

export class LocalSetupError extends Error {}

// 先检查两端，避免覆盖已有配置，或在另一项目的目录中生成文件。
export function checkLocalTargets(root: string) {
  for (const dir of ['server', 'admin']) {
    if (
      !lstatSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(join(root, dir, 'package.json'), {
        throwIfNoEntry: false,
      })?.isFile()
    )
      throw new LocalSetupError(
        '请在同一父目录准备 server 和 admin 两个源码目录',
      );
  }
  for (const target of [
    'server/.env',
    'admin/.env',
    'admin/.env.local',
    'admin/.env.development',
    'admin/.env.development.local',
  ]) {
    if (lstatSync(join(root, target), { throwIfNoEntry: false }))
      throw new LocalSetupError(
        `${target} 已存在。已保留原配置，请检查已有项目，不要重复初始化`,
      );
  }
}

function quote(value: string) {
  if (!/[\r\n\0]/.test(value)) {
    for (const mark of ["'", '"', '`']) {
      if (value.includes(mark) || (mark === '"' && /\\[rn]/.test(value)))
        continue;
      const encoded = mark + value + mark;
      if (parseEnv('VALUE=' + encoded).VALUE === value) return encoded;
    }
  }
  throw new LocalSetupError(
    '账号或密码无法安全写入 .env，请使用单行、可加引号的值',
  );
}

export function prepareLocalSetup(root: string, connection?: LocalConnections) {
  const secret = () => randomBytes(32).toString('hex');
  const settings: Record<string, string> = {
    DB_HOST: '127.0.0.1',
    DB_NAME: 'jim_admin_local',
    DB_PASSWORD: secret(),
    MYSQL_ROOT_PASSWORD: secret(),
    REDIS_HOST: '127.0.0.1',
    REDIS_PASSWORD: secret(),
    REDIS_KEY_PREFIX: 'jna-' + secret().slice(0, 10) + ':',
    AUTH_JWT_SECRET: secret(),
    AUTH_TOTP_KEY: secret(),
    BOOTSTRAP_USERNAME: 'admin',
    BOOTSTRAP_PASSWORD: 'A1' + secret(),
    AUTH_ADMIN_ORIGINS: 'http://localhost:8851,http://127.0.0.1:8851',
  };
  if (connection) {
    if (!connection.DB_PASSWORD)
      throw new LocalSetupError('MySQL 密码不能为空');
    for (const port of [connection.DB_PORT, connection.REDIS_PORT]) {
      if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)
        throw new LocalSetupError('端口应为 1 到 65535 的整数');
    }
    settings.DB_PORT = connection.DB_PORT;
    settings.DB_USER = quote(connection.DB_USER);
    settings.DB_PASSWORD = quote(connection.DB_PASSWORD);
    settings.REDIS_PORT = connection.REDIS_PORT;
    settings.REDIS_PASSWORD = quote(connection.REDIS_PASSWORD);
    settings.MYSQL_ROOT_PASSWORD = '';
  }
  const template = readFileSync(join(root, 'server/.env.example'), 'utf8');
  const env =
    template
      .split(/\r?\n/)
      .filter(
        (line) =>
          !Object.hasOwn(
            settings,
            line.split('=')[0].trim().replace(/^#\s*/, ''),
          ),
      )
      .concat(Object.entries(settings).map(([k, v]) => k + '=' + v))
      .join('\n') + '\n';
  const config = validateEnv(parseEnv(env));
  if (config.NODE_ENV !== 'development' || config.PORT !== 3000)
    throw new LocalSetupError('请核对 .env.example 中的开发环境和默认端口');
  return {
    config,
    save() {
      checkLocalTargets(root);
      const options = { mode: 0o600, flag: 'wx' };
      writeFileSync(
        join(root, 'admin/.env.local'),
        'VITE_PORT=8851\nVITE_ADMIN_PROXY_TARGET=http://127.0.0.1:3000\n',
        options,
      );
      writeFileSync(join(root, 'server/.env'), env, options);
    },
  };
}

export function localSetup(root: string) {
  prepareLocalSetup(root).save();
}

/** 配置现有服务时只读检查。新 Compose 环境离线生成凭据，不启动容器。 */
export async function setupLocalProject(
  server: string,
  prompt?: () => Promise<LocalConnections>,
  env = process.env,
) {
  if (basename(server) !== 'server')
    throw new LocalSetupError('请在 server 目录执行');
  const root = dirname(server);
  checkLocalTargets(root);
  assertDevelopmentTool(server, false, env);
  if (env.NODE_ENV === 'test')
    throw new LocalSetupError('请在 development 环境配置本机开发项目');
  if (
    Object.keys(env).some((key) =>
      /^(DB_|MYSQL_ROOT_PASSWORD$|REDIS_|BOOTSTRAP_|AUTH_|VITE_ADMIN_PROXY_TARGET$|PORT$)/i.test(
        key,
      ),
    )
  )
    throw new LocalSetupError(
      '发现可能覆盖本地配置的进程环境变量，请在干净的开发终端重试',
    );
  const prepared = prepareLocalSetup(root, await prompt?.());
  if (prompt) {
    const failed = (await localChecks(server, prepared.config)).filter(
      (check) => check.status !== 'pass',
    );
    if (failed.length)
      throw new LocalSetupError(failed.map((check) => check.hint).join('\n'));
  }
  prepared.save();
}
