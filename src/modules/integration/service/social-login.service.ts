import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { PLATFORM_TENANT_ID } from '../../../core/tenant/tenant.constants.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import type {
  SocialConfigBody,
  SocialExchangeBody,
  SocialStartBody,
} from '../dto/social-login.dto.js';
import { UserSocial } from '../entity/integration.entity.js';
import {
  SocialLoginApp,
  SocialLoginLink,
  socialPlatforms,
  type SocialPlatform,
} from '../entity/social-login.entity.js';
import { IntegrationAppService } from './integration-app.service.js';
import { IntegrationCrypto } from './integration-crypto.js';
import { IntegrationLoginService } from './integration-login.service.js';
import { SocialLoginAdapter } from './social-login-adapter.js';

const lifetime = 300;
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
export type SocialFlow = 'login' | 'bind';

interface Attempt {
  appId: string;
  version: number;
  browser: string;
  userId: string | null;
  verifier: string;
}

@Injectable()
export class SocialLoginService {
  constructor(
    private readonly context: RequestContext,
    private readonly repos: TenantRepositoryFactory,
    private readonly redis: RedisService,
    private readonly crypto: IntegrationCrypto,
    private readonly config: AppConfigService,
    private readonly ledger: IdempotencyLedger,
    private readonly provider: SocialLoginAdapter,
    private readonly auth: IntegrationLoginService,
    private readonly legacy: IntegrationAppService,
  ) {}

  private get isPlatformTenant() {
    return this.context.current().tenantId === PLATFORM_TENANT_ID;
  }

  private apps(platform?: SocialPlatform, manager?: EntityManager) {
    const query = this.repos.for(SocialLoginApp).query('a', manager);
    if (this.isPlatformTenant)
      query.andWhere('a.platform = :allowedProvider', {
        allowedProvider: 'wecom',
      });
    return platform
      ? query.andWhere('a.platform = :platform', { platform })
      : query;
  }

  private links(appId: string, manager?: EntityManager) {
    return this.repos
      .for(SocialLoginLink)
      .query('l', manager)
      .andWhere('l.appId = :appId', { appId });
  }
  private directoryLinks(corpId: string, manager?: EntityManager) {
    return this.repos
      .for(UserSocial)
      .query('s', manager)
      .andWhere('s.platform = :platform AND s.corpId = :corpId', {
        platform: 'wecom',
        corpId,
      });
  }

  private async configured(platform: SocialPlatform) {
    const app = await this.apps(platform)
      .addSelect('a.secretCipher')
      .andWhere('a.enabled = true')
      .getOne();
    if (!app) throw crudErrors.badRequest('该平台登录尚未启用');
    return app;
  }

  private aad(platform: SocialPlatform) {
    return `${this.context.current().tenantId}:social-login:${platform}`;
  }

  private callback(app: SocialLoginApp, flow: SocialFlow) {
    const url = new URL(app.origin);
    url.searchParams.set('social', app.platform);
    url.searchParams.set('flow', flow);
    return url.href;
  }

  async list() {
    return {
      list: (await this.apps().getMany()).map((app) => ({
        platform: app.platform,
        companyId: app.companyId,
        clientId: app.clientId,
        origin: app.origin,
        callback: this.callback(app, 'login'),
        bindCallback: this.callback(app, 'bind'),
        enabled: app.enabled,
        version: app.version,
      })),
    };
  }

  async options() {
    const configured = await this.apps().getMany();
    const platforms = configured
      .filter((app) => app.enabled)
      .map((app) => app.platform);
    const legacyWecom =
      !this.isPlatformTenant &&
      !configured.some((app) => app.platform === 'wecom') &&
      !!(await this.legacy.configured());
    return { platforms, legacyWecom };
  }

  async save(body: SocialConfigBody) {
    if (this.isPlatformTenant && body.platform !== 'wecom')
      throw crudErrors.badRequest('平台租户仅支持企业微信登录');
    const origin = URL.parse(body.origin);
    if (
      !origin ||
      origin.protocol !== 'https:' ||
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      origin.pathname !== '/' ||
      !this.config.auth.adminOrigins.includes(origin.origin)
    )
      throw crudErrors.badRequest('请选择部署已允许的 HTTPS 后台地址');

    // 外部请求在事务前完成；事务内重新核对版本。
    const current = await this.apps(body.platform)
      .addSelect('a.secretCipher')
      .getOne();
    if (current ? current.version !== body.version : body.version !== undefined)
      throw crudErrors.versionConflict();
    const changedIdentity =
      current &&
      (current.companyId !== body.companyId ||
        current.clientId !== body.clientId);
    if ((!current || changedIdentity) && !body.secret)
      throw crudErrors.badRequest('新增配置或更换应用时必须填写密钥');
    const values = {
      platform: body.platform,
      companyId: body.companyId,
      clientId: body.clientId,
      origin: origin.origin,
      enabled: body.enabled,
    };
    const draft = Object.assign(new SocialLoginApp(), values);
    const secret =
      body.secret ??
      this.crypto.decrypt(current!.secretCipher, this.aad(body.platform));
    if (body.enabled || body.secret) await this.provider.verify(draft, secret);

    await this.ledger.transaction(async (manager) => {
      const old = await this.apps(body.platform, manager)
        .setLock('pessimistic_write')
        .getOne();
      if (old ? old.version !== body.version : body.version !== undefined)
        throw crudErrors.versionConflict();
      if (
        old &&
        changedIdentity &&
        (await this.links(old.id, manager).getCount())
      )
        throw crudErrors.badRequest('应用仍有账号绑定，请先解绑再更换');
      const update = {
        ...values,
        secretCipher: this.crypto.encrypt(secret, this.aad(body.platform)),
      };
      const repo = this.repos.for(SocialLoginApp);
      if (old) await repo.update([old.id], update, manager);
      else await repo.insert(update, manager);
    });
    return { ok: true };
  }

  async bindings() {
    const principal = this.context.current();
    const apps = await this.apps().getMany();
    const companyId =
      apps.find((app) => app.platform === 'wecom')?.companyId ??
      (this.isPlatformTenant
        ? undefined
        : (await this.legacy.configured())?.corpId);
    const directoryManaged =
      !this.isPlatformTenant &&
      !!companyId &&
      (await this.directoryLinks(companyId)
        .andWhere('s.userId = :userId', { userId: principal.userId })
        .getCount()) > 0;
    const links = await this.repos
      .for(SocialLoginLink)
      .query('l')
      .andWhere('l.userId = :userId', { userId: principal.userId })
      .getMany();
    return {
      list: socialPlatforms
        .filter((p) => !this.isPlatformTenant || p === 'wecom')
        .map((platform) => {
          const app = apps.find((item) => item.platform === platform);
          const synced = platform === 'wecom' && directoryManaged;
          return {
            platform,
            enabled: app?.enabled ?? false,
            linked:
              synced || (!!app && links.some((link) => link.appId === app.id)),
            directoryManaged: synced,
          };
        }),
    };
  }

  private stateKey(platform: SocialPlatform, flow: SocialFlow, state: string) {
    return this.redis.tenantKey(
      this.context.current().tenantId,
      'social-login',
      platform,
      flow,
      state,
    );
  }

  async start(body: SocialStartBody, flow: SocialFlow) {
    const app = await this.configured(body.platform);
    const state = randomBytes(32).toString('base64url');
    const browser = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const attempt: Attempt = {
      appId: app.id,
      version: app.version,
      browser: hash(browser),
      userId: flow === 'bind' ? this.context.current().userId : null,
      verifier,
    };
    await this.redis.call((r) =>
      r.set(
        this.stateKey(body.platform, flow, state),
        JSON.stringify(attempt),
        'EX',
        lifetime,
      ),
    );
    return {
      browser,
      url: this.provider.authorize(
        app,
        this.callback(app, flow),
        state,
        !!body.embedded,
        hash(verifier),
      ),
    };
  }

  private async exchange(
    body: SocialExchangeBody,
    browser: string | undefined,
    flow: SocialFlow,
  ) {
    const invalid = () =>
      crudErrors.badRequest('平台授权请求已失效，请重新发起');
    if (!browser) throw invalid();
    const stored = await this.redis.call((r) =>
      r.getdel(this.stateKey(body.platform, flow, body.state)),
    );
    if (!stored) throw invalid();
    const attempt = JSON.parse(stored) as Attempt;
    const app = await this.configured(body.platform);
    if (
      attempt.appId !== app.id ||
      attempt.version !== app.version ||
      attempt.browser !== hash(browser) ||
      (flow === 'bind' && attempt.userId !== this.context.current().userId)
    )
      throw invalid();
    const codeKey = this.redis.tenantKey(
      this.context.current().tenantId,
      'social-login-code',
      body.platform,
      hash(body.code),
    );
    if (
      !(await this.redis.call((r) => r.set(codeKey, 'used', 'EX', 600, 'NX')))
    )
      throw invalid();
    const externalId = await this.provider.identity(
      app,
      this.crypto.decrypt(app.secretCipher, this.aad(body.platform)),
      body.code,
      this.callback(app, flow),
      attempt.verifier,
      flow,
    );
    if (externalId.length > 150) throw invalid();
    return { app, externalId };
  }

  async login(
    body: SocialExchangeBody,
    browser: string | undefined,
    ip: string,
    agent: string,
  ) {
    const { app, externalId } = await this.exchange(body, browser, 'login');
    const current = await this.apps(app.platform).getOne();
    if (!current?.enabled || current.version !== app.version)
      throw crudErrors.badRequest('平台授权请求已失效，请重新发起');
    const link = await this.links(app.id)
      .andWhere('l.externalId = :externalId', { externalId })
      .getOne();
    // 平台扫码只认本人显式绑定，通讯录关联不能授予平台身份。
    const synced =
      !this.isPlatformTenant && app.platform === 'wecom'
        ? await this.directoryLinks(app.companyId)
            .andWhere('s.externalId = :externalId', { externalId })
            .getOne()
        : null;
    if (link && synced && link.userId !== synced.userId)
      throw crudErrors.badRequest('该平台账号的绑定冲突，请联系管理员');
    const userId = synced?.userId ?? link?.userId;
    if (!userId)
      throw crudErrors.badRequest('请先使用已有账号登录并绑定该平台');
    return this.auth.createSession(userId, ip, agent);
  }

  async bind(body: SocialExchangeBody, browser: string | undefined) {
    const { app, externalId } = await this.exchange(body, browser, 'bind');
    const userId = this.context.current().userId!;
    await this.ledger.transaction(async (manager) => {
      const current = await this.apps(app.platform, manager)
        .setLock('pessimistic_write')
        .getOne();
      if (
        !current?.enabled ||
        current.id !== app.id ||
        current.version !== app.version
      )
        throw crudErrors.versionConflict();
      if (!this.isPlatformTenant && app.platform === 'wecom') {
        const synced = await this.directoryLinks(app.companyId, manager)
          .andWhere('s.externalId = :externalId', { externalId })
          .getOne();
        if (synced && synced.userId !== userId)
          throw crudErrors.badRequest('该平台账号已绑定其他后台账号');
        if (synced) return;
      }
      const conflicts = await this.links(app.id, manager)
        .andWhere('(l.userId = :userId OR l.externalId = :externalId)', {
          userId,
          externalId,
        })
        .getMany();
      if (
        conflicts.some(
          (link) => link.userId !== userId || link.externalId !== externalId,
        )
      )
        throw crudErrors.badRequest('该平台账号已绑定，或此后台账号已有绑定');
      if (!conflicts.length)
        await this.repos
          .for(SocialLoginLink)
          .insert({ appId: app.id, userId, externalId }, manager);
    });
    return { ok: true };
  }

  async unlink(platform: SocialPlatform) {
    await this.ledger.transaction(async (manager) => {
      const app = await this.apps(platform, manager)
        .setLock('pessimistic_write')
        .getOne();
      if (!app) return;
      const link = await this.links(app.id, manager)
        .andWhere('l.userId = :userId', {
          userId: this.context.current().userId,
        })
        .getOne();
      if (link)
        await this.repos.for(SocialLoginLink).remove([link.id], manager);
    });
    return { ok: true };
  }
}
