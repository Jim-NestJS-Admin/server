import { createHash, randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule } from 'nestjs-pino';
import request from 'supertest';
import { SessionAdminAuth } from '../../../core/auth/session-admin-auth.js';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { validateEnv } from '../../../core/config/env.validation.js';
import { EndpointGuard } from '../../../core/endpoint/endpoint.guard.js';
import { AllExceptionsFilter } from '../../../core/filters/all-exceptions.filter.js';
import { ResponseInterceptor } from '../../../core/interceptors/response.interceptor.js';
import { buildLoggerOptions } from '../../../core/logger/logger.options.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { RateLimitGuard } from '../../../core/security/rate-limit.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { BuiltinTenantSource } from '../../../core/tenant/tenant-source.js';
import { createValidationPipe } from '../../../core/validation.js';
import { OfficialCallbackController } from '../controller/admin/official-callback.controller.js';
import { OfficialCallbackService } from './official-callback.service.js';

const path = '/admin/integration/official-account/callback';
const token = randomBytes(16).toString('hex');
const account = 'gh_test';
const env = {
  DB_NAME: 'fixture',
  DB_USER: 'fixture',
  DB_PASSWORD: randomBytes(16).toString('hex'),
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  AUTH_ADMIN_ORIGINS: 'https://admin.example',
};
const configured = {
  WECHAT_MP_TOKEN: token,
  WECHAT_MP_ACCOUNT_ID: account,
  WECHAT_MP_TENANT_ID: '1',
};
function signed(offset = 0) {
  const timestamp = String(Math.floor(Date.now() / 1000) + offset);
  const nonce = randomBytes(8).toString('hex');
  const signature = createHash('sha1')
    .update([nonce, token, timestamp].sort().join(''))
    .digest('hex');
  return { timestamp, nonce, signature };
}
const text =
  '<MsgType><![CDATA[text]]></MsgType><Content><![CDATA[测试文本]]></Content><MsgId>101</MsgId>';
const xml = (content = text) =>
  '<xml>\n<ToUserName><![CDATA[gh_test]]></ToUserName>\n<FromUserName>sample-follower</FromUserName><CreateTime>1720000000</CreateTime>' +
  content +
  '</xml>';

describe('公众号明文回调 HTTP（仅回环，模拟 Redis 与租户目录）', () => {
  let app: NestExpressApplication;
  const integration = {
    officialToken: token,
    officialAccountId: account,
    officialTenantId: '1',
  };
  const store = new Set<string>();
  const lines: string[] = [];
  const set = vi.fn(async (key: string) => {
    if (store.has(key)) return null;
    store.add(key);
    return 'OK';
  });
  const rate = vi.fn().mockResolvedValue([1, 60]);
  beforeAll(async () => {
    const client = { set, eval: rate };
    const redis = Object.assign(
      Object.create(RedisService.prototype) as RedisService,
      { client },
    );
    const config = { integration, security: { ipPerMinute: 100 } };
    const stream = new Writable({
      write(chunk, _encoding, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    const module = await Test.createTestingModule({
      imports: [
        ClsModule.forRoot({ middleware: { mount: true } }),
        LoggerModule.forRoot(
          buildLoggerOptions({ level: 'info', pretty: false, stream }),
        ),
      ],
      controllers: [OfficialCallbackController],
      providers: [
        OfficialCallbackService,
        RequestContext,
        { provide: AppConfigService, useValue: config },
        { provide: RedisService, useValue: redis },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    const reflector = app.get(Reflector);
    const tenants = new BuiltinTenantSource();
    vi.spyOn(tenants, 'byDomain').mockImplementation(async (host) =>
      host === 'admin.example' ? tenants.byId('1') : null,
    );
    app.useGlobalGuards(
      new RateLimitGuard(reflector, redis, app.get(AppConfigService)),
      new EndpointGuard(
        reflector,
        app.get(RequestContext),
        new SessionAdminAuth({} as never, {} as never, tenants),
        {} as never,
      ),
    );
    app.useBodyParser('text', {
      type: ['text/xml', 'application/xml'],
      limit: '1mb',
    });
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalInterceptors(new ResponseInterceptor(reflector));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, '127.0.0.1');
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    integration.officialToken = token;
    store.clear();
    lines.length = 0;
    set.mockClear();
  });
  const get = () => request(app.getHttpServer()).get(path);
  const post = (body: string, query: object = signed()) =>
    request(app.getHttpServer())
      .post(path)
      .query(query)
      .type('text/xml')
      .send(body);

  it('须完整设置三项，留空时关闭，拒绝平台租户', async () => {
    expect(validateEnv(env).WECHAT_MP_TOKEN).toBeUndefined();
    expect(validateEnv({ ...env, ...configured }).WECHAT_MP_ACCOUNT_ID).toBe(
      account,
    );
    expect(() => validateEnv({ ...env, WECHAT_MP_TOKEN: token })).toThrow(
      '同时配置',
    );
    expect(() =>
      validateEnv({ ...env, ...configured, WECHAT_MP_TENANT_ID: '0' }),
    ).toThrow('WECHAT_MP_TENANT_ID');
    integration.officialToken = '';
    await get()
      .query({ ...signed(), echostr: '123456' })
      .expect(404);
    await post(xml()).expect(404);
    expect(set).not.toHaveBeenCalled();
  });
  it('无租户头时可按域名验证，签名和接收者必须匹配', async () => {
    const query = { ...signed(), echostr: '123456' };
    await get()
      .set('Host', 'admin.example')
      .query(query)
      .expect('Content-Type', /text\/plain/)
      .expect(200, '123456');
    await get()
      .set('Host', 'admin.example')
      .set('X-Tenant-Code', 'platform')
      .query(query)
      .expect(404);
    await get()
      .query({ ...query, nonce: 'wrong' })
      .expect(400);
    await get()
      .query({ ...signed(-360), echostr: '123456' })
      .expect(400);
    await get()
      .query({ ...query, echostr: '<html>' })
      .expect(400);
    await post(xml().replace(account, 'gh_other')).expect(400);
    await post(xml(), { ...signed(), openid: 'other' }).expect(400);
    await post(xml(), { ...signed(), signature: 'invalid' }).expect(400);
    expect(set).not.toHaveBeenCalled();
  });
  it('重投返回相同纯文本并复用摘要，关注和取消关注分开标记', async () => {
    await post(xml()).expect(200, 'success');
    await post(xml(), {
      ...signed(),
      openid: 'sample-follower',
      encrypt_type: 'raw',
    }).expect(200, 'success');
    for (const event of ['subscribe', 'unsubscribe']) {
      await post(
        xml('<MsgType>event</MsgType><Event><![CDATA[' + event + ']]></Event>'),
      ).expect(200, 'success');
    }
    expect(store.size).toBe(3);
    for (const key of store) {
      expect(key).toMatch(/^t:1:integration:official:[0-9a-f]{64}$/);
      expect(set).toHaveBeenCalledWith(key, '1', 'EX', 600, 'NX');
    }
  });
  it('拒绝非预期格式、密文、重复字段、外部实体和超出限制的文本', async () => {
    await request(app.getHttpServer())
      .post(path)
      .query(signed())
      .send({})
      .expect(400);
    await post(xml(), { ...signed(), encrypt_type: 'aes' }).expect(400);
    for (const invalid of [
      '<!DOCTYPE xml>' + xml(),
      xml('<!ENTITY fake "fake">' + text),
      xml(text.replace('测试文本', '已结束]]><Extra><![CDATA[伪造')),
      xml(text + '<FromUserName>other</FromUserName>'),
      xml('<Encrypt>fixture</Encrypt>'),
      xml('<MsgType>event</MsgType><Event>unsupported</Event>'),
      xml().replace('测试文本', 'x'.repeat(65536)),
    ])
      await post(invalid).expect(400);
    expect(set).not.toHaveBeenCalled();
  });
  it('访问日志不含回显、签名、随机串、用户标识或消息正文', async () => {
    const query = signed();
    await get()
      .query({ ...query, echostr: 'CANARY_ECHO' })
      .expect(200, 'CANARY_ECHO');
    const body = xml()
      .replace('sample-follower', 'CANARY_SENDER')
      .replace('测试文本', 'CANARY_BODY');
    await post(body, { ...query, openid: 'CANARY_SENDER' }).expect(200);
    await post(body, { ...query, openid: 'CANARY_WRONG' }).expect(400);
    const output = lines.join('');
    expect(output).toContain(path);
    expect(output).toContain('echostr=');
    expect(output).toContain('openid=');
    expect(output).not.toMatch(/CANARY_/);
    expect(output).not.toContain(query.signature);
    expect(output).not.toContain(query.nonce);
  });
  it('请求限流与缓存故障不能返回已收件', async () => {
    rate.mockResolvedValueOnce([101, 10]);
    await post(xml()).expect(429);
    set.mockRejectedValueOnce(new Error('缓存断开'));
    await post(xml()).expect(503);
  });
});
