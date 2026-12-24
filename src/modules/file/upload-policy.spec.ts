import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync } from 'fflate';
import { onTestFinished } from 'vitest';
import { PERMS_KEY } from '../../core/permission/perms.decorator.js';
import {
  StoragePolicyController,
  UploadPolicyController,
} from './controller/admin/upload-policy.controller.js';
import { UploadPolicyService } from './service/upload-policy.service.js';
import { inspectUpload } from './inspect-upload.js';
import { SUPPORTED } from './upload-formats.js';

const sample = async (data: Uint8Array) => {
  const root = await mkdtemp(join(tmpdir(), 'jim-upload-policy-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'object');
  await writeFile(path, data);
  return path;
};
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
  'base64',
);
const makePolicy = () => {
  const query = {
    setLock: vi.fn().mockReturnThis(),
    getOne: vi.fn().mockResolvedValue(null),
  };
  const repo = { query: () => query, insert: vi.fn(), update: vi.fn() };
  const service = new UploadPolicyService(
    { for: () => repo } as never,
    { transaction: (work: () => unknown) => work() } as never,
  );
  return { service, repo, query };
};
it('上传者只读，策略保存沿用高风险配置写权限', () => {
  const perms = (target: object, method: string) =>
    Reflect.getMetadata(PERMS_KEY, Reflect.get(target, method));
  expect(perms(UploadPolicyController.prototype, 'info')).toMatchObject({
    code: 'file:asset:upload',
  });
  expect(perms(StoragePolicyController.prototype, 'info')).toMatchObject({
    code: 'file:storage:info',
  });
  expect(perms(StoragePolicyController.prototype, 'save')).toMatchObject({
    code: 'file:storage:update',
    risk: 'high',
  });
});
it('仅保存允许字段，拒绝越界大小和危险格式，使用当前租户的策略行', async () => {
  const { service, repo, query } = makePolicy();
  expect(await service.info()).toEqual({
    maxMiB: 500,
    extensions: SUPPORTED,
    supported: SUPPORTED,
  });
  for (const item of [
    { maxMiB: 0, extensions: ['jpg'] },
    { maxMiB: 1025, extensions: ['pdf'] },
    { maxMiB: 10, extensions: ['exe'] },
    { maxMiB: 10, extensions: ['png', 'png'] },
    { maxMiB: 12, extensions: [] },
  ]) {
    await expect(service.save(item)).rejects.toThrow();
  }
  expect(repo.insert).not.toHaveBeenCalled();
  const values = { maxMiB: 1, extensions: ['png'] };
  await service.save(Object.assign({ tenantId: '99' }, values));
  expect(repo.insert).toHaveBeenCalledWith(values, undefined);
  query.getOne.mockResolvedValue({ id: '5', ...values });
  await expect(
    service.validateStart(1024 * 1024, 'png'),
  ).resolves.toBeUndefined();
  await expect(service.validateStart(1024 * 1024 + 1, 'png')).rejects.toThrow();
  await expect(service.validateStart(1024, 'jpg')).rejects.toThrow();
  await service.save(values);
  expect(repo.update).toHaveBeenCalledWith(['5'], values, undefined);
});
it('兼容无扩展名旧客户端，合并时重新校验内容和最新策略', async () => {
  const { service, query } = makePolicy();
  const path = await sample(png);
  await expect(service.inspect(path, png.length)).resolves.toMatchObject({
    ext: 'png',
  });
  await expect(service.inspect(path, png.length, 'jpg')).rejects.toThrow();
  await expect(service.inspect(path, png.length + 1)).rejects.toThrow();
  await expect(
    service.validateStart(10 * 1024 * 1024 + 1, 'xlsx'),
  ).rejects.toThrow();
  query.getOne.mockResolvedValue({ maxMiB: 20, extensions: ['pdf'] });
  await expect(service.inspect(path, png.length)).rejects.toThrow();
});
it('拒绝伪装为媒体和文本的二进制文件，支持跨块 UTF-8 文本', async () => {
  const data = Buffer.from('a'.repeat(65535) + '中文');
  await expect(
    inspectUpload(await sample(data), data.length, 'txt'),
  ).resolves.toMatchObject({ mime: 'text/plain' });
  const binary = Buffer.from('MZ\0\0' + 'a'.repeat(256));
  const path = await sample(binary);
  for (const ext of ['txt', 'jpg', 'mp4', 'zip', 'html', 'css', 'js'])
    await expect(inspectUpload(path, binary.length, ext)).rejects.toThrow();
});
it.each([
  ['html', '<!DOCTYPE html><html><body>测试</body></html>', 'text/html'],
  ['css', 'body { color: blue; }', 'text/css'],
  ['js', 'export const title = "测试";', 'text/javascript'],
])('仅以 UTF-8 源码收取 %s，受租户开关控制', async (ext, source, mime) => {
  const { service, query } = makePolicy();
  const data = Buffer.from(source);
  const path = await sample(data);
  await expect(service.inspect(path, data.length, ext)).resolves.toEqual({
    ext,
    mime,
  });
  query.getOne.mockResolvedValue({ maxMiB: 20, extensions: ['txt'] });
  await expect(service.inspect(path, data.length, ext)).rejects.toThrow();
});
it('ZIP 校验目录和本地头，拒绝脚本、路径逃逸、嵌套归档与伪装的文件名', async () => {
  const zip = (name: string) => zipSync({ [name]: Buffer.from('ok') });
  const good = zip('测试/a.txt');
  await expect(
    inspectUpload(await sample(good), good.length, 'zip'),
  ).resolves.toMatchObject({ ext: 'zip' });
  const wrong = zip('a.txt');
  wrong.set(Buffer.from('a.exe'), 30);
  for (const bad of [zip('run.js'), zip('../a.txt'), zip('b.zip'), wrong])
    await expect(
      inspectUpload(await sample(bad), bad.length, 'zip'),
    ).rejects.toThrow();
});
