import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import {
  lstat,
  readFile,
  rename,
  unlink,
  open,
  realpath,
  readdir,
} from 'node:fs/promises';
import { z } from 'zod';
import { readPrivateText } from '../services/config.js';
import { moduleRelease, verificationKey } from './format.js';
import {
  pluginId,
  pluginSize,
  verifyPlugin,
  type Publisher,
  type VerifiedPlugin,
} from './format.js';

const policy = z.strictObject({
  publishers: z
    .array(
      z.strictObject({
        key: z.string().regex(/^[\w-]{1,60}\.pem$/),
        plugins: z
          .array(z.union([z.literal('*'), pluginId]))
          .min(1)
          .max(64),
      }),
    )
    .min(1)
    .max(16),
});
const record = z.strictObject({
  current: moduleRelease.or(z.literal('')),
  previous: moduleRelease.or(z.literal('')),
  enabled: z.boolean(),
  publisher: z.string().regex(/^[a-f0-9]{64}$/),
  packages: z.array(z.string().max(pluginSize)).max(8),
});
export type PluginState = Omit<z.infer<typeof record>, 'packages'> & {
  packages: VerifiedPlugin[];
};
export const emptyState = (publisher: string): PluginState => ({
  current: '',
  previous: '',
  enabled: false,
  publisher,
  packages: [],
});
export class PluginStore {
  private readonly root: string;
  private readonly lock: string;
  private publishers: Publisher[] = [];
  private locked = false;
  constructor(private readonly file: string) {
    this.root = dirname(file);
    this.lock = join(this.root, '.plugins.lock');
  }
  async initialize() {
    const meta = await lstat(this.root);
    if (
      !meta.isDirectory() ||
      (process.platform !== 'win32' && meta.mode & 0o077) ||
      (await realpath(this.root)) !== resolve(this.root)
    )
      throw Error('需要专用私有目录');
    const trust = policy.parse(JSON.parse(await readPrivateText(this.file)));
    for (const item of trust.publishers) {
      const key = verificationKey(
        await readPrivateText(join(this.root, item.key)),
      );
      if (this.publishers.some((p) => p.key.equals(key)))
        throw Error('公钥重复');
      this.publishers.push({ key, plugins: item.plugins });
    }
    const handle = await open(this.lock, 'wx', 0o600);
    this.locked = true;
    try {
      await handle.writeFile(String(process.pid));
    } finally {
      await handle.close();
    }
    const states = new Map<string, PluginState>();
    for (const file of await readdir(this.root)) {
      if (!file.startsWith('plugin-') || !file.endsWith('.state')) continue;
      const id = pluginId.parse(file.slice(7, -6));
      const path = join(this.root, file);
      const stat = await lstat(path);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size > pluginSize * 8 + 65536 ||
        (process.platform !== 'win32' && stat.mode & 0o077)
      )
        throw Error('无效插件状态');
      const state = this.decode(id, JSON.parse(await readFile(path, 'utf8')));
      states.set(id, state);
    }
    return states;
  }
  verify(content: string) {
    return verifyPlugin(content, this.publishers);
  }
  private decode(id: string, raw: unknown): PluginState {
    const saved = record.parse(raw);
    const packages = saved.packages.map((s) => this.verify(s));
    const versions = new Set(packages.map((p) => p.manifest.version));
    if (
      versions.size !== packages.length ||
      packages.some(
        (p) => p.manifest.id !== id || p.publisher !== saved.publisher,
      ) ||
      (saved.enabled && !saved.current) ||
      (saved.current && !versions.has(saved.current)) ||
      (saved.previous &&
        (!saved.current ||
          saved.current === saved.previous ||
          !versions.has(saved.previous)))
    )
      throw Error('插件状态不匹配');
    return { ...saved, packages };
  }
  async save(id: string, state: PluginState) {
    if (!this.locked) throw Error('需要独占目录');
    const name = 'plugin-' + pluginId.parse(id) + '.state';
    const file = resolve(this.root, basename(name));
    if (dirname(file) !== resolve(this.root)) throw Error('无效插件路径');
    const tmp = file + '.' + randomUUID() + '.tmp';
    const content = JSON.stringify({
      ...state,
      packages: state.packages.map((p) => p.content),
    });
    if (Buffer.byteLength(content) > 8 * pluginSize + 65536)
      throw Error('插件记录过大');
    this.decode(id, JSON.parse(content));
    const handle = await open(tmp, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, file);
    } finally {
      await unlink(tmp).catch(() => undefined);
    }
  }
  async close() {
    if (this.locked) {
      this.locked = false;
      await unlink(this.lock);
    }
  }
}
