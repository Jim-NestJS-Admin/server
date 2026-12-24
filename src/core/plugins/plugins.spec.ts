import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  pluginManifest,
  pluginSize,
  signPlugin,
  verifyPlugin,
  compareRelease,
  type PluginManifest,
} from './format.js';
import { PluginStore, emptyState } from './store.js';
import { evaluate } from './isolate.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const item = {
  key: 'item',
  title: '物品',
  fields: [
    { key: 'label', title: '名称', type: 'string' as const, required: true },
  ],
  search: ['label'],
};
const m: PluginManifest = {
  id: 'stock',
  title: '库存',
  version: '1.0.0',
  resources: [item],
};
const signed = signPlugin(m, privateKey);
const trusted = [{ key: publicKey, plugins: ['stock'] }];
describe('Plugins 签发和资源边界', () => {
  it('多资源包支持相同字段名和各自的视图、校验器', () => {
    const manifest = {
      ...m,
      resources: [
        item,
        { ...item, key: 'depot', page: 'postMessage({})', validate: 'true' },
      ],
    };
    expect(
      verifyPlugin(signPlugin(manifest, privateKey), trusted).manifest,
    ).toEqual(manifest);
    expect(compareRelease('1.12.0', '1.2.3')).toBeGreaterThan(0);
  });
  it('按发布者和授权插件范围验签，拒绝错误签名与额外字段', () => {
    const other = generateKeyPairSync('ed25519');
    expect(() =>
      verifyPlugin(signed, [{ key: publicKey, plugins: ['other'] }]),
    ).toThrow();
    expect(() =>
      verifyPlugin(signed, [{ key: other.publicKey, plugins: ['*'] }]),
    ).toThrow();
    expect(() =>
      verifyPlugin(
        JSON.stringify({ ...JSON.parse(signed), payload: 'e30=' }),
        trusted,
      ),
    ).toThrow();
    expect(() =>
      verifyPlugin(
        JSON.stringify({ ...JSON.parse(signed), key: 'forged' }),
        trusted,
      ),
    ).toThrow();
    expect(() => verifyPlugin('a'.repeat(pluginSize + 1), trusted)).toThrow();
  });
  it.each([
    'id',
    'tenantId',
    'deletedAt',
    'constructor',
    '__proto__',
    'createdBy',
    'a/b',
    'deleteBatch',
  ])('保留字段或非法标识 %s', (key) => {
    expect(
      pluginManifest.safeParse({
        ...m,
        resources: [
          { ...item, search: [], fields: [{ ...item.fields[0], key }] },
        ],
      }).success,
    ).toBe(false);
  });
  it('禁止原生入口、任意 SQL、未知搜索字段及重名字段', () => {
    for (const patch of [
      { sql: 'select 1' },
      { entry: 'start.js' },
      { search: ['other'] },
      { fields: [...item.fields, { ...item.fields[0], key: 'lAbel' }] },
    ])
      expect(
        pluginManifest.safeParse({ ...m, resources: [{ ...item, ...patch }] })
          .success,
      ).toBe(false);
  });
  it('私有库存独占、原子保存，重新启动重新核对签名', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'jim-plugins-'));
    const config = join(dir, 'trust.json'),
      a = new PluginStore(config),
      b = new PluginStore(config);
    try {
      await writeFile(
        config,
        JSON.stringify({ publishers: [{ key: 'verify.pem', plugins: ['*'] }] }),
        { mode: 0o600 },
      );
      await writeFile(
        join(dir, 'verify.pem'),
        publicKey.export({ type: 'spki', format: 'pem' }),
        { mode: 0o600 },
      );
      await a.initialize();
      await expect(b.initialize()).rejects.toThrow();
      const pkg = a.verify(signed);
      const state = {
        ...emptyState(pkg.publisher),
        current: '1.0.0',
        enabled: true,
        packages: [pkg],
      };
      await expect(a.save('../stock', state)).rejects.toThrow();
      await expect(a.save('sub\\stock', state)).rejects.toThrow();
      await a.save('stock', state);
      await expect(a.save('other', state)).rejects.toThrow();
      await expect(
        a.save('stock', { ...state, previous: '9.0.0' }),
      ).rejects.toThrow();
      await a.close();
      const after = new PluginStore(config);
      try {
        expect((await after.initialize()).get('stock')).toEqual(state);
      } finally {
        await after.close();
      }
      await writeFile(
        join(dir, 'plugin-stock.state'),
        JSON.stringify({ ...state, packages: ['{}'] }),
      );
      const bad = new PluginStore(config);
      try {
        await expect(bad.initialize()).rejects.toThrow();
      } finally {
        await bad.close();
      }
    } finally {
      await a.close();
      await b.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
describe('插件规则上下文', () => {
  it('只接受 true，每个请求独立且不继承 Node、网络或主站全局对象', async () => {
    expect(await evaluate('data.label === "A"', { label: 'A' })).toBe(true);
    expect(await evaluate('"true"', {})).toBe(false);
    expect(await evaluate('(globalThis.memo=1,true)', {})).toBe(true);
    expect(
      await evaluate(
        'typeof process==="undefined" && typeof require==="undefined" && typeof fetch==="undefined" && typeof globalThis.memo==="undefined"',
        {},
      ),
    ).toBe(true);
  });
  it('编译错和超时拒绝，下一次执行仍正常', async () => {
    await expect(evaluate('data.')).rejects.toThrow();
    await expect(evaluate('(()=>{while(true){} })()', {})).rejects.toThrow();
    expect(await evaluate('true', {})).toBe(true);
  });
});
