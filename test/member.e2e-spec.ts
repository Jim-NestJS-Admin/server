import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { TenantQuotaService } from '../src/modules/tenant/service/tenant-quota.service.js';
import { MemberAccess } from '../src/modules/member/service/access.js';
import { MemberSms } from '../src/modules/notify/service/member-sms.js';
import { WechatExchange } from '../src/modules/member/service/login.js';
import { createTestModule } from './support/test-auth.js';
import { assertTestDatabase } from './support/test-database.js';
import { clearTestRedis, rawRedis } from './support/test-redis.js';
import { randomBytes } from 'node:crypto';
import { decodeProtectedHeader } from 'jose';
await vi.hoisted(async () => {
  process.env.INTEGRATION_MASTER_KEY = (await import('node:crypto'))
    .randomBytes(32)
    .toString('hex');
});
describe('T80 会员入口', () => {
  let app: INestApplication;
  let code = '';
  const phone = '+61412345678';
  const admin = (path: string, body: object = {}, t = '1') =>
    request(app.getHttpServer())
      .post('/admin/' + path)
      .set('x-test-tenant', t)
      .send(body);
  const api = (
    entry: string,
    path: string,
    body: object = {},
    tenant = 'default',
    token = '',
  ) =>
    request(app.getHttpServer())
      .post(
        '/' +
          (['mini', 'app'].includes(entry) ? 'app' : 'web') +
          '/member/' +
          path,
      )
      .set('X-Member-Tenant', tenant)
      .set('X-Member-Client', entry)
      .set('X-Member-Channel', ['mini', 'app'].includes(entry) ? entry : 'web')
      .set('Origin', 'https://' + entry + '.example.com')
      .set('Authorization', 'Bearer ' + token)
      .send(body);
  const skipCooldown = async () => {
    const a = app.get(MemberAccess);
    await a.ctx.run({ tenantId: '1' }, () =>
      a.redis.call((r) => r.del(a.key('cooldown', a.hash('number', phone)))),
    );
  };
  const otp = async (
    entry: string,
    t = 'default',
    binding?: string,
    phone = '+61412345678',
  ) => {
    const body = { phone, binding };
    const challenge = (await api(entry, 'auth/challenge', body, t).expect(200))
      .body.data;
    const solution = await solveChallenge({ challenge, deriveKey });
    const proof = Buffer.from(JSON.stringify({ challenge, solution })).toString(
      'base64',
    );
    await api(entry, 'auth/sms', { ...body, proof }, t).expect(200);
    return { phone, code, binding, consent: true };
  };
  beforeAll(async () => {
    const m = await createTestModule({ imports: [AppModule] })
      .overrideProvider(TenantQuotaService)
      .useValue({ siteLimit: async () => 10 })
      .overrideProvider(MemberSms)
      .useValue({
        send: (_channel: unknown, _phone: string, otp: string) => {
          code = otp;
        },
      })
      .overrideProvider(WechatExchange)
      .useValue({ exchange: () => 'wx-test-subject' })
      .compile();
    app = m.createNestApplication();
    configureApp(app);
    await app.init();
    const db = app.get(DataSource);
    assertTestDatabase(db.options.database, process.env.DB_NAME);
    for (const table of [
      'member_identity',
      'member_account',
      'member_client',
      'cms_site',
      'cms_locale',
    ])
      await db.query('DELETE FROM ' + table);
    for (const tenant of ['0', '1']) {
      await admin(
        'cms/locale/add',
        { data: { code: 'en', name: 'English' } },
        tenant,
      ).expect(200);
      for (const entry of ['au', 'sg', 'mini', 'app']) {
        const mobile = ['mini', 'app'].includes(entry);
        const siteId = mobile
          ? undefined
          : (
              await admin(
                'cms/site/add',
                {
                  data: {
                    code: entry,
                    name: entry,
                    domains: [entry + '.example.com'],
                    locales: ['en'],
                    defaultLocale: 'en',
                    timezone: 'UTC',
                  },
                },
                tenant,
              ).expect(200)
            ).body.data.id;
        await admin(
          'member/client/configure',
          {
            name: entry,
            code: entry,
            channel: mobile ? entry : 'web',
            origin: mobile ? '' : 'https://' + entry + '.example.com',
            siteId,
            signup: true,
            enabled: true,
            sid: 'AC' + randomBytes(16).toString('hex'),
            token: randomBytes(16).toString('hex'),
            sender: '+61412345670',
            appId: 'wx' + randomBytes(8).toString('hex'),
            appSecret: randomBytes(16).toString('hex'),
          },
          tenant,
        ).expect(200);
      }
    }
  }, 45000);
  beforeEach(async () => {
    const redis = rawRedis();
    try {
      await clearTestRedis(redis);
    } finally {
      await redis.quit();
    }
    const db = app.get(DataSource);
    await db.query('DELETE FROM member_identity');
    await db.query('DELETE FROM member_account');
  });
  afterAll(async () => {
    await app?.close();
  });
  it('未同意协议不能自动注册，未知入口和错误来源被拒绝', async () => {
    await api('unknown', 'auth/options').expect(401);
    await api('au', 'auth/options')
      .set('Origin', 'https://sg.example.com')
      .expect(403);
    const v = await otp('au', 'default', undefined, '+61412345671');
    await api('au', 'auth/login', { ...v, consent: false }).expect(401);
    expect(
      (await admin('member/account/page').expect(200)).body.data.total,
    ).toBe(0);
  });
  it('网站刷新 Cookie 加密轮换，拒绝篡改、跨租户、旧格式和重放', async () => {
    const login = await api('au', 'auth/login', await otp('au')).expect(200);
    const readCookie = (header: string) => {
      expect(header).toContain('Path=/web/member/auth');
      const pair = header.split(';')[0];
      const value = pair.slice('jna_member_rt='.length);
      expect(decodeProtectedHeader(value)).toEqual({
        alg: 'dir',
        enc: 'A256GCM',
      });
      return pair;
    };
    const first = readCookie(login.headers['set-cookie'][0]);
    const refresh = (value: string, tenant = 'default') =>
      api('au', 'auth/refresh', {}, tenant).set('Cookie', value);
    const parts = first.split('.');
    parts[3] = (parts[3][0] === 'A' ? 'B' : 'A') + parts[3].slice(1);
    await refresh(parts.join('.')).expect(401);
    await refresh(first, 'platform').expect(401);
    await refresh(
      'jna_member_rt=' + 'a'.repeat(36) + '.' + 'b'.repeat(64),
    ).expect(401);
    const rotated = await refresh(first).expect(200);
    expect(rotated.body.data.refreshToken).toBeUndefined();
    const second = readCookie(rotated.headers['set-cookie'][0]);
    expect(second).not.toBe(first);
    await refresh(first).expect(401);
    await refresh(second).expect(401);
  });
  it('隔离凭证、双站点同号登录、跨租户、微信绑定、停用和设备撤销', async () => {
    const clients = await admin('member/client/page').expect(200);
    expect(clients.body.data.list[0]).not.toHaveProperty('ciphertext');
    const verify = await otp('au');
    await api('sg', 'auth/login', verify).expect(401);
    const result = await api('au', 'auth/login', verify).expect(200);
    const token = result.body.data.accessToken;
    expect(token).toBeTruthy();
    expect(result.body.data.refreshToken).toBeUndefined();
    await api('au', 'auth/login', verify).expect(401);
    const me = (await api('au', 'me/info', {}, 'default', token).expect(200))
      .body.data;
    expect(me.phone).not.toBe(phone);
    await api('sg', 'me/info', {}, 'default', token).expect(401);
    await api('au', 'me/info', {}, 'platform', token).expect(401);
    const second = await otp('au', 'platform');
    await api('au', 'auth/login', second, 'platform').expect(200);
    expect(
      (await admin('member/account/page', {}, '0').expect(200)).body.data.total,
    ).toBe(1);
    const cookie = result.headers['set-cookie'][0];
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    await api('sg', 'auth/refresh')
      .set('Cookie', cookie.split(';')[0])
      .expect(401);
    await api('au', 'auth/refresh')
      .set('Cookie', cookie.split(';')[0])
      .expect(200);
    await api(
      'au',
      'me/update',
      { nickname: 'Alex', locale: 'en-AU' },
      'default',
      token,
    ).expect(200);
    await skipCooldown();
    const sg = (await api('sg', 'auth/login', await otp('sg')).expect(200)).body
      .data.accessToken;
    expect(
      (await api('sg', 'me/info', {}, 'default', sg).expect(200)).body.data,
    ).toMatchObject({ id: me.id, nickname: 'Alex', locale: 'en-AU' });
    const { devices } = (
      await admin('member/account/overview', { id: me.id }).expect(200)
    ).body.data;
    expect(devices).toHaveLength(2);
    await admin('member/account/revoke', {
      id: me.id,
      sessionId: devices.find((d: { client: string }) => d.client === 'au')
        .sessionId,
    })
      .set('Idempotency-Key', randomBytes(16).toString('hex'))
      .expect(200);
    await api('au', 'me/info', {}, 'default', token).expect(401);
    await api('sg', 'me/info', {}, 'default', sg).expect(200);
    await api('sg', 'me/logout', {}, 'default', sg).expect(200);
    await skipCooldown();
    const state = (await api('mini', 'auth/wechat/start').expect(200)).body.data
      .state;
    const wx = { code: 'valid-code', state };
    const binding = (await api('mini', 'auth/wechat', wx).expect(200)).body.data
      .binding;
    expect(binding).toBeTruthy();
    await api('mini', 'auth/wechat', wx).expect(401);
    const mini = await api(
      'mini',
      'auth/login',
      await otp('mini', 'default', binding),
    ).expect(200);
    const { refreshToken } = mini.body.data;
    const access = (
      await api('mini', 'auth/refresh', { refreshToken }).expect(200)
    ).body.data.accessToken;
    expect(
      (await api('mini', 'me/info', {}, 'default', access).expect(200)).body
        .data.id,
    ).toBe(me.id);
    const list = (await admin('member/account/page').expect(200)).body.data;
    expect(list.total).toBe(1);
    const { id, version } = list.list[0];
    expect(
      (await admin('member/account/overview', { id }).expect(200)).body.data
        .devices,
    ).toHaveLength(1);
    await admin('member/account/state', { id, version, enabled: false }).expect(
      200,
    );
    await api('mini', 'me/info', {}, 'default', access).expect(401);
  }, 30000);
  it('微信授权绑定当前入口且不可转移其他会员已绑定的身份', async () => {
    const signIn = async (n: string) =>
      (
        await api(
          'au',
          'auth/login',
          await otp('au', 'default', undefined, n),
        ).expect(200)
      ).body.data.accessToken;
    const owner = await signIn('+61412345674');
    const other = await signIn('+61412345675');
    const bind = async (token: string, status: number) => {
      const { state, url } = (
        await api('au', 'me/wechat/start', {}, 'default', token).expect(200)
      ).body.data;
      expect(new URL(url).searchParams.get('redirect_uri')).toBe(
        'https://au.example.com/member/wechat/callback',
      );
      const input = { state, code: 'wx-test' };
      await api('sg', 'auth/wechat', input).expect(401);
      await api('au', 'me/wechat', input, 'default', token).expect(status);
      await api('au', 'me/wechat', input, 'default', token).expect(401);
    };
    await bind(owner, 200);
    await bind(owner, 200);
    await bind(other, 409);
    expect(
      (await api('au', 'me/info', {}, 'default', other).expect(200)).body.data
        .wechat,
    ).toBe(false);
  });
  it('APP 刷新凭据单次轮换，重放后撤销该会话', async () => {
    const v = await otp('app', 'default', undefined, '+61412345672');
    const results = await Promise.all([
      api('app', 'auth/login', v),
      api('app', 'auth/login', v),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 401,
    ]);
    const { refreshToken } = results.find((r) => r.status === 200)!.body.data;
    const fresh = (
      await api('app', 'auth/refresh', { refreshToken }).expect(200)
    ).body.data;
    expect(fresh.refreshToken).not.toBe(refreshToken);
    await api('app', 'auth/refresh', { refreshToken }).expect(401);
    await api('app', 'me/info', {}, 'default', fresh.accessToken).expect(401);
  });
  it('重新配置单个入口后旧会话失效，设备列表不保留已失效会话', async () => {
    const { accessToken } = (
      await api('sg', 'auth/login', await otp('sg')).expect(200)
    ).body.data;
    const account = (
      await api('sg', 'me/info', {}, 'default', accessToken).expect(200)
    ).body.data;
    const row = (
      await admin('member/client/page').expect(200)
    ).body.data.list.find((e: { code: string }) => e.code === 'sg');
    const {
      id,
      version,
      name,
      code,
      channel,
      origin,
      siteId,
      appId,
      signup,
      enabled,
    } = row;
    await admin('member/client/configure', {
      id,
      version,
      name,
      code,
      channel,
      origin,
      siteId,
      appId,
      signup,
      enabled,
    }).expect(200);
    await api('sg', 'me/info', {}, 'default', accessToken).expect(401);
    expect(
      (await admin('member/account/overview', { id: account.id }).expect(200))
        .body.data.devices,
    ).toHaveLength(0);
  });
});
