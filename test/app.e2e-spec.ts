import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Body,
  Controller,
  Get,
  HttpException,
  INestApplication,
  InternalServerErrorException,
  NotFoundException,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IsInt, IsString, MaxLength, Min } from 'class-validator';
import { ClsService } from 'nestjs-cls';
import { DataSource } from 'typeorm';
import { buildOpenApiDocument } from '../src/core/swagger/swagger.js';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { Public } from '../src/core/endpoint/endpoint.decorators.js';
import { configureApp } from '../src/app.setup.js';
import { BusinessException } from '../src/core/exceptions/business.exception.js';
import { ErrorCode } from '../src/core/exceptions/error-code.js';
import { HealthService } from '../src/core/health/health.service.js';
import { exportOpenApi } from '../src/scripts/export-openapi.js';
import { createTestModule } from './support/test-auth.js';
import { RequestContext } from '../src/core/tenant/request-context.js';
import { DEFAULT_TENANT_ID } from '../src/core/tenant/tenant.constants.js';
import { TenantRepositoryFactory } from '../src/core/tenant/tenant-repository.js';
import {
  SystemLoginLog,
  SystemOperationLog,
} from '../src/modules/system-log/entity/system-log.entity.js';

class CreateDemoDto {
  @IsString()
  @MaxLength(10)
  name!: string;

  @IsInt()
  @Min(1)
  qty!: number;
}

@Public()
@Controller('demo')
class DemoController {
  constructor(private readonly cls: ClsService) {}
  @Get('ok') ok() {
    return { a: 1 };
  }
  @Get('empty') empty() {
    return undefined;
  }
  @Get('biz') biz() {
    throw new BusinessException(ErrorCode.Conflict, '名称已存在', 409);
  }
  @Get('missing') missing() {
    throw new NotFoundException('User not found');
  }
  @Get('boom') boom() {
    throw new Error('数据库密码是 hunter2');
  }
  @Get('internal-cn')
  internalCn() {
    throw new InternalServerErrorException('数据库连接失败 CANARY_INTERNAL');
  }
  @Get('unavailable-cn')
  unavailableCn() {
    throw new ServiceUnavailableException('Redis 地址 CANARY_REDIS 连不上');
  }
  @Get('http-502')
  http502() {
    throw new HttpException('上游网关 CANARY_GATEWAY', 502);
  }
  @Get('rid') rid() {
    return { id: this.cls.getId() };
  }
  @Post('dto') create(@Body() dto: CreateDemoDto) {
    return dto;
  }
}

describe('server 骨架（T02）', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const mod = await createTestModule({
      imports: [AppModule],
      controllers: [DemoController],
    }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('连接池的多个连接在业务查询前设为 UTC，数据库默认时间与实际时刻一致', async () => {
    const runners = Array.from({ length: 3 }, () =>
      app.get(DataSource).createQueryRunner(),
    );
    try {
      await Promise.all(runners.map((runner) => runner.connect()));
      for (const runner of runners) {
        const [row] = await runner.query(
          'SELECT @@session.time_zone zone, CURRENT_TIMESTAMP(3) stamp',
        );
        expect(row.zone).toBe('+00:00');
        expect(
          Math.abs(Date.now() - (row.stamp as Date).getTime()),
        ).toBeLessThan(5000);
      }
    } finally {
      await Promise.all(runners.map((runner) => runner.release()));
    }
  });

  it('可单独排除模块的接口和模型，未知模块名拒绝导出', () => {
    const document = buildOpenApiDocument(app, 'test', ['SystemLogModule']);
    expect(
      Object.keys(document.paths).some((path) =>
        path.startsWith('/admin/system/operation-log/'),
      ),
    ).toBe(false);
    expect(Object.keys(document.paths)).toContain('/admin/system/user/page');
    expect(() => buildOpenApiDocument(app, 'test', ['MissingModule'])).toThrow(
      '要排除的模块不存在',
    );
    const schemas = document.components?.schemas ?? {};
    const refs = JSON.stringify(document).matchAll(
      /"\$ref":"#\/components\/schemas\/([^"/]+)"/g,
    );
    for (const match of refs) expect(schemas).toHaveProperty(match[1]);
  });

  it('登录和操作日志按布尔结果筛选，清空结果筛选后返回全部记录', async () => {
    const keyword = `result-filter-${randomUUID()}`;
    const repository = app.get(TenantRepositoryFactory);
    await app
      .get(RequestContext)
      .run({ tenantId: DEFAULT_TENANT_ID }, async () => {
        for (const success of [true, false]) {
          await repository.for(SystemLoginLog).insert({
            event: 'login',
            username: keyword,
            success,
          });
          await repository.for(SystemOperationLog).insert({
            action: keyword,
            resource: 'test',
            method: 'POST',
            success,
            status: success ? 200 : 400,
            durationMs: 0,
          });
        }
      });

    for (const resource of ['login-log', 'operation-log']) {
      const page = () =>
        request(app.getHttpServer()).post(`/admin/system/${resource}/page`);
      for (const success of [true, false]) {
        const result = await page()
          .send({ keyword, eq: { success } })
          .expect(200);
        expect(result.body.data.total).toBe(1);
        expect(result.body.data.list[0].success).toBe(success);
      }
      const all = await page().send({ keyword, eq: {} }).expect(200);
      expect(all.body.data.total).toBe(2);
      const invalid = await page()
        .send({ keyword, eq: { success: 'false' } })
        .expect(400);
      expect(invalid.body.data.errors[0].field).toBe('eq.success');
    }
  });

  describe('统一响应', () => {
    it('成功响应包成 { code: 1000, data, message }', async () => {
      const r = await request(app.getHttpServer()).get('/demo/ok').expect(200);
      expect(r.body).toEqual({ code: 1000, data: { a: 1 }, message: 'ok' });
    });
    it('没有返回值时 data 为 null', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/empty')
        .expect(200);
      expect(r.body).toEqual({ code: 1000, data: null, message: 'ok' });
    });
  });

  describe('异常处理', () => {
    it('业务异常按指定的错误码、状态码和中文说明返回', async () => {
      const r = await request(app.getHttpServer()).get('/demo/biz').expect(409);
      expect(r.body).toEqual({
        code: ErrorCode.Conflict,
        data: null,
        message: '名称已存在',
      });
    });
    it('Nest 自带的英文异常换成中文默认文案', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/missing')
        .expect(404);
      expect(r.body).toEqual({
        code: ErrorCode.NotFound,
        data: null,
        message: '资源不存在',
      });
    });
    it('不存在的路由返回 4004', async () => {
      const r = await request(app.getHttpServer())
        .get('/no-such-route')
        .expect(404);
      expect(r.body.code).toBe(ErrorCode.NotFound);
    });
    it('未知异常只返回「服务器内部错误」，原始信息不出现在响应里', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/boom')
        .expect(500);
      expect(r.body).toEqual({
        code: ErrorCode.Internal,
        data: null,
        message: '服务器内部错误',
      });
      expect(JSON.stringify(r.body)).not.toContain('hunter2');
    });
  });

  describe('5xx 不外露内部信息（T02 审查修正）', () => {
    it('带中文说明的 500 也只返回公开文案', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/internal-cn')
        .expect(500);
      expect(r.body).toEqual({
        code: ErrorCode.Internal,
        data: null,
        message: '服务器内部错误',
      });
    });
    it('503 只返回「服务暂不可用」', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/unavailable-cn')
        .expect(503);
      expect(r.body).toEqual({
        code: ErrorCode.ServiceUnavailable,
        data: null,
        message: '服务暂不可用',
      });
    });
    it('其他 5xx 同样不外露', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/http-502')
        .expect(502);
      expect(JSON.stringify(r.body)).not.toContain('CANARY');
      expect(r.body.code).toBe(ErrorCode.Internal);
    });
  });

  describe('参数校验', () => {
    it('合法参数通过并完成类型转换', async () => {
      const r = await request(app.getHttpServer())
        .post('/demo/dto')
        .send({ name: 'abc', qty: 2 })
        .expect(201);
      expect(r.body.data).toEqual({ name: 'abc', qty: 2 });
    });
    it('不合法时返回 4000，按字段列出错误', async () => {
      const r = await request(app.getHttpServer())
        .post('/demo/dto')
        .send({ name: 'x'.repeat(11), qty: 0 })
        .expect(400);
      expect(r.body.code).toBe(ErrorCode.BadRequest);
      const fields = r.body.data.errors
        .map((e: { field: string }) => e.field)
        .sort();
      expect(fields).toEqual(['name', 'qty']);
    });
    it('DTO 没声明的字段被拒绝', async () => {
      const r = await request(app.getHttpServer())
        .post('/demo/dto')
        .send({ name: 'a', qty: 1, isAdmin: true })
        .expect(400);
      expect(
        r.body.data.errors.map((e: { field: string }) => e.field),
      ).toContain('isAdmin');
    });
  });

  describe('请求 ID', () => {
    it('沿用合法的上游请求 ID，写回响应头，并且就是上下文里的 ID', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/rid')
        .set('x-request-id', 'nginx-abc-12345')
        .expect(200);
      expect(r.headers['x-request-id']).toBe('nginx-abc-12345');
      expect(r.body.data.id).toBe('nginx-abc-12345');
    });
    it('没有或不合法时生成新的，响应头和上下文一致', async () => {
      const r = await request(app.getHttpServer())
        .get('/demo/rid')
        .set('x-request-id', 'bad id')
        .expect(200);
      expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      expect(r.body.data.id).toBe(r.headers['x-request-id']);
    });
  });

  describe('健康检查', () => {
    it('原样返回，不包统一格式；数据库和 Redis 检查已注册', async () => {
      const r = await request(app.getHttpServer()).get('/health').expect(200);
      expect(r.body).toEqual({
        status: 'ok',
        checks: { database: 'ok', redis: 'ok' },
      });
    });
    it('注册的检查失败时返回 503', async () => {
      const health = app.get(HealthService);
      health.register('fake-db', async () => {
        throw new Error('down');
      });
      const r = await request(app.getHttpServer()).get('/health').expect(503);
      expect(r.body).toEqual({
        status: 'error',
        checks: { database: 'ok', redis: 'ok', 'fake-db': 'error' },
      });
      health.register('fake-db', async () => {});
      await request(app.getHttpServer()).get('/health').expect(200);
    });
  });
});

describe('接口文档导出', () => {
  it('导出 OpenAPI 3 文档，两次导出内容完全一样', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openapi-'));
    const a = readFileSync(await exportOpenApi(join(dir, 'a.json')), 'utf8');
    const b = readFileSync(await exportOpenApi(join(dir, 'b.json')), 'utf8');
    expect(a).toBe(b);
    const doc = JSON.parse(a);
    expect(doc.openapi).toMatch(/^3\./);
    expect(doc.info.title).toBe('jim-nestjs-admin 接口');
    expect(Object.keys(doc.paths)).not.toContain('/health');
  });
});
