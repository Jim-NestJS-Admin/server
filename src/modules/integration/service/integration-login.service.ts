import { LoginFactor } from '../../../core/auth/login-factor.js';
import { Injectable } from '@nestjs/common';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { createHash, randomBytes } from 'node:crypto';
import { PLATFORM_TENANT_ID } from '../../../core/tenant/tenant.constants.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { AuthUserStore } from '../../../core/auth/auth-user.store.js';
import { SessionService } from '../../../core/auth/session.service.js';
import { TokenService } from '../../../core/auth/token.service.js';
import { AuthEvents } from '../../../core/auth/auth-events.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { IntegrationAppService } from './integration-app.service.js';
import { WecomAdapter } from './wecom-adapter.js';
import { UserSocial } from '../entity/integration.entity.js';
import { SocialLoginApp } from '../entity/social-login.entity.js';

@Injectable()
export class IntegrationLoginService {
  constructor(
    private readonly context: RequestContext,
    private readonly redis: RedisService,
    private readonly apps: IntegrationAppService,
    private readonly adapter: WecomAdapter,
    private readonly repos: TenantRepositoryFactory,
    private readonly users: AuthUserStore,
    private readonly factor: LoginFactor,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly events: AuthEvents,
    private readonly directory: SystemDirectory,
  ) {}
  private async assertLegacyLogin() {
    if (this.context.current().tenantId === PLATFORM_TENANT_ID)
      throw crudErrors.badRequest('平台账号请使用本人绑定的企业微信登录');
    const configured = await this.repos
      .for(SocialLoginApp)
      .query('a')
      .andWhere('a.platform = :platform', { platform: 'wecom' })
      .getCount();
    if (configured) throw crudErrors.badRequest('请使用当前企业微信登录入口');
  }
  async start(desktop: boolean, returnPath?: string) {
    await this.assertLegacyLogin();
    const app = await this.apps.configured();
    if (!app) throw crudErrors.badRequest('企业微信登录尚未启用');
    const state = randomBytes(32).toString('base64url');
    const browser = randomBytes(32).toString('base64url');
    await this.redis.call((r) =>
      r.set(
        this.redis.tenantKey(
          this.context.current().tenantId,
          'wecom',
          'state',
          state,
        ),
        JSON.stringify({
          browser: createHash('sha256').update(browser).digest('hex'),
          appId: app.id,
          version: app.version,
        }),
        'EX',
        300,
      ),
    );
    const redirect = `${app.adminUrl}?wecom=1${returnPath ? '&next=' + encodeURIComponent(returnPath) : ''}`;
    const url = new URL(
      desktop
        ? 'https://open.work.weixin.qq.com/wwopen/sso/qrConnect'
        : 'https://open.weixin.qq.com/connect/oauth2/authorize',
    );
    url.searchParams.set('appid', app.corpId);
    url.searchParams.set('agentid', app.agentId);
    url.searchParams.set('redirect_uri', redirect);
    url.searchParams.set('state', state);
    if (!desktop) {
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', 'snsapi_base');
      url.hash = 'wechat_redirect';
    }
    return { browser, body: { state, url: url.toString() } };
  }
  async login(
    state: string,
    code: string,
    browser: string | undefined,
    ip: string,
    userAgent: string,
  ) {
    await this.assertLegacyLogin();
    const tenantId = this.context.current().tenantId;
    const stateKey = this.redis.tenantKey(tenantId, 'wecom', 'state', state);
    if (!browser) throw crudErrors.badRequest('企业微信登录请求已失效');
    const value = await this.redis.call((r) => r.getdel(stateKey));
    if (!value) throw crudErrors.badRequest('企业微信登录请求已失效');
    const saved = JSON.parse(value) as {
      browser: string;
      appId: string;
      version: number;
    };
    const app = await this.apps.configured();
    if (
      !app ||
      saved.appId !== app.id ||
      saved.version !== app.version ||
      saved.browser !== createHash('sha256').update(browser).digest('hex')
    )
      throw crudErrors.badRequest('企业微信登录请求已失效');
    const codeKey = this.redis.tenantKey(
      tenantId,
      'wecom',
      'code',
      createHash('sha256').update(code).digest('hex'),
    );
    if (
      !(await this.redis.call((r) => r.set(codeKey, 'used', 'EX', 600, 'NX')))
    )
      throw crudErrors.badRequest('授权码已使用');
    const externalId = await this.adapter.user(
      app,
      this.apps.credentials(app).secret,
      code,
    );
    const social = await this.repos
      .for(UserSocial)
      .query('s')
      .andWhere(
        's.corpId = :corpId AND s.externalId = :externalId AND s.platform = :platform',
        { corpId: app.corpId, externalId, platform: 'wecom' },
      )
      .getOne();
    if (!social) throw crudErrors.badRequest('请先由管理员同步企业成员');
    return this.createSession(social.userId, ip, userAgent);
  }
  async createSession(userId: string, ip: string, userAgent: string) {
    if (this.factor.enabled)
      throw crudErrors.badRequest('已启用二次验证，请使用账号和动态码登录');
    const tenantId = this.context.current().tenantId;
    const epoch = await this.sessions.userEpoch(tenantId, userId);
    const profile = await this.users.findProfile(tenantId, userId);
    if (!profile?.enabled) throw crudErrors.badRequest('平台账号登录失败');
    const login = await this.users.findForLogin(tenantId, profile.username);
    if (!login?.enabled || login.id !== userId || login.totpCipher != null)
      throw crudErrors.badRequest('请使用账号和动态码登录');
    const orgs = await this.users.listOrgs(tenantId, userId);
    const identity = await this.directory.notificationIdentity(userId);
    const currentOrg =
      orgs.find((org) => org.id === identity?.orgId) ?? orgs[0];
    // 平台管理员的全局角色没有组织范围，与密码登录一致保留空组织。
    if (
      !currentOrg &&
      (tenantId !== PLATFORM_TENANT_ID ||
        !(await this.directory.grants(tenantId, userId)).some(
          (grant) => grant.scopeOrgId === null,
        ))
    )
      throw crudErrors.badRequest('账号尚未分配可用组织角色');
    const created = await this.sessions.create({
      tenantId,
      userId,
      orgId: currentOrg?.id ?? null,
      ip,
      userAgent,
      expectedEpoch: epoch,
    });
    if (!created) throw crudErrors.badRequest('平台账号登录失败，请重试');
    await this.events.loginSucceeded({
      tenantId,
      userId,
      username: profile.username,
      sessionId: created.session.sessionId,
      ip,
      userAgent,
    });
    return {
      refreshToken: created.refreshToken,
      body: {
        accessToken: await this.tokens.sign({
          tenantId,
          userId,
          sessionId: created.session.sessionId,
          sessionVersion: created.session.version,
          orgId: currentOrg?.id ?? null,
        }),
        expiresIn: this.tokens.accessTtlSeconds,
        tokenType: 'Bearer' as const,
      },
    };
  }
}
