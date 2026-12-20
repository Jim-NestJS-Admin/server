import { LoginFactor } from '../src/core/auth/login-factor.js';
import { IntegrationLoginService } from '../src/modules/integration/service/integration-login.service.js';
import { Injectable, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  TenantSource,
  BuiltinTenantSource,
} from '../src/core/tenant/tenant-source.js';
import { configureApp } from '../src/app.setup.js';
import {
  AuthUserStore,
  type AuthOrg,
  type AuthProfile,
  type AuthUser,
} from '../src/core/auth/auth-user.store.js';
import { CaptchaProvider } from '../src/core/auth/captcha/captcha.provider.js';
import { PasswordHasher } from '../src/core/auth/password.js';
import { SessionService } from '../src/core/auth/session.service.js';
import { AppConfigService } from '../src/core/config/app-config.service.js';
import { PermissionSource } from '../src/core/permission/permission-source.js';
import { RedisService } from '../src/core/redis/redis.service.js';
import {
  clearTestRedis,
  rawRedis,
  TEST_REDIS_PREFIX,
} from './support/test-redis.js';

const ORIGIN = 'http://localhost:8848';
const PASSWORD = 'Passw0rd!';

interface FakeUser extends AuthUser {
  username: string;
  orgs: AuthOrg[];
}

const ORG_AU: AuthOrg = { id: '10', name: '澳洲站', path: ['集团', '澳洲站'] };
const ORG_SG: AuthOrg = {
  id: '20',
  name: '新加坡站',
  path: ['集团', '新加坡站'],
};
const users = new Map<string, FakeUser>();
/** 测试在登录途中插入动作（模拟 T07 这时改密、停用） */
const hooks: {
  afterFind?: () => Promise<void>;
  beforeListOrgs?: () => Promise<void>;
} = {};

/** 测试用用户来源：代替 system 模块（T07）。每次返回当时的快照，和读数据库一样 */
@Injectable()
class FakeUserStore extends AuthUserStore {
  async findForLogin(tenantId: string, username: string) {
    const u = tenantId === '1' ? users.get(username) : undefined;
    const snapshot = u ? { ...u } : null;
    const hook = hooks.afterFind;
    hooks.afterFind = undefined;
    if (hook) await hook();
    return snapshot;
  }
  async findProfile(
    tenantId: string,
    userId: string,
  ): Promise<AuthProfile | null> {
    const u = [...users.values()].find((x) => x.id === userId);
    if (!u || tenantId !== '1') return null;
    return {
      id: u.id,
      username: u.username,
      nickname: u.username,
      avatar: null,
      enabled: u.enabled,
    };
  }
  async listOrgs(_t: string, userId: string) {
    const hook = hooks.beforeListOrgs;
    hooks.beforeListOrgs = undefined;
    if (hook) await hook();
    return [...users.values()].find((x) => x.id === userId)?.orgs ?? [];
  }
}

const cookieOf = (res: request.Response): string | null => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith('jna_rt='));
  if (!c) return null;
  const v = c.slice('jna_rt='.length, c.indexOf(';'));
  return v ? `jna_rt=${v}` : null;
};

describe('后台登录认证（T05）', () => {
  let app: INestApplication<App>;
  let raw: Redis;
  let hash: string;

  const http = () => request(app.getHttpServer());
  const captcha = async (account: string) =>
    (
      await http()
        .get('/admin/auth/captcha')
        .query({ purpose: 'login', account })
        .expect(200)
    ).body.data as { captchaId: string; image: string };
  /** 测试直接从 Redis 读答案（真实用户是看图） */
  const answerOf = async (tenantId: string, captchaId: string) =>
    (
      JSON.parse(
        (await raw.get(
          `${TEST_REDIS_PREFIX}t:${tenantId}:auth:captcha:${captchaId}`,
        ))!,
      ) as { answer: string }
    ).answer;
  /** 出题并「看图作答」，返回「编号|答案」 */
  const altchaFor = async (account: string) => {
    const { captchaId } = await captcha(account);
    return `${captchaId}|${await answerOf('1', captchaId)}`;
  };
  const login = (
    username: string,
    password: string,
    cap?: string,
    rememberDays?: number,
    oneTimePassword?: string,
  ) => {
    const [captchaId, captchaCode] = cap ? cap.split('|') : [];
    return http().post('/admin/auth/login').send({
      username,
      password,
      captchaId,
      captchaCode,
      rememberDays,
      oneTimePassword,
    });
  };
  /** 出题、解题、登录，返回访问令牌和刷新 Cookie */
  const signIn = async (username = 'admin') => {
    const res = await login(
      username,
      PASSWORD,
      await altchaFor(username),
    ).expect(200);
    return {
      token: res.body.data.accessToken as string,
      cookie: cookieOf(res)!,
      res,
    };
  };
  const refresh = (cookie: string | null, origin: string | null = ORIGIN) => {
    const r = http().post('/admin/auth/refresh');
    if (cookie) r.set('Cookie', cookie);
    if (origin) r.set('Origin', origin);
    return r;
  };
  const profile = (token: string) =>
    http()
      .get('/admin/session/profile')
      .set('Authorization', `Bearer ${token}`);
  const failCount = async (username: string) =>
    Number(
      (await raw.get(`${TEST_REDIS_PREFIX}t:1:auth:fail:acct:${username}`)) ??
        0,
    );

  const factor = { enabled: false, verify: vi.fn<LoginFactor['verify']>() };
  beforeAll(async () => {
    hash = await PasswordHasher.hash(PASSWORD);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // 此套件的用户来自FakeUserStore，租户目录也固定为内置来源；真实目录由tenant-*套件覆盖。
      .overrideProvider(LoginFactor)
      .useValue(factor)
      .overrideProvider(TenantSource)
      .useClass(BuiltinTenantSource)
      .overrideProvider(AuthUserStore)
      .useClass(FakeUserStore)
      // 模拟用户的编号可能与其他套件写入的真实用户重合，认证用例固定为无角色。
      .overrideProvider(PermissionSource)
      .useValue({
        loadGrants: async () => [],
        loadOrgs: async () => [],
        loadMenus: async () => [],
      } satisfies PermissionSource)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    raw = rawRedis();
  });

  afterAll(async () => {
    await raw.quit();
    await app.close();
  });

  beforeEach(async () => {
    await clearTestRedis(raw);
    users.clear();
    hooks.afterFind = undefined;
    hooks.beforeListOrgs = undefined;
    users.set('admin', {
      id: '1',
      username: 'admin',
      passwordHash: hash,
      enabled: true,
      defaultOrgId: '20',
      orgs: [ORG_AU, ORG_SG],
    });
    users.set('frozen', {
      id: '2',
      username: 'frozen',
      passwordHash: hash,
      enabled: false,
      defaultOrgId: null,
      orgs: [],
    });
    users.set('loner', {
      id: '3',
      username: 'loner',
      passwordHash: hash,
      enabled: true,
      defaultOrgId: null,
      orgs: [],
    });
  });

  afterEach(() => {
    factor.enabled = false;
    factor.verify.mockReset();
    vi.useRealTimers();
  });
  it('T101 全局二次验证要求正确密码及动态码，不能从第三方入口跳过', async () => {
    factor.enabled = true;
    expect(
      (await http().get('/admin/auth/tenant-hint').expect(200)).body.data
        .secondFactor,
    ).toBe(true);
    await expect(
      app.get(IntegrationLoginService).createSession('1', '127.0.0.1', 'test'),
    ).rejects.toThrow('二次验证');
    await login('admin', PASSWORD, await altchaFor('admin')).expect(400);
    expect(factor.verify).not.toHaveBeenCalled();
    const code = String(Date.now()).slice(-6);
    factor.verify.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const rejected = await login(
      'admin',
      PASSWORD,
      await altchaFor('admin'),
      undefined,
      code,
    ).expect(400);
    expect(cookieOf(rejected)).toBeNull();
    expect(factor.verify).toHaveBeenCalledWith('1', '1', code);
    const accepted = await login(
      'admin',
      PASSWORD,
      await altchaFor('admin'),
      undefined,
      code,
    ).expect(200);
    expect(cookieOf(accepted)).toBeTruthy();
  });
  it('T101 上游不可用时不发会话，不返回验证服务内部信息', async () => {
    factor.enabled = true;
    factor.verify.mockRejectedValueOnce(Error('factor-service-internal'));
    const res = await login(
      'admin',
      PASSWORD,
      await altchaFor('admin'),
      undefined,
      'unavailable',
    ).expect(503);
    expect(cookieOf(res)).toBeNull();
    expect(res.text).not.toContain('factor-service-internal');
  });

  describe('登录', () => {
    it('出题接口原样返回 ALTCHA 题目，不包统一结构，也不带难度级别', async () => {
      const ch = await captcha('admin');
      expect(ch.captchaId).toMatch(/^[0-9a-f-]{36}$/);
      expect(ch.image).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(JSON.stringify(ch)).not.toContain(
        await answerOf('1', ch.captchaId),
      );
      expect(ch).not.toHaveProperty('code');
      expect(ch).not.toHaveProperty('level');
    });

    it('正常登录：返回访问令牌，刷新令牌在 HttpOnly Cookie 里；进入默认组织', async () => {
      const { res, token } = await signIn();
      expect(res.body).toMatchObject({
        code: 1000,
        data: { tokenType: 'Bearer', expiresIn: 1800 },
      });
      expect(JSON.stringify(res.body)).not.toContain('jna_rt');
      const set = (res.headers['set-cookie'] as unknown as string[]).join(';');
      expect(set).toMatch(/HttpOnly/);
      expect(set).toMatch(/Secure/);
      expect(set).toMatch(/SameSite=Strict/);
      expect(set).toMatch(/Path=\/admin\/auth/);
      const me = await profile(token).expect(200);
      expect(me.body.data).toEqual({
        user: { id: '1', username: 'admin', nickname: 'admin', avatar: null },
        currentOrg: ORG_SG,
        orgs: [ORG_AU, ORG_SG],
        locale: 'zh-CN',
        superAdmin: false,
        tenant: { id: '1', code: 'default', name: '默认租户', platform: false },
      });
    });

    it('多租户识别（阶段 2）：没绑定域名时登录页要填租户编码，按 X-Tenant-Code 找租户', async () => {
      expect(
        (await http().get('/admin/auth/tenant-hint').expect(200)).body.data,
      ).toEqual({
        rememberDays: [1, 7],
        mode: 'code',
      });
      const withTenant = async (
        code: string,
        tenantId: string,
        status: number,
      ) => {
        const ch = (
          await http()
            .get('/admin/auth/captcha')
            .set('X-Tenant-Code', code)
            .query({ purpose: 'login', account: 'admin' })
            .expect(200)
        ).body.data as { captchaId: string };
        return http()
          .post('/admin/auth/login')
          .set('X-Tenant-Code', code)
          .send({
            username: 'admin',
            password: PASSWORD,
            captchaId: ch.captchaId,
            captchaCode: await answerOf(tenantId, ch.captchaId),
          })
          .expect(status);
      };
      // 编码大小写、空格不敏感；default 就是默认租户
      const ok = await withTenant(' Default ', '1', 200);
      expect(ok.body.data.accessToken).toBeTruthy();
      // 编码不存在 / 格式不对 / 平台里没有这个账号：和密码错误一样的提示，不泄露租户是否存在
      for (const [code, tenantId] of [
        ['nobody', '18446744073709551615'],
        ['../1', '18446744073709551615'],
        ['platform', '0'],
      ]) {
        const res = await withTenant(code, tenantId, 400);
        expect(res.body).toEqual({
          code: 4000,
          data: null,
          message: '账号或密码错误',
        });
      }
    });

    it('账号不区分大小写、忽略首尾空格；没有组织的用户当前组织为空', async () => {
      const res = await login(
        ' ADMIN ',
        PASSWORD,
        await altchaFor('Admin'),
      ).expect(200);
      expect(res.body.data.accessToken).toBeTruthy();
      const { token } = await signIn('loner');
      expect(
        (await profile(token).expect(200)).body.data.currentOrg,
      ).toBeNull();
    });

    it('账号不存在、密码错、已停用：一律 400「账号或密码错误」，都计失败次数', async () => {
      for (const [u, p] of [
        ['nobody', PASSWORD],
        ['admin', 'wrong-pass1'],
        ['frozen', PASSWORD],
      ]) {
        const res = await login(u, p, await altchaFor(u)).expect(400);
        expect(res.body).toEqual({
          code: 4000,
          data: null,
          message: '账号或密码错误',
        });
        expect(await failCount(u)).toBe(1);
      }
    });

    it('同一账号连续输错 5 次锁定：429 带 Retry-After，密码对了也不行；账号不存在照样锁', async () => {
      for (const u of ['admin', 'ghost']) {
        for (let i = 0; i < 5; i++)
          await login(u, 'wrong-pass1', await altchaFor(u)).expect(400);
        const res = await login(u, PASSWORD, await altchaFor(u)).expect(429);
        expect(res.body.code).toBe(4029);
        expect(res.body.data.retryAfterSeconds).toBeGreaterThan(800);
        expect(Number(res.headers['retry-after'])).toBe(
          res.body.data.retryAfterSeconds,
        );
      }
    });

    it('同一 IP 输错太多：换账号也被锁', async () => {
      await login('a1', 'wrong-pass1', await altchaFor('a1')).expect(400);
      const [ipKey] = await raw.keys(TEST_REDIS_PREFIX + 't:1:auth:fail:ip:*');
      await raw.set(ipKey, 20, 'EX', 900);
      await login('admin', PASSWORD, await altchaFor('admin')).expect(429);
    });

    it('登录成功清掉这个账号的失败次数', async () => {
      await login('admin', 'wrong-pass1', await altchaFor('admin')).expect(400);
      await signIn();
      expect(await failCount('admin')).toBe(0);
    });
  });

  describe('限流（T25）', () => {
    it('同一 IP 一分钟内登录超过 20 次：429，带 Retry-After', async () => {
      for (let i = 0; i < 20; i++) await login('nobody' + i, 'x');
      const res = await login('nobody', 'x').expect(429);
      expect(res.body.code).toBe(4029);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  describe('验证码：全部在核对密码之前拒绝，不计失败次数', () => {
    const rejected = async (res: request.Response) => {
      expect(res.status).toBe(400);
      expect(res.body.data).toEqual({
        errors: [
          { field: 'captchaCode', messages: ['验证码错误，请重新输入'] },
        ],
      });
      // 用错误密码也是人机验证错误，说明没有走到密码校验
      expect(await failCount('admin')).toBe(0);
    };

    it('没带结果、乱填', async () => {
      await rejected(await login('admin', 'wrong-pass1'));
      await rejected(await login('admin', 'wrong-pass1', 'bad-id|abcd'));
    });

    it('重复提交同一结果', async () => {
      const a = await altchaFor('admin');
      await login('admin', PASSWORD, a).expect(200);
      await rejected(await login('admin', 'wrong-pass1', a));
    });

    it('并发提交同一结果：只有一次成功', async () => {
      const a = await altchaFor('admin');
      const all = await Promise.all(
        Array.from({ length: 6 }, () => login('admin', PASSWORD, a)),
      );
      expect(all.filter((r) => r.status === 200)).toHaveLength(1);
      expect(all.filter((r) => r.status === 400)).toHaveLength(5);
    });

    it('拿别的账号（或匿名）出的题登录', async () => {
      await rejected(
        await login('admin', 'wrong-pass1', await altchaFor('bob')),
      );
      await rejected(await login('admin', 'wrong-pass1', await altchaFor('')));
    });

    it('答错：这道题立即作废，再填对也不行', async () => {
      const a = await altchaFor('admin');
      const id = a.split('|')[0];
      await rejected(await login('admin', PASSWORD, `${id}|zzzz`));
      await rejected(await login('admin', PASSWORD, a));
    });

    it('登录题拿去别的用途、别的租户', async () => {
      const provider = app.get(CaptchaProvider);
      for (const binding of [
        { purpose: 'sms' as const, tenantId: '1', subject: 'admin' },
        { purpose: 'login' as const, tenantId: '2', subject: 'admin' },
      ]) {
        const { captchaId } = await provider.create(binding, 2);
        const answer = await answerOf(binding.tenantId, captchaId);
        await rejected(
          await login('admin', 'wrong-pass1', `${captchaId}|${answer}`),
        );
      }
    });

    it('题目过期（2 分钟，Redis 里到期就没了）', async () => {
      const a = await altchaFor('admin');
      await raw.pexpire(
        `${TEST_REDIS_PREFIX}t:1:auth:captcha:${a.split('|')[0]}`,
        1,
      );
      await new Promise((r) => setTimeout(r, 20));
      await rejected(await login('admin', 'wrong-pass1', a));
    });

    it('难度升级前出的旧题作废，必须重新出题', async () => {
      const old = await altchaFor('admin');
      await login('admin', 'wrong-pass1', await altchaFor('admin')).expect(400);
      const res = await login('admin', PASSWORD, old).expect(400);
      expect(res.body.data.errors[0].field).toBe('captchaCode');
      expect(await failCount('admin')).toBe(1);
      await login('admin', PASSWORD, await altchaFor('admin')).expect(200);
    });
  });

  describe('访问令牌：每次请求核对会话', () => {
    it('没带、乱写、被篡改、过期：401 / 4001', async () => {
      const { token } = await signIn();
      await http().get('/admin/session/profile').expect(401);
      expect((await profile('abc.def.ghi').expect(401)).body.code).toBe(4001);
      const [h, p, s] = token.split('.');
      const forged = JSON.parse(Buffer.from(p, 'base64url').toString());
      forged.sub = '2';
      await profile(
        [h, Buffer.from(JSON.stringify(forged)).toString('base64url'), s].join(
          '.',
        ),
      ).expect(401);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 31 * 60_000);
      await profile(token).expect(401);
    });

    it('踢人（吊销用户全部会话）：旧访问令牌下一次请求立即被拒，刷新也失败', async () => {
      const a = await signIn();
      const b = await signIn();
      await app.get(SessionService).revokeUser('1', '1');
      await profile(a.token).expect(401);
      await profile(b.token).expect(401);
      await refresh(a.cookie).expect(401);
    });

    it('账号停用但漏了吊销会话：刷新时再核对一次，拒绝并吊销', async () => {
      const { token, cookie } = await signIn();
      users.get('admin')!.enabled = false;
      await refresh(cookie).expect(401);
      await profile(token).expect(401);
    });

    it('Redis 不可用：受保护接口一律 503，不放行；登录也 503', async () => {
      const { token } = await signIn();
      const client = app.get(RedisService).client;
      client.disconnect();
      try {
        expect((await profile(token).expect(503)).body.code).toBe(5003);
        await login('admin', PASSWORD, 'x').expect(503);
      } finally {
        await client.connect();
      }
      await profile(token).expect(200);
    });
  });

  describe('用户失效版本：吊销和建会话怎么交错都不漏', () => {
    const base = {
      tenantId: '1',
      userId: '1',
      orgId: null,
      ip: 'x',
      userAgent: 'ua',
    };
    const valid = (svc: SessionService, sid: string) =>
      svc.verify('1', sid, '1', 1).then((r) => r !== null);

    it('吊销后，用吊销前读到的版本建会话失败；之后新建的会话能被列出、能被再次吊销', async () => {
      const svc = app.get(SessionService);
      const epoch = await svc.userEpoch('1', '1');
      const a = (await svc.create({ ...base, expectedEpoch: epoch }))!;
      await svc.revokeUser('1', '1');
      expect(await valid(svc, a.session.sessionId)).toBe(false);
      expect(await svc.create({ ...base, expectedEpoch: epoch })).toBeNull();
      const b = (await svc.create({
        ...base,
        expectedEpoch: await svc.userEpoch('1', '1'),
      }))!;
      expect(await valid(svc, b.session.sessionId)).toBe(true);
      expect(
        (await svc.listUserSessions('1', '1')).map((x) => x.sessionId),
      ).toEqual([b.session.sessionId]);
      await svc.revokeUser('1', '1');
      expect(await valid(svc, b.session.sessionId)).toBe(false);
      expect(await svc.listUserSessions('1', '1')).toEqual([]);
    });

    it('吊销和建会话并发交错多轮：最后再吊销一次，没有任何会话还有效', async () => {
      const svc = app.get(SessionService);
      const sids: string[] = [];
      for (let i = 0; i < 30; i++) {
        const epoch = await svc.userEpoch('1', '1');
        const [, created] = await Promise.all([
          svc.revokeUser('1', '1'),
          svc.create({ ...base, expectedEpoch: epoch }),
          svc
            .create({ ...base, expectedEpoch: epoch })
            .then((c) => c && sids.push(c.session.sessionId)),
        ]);
        if (created) sids.push(created.session.sessionId);
      }
      const listed = (await svc.listUserSessions('1', '1')).map(
        (x) => x.sessionId,
      );
      for (const sid of sids)
        if (await valid(svc, sid)) expect(listed).toContain(sid);
      await svc.revokeUser('1', '1');
      for (const sid of sids) expect(await valid(svc, sid)).toBe(false);
    });

    it('单处登录：并发登录只有一个会话有效；再登录一次，之前的失效', async () => {
      const config = app.get(AppConfigService);
      const single = new SessionService(
        { auth: { ...config.auth, singleSession: true } } as AppConfigService,
        app.get(RedisService),
      );
      const epoch = await single.userEpoch('1', '1');
      const all = await Promise.all(
        Array.from({ length: 5 }, () =>
          single.create({ ...base, expectedEpoch: epoch }),
        ),
      );
      const ok = all.filter((x) => x !== null);
      expect(ok).toHaveLength(1);
      const first = ok[0]!.session.sessionId;
      expect(await valid(single, first)).toBe(true);
      const next = (await single.create({
        ...base,
        expectedEpoch: await single.userEpoch('1', '1'),
      }))!;
      expect(await valid(single, first)).toBe(false);
      expect(await valid(single, next.session.sessionId)).toBe(true);
      expect(
        (await single.listUserSessions('1', '1')).map((x) => x.sessionId),
      ).toEqual([next.session.sessionId]);
    });
  });

  describe('登录途中账号被停用或改密（T07 先提交数据库再 revokeUser）：这次登录建不成会话', () => {
    const noSession = async () =>
      expect(await app.get(SessionService).listUserSessions('1', '1')).toEqual(
        [],
      );
    const t07 = (change: (u: FakeUser) => void) => async () => {
      change(users.get('admin')!);
      await app.get(SessionService).revokeUser('1', '1');
    };

    it('核对密码时读到的还是旧数据，之后被停用', async () => {
      hooks.afterFind = t07((u) => (u.enabled = false));
      await login('admin', PASSWORD, await altchaFor('admin')).expect(400);
      await noSession();
    });

    it('核对密码时读到的还是旧密码，之后改了密码', async () => {
      const newHash = await PasswordHasher.hash('N3w-passw0rd');
      hooks.afterFind = t07((u) => (u.passwordHash = newHash));
      await login('admin', PASSWORD, await altchaFor('admin')).expect(400);
      await noSession();
    });

    it('账号复核之后、建会话之前被停用', async () => {
      hooks.beforeListOrgs = t07((u) => (u.enabled = false));
      const res = await login(
        'admin',
        PASSWORD,
        await altchaFor('admin'),
      ).expect(400);
      expect(res.body.message).toBe('登录失败，请重试');
      await noSession();
    });
  });

  describe('刷新令牌轮换', () => {
    it('刷新：换新的访问令牌和刷新令牌', async () => {
      const { cookie } = await signIn();
      const res = await refresh(cookie).expect(200);
      expect(res.body.data.tokenType).toBe('Bearer');
      const next = cookieOf(res);
      expect(next).toBeTruthy();
      expect(next).not.toBe(cookie);
      await profile(res.body.data.accessToken).expect(200);
      await refresh(next).expect(200);
    });

    it('没有 Cookie、乱写：401 并清 Cookie', async () => {
      const res = await refresh(null).expect(401);
      expect((res.headers['set-cookie'] as unknown as string[]).join()).toMatch(
        /jna_rt=;/,
      );
      await refresh('jna_rt=not-a-real-token-at-all-xxxx').expect(401);
    });

    it('来源不是后台地址：403', async () => {
      const { cookie } = await signIn();
      await refresh(cookie, null).expect(403);
      await refresh(cookie, 'https://evil.example.com').expect(403);
      await refresh(cookie).expect(200);
    });

    it('并发用同一个刷新令牌：只成功一个', async () => {
      const { cookie } = await signIn();
      const all = await Promise.all(
        Array.from({ length: 5 }, () => refresh(cookie)),
      );
      expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    });

    it('旧刷新令牌被再次使用：吊销这个会话的整个令牌族，其他设备不受影响', async () => {
      const phone = await signIn();
      const pc = await signIn();
      const r1 = await refresh(pc.cookie).expect(200);
      await refresh(pc.cookie).expect(401);
      // 这台设备刷新出来的新令牌也一起作废
      await profile(r1.body.data.accessToken).expect(401);
      await refresh(cookieOf(r1)).expect(401);
      await profile(pc.token).expect(401);
      // 另一台设备不受影响
      await profile(phone.token).expect(200);
      await refresh(phone.cookie).expect(200);
    });
  });

  describe('退出', () => {
    it('退出后访问令牌和刷新令牌都失效；会话本来就没了也返回 200', async () => {
      const { token, cookie } = await signIn();
      await http()
        .post('/admin/auth/logout')
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await profile(token).expect(401);
      await refresh(cookie).expect(401);
      await http().post('/admin/auth/logout').set('Origin', ORIGIN).expect(200);
    });

    it('只带 Cookie 也能退出', async () => {
      const { token, cookie } = await signIn();
      await http()
        .post('/admin/auth/logout')
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .expect(200);
      await profile(token).expect(401);
    });
  });

  describe('切换组织', () => {
    const switchOrg = (token: string, orgId: string, origin = ORIGIN) =>
      http()
        .post('/admin/session/switch-org')
        .set('Authorization', `Bearer ${token}`)
        .set('Origin', origin)
        .send({ orgId });

    it.each([undefined, 1, 7])(
      '保持登录 %s 天，刷新和切换组织保留原 Cookie 策略',
      async (days) => {
        const first = await login(
          'admin',
          PASSWORD,
          await altchaFor('admin'),
          days,
        ).expect(200);
        const second = await refresh(cookieOf(first)!).expect(200);
        const third = await switchOrg(
          second.body.data.accessToken,
          '10',
        ).expect(200);
        for (const res of [first, second, third]) {
          const cookie = (
            res.headers['set-cookie'] as unknown as string[]
          ).join(';');
          expect(cookie).toMatch(/HttpOnly/);
          expect(cookie).toMatch(/Secure/);
          if (!days) expect(cookie).not.toMatch(/Max-Age|Expires/i);
          else {
            const age = Number(cookie.match(/Max-Age=(\d+)/)?.[1]);
            expect(age).toBeGreaterThan(days * 86400 - 30);
            expect(age).toBeLessThanOrEqual(days * 86400);
          }
        }
      },
    );

    it('服务端限制为一天时，隐藏七天选项且拒绝越限', async () => {
      const config = app.get(AppConfigService);
      const limited = { ...config.auth, refreshTtlSeconds: 86400 };
      const spy = vi.spyOn(config, 'auth', 'get').mockReturnValue(limited);
      try {
        const hint = await http().get('/admin/auth/tenant-hint').expect(200);
        expect(hint.body.data.rememberDays).toEqual([1]);
        await login('admin', PASSWORD, await altchaFor('admin'), 7).expect(400);
      } finally {
        spy.mockRestore();
      }
    });

    it.each([7, 29, 30, 90])(
      '上限 %s 天时，三十天选项的展示和实际授权一致',
      async (limit) => {
        const config = app.get(AppConfigService);
        const limited = { ...config.auth, refreshTtlSeconds: limit * 86400 };
        const spy = vi.spyOn(config, 'auth', 'get').mockReturnValue(limited);
        try {
          const hint = await http().get('/admin/auth/tenant-hint').expect(200);
          const allowed = limit >= 30;
          expect(hint.body.data.rememberDays).toEqual(
            allowed ? [1, 7, 30] : [1, 7],
          );
          const first = await login(
            'admin',
            PASSWORD,
            await altchaFor('admin'),
            30,
          ).expect(allowed ? 200 : 400);
          if (!allowed) return;
          const second = await refresh(cookieOf(first)!).expect(200);
          const third = await switchOrg(
            second.body.data.accessToken,
            '10',
          ).expect(200);
          for (const res of [first, second, third]) {
            const cookie = (
              res.headers['set-cookie'] as unknown as string[]
            ).join(';');
            const age = Number(cookie.match(/Max-Age=(\d+)/)?.[1]);
            expect(age).toBeGreaterThan(30 * 86400 - 30);
            expect(age).toBeLessThanOrEqual(30 * 86400);
          }
        } finally {
          spy.mockRestore();
        }
      },
    );

    it('一天的持久登录经过一小时再刷新，只下发剩余期限', async () => {
      const first = await login(
        'admin',
        PASSWORD,
        await altchaFor('admin'),
        1,
      ).expect(200);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 3600000);
      const second = await refresh(cookieOf(first)!).expect(200);
      const set = (second.headers['set-cookie'] as unknown as string[]).join(
        ';',
      );
      const age = Number(set.match(/Max-Age=(\d+)/)?.[1]);
      expect(age).toBeLessThanOrEqual(82800);
      expect(age).toBeGreaterThan(82770);
    });

    it('拒绝客户端自行指定保持登录期限', async () => {
      await login('admin', PASSWORD, await altchaFor('admin'), 99).expect(400);
    });

    it('换成新组织的令牌，旧访问令牌立即失效，刷新令牌一起换', async () => {
      const { token, cookie } = await signIn();
      const res = await switchOrg(token, '10').expect(200);
      const next = res.body.data.accessToken as string;
      expect((await profile(next).expect(200)).body.data.currentOrg).toEqual(
        ORG_AU,
      );
      await profile(token).expect(401);
      const newCookie = cookieOf(res);
      expect(newCookie).not.toBe(cookie);
      const r = await refresh(newCookie).expect(200);
      expect(
        (await profile(r.body.data.accessToken).expect(200)).body.data
          .currentOrg,
      ).toEqual(ORG_AU);
    });

    it('在这个组织没有角色：403，令牌不变', async () => {
      const { token } = await signIn();
      await switchOrg(token, '99').expect(403);
      await profile(token).expect(200);
    });

    it('来源不是后台地址：403', async () => {
      const { token } = await signIn();
      await switchOrg(token, '10', 'https://evil.example.com').expect(403);
    });
  });
});
