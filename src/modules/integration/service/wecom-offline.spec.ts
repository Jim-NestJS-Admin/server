import {
  createCipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createValidationPipe } from '../../../core/validation.js';
import { ResponseInterceptor } from '../../../core/interceptors/response.interceptor.js';
import { IntegrationCallbackController } from '../controller/admin/integration-callback.controller.js';
import { IntegrationApp } from '../entity/integration.entity.js';
import { SocialLoginApp } from '../entity/social-login.entity.js';
import { SocialLoginAdapter } from './social-login-adapter.js';
import { IntegrationCallbackService } from './integration-callback.service.js';
import { WecomAdapter } from './wecom-adapter.js';

const app = Object.assign(new IntegrationApp(), {
  id: '4',
  version: 2,
  corpId: 'sample-corp',
});

// 替换适配器出站边界，保留凭据刷新、目录和投递结果判断。
function adapterFixture() {
  const cache = { get: () => 'old', set: vi.fn(), del: vi.fn() };
  const redis = {
    tenantKey: (...items: string[]) => items.join(':'),
    call: (run: (r: typeof cache) => unknown) => run(cache),
  };
  const adapter = new WecomAdapter(
    redis as never,
    { current: () => ({ tenantId: '8' }) } as never,
  );
  const http = vi.fn().mockRejectedValue(new Error('出现未预期的出站请求'));
  Object.assign(adapter, { http });
  return { adapter, cache, http };
}

describe('企业微信离线验证', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('企业微信内授权携带应用、回调、state，扫码后只采用企业身份', async () => {
    const social = Object.assign(new SocialLoginApp(), {
      platform: 'wecom',
      companyId: app.corpId,
      clientId: '123',
    });
    const redirect = 'https://admin.example/?social=wecom&flow=login';
    const adapter = new SocialLoginAdapter();
    const state = randomUUID();
    const url = new URL(adapter.authorize(social, redirect, state, true, ''));
    expect(url.hostname).toBe('open.weixin.qq.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      state,
      appid: app.corpId,
      agentid: '123',
      redirect_uri: redirect,
      scope: 'snsapi_base',
    });
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ errcode: 0, access_token: randomUUID() }),
      )
      .mockResolvedValueOnce(Response.json({ errcode: 0, userid: 'member-1' }));
    vi.stubGlobal('fetch', mock);
    expect(
      await adapter.identity(social, randomUUID(), randomUUID(), redirect, ''),
    ).toBe('member-1');
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it('凭据过期只清除当前租户和应用的缓存，刷新后按部门重试一次', async () => {
    const { adapter, cache, http } = adapterFixture();
    cache.get = vi.fn().mockReturnValueOnce('old').mockReturnValue(null);
    const member = {
      userid: 'member-1',
      department: [7],
      status: 1,
      name: '测试成员',
    };
    http
      .mockResolvedValueOnce({ errcode: 42001 })
      .mockResolvedValueOnce({ access_token: 'new', expires_in: 7200 })
      .mockResolvedValueOnce({ userlist: [member] });
    expect(await adapter.members(app, randomUUID(), 7)).toEqual([member]);
    const key = '8:integration:wecom:4:2:token';
    expect(cache.del).toHaveBeenCalledWith(key);
    expect(cache.set).toHaveBeenCalledWith(key, 'new', 'EX', 7080);
    expect(http).toHaveBeenCalledTimes(3);
    expect(http.mock.calls[2].slice(0, 2)).toEqual([
      'user/list',
      { department_id: '7', fetch_child: '0', access_token: 'new' },
    ]);
  });

  it('目录无效、人员不存在和消息拒绝分别处理', async () => {
    const { adapter, http } = adapterFixture();
    http
      .mockResolvedValueOnce({ department: {} })
      .mockResolvedValueOnce({ errcode: 60111 })
      .mockResolvedValueOnce({ errcode: 48002 });
    await expect(adapter.departments(app, randomUUID())).rejects.toThrow(
      '部门目录无效',
    );
    expect(await adapter.memberExists(app, randomUUID(), 'absent')).toBe(false);
    await expect(
      adapter.api(app, randomUUID(), 'message/send'),
    ).rejects.toMatchObject({ outcome: 'rejected' });
  });
});

// 仅在内存中生成合成回调，签名、解密及企业核对应走真实服务代码。
function callbackFixture(recipient = app.corpId) {
  const key = randomBytes(32);
  const token = randomUUID();
  const plaintext = Buffer.from(
    '<xml><ToUserName>' +
      recipient +
      '</ToUserName><Event>change_contact</Event></xml>',
  );
  const header = randomBytes(20);
  header.writeUInt32BE(plaintext.length, 16);
  const raw = Buffer.concat([header, plaintext, Buffer.from(app.corpId)]);
  const pad = 32 - (raw.length % 32);
  const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16));
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.concat([raw, Buffer.alloc(pad, pad)])),
    cipher.final(),
  ]).toString('base64');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID();
  const msg_signature = createHash('sha1')
    .update([token, timestamp, nonce, encrypted].sort().join(''))
    .digest('hex');
  const insert = vi.fn();
  const getOne = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValue({ id: '1' });
  const repo = { query: () => ({ andWhere: () => ({ getOne }) }), insert };
  const encrypt = vi.fn().mockReturnValue('protected');
  const service = new IntegrationCallbackService(
    {
      configured: () => app,
      credentials: () => ({
        token,
        aesKey: key.toString('base64').slice(0, 43),
      }),
    } as never,
    { encrypt } as never,
    { for: () => repo } as never,
    { current: () => ({ tenantId: '8' }) } as never,
    { transaction: async (run: () => Promise<void>) => run() } as never,
  );
  return {
    service,
    insert,
    encrypt,
    encrypted,
    plaintext: plaintext.toString('utf8'),
    query: { nonce, timestamp, msg_signature },
    xml: '<xml><Encrypt><![CDATA[' + encrypted + ']]></Encrypt></xml>',
  };
}

describe('企业微信回调收件箱', () => {
  it('HTTP 回显和 XML 推送不套业务响应，拒绝非 XML 和过期签名', async () => {
    const { service, insert, query, encrypted, plaintext, xml } =
      callbackFixture();
    const module = await Test.createTestingModule({
      controllers: [IntegrationCallbackController],
      providers: [{ provide: IntegrationCallbackService, useValue: service }],
    }).compile();
    const api = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    api.useGlobalPipes(createValidationPipe());
    api.useBodyParser('text', {
      type: ['text/xml', 'application/xml'],
      limit: '1mb',
    });
    api.useGlobalInterceptors(new ResponseInterceptor(api.get(Reflector)));
    await api.listen(0, '127.0.0.1');
    try {
      const http = request(api.getHttpServer());
      const path = '/admin/integration/callback';
      await http
        .get(path)
        .query({ ...query, echostr: encrypted })
        .expect('Content-Type', /text\/plain/)
        .expect(200, plaintext);
      await http.post(path).query(query).send({}).expect(400);
      await http
        .post(path)
        .query({ ...query, timestamp: '1000000000' })
        .type('text/xml')
        .send(xml)
        .expect(400);
      expect(insert).not.toHaveBeenCalled();
      for (const mime of ['text/xml', 'application/xml'])
        await http
          .post(path)
          .query(query)
          .type(mime)
          .send(xml)
          .expect(200, 'success');
      expect(insert).toHaveBeenCalledTimes(1);
    } finally {
      await api.close();
    }
  });
  it('重复回调均返回成功，只写一次加密载荷', async () => {
    const { service, insert, query, xml, encrypt } = callbackFixture();
    for (let i = 0; i < 2; i++)
      expect(await service.receive(query, xml)).toBe('success');
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0]).toMatchObject({
      appId: app.id,
      status: 'pending',
      payloadCipher: 'protected',
    });
    expect(encrypt.mock.calls[0][1]).toBe(
      '8:inbox:' + insert.mock.calls[0][0].eventKey,
    );
  });
  it('超时、错误签名、重复密文及收件企业不符均在入箱前拒绝', async () => {
    const { service, insert, query, xml } = callbackFixture('other-corp');
    await expect(
      service.receive({ ...query, timestamp: '1000000000' }, xml),
    ).rejects.toThrow('已过期');
    await expect(
      service.receive({ ...query, nonce: 'wrong' }, xml),
    ).rejects.toThrow('签名无效');
    await expect(service.receive(query, xml + xml)).rejects.toThrow('元素重复');
    await expect(service.receive(query, xml)).rejects.toThrow('企业不匹配');
    expect(insert).not.toHaveBeenCalled();
  });
});
