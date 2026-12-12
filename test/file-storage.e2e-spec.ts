import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AppConfigService } from '../src/core/config/app-config.service.js';
import { BlobStore } from '../src/modules/file/storage/blob-store.js';
import {
  S3BlobStore,
  OssBlobStore,
} from '../src/modules/file/storage/cloud.store.js';
import { createTestModule } from './support/test-auth.js';
import { assertTestDatabase } from './support/test-database.js';
import { clearTestRedis, rawRedis } from './support/test-redis.js';

describe('文件存储配置与历史路由', () => {
  let app: INestApplication, db: DataSource;
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
    'base64',
  );
  const local = { put: vi.fn(), get: vi.fn(async () => png), discard: vi.fn() };
  const credentials = {
    secretId: randomBytes(12).toString('hex'),
    secretKey: randomBytes(18).toString('hex'),
  };
  const cos = {
    ...credentials,
    provider: 'cos',
    revision: 0,
    region: 'ap-guangzhou',
    bucket: 'demo-1234567890',
  };
  beforeAll(async () => {
    const m = await createTestModule({ imports: [AppModule] })
      .overrideProvider(BlobStore)
      .useValue(local)
      .compile();
    app = m.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DataSource);
    assertTestDatabase(db.options.database, process.env.DB_NAME);
    vi.spyOn(app.get(AppConfigService), 'integration', 'get').mockReturnValue({
      masterKey: randomBytes(32).toString('hex'),
      corpId: undefined,
    });
    const redis = rawRedis();
    try {
      await clearTestRedis(redis);
    } finally {
      await redis.quit();
    }
  });
  beforeEach(async () => {
    await db.query('DELETE FROM file_storage');
    await db.query('DELETE FROM file_asset');
    vi.clearAllMocks();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
  });
  const save = (body: object) =>
    request(app.getHttpServer()).post('/admin/file/storage/save').send(body);
  const info = (tenant = '1') =>
    request(app.getHttpServer())
      .get('/admin/file/storage')
      .set('x-test-tenant', tenant);
  const upload = async () =>
    (
      await request(app.getHttpServer())
        .post('/admin/file/asset/upload')
        .attach('file', png, 'image.png')
        .expect(200)
    ).body.data.id;
  const download = (id: string, tenant = '1') =>
    request(app.getHttpServer())
      .post('/admin/file/asset/download')
      .set('x-test-tenant', tenant)
      .send({ id });
  it('仅凭据密文落库、不回显，拒绝旧版本和自定义地址', async () => {
    await save({ ...cos, region: 'https://invalid.test' }).expect(400);
    await save({ ...cos, bucket: 'demo' }).expect(400);
    await save({ ...cos, secretKey: '' }).expect(400);
    await save({ ...cos, endpoint: 'https://example.test' }).expect(400);
    const response = await save(cos).expect(200);
    expect(response.body.data).toEqual({
      provider: 'cos',
      revision: 1,
      region: cos.region,
      bucket: cos.bucket,
      encryptionReady: true,
    });
    expect((await info().expect(200)).body.data).toEqual(response.body.data);
    expect((await info('2').expect(200)).body.data.provider).toBe('local');
    const [stored] = await db.query('SELECT secret_cipher FROM file_storage');
    expect(stored.secret_cipher).toBeTruthy();
    expect(stored.secret_cipher).not.toContain(credentials.secretId);
    expect(stored.secret_cipher).not.toContain(credentials.secretKey);
    await save({ provider: 'local', revision: 0 }).expect(409);
  });
  it('本地、COS、OSS、S3 轮换后按原版本鉴权下载，缺失配置不回落', async () => {
    const s3put = vi
      .spyOn(S3BlobStore.prototype, 'put')
      .mockResolvedValue(undefined);
    const s3get = vi.spyOn(S3BlobStore.prototype, 'get').mockResolvedValue(png);
    const ossput = vi
      .spyOn(OssBlobStore.prototype, 'put')
      .mockResolvedValue(undefined);
    const ossget = vi
      .spyOn(OssBlobStore.prototype, 'get')
      .mockResolvedValue(png);
    const original = await upload();
    await save(cos).expect(200);
    const one = await upload();
    await save({
      ...cos,
      provider: 'oss',
      region: 'oss-cn-hangzhou',
      bucket: 'example',
      revision: 1,
    }).expect(200);
    const two = await upload();
    await save({
      ...cos,
      provider: 's3',
      region: 'us-east-1',
      bucket: 'example',
      revision: 2,
    }).expect(200);
    const three = await upload();
    await save({ provider: 'local', revision: 3 }).expect(200);
    await download(one, '2').expect(404);
    expect(s3get).not.toHaveBeenCalled();
    for (const id of [original, one, two, three])
      await download(id).expect(200);
    expect(s3get.mock.calls.map(([k]) => k)).toEqual(
      s3put.mock.calls.map(([k]) => k),
    );
    expect(ossget.mock.calls[0][0]).toBe(ossput.mock.calls[0][0]);
    expect(local.get).toHaveBeenCalledTimes(1);
    await db.query('DELETE FROM file_storage WHERE revision=1');
    await download(one).expect(503);
    expect(local.get).toHaveBeenCalledTimes(1);
  });
});
