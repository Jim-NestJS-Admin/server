import { lstat, readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { release, serviceName, sourceName } from './definition.js';

// 地址只来自本机私有清单。禁止凭据、路径和重定向，跨机必须使用 HTTPS。
export function validOrigin(value: string) {
  try {
    const url = new URL(value);
    return (
      url.origin === value &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    );
  } catch {
    return false;
  }
}
export const serviceSecret = z.string().regex(/^[a-f0-9]{64}$/);
const slot = serviceName.refine((n) => n !== 'local');
const entry = z
  .strictObject({
    source: sourceName,
    secret: serviceSecret,
    active: serviceName,
    previous: serviceName,
    targets: z.record(
      slot,
      z.strictObject({
        origin: z.string().refine(validOrigin),
        version: release,
      }),
    ),
  })
  .refine(
    (e) =>
      Object.keys(e.targets).length <= 16 &&
      [e.active, e.previous].every(
        (key) => key === 'local' || Object.hasOwn(e.targets, key),
      ),
  );
const schema = z.strictObject({ services: z.record(serviceName, entry) });
export type ServiceEntry = z.infer<typeof entry>;
export type ServiceConfig = z.infer<typeof schema>;

export function validateServiceConfig(raw: unknown): ServiceConfig {
  const checked = schema.safeParse(raw);
  if (!checked.success) throw Error('独立服务清单格式错误');
  return checked.data;
}
export async function readPrivateText(path: string) {
  if (!isAbsolute(path)) throw Error('需要绝对路径');
  const file = await lstat(path);
  if (
    !file.isFile() ||
    file.size > 65536 ||
    file.nlink !== 1 ||
    (process.platform !== 'win32' && (file.mode & 0o077) !== 0)
  )
    throw Error('需要运维专用普通文件');
  return (
    await readFile(path, { encoding: 'utf8', signal: AbortSignal.timeout(500) })
  )
    .replace(/^\uFEFF/, '')
    .trim();
}
export async function readServiceConfig(path: string): Promise<ServiceConfig> {
  const file = path === '.env.services.json' ? resolve(path) : path;
  const text = await readPrivateText(file);
  try {
    return validateServiceConfig(JSON.parse(text));
  } catch {
    throw Error('独立服务清单格式错误');
  }
}
