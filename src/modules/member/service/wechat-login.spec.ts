import { randomUUID } from 'node:crypto';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createValidationPipe } from '../../../core/validation.js';
import { ResponseInterceptor } from '../../../core/interceptors/response.interceptor.js';
import { AppMemberLogin } from '../controller/app/member.controller.js';
import { WebMemberLogin } from '../controller/web/member.controller.js';
import { MemberAccess } from './access.js';
import { MemberVerification } from './verification.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemberClient } from '../entity/member.entity.js';
import { MemberLogin, WechatExchange } from './login.js';

const client = (channel: string) =>
  Object.assign(new MemberClient(), {
    id: '4',
    version: 2,
    channel,
    appId: 'fixture-app',
    origin: 'https://site.example',
  });

describe('微信会员登录离线验证', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['mini', '/sns/jscode2session', 'js_code'],
    ['web', '/sns/oauth2/access_token', 'code'],
    ['app', '/sns/oauth2/access_token', 'code'],
  ])('%s 使用本渠道的临时代码，仅取身份标识', async (channel, path, param) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ openid: 'sample_member', unionid: 'sample_union' }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const code = randomUUID();
    expect(
      await new WechatExchange().exchange(client(channel), randomUUID(), code),
    ).toBe('sample_member');
    const [target, options] = fetchMock.mock.calls[0];
    const url = new URL(target instanceof Request ? target.url : target);
    expect(url.origin + url.pathname).toBe('https://api.weixin.qq.com' + path);
    expect(url.searchParams.get(param)).toBe(code);
    expect(url.searchParams.has(param === 'js_code' ? 'code' : 'js_code')).toBe(
      false,
    );
    expect(url.searchParams.get('appid')).toBe('fixture-app');
    expect(options?.redirect).toBe('error');
  });

  it('凭据失效、异常身份和网络故障都不能产生会员身份', async () => {
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ errcode: 40029, openid: 'sample_member' }),
      )
      .mockResolvedValueOnce(Response.json({ openid: 'invalid identity' }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error('模拟超时'));
    vi.stubGlobal('fetch', mock);
    for (let i = 0; i < 4; i++) {
      await expect(
        new WechatExchange().exchange(
          client('mini'),
          randomUUID(),
          randomUUID(),
        ),
      ).rejects.toThrow('微信授权失败');
    }
  });

  it('网站和小程序 HTTP 入口按客户端隔离 state，换码失败后不能重放', async () => {
    const current = client('web');
    const states = new Map<string, string>();
    const redis = {
      set: (key: string, value: string) => states.set(key, value),
      getdel(key: string) {
        const value = states.get(key);
        states.delete(key);
        return value;
      },
    };
    const access = {
      client: () => current,
      key: (...parts: string[]) => parts.join(':'),
      redis: { call: (run: (r: typeof redis) => unknown) => run(redis) },
    };
    const mock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ errcode: 40029 }));
    vi.stubGlobal('fetch', mock);
    const service = new MemberLogin(
      access as never,
      {} as never,
      {} as never,
      {} as never,
      { open: () => ({ appSecret: randomUUID() }) } as never,
      {} as never,
      new WechatExchange(),
    );
    const module = await Test.createTestingModule({
      controllers: [WebMemberLogin, AppMemberLogin],
      providers: [
        { provide: MemberLogin, useValue: service },
        { provide: MemberAccess, useValue: access },
        { provide: MemberVerification, useValue: {} },
      ],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));
    await app.listen(0, '127.0.0.1');
    try {
      const http = request(app.getHttpServer());
      const web = '/web/member/auth/wechat';
      const mini = '/app/member/auth/wechat';
      const begin = await http.post(web + '/start').expect(200);
      expect(begin.body.data.url).toContain('/connect/qrconnect?');
      const input = { code: randomUUID(), state: begin.body.data.state };
      current.channel = 'mini';
      current.id = '5';
      const start = await http.post(mini + '/start').expect(200);
      expect(start.body.data).not.toHaveProperty('url');
      await http.post(mini).send(input).expect(401);
      expect(mock).not.toHaveBeenCalled();
      const body = { ...input, state: start.body.data.state };
      await http.post(mini).send(body).expect(401);
      await http.post(mini).send(body).expect(401);
      expect(mock).toHaveBeenCalledTimes(1);
      current.channel = 'web';
      current.id = '4';
      await http.post(web).send(input).expect(401);
      expect(mock).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it('网站返回扫码地址，小程序只返回 state。授权失败后同一 state 不再换码', async () => {
    const c = client('web');
    const states = new Map<string, string>();
    const store = {
      set: vi.fn((key: string, value: string) => states.set(key, value)),
      getdel(key: string) {
        const value = states.get(key);
        states.delete(key);
        return value;
      },
    };
    const access = {
      client: () => c,
      current: { accountId: '9' },
      key: (...args: string[]) => args.join(':'),
      redis: { call: (run: (r: typeof store) => unknown) => run(store) },
    };
    const exchange = vi.fn().mockRejectedValue(new Error('换码失败'));
    const login = new MemberLogin(
      access as never,
      {} as never,
      {} as never,
      {} as never,
      { open: () => ({ appSecret: randomUUID() }) } as never,
      {} as never,
      { exchange },
    );
    const start = await login.start(true);
    const url = new URL(start.url!);
    expect(url.origin + url.pathname).toBe(
      'https://open.weixin.qq.com/connect/qrconnect',
    );
    expect(url.searchParams.get('redirect_uri')).toBe(
      c.origin + '/member/wechat/callback',
    );
    expect(url.searchParams.get('scope')).toBe('snsapi_login');
    expect(url.searchParams.get('state')).toBe(start.state);
    expect(store.set).toHaveBeenCalledWith(
      '4:2:state:' + start.state,
      '9',
      'EX',
      300,
    );
    const input = { state: start.state, code: randomUUID() };
    await expect(login.exchange(input)).rejects.toThrow('换码失败');
    await expect(login.exchange(input)).rejects.toMatchObject({ status: 401 });
    expect(exchange).toHaveBeenCalledTimes(1);
    c.channel = 'mini';
    expect(await login.start()).not.toHaveProperty('url');
  });
});
