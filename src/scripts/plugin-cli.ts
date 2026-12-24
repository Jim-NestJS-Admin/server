import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import {
  pluginManifest,
  pluginSize,
  signPlugin,
  type PluginManifest,
} from '../core/plugins/format.js';
import { protectFile } from './service-manifest.js';

const help = [
  'pnpm jim plugin create <id> <new-directory>',
  'pnpm jim plugin check <plugin.json>',
  'pnpm jim plugin build <plugin.json> <build.json>',
  'pnpm jim plugin keygen <new-private-directory>',
  'pnpm jim plugin sign <build.json> <absolute-signing.pem> <new-package.jim>',
];
const limit = pluginSize;

function location(root: string, input: string, suffix = '') {
  if (
    !input ||
    input.startsWith('-') ||
    !input.endsWith(suffix) ||
    /[\0\r\n]/.test(input) ||
    /^[/\\]{2}/.test(input) ||
    input.replace(/^[A-Za-z]:[/\\]/, '').includes(':')
  )
    throw Error();
  const path = resolve(root, input);
  if (realpathSync(dirname(path)) !== dirname(path)) throw Error();
  return path;
}

function read(path: string, privateKey = false) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size > limit ||
    (privateKey && process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
  )
    throw Error();
  const fd = openSync(path, 'r');
  try {
    const file = fstatSync(fd);
    if (
      file.dev !== stat.dev ||
      file.ino !== stat.ino ||
      file.size > limit ||
      file.nlink !== 1
    )
      throw Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(fd));
  } finally {
    closeSync(fd);
  }
}

function writeNew(path: string, value: string, privateKey = false) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    if (privateKey) protectFile(path);
    writeFileSync(fd, value, 'utf8');
  } finally {
    closeSync(fd);
  }
}

// 文件引用只存在于开发声明。合并后交给运行时的同一套契约，永不导入或运行 JS。
function load(file: string, merge: boolean) {
  const source: unknown = JSON.parse(read(file));
  if (merge) {
    const { resources } = z
      .object({ resources: z.array(z.record(z.string(), z.unknown())).max(12) })
      .parse(source);
    let total = 0;
    for (const item of resources)
      for (const key of ['validate', 'page'] as const) {
        const ref = key + 'File';
        if (!Object.hasOwn(item, ref)) continue;
        const name = item[ref];
        if (
          Object.hasOwn(item, key) ||
          typeof name !== 'string' ||
          typeof item.key !== 'string' ||
          !/^[a-z][a-z0-9]{1,19}$/.test(item.key) ||
          name !== item.key + '.' + key + '.js'
        )
          throw new PluginAdvice(
            '资源脚本须与声明同目录，文件名为 资源名.validate.js 或 资源名.page.js，不能同时提供内联脚本',
          );
        const content = read(join(dirname(file), name));
        item[key] = content;
        total += Buffer.byteLength(content);
        if (total > limit) throw Error();
        delete item[ref];
      }
    return pluginManifest.parse({ ...(source as object), resources });
  }
  return pluginManifest.parse(source);
}

function scaffold(id: string): PluginManifest {
  return pluginManifest.parse({
    id,
    title: '履约订单',
    version: '1.0.0',
    resources: [
      {
        key: 'order',
        title: '履约订单',
        fields: [
          { key: 'orderNo', title: '订单号', type: 'string', required: true },
          { key: 'quantity', title: '数量', type: 'integer', required: true },
          { key: 'remark', title: '备注', type: 'string', required: false },
        ],
        search: ['orderNo', 'remark'],
      },
    ],
  });
}

function summary(manifest: PluginManifest) {
  return {
    valid: true,
    id: manifest.id,
    version: manifest.version,
    resources: manifest.resources.map((r) => r.key),
    runtimeVerified: false,
  };
}
function serialized(manifest: PluginManifest) {
  const text = JSON.stringify(manifest, null, 2) + '\n';
  // 预留外层格式和 Ed25519 签名的字节数，避免只检查未编码 JSON。
  const payload = Buffer.from(JSON.stringify(manifest)).toString('base64');
  if (
    Buffer.byteLength(text) > limit ||
    Buffer.byteLength(
      JSON.stringify({
        format: 'jim.plugin.v1',
        payload,
        signature: Buffer.alloc(64).toString('base64'),
      }),
    ) > limit
  )
    throw new PluginAdvice('插件包超过 700 KiB');
  return text;
}
class PluginAdvice extends Error {}

export function pluginCommand(args: string[], root: string) {
  const [cmd, a, b, c] = args;
  if (!args.length || (cmd === '--help' && args.length === 1)) return { help };
  try {
    if (cmd === 'create' && args.length === 3) {
      const manifest = scaffold(a);
      const dir = location(root, b);
      mkdirSync(dir, { mode: 0o700 });
      writeNew(join(dir, 'plugin.json'), serialized(manifest));
      return { ...summary(manifest), created: true };
    }
    if (cmd === 'keygen' && args.length === 2) {
      const dir = location(root, a);
      mkdirSync(dir, { mode: 0o700 });
      const pair = generateKeyPairSync('ed25519');
      writeNew(
        join(dir, 'signing.pem'),
        pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
        true,
      );
      writeNew(
        join(dir, 'verify.pem'),
        pair.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      );
      return {
        created: true,
        publicKey: 'verify.pem',
        warning: '仅分发公钥，私钥保留在离线签发环境',
      };
    }
    if (
      (cmd === 'check' && args.length === 2) ||
      (cmd === 'build' && args.length === 3)
    ) {
      const manifest = load(location(root, a, '.json'), true);
      const body = serialized(manifest);
      if (cmd === 'build') writeNew(location(root, b, '.json'), body);
      return { ...summary(manifest), built: cmd === 'build' };
    }
    if (cmd === 'sign' && args.length === 4 && isAbsolute(b)) {
      const manifest = load(location(root, a, '.json'), false);
      const out = location(root, c, '.jim');
      const key = createPrivateKey(read(location(root, b, '.pem'), true));
      if (key.asymmetricKeyType !== 'ed25519') throw Error();
      writeNew(out, signPlugin(manifest, key));
      return { ...summary(manifest), signed: true };
    }
    throw new PluginAdvice(
      '请运行 pnpm jim plugin --help 核对参数。签发私钥需使用绝对路径',
    );
  } catch (error) {
    if (error instanceof PluginAdvice) throw error;
    if (error instanceof z.ZodError) {
      const path = error.issues[0]?.path.join('.') || 'plugin.json';
      throw Error('插件声明不合法，请核对 ' + path);
    }
    throw Error(
      '插件操作失败，请检查声明、文件大小、密钥权限和路径。目录和输出文件必须为新建，不接受链接',
    );
  }
}
