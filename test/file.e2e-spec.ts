import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalBlobStore } from '../src/modules/file/storage/local.store.js';
import ExcelJS from 'exceljs';
import { unzipSync, zipSync } from 'fflate';
import { Injectable, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AdminAuth } from '../src/core/endpoint/endpoint-auth.js';
import { RequestContext } from '../src/core/tenant/request-context.js';
import { PermissionSource } from '../src/core/permission/permission-source.js';
import { AllowAllPermissionSource } from './support/test-auth.js';
import { FileModule } from '../src/modules/file/file.module.js';
import type { FilePrincipal } from '../src/modules/file/file.ports.js';
import { BlobStore } from '../src/modules/file/storage/blob-store.js';
import { FileStorageQuota } from '../src/modules/file/file.ports.js';
import { TenantQuotaService } from '../src/modules/tenant/service/tenant-quota.service.js';

/** 只在独立测试库执行；身份头只供测试认证，不进入生产模块。 */
@Injectable()
class FileTestAuth extends AdminAuth {
  async authenticate(req: Request) {
    return {
      tenantId: req.header('x-test-tenant') ?? '1',
      userId: req.header('x-test-user') ?? '7',
      orgId: null,
    };
  }
  async resolveTenant() {
    return '1';
  }
}

describe('T09 数据库目录与上传下载', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  const blobs = new Map<string, Buffer>();
  const store: BlobStore = {
    put: async (key, bytes) => {
      blobs.set(key, bytes);
    },
    get: async (key) => blobs.get(key)!,
    discard: async (key) => {
      blobs.delete(key);
    },
  };
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
    'base64',
  );
  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [
        AppModule,
        FileModule.register({
          store,
          policy: { maxBytes: 512, mimeTypes: ['image/png'] },
          catalog: 'database',
          access: {
            current: async (): Promise<FilePrincipal> => {
              const p = app.get(RequestContext).current();
              return { tenantId: p.tenantId, userId: p.userId! };
            },
          },
        }),
      ],
    })
      .overrideProvider(AdminAuth)
      .useClass(FileTestAuth)
      .overrideProvider(BlobStore)
      .useValue(store)
      .overrideProvider(TenantQuotaService)
      .useValue({
        assertStorage: async () => undefined,
        assertCanAddUser: async () => undefined,
      })
      .overrideProvider(PermissionSource)
      .useClass(AllowAllPermissionSource)
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    expect(app.get(FileStorageQuota)).toBe(app.get(TenantQuotaService));
    ds = app.get(DataSource);
    const [{ db }] = await ds.query('SELECT DATABASE() db');
    expect(db).toMatch(/_test$/);
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    await ds.query('DELETE FROM file_asset');
    blobs.clear();
  });

  it('上传策略按租户生效，禁用格式、上限、伪造扩展名和保存中途变更均由服务端判定', async () => {
    const tenant = '812';
    const http = request(app.getHttpServer());
    const info = (id: string) =>
      http.get('/admin/file/asset/upload-policy').set('x-test-tenant', id);
    const save = (extensions: string[], maxMiB = 1) =>
      http
        .post('/admin/file/storage/upload-policy')
        .set('x-test-tenant', tenant)
        .set('Idempotency-Key', randomUUID())
        .send({ maxMiB, extensions });
    const digest = createHash('sha256').update(png).digest('hex');
    const post = (suffix: string) =>
      http
        .post('/admin/file/asset/upload-' + suffix)
        .set('x-test-tenant', tenant);
    const start = (extension: string, bytes = png.length) =>
      post('start').send({ bytes, sha256: digest, extension });
    await save(['exe']).expect(400);
    await save(['png'], 1025).expect(400);
    await save(['png']).expect(200);
    expect((await info(tenant).expect(200)).body.data.extensions).toEqual([
      'png',
    ]);
    expect((await info('813').expect(200)).body.data.maxMiB).toBe(500);
    await start('pdf').expect(400);
    await start('png', 1048577).expect(413);
    for (const extension of ['png', 'pdf']) {
      const { uploadId } = (await start(extension).expect(200)).body.data;
      await post('part')
        .query({ uploadId, offset: 0, checksum: digest })
        .attach('file', png, 'part.bin')
        .expect(200);
      await save(['pdf']).expect(200);
      await post('finish')
        .set('Idempotency-Key', uploadId)
        .send({ uploadId })
        .expect(400);
      await post('cancel').send({ uploadId }).expect(200);
    }
    expect(blobs.size).toBe(0);
  });

  it.each([
    ['html', '<!doctype html><p>示例</p>'],
    ['css', 'body { color: blue; }'],
    ['js', 'export const example = 1;'],
  ])('源码 %s 只按私有附件下载，不能跨租户读取', async (extension, source) => {
    const http = request(app.getHttpServer());
    const data = Buffer.from(source);
    const sha256 = createHash('sha256').update(data).digest('hex');
    const post = (op: string, tenant = '817') =>
      http.post('/admin/file/asset/' + op).set('x-test-tenant', tenant);
    const start = await post('upload-start')
      .send({ bytes: data.length, extension, sha256 })
      .expect(200);
    const { uploadId } = start.body.data;
    await post('upload-part')
      .query({ uploadId, offset: 0, checksum: sha256 })
      .attach('file', data, 'part.bin')
      .expect(200);
    const saved = await post('upload-finish')
      .set('Idempotency-Key', uploadId)
      .send({ uploadId })
      .expect(200);
    const { id } = saved.body.data;
    const response = await post('download')
      .send({ id })
      .expect(200)
      .expect('Content-Type', 'application/octet-stream')
      .expect('Content-Disposition', /^attachment;/)
      .expect('X-Content-Type-Options', 'nosniff');
    expect(response.body).toEqual(data);
    await post('download', '818').send({ id }).expect(404);
  });

  it.runIf(process.env.JIM_LARGE_CHECK === '1')(
    '500 MiB 真实分片、断点续传、私有磁盘和流式下载',
    async () => {
      const folder = await mkdtemp(join(tmpdir(), 'jim-large-'));
      const disk = new LocalBlobStore(folder);
      store.putStream = disk.putStream.bind(disk);
      store.getVerifiedStream = disk.getVerifiedStream.bind(disk);
      const tenant = '814';
      const chunk = Buffer.alloc(4 * 1024 * 1024, 65);
      const digest = createHash('sha256');
      const checksum = createHash('sha256').update(chunk).digest('hex');
      for (let i = 0; i < 125; i++) digest.update(chunk);
      const sha256 = digest.digest('hex');
      const bytes = chunk.length * 125;
      const post = (action: string) =>
        request(app.getHttpServer())
          .post('/admin/file/asset/' + action)
          .set('x-test-tenant', tenant);
      const start = () =>
        post('upload-start')
          .send({ bytes, sha256, extension: 'txt' })
          .expect(200);
      const baseline = process.memoryUsage.rss();
      let peak = baseline;
      const timer = setInterval(() => {
        peak = Math.max(peak, process.memoryUsage.rss());
      }, 50);
      const t = Date.now();
      try {
        const { uploadId, partSize } = (await start()).body.data;
        expect(partSize).toBe(chunk.length);
        for (let offset = 0; offset < bytes; offset += chunk.length) {
          if (offset === chunk.length * 63)
            expect((await start()).body.data).toMatchObject({
              uploadId,
              offset,
            });
          const res = await post('upload-part')
            .query({ uploadId, offset, checksum })
            .attach('file', chunk, 'chunk.bin')
            .expect(200);
          expect(res.body.data.offset).toBe(offset + chunk.length);
        }
        const { id } = (
          await post('upload-finish')
            .set('Idempotency-Key', uploadId)
            .send({ uploadId })
            .expect(200)
        ).body.data;
        const uploaded = Date.now() - t;
        await app.listen(0, '127.0.0.1');
        const response = await fetch(
          (await app.getUrl()) + '/admin/file/asset/download',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-test-tenant': tenant,
            },
            body: JSON.stringify({ id }),
          },
        );
        expect(response.status).toBe(200);
        const hash = createHash('sha256');
        const reader = response.body!.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          hash.update(value);
        }
        expect(hash.digest('hex')).toBe(sha256);
        console.log(
          'LARGE 500 MiB upload ms',
          uploaded,
          'download ms',
          Date.now() - t - uploaded,
          'combined test process RSS increase MiB',
          Math.round((peak - baseline) / 1048576),
        );
      } finally {
        clearInterval(timer);
        delete store.putStream;
        delete store.getVerifiedStream;
        await rm(folder, { recursive: true, force: true });
      }
    },
    180000,
  );

  it('分片上传隔离租户，校验偏移与摘要，断线后重选可续传，合并重试只保存一次', async () => {
    const hash = (buf: Buffer) =>
      createHash('sha256').update(buf).digest('hex');
    const data = Buffer.concat([png, Buffer.alloc(512 * 1024)]);
    const first = data.subarray(0, 512 * 1024);
    const tail = data.subarray(first.length);
    const post = (action: string) =>
      request(app.getHttpServer()).post('/admin/file/asset/upload-' + action);
    const start = () =>
      post('start')
        .send({ sha256: hash(data), bytes: data.length })
        .expect(200);
    const { uploadId } = (await start()).body.data;
    const part = (
      offset: number,
      b: Buffer,
      checksum = hash(b),
      tenant = '1',
    ) =>
      post('part')
        .set('x-test-tenant', tenant)
        .query({ uploadId, offset, checksum })
        .attach('file', b, 'part.bin');
    const finish = () =>
      post('finish').set('Idempotency-Key', uploadId).send({ uploadId });
    await part(first.length, tail).expect(409);
    await part(0, first, hash(tail)).expect(400);
    await part(0, first, hash(first), '2').expect(409);
    await part(0, first).expect(200);
    await part(0, first).expect(200);
    expect((await start()).body.data).toMatchObject({
      uploadId,
      offset: first.length,
    });
    await finish().expect(409);
    await part(first.length, tail).expect(200);
    await post('finish').send({ uploadId }).expect(400);
    let unblock!: () => void;
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    let entered!: () => void;
    const writing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const put = store.put.bind(store);
    store.put = async (key, bytes, mime) => {
      entered();
      await blocked;
      await put(key, bytes, mime);
    };
    const pending = finish()
      .expect(200)
      .then((r) => r);
    try {
      await Promise.race([writing, pending]);
      await post('cancel').send({ uploadId }).expect(409);
      await post('start')
        .send({ sha256: hash(png), bytes: png.length })
        .expect(409);
    } finally {
      store.put = put;
      unblock();
    }
    const saved = await pending;
    expect((await finish().expect(200)).body.data.id).toBe(saved.body.data.id);
    expect(blobs.size).toBe(1);
    expect([...blobs.values()][0]).toEqual(data);
    await part(0, first).expect(409);
    // 合并响应丢失后刷新，重新选择同一文件仍走原幂等键。
    expect((await start()).body.data).toMatchObject({
      uploadId,
      offset: data.length,
    });
    await post('cancel').send({ uploadId }).expect(409);
    const replacement = (
      await post('start')
        .send({ sha256: hash(png), bytes: png.length })
        .expect(200)
    ).body.data;
    await post('cancel').send({ uploadId: replacement.uploadId }).expect(200);
    await post('finish')
      .set('Idempotency-Key', replacement.uploadId)
      .send({ uploadId: replacement.uploadId })
      .expect(404);
    expect((await start()).body.data.uploadId).not.toBe(replacement.uploadId);
  });

  it('同租户分片名额有界，取消后释放，合并验证整文件摘要', async () => {
    const sha256 = createHash('sha256').update(png).digest('hex');
    const post = (user: string, action: string) =>
      request(app.getHttpServer())
        .post('/admin/file/asset/upload-' + action)
        .set('x-test-tenant', '31')
        .set('x-test-user', user);
    const start = async (user: string, digest = sha256): Promise<string> =>
      (
        await post(user, 'start')
          .send({ sha256: digest, bytes: png.length })
          .expect(200)
      ).body.data.uploadId;
    const append = (user: string, uploadId: string) =>
      post(user, 'part')
        .query({ uploadId, offset: 0, checksum: sha256 })
        .attach('file', png, 'part.bin');
    const first = await start('1');
    await append('2', first).expect(409);
    await append('1', first).expect(200);
    for (let i = 2; i <= 8; i++)
      await append(String(i), await start(String(i))).expect(200);
    const last = await start('9', '0'.repeat(64));
    await append('9', last).expect(503);
    await post('1', 'cancel').send({ uploadId: first }).expect(200);
    await append('9', last).expect(200);
    await post('9', 'finish')
      .set('Idempotency-Key', last)
      .send({ uploadId: last })
      .expect(400);
    await post('9', 'cancel').send({ uploadId: last }).expect(200);
    expect(blobs.size).toBe(0);
    for (let i = 2; i <= 8; i++) {
      const uploadId = await start(String(i));
      await post(String(i), 'cancel').send({ uploadId }).expect(200);
    }
  });

  it('Office 只走文件中心分片，长 MIME 和二进制完整保留，跨租户拒绝', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('设备').addRow(['名称', '投影仪']);
    const entries = unzipSync(new Uint8Array(await wb.xlsx.writeBuffer()));
    const sheet = 'xl/worksheets/sheet1.xml';
    const rows = Array.from(
      { length: 12000 },
      (_, i) =>
        `<row r="${i + 2}"><c t="inlineStr"><is><t>${'A'.repeat(340)}</t></is></c></row>`,
    ).join('');
    entries[sheet] = Buffer.from(
      Buffer.from(entries[sheet])
        .toString()
        .replace('</sheetData>', rows + '</sheetData>'),
    );
    expect(entries[sheet].length).toBeGreaterThan(4 * 1024 * 1024);
    const file = Buffer.from(zipSync(entries));
    expect(file.length).toBeLessThan(512 * 1024);
    const sha256 = createHash('sha256').update(file).digest('hex');
    const post = (action: string, tenant = '2') =>
      request(app.getHttpServer())
        .post('/admin/file/asset/' + action)
        .set('x-test-tenant', tenant);
    for (const action of ['upload', 'form-upload'])
      await post(action).attach('file', file, 'fake.png').expect(400);
    const { uploadId } = (
      await post('upload-start')
        .send({ sha256, bytes: file.length })
        .expect(200)
    ).body.data;
    await post('upload-part')
      .query({ uploadId, offset: 0, checksum: sha256 })
      .attach('file', file, 'chunk.bin')
      .expect(200);
    const { id } = (
      await post('upload-finish')
        .set('Idempotency-Key', uploadId)
        .send({ uploadId })
        .expect(200)
    ).body.data;
    const info = (await post('info').send({ id }).expect(200)).body.data;
    expect(info.name).toMatch(/\.xlsx$/);
    expect(info.mime).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const download = await post('download')
      .send({ id })
      .expect(200)
      .expect('Content-Type', /octet-stream/);
    expect(download.body).toEqual(file);
    await post('download', '1').send({ id }).expect(404);
  });

  it('真实持久化取上下文身份；分页详情不暴露对象名和摘要', async () => {
    const uploaded = await request(app.getHttpServer())
      .post('/admin/file/asset/upload')
      .set('x-test-tenant', '2')
      .attach('file', png, 'untrusted.exe')
      .expect(200);
    const { id } = uploaded.body.data;
    const [stored] = await ds.query(
      'SELECT tenant_id, created_by, object_key, sha256 FROM file_asset WHERE id = ?',
      [id],
    );
    expect(stored).toMatchObject({ tenant_id: '2', created_by: '7' });
    expect(stored.object_key).toMatch(/^tenants\/2\//);
    const info = await request(app.getHttpServer())
      .post('/admin/file/asset/info')
      .set('x-test-tenant', '2')
      .send({ id })
      .expect(200);
    expect(info.body.data).toMatchObject({
      id,
      mime: 'image/png',
      bytes: png.length,
    });
    expect(info.body.data).not.toHaveProperty('objectKey');
    expect(info.body.data).not.toHaveProperty('sha256');
    expect(info.body.data).not.toHaveProperty('tenantId');
    await request(app.getHttpServer())
      .post('/admin/file/asset/download')
      .set('x-test-tenant', '2')
      .send({ id })
      .expect(200)
      .expect('Content-Type', /octet-stream/);
  });

  it('跨租户详情与下载同不存在，列表为空，不能使用通用写路由', async () => {
    const uploaded = await request(app.getHttpServer())
      .post('/admin/file/asset/upload')
      .set('x-test-tenant', '1')
      .attach('file', png, 'a.png')
      .expect(200);
    for (const action of ['info', 'download']) {
      const foreign = await request(app.getHttpServer())
        .post(`/admin/file/asset/${action}`)
        .set('x-test-tenant', '2')
        .send({ id: uploaded.body.data.id })
        .expect(404);
      const missing = await request(app.getHttpServer())
        .post(`/admin/file/asset/${action}`)
        .set('x-test-tenant', '2')
        .send({ id: '99999999' })
        .expect(404);
      expect(foreign.body).toEqual(missing.body);
    }
    const page = await request(app.getHttpServer())
      .post('/admin/file/asset/page')
      .set('x-test-tenant', '2')
      .send({})
      .expect(200);
    expect(page.body.data.total).toBe(0);
    for (const action of ['add', 'update', 'delete'])
      await request(app.getHttpServer())
        .post(`/admin/file/asset/${action}`)
        .send({})
        .expect(404);
  });
});
