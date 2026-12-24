import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SocialLoginApp,
  type SocialPlatform,
} from '../entity/social-login.entity.js';
import { SocialLoginAdapter } from './social-login-adapter.js';

describe('平台登录适配', () => {
  const adapter = new SocialLoginAdapter();
  const callback = 'https://admin.example/?flow=login';
  const fixture = (platform: SocialPlatform) =>
    Object.assign(new SocialLoginApp(), {
      platform,
      companyId: 'fixture-company',
      clientId: 'fixture-client',
    });
  afterEach(() => vi.unstubAllGlobals());

  it('三家平台使用固定授权入口；飞书携带 S256 challenge', () => {
    expect(
      new URL(
        adapter.authorize(
          fixture('wecom'),
          callback,
          'state',
          false,
          'challenge',
        ),
      ).hostname,
    ).toBe('open.work.weixin.qq.com');
    expect(
      new URL(
        adapter.authorize(
          fixture('dingtalk'),
          callback,
          'state',
          false,
          'challenge',
        ),
      ).searchParams.get('corpId'),
    ).toBe('fixture-company');
    const url = new URL(
      adapter.authorize(
        fixture('feishu'),
        callback,
        'state',
        false,
        'challenge',
      ),
    );
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe('challenge');
    expect(url.searchParams.get('redirect_uri')).toBe(callback);
  });

  it('拒绝其他飞书租户和无企业身份的企业微信用户', async () => {
    const fake = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ code: 0, access_token: 'fixture' }),
      )
      .mockResolvedValueOnce(
        Response.json({
          code: 0,
          data: { tenant_key: 'other', open_id: 'fixture' },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ errcode: 0, access_token: 'fixture' }),
      )
      .mockResolvedValueOnce(
        Response.json({ errcode: 0, openid: 'external-contact' }),
      );
    vi.stubGlobal('fetch', fake);
    for (const platform of ['feishu', 'wecom'] as const)
      await expect(
        adapter.identity(
          fixture(platform),
          'fixture',
          'code',
          callback,
          'verifier',
        ),
      ).rejects.toThrow('企业成员身份');
    expect(fake).toHaveBeenCalledTimes(4);
  });

  it.each([
    [60020, '企业可信 IP'],
    [40029, '授权码无效'],
    [48002, '权限不足'],
    [42001, '42001'],
    [0, '企业成员身份'],
  ] as const)(
    '企微绑定只返回安全提示（%s），不泄露凭据和原始响应',
    async (errcode, hint) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(
            Response.json({ errcode: 0, access_token: 'app-token' }),
          )
          .mockResolvedValueOnce(
            Response.json({
              errcode,
              errmsg: 'private-detail',
              openid: 'external-contact',
            }),
          ),
      );
      const result = adapter.identity(
        fixture('wecom'),
        'private-secret',
        'private-code',
        callback,
        '',
        'bind',
      );
      await expect(result).rejects.toThrow(hint);
      await expect(result).rejects.not.toThrow(
        /private|external-contact|app-token/,
      );
    },
  );
  it('企微凭据校验与绑定给出排查方向，匿名登录不暴露平台细节', async () => {
    const app = fixture('wecom');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ errcode: 60020 }))
        .mockRejectedValueOnce(new Error('sensitive url'))
        .mockResolvedValueOnce(
          Response.json({ errcode: 0, access_token: 'token' }),
        )
        .mockResolvedValueOnce(Response.json({ errcode: 60020 })),
    );
    await expect(adapter.verify(app, 'test')).rejects.toThrow('企业可信 IP');
    await expect(
      adapter.identity(app, 'test', 'code', callback, '', 'bind'),
    ).rejects.toThrow('网络连接');
    await expect(
      adapter.identity(app, 'test', 'code', callback, '', 'login'),
    ).rejects.toThrow('无法验证该平台的企业成员身份');
  });

  it('钉钉用本应用凭据查企业成员，忽略个人资料中的联系方式', async () => {
    const fake = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ accessToken: 'user-fixture' }))
      .mockResolvedValueOnce(
        Response.json({
          unionId: 'union-fixture',
          email: 'employee@example.test',
        }),
      )
      .mockResolvedValueOnce(Response.json({ accessToken: 'app-fixture' }))
      .mockResolvedValueOnce(
        Response.json({ errcode: 0, result: { userid: 'employee-fixture' } }),
      );
    vi.stubGlobal('fetch', fake);
    expect(
      await adapter.identity(
        fixture('dingtalk'),
        'fixture',
        'code',
        callback,
        'verifier',
      ),
    ).toBe('employee-fixture');
    const [url, options] = fake.mock.calls[3] as [URL, RequestInit];
    expect(url.searchParams.get('access_token')).toBe('app-fixture');
    expect(options.body).toBe(JSON.stringify({ unionid: 'union-fixture' }));
  });
});
