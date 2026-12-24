import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  readModuleConfig,
  validateModuleConfig,
} from '../core/module-runtime/config.js';
import {
  readServiceConfig,
  validateServiceConfig,
  type ServiceConfig,
  type ServiceEntry,
} from '../core/services/config.js';

export const serviceFile = '.env.services.json';
export const moduleFile = '.env.modules.json';
export type RuntimeKind = 'service' | 'module';
export function manifestFile(kind: RuntimeKind) {
  return kind === 'module' ? moduleFile : serviceFile;
}

export async function readManifest(
  root: string,
  kind: RuntimeKind = 'service',
): Promise<ServiceConfig | null> {
  const path = resolve(root, manifestFile(kind));
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
  )
    throw Error('服务清单必须是私有普通文件');
  // 两种清单独立校验。仅在 CLI 内部复用相同的部署目标结构。
  if (kind === 'module')
    return { services: (await readModuleConfig(path)).modules };
  return readServiceConfig(path);
}

export function publicService(name: string, entry: ServiceEntry) {
  return {
    name,
    source: entry.source,
    active: entry.active,
    targets: Object.fromEntries(
      Object.entries(entry.targets).map(([key, target]) => [
        key,
        { version: target.version },
      ]),
    ),
  };
}

export type RouteAction = 'remote' | 'local';
export function nextRoute(entry: ServiceEntry, action: RouteAction) {
  const target = action === 'remote' ? 'blue' : 'local';
  if (
    (target !== 'local' && !Object.hasOwn(entry.targets, target)) ||
    target === entry.active ||
    (action === 'remote' && entry.active !== 'local')
  )
    throw Error('部署目标不存在或已经选用');
  return target;
}

// Windows 的 mode 不控制文件访问权限。仅在新建且内容为空的临时文件上关闭继承。
export function protectFile(file: string) {
  if (process.platform !== 'win32') return;
  const root = process.env.SystemRoot;
  if (!root) throw Error('无法定位系统目录');
  execFileSync(
    join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$ErrorActionPreference='Stop'
     $path=$env:JIM_PRIVATE_FILE
     $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
     $acl=[System.Security.AccessControl.FileSecurity]::new()
     $acl.SetAccessRuleProtection($true,$false)
     $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'))
     [IO.File]::SetAccessControl($path,$acl)
     $actual=[IO.File]::GetAccessControl($path)
     $rules=$actual.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])
     if(!$actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or
        $rules[0].AccessControlType -ne 'Allow'){exit 1}`,
    ],
    {
      windowsHide: true,
      timeout: 10000,
      stdio: 'ignore',
      env: { SystemRoot: root, JIM_PRIVATE_FILE: file },
    },
  );
}

// 探测与原子替换在同一把排他锁内，锁已存在时由运维核查，不强抢。
export async function replaceManifest(
  root: string,
  before: ServiceConfig | null,
  after: ServiceConfig,
  verify: () => Promise<void>,
  kind: RuntimeKind = 'service',
) {
  const target = resolve(root, manifestFile(kind));
  const config =
    kind === 'module'
      ? validateModuleConfig({ modules: after.services })
      : validateServiceConfig(after);
  const content = JSON.stringify(config, null, 2) + '\n';
  if (Buffer.byteLength(content) > 65536) throw Error('清单超出限制');
  const lock = target + '.lock';
  const handle = await open(lock, 'wx', 0o600);
  try {
    const unchanged = async () => {
      if (
        JSON.stringify(await readManifest(root, kind)) !==
        JSON.stringify(before)
      )
        throw Error('服务清单发生变化');
    };
    await unchanged();
    const tmp = target + '.' + randomUUID() + '.tmp';
    const file = await open(tmp, 'wx', 0o600);
    try {
      try {
        protectFile(tmp);
        await file.writeFile(content);
        await file.sync();
      } finally {
        await file.close();
      }
      await verify();
      await unchanged();
      await rename(tmp, target);
    } finally {
      await unlink(tmp).catch(() => undefined);
    }
  } finally {
    await handle.close();
    await unlink(lock);
  }
}
