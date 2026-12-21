import { LogoutDelivery } from '../src/modules/oauth/service/logout-delivery.js';
import { AttendanceResult } from '../src/modules/attendance/service/attendance-result.js';
import { AttendanceLeave } from '../src/modules/attendance/entity/leave.entity.js';
import { WorkflowNodeHooks } from '../src/modules/workflow/service/node-hooks.js';
import { crudErrors } from '../src/core/crud/crud.errors.js';
import { WorkflowRuntimeService } from '../src/modules/workflow/service/workflow-runtime.service.js';
import { WorkflowTimerService } from '../src/modules/workflow/service/workflow-timer.service.js';
import { WorkflowTimer } from '../src/modules/workflow/entity/workflow-timer.entity.js';
import { WorkflowTask } from '../src/modules/workflow/entity/workflow-runtime.entity.js';
import type { EntityManager } from 'typeorm';
import { SystemField } from '../src/modules/system/entity/system-field.entity.js';
import { dynamicFieldResource } from '../src/core/field-perm/dynamic-fields.js';
import { vi } from 'vitest';
import { BusinessSources } from '../src/modules/workflow/service/business-sources.js';
import { TestEntity } from '../src/modules/order/entity/test.entity.js';
import { BlobStore } from '../src/modules/file/storage/blob-store.js';
import { CmsPublicationWorker } from '../src/modules/cms/service/publication.worker.js';
import { CodeRuleService } from '../src/modules/code-rule/service/code-rule.service.js';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID, createHash } from 'node:crypto';
import { stableStringify } from '../src/core/swagger/swagger.js';
import { OAuthRuntimeService } from '../src/modules/oauth/service/oauth-runtime.service.js';
import { SocialLoginAdapter } from '../src/modules/integration/service/social-login-adapter.js';
import { McpService } from '../src/modules/mcp/service/mcp.service.js';
import {
  McpOperation,
  McpEvent,
  McpUsage,
} from '../src/modules/mcp/entity/mcp.entity.js';
import { OAuthClient } from '../src/modules/oauth/entity/oauth.entity.js';
import {
  NotifyMessage,
  NotifyDelivery,
} from '../src/modules/notify/entity/notify.entity.js';
import {
  WorkflowInstance,
  WorkflowOutbox,
} from '../src/modules/workflow/entity/workflow-runtime.entity.js';
import { OAuthMetadataFetcher } from '../src/modules/oauth/service/oauth-metadata-fetcher.js';
import { ConfigService } from '@nestjs/config';
import { AuthUserStore } from '../src/core/auth/auth-user.store.js';
import { TokenService } from '../src/core/auth/token.service.js';
import { SessionService } from '../src/core/auth/session.service.js';
import { TaskCatalog } from '../src/modules/task/service/task.service.js';
import { CrudRuntime } from '../src/core/crud/crud.runtime.js';
import { ImportService } from '../src/modules/task/service/import.service.js';
import { book } from '../src/modules/task/service/import-sheet.js';
import { ImportJob1814906215553 } from '../src/database/migrations/1814906215553-ImportJob.js';
import { TaskRun, TaskPlan } from '../src/modules/task/entity/task.entity.js';
import { DispatchService } from '../src/modules/task/service/dispatch.service.js';
import { RealtimeService } from '../src/modules/realtime/service/realtime.service.js';
import { RealtimeConfig } from '../src/modules/realtime/dto/realtime.dto.js';
import { nightly } from '../src/modules/task/service/schedule.js';
import { WebSocket } from 'ws';
import { once } from 'node:events';
import { fork, type ChildProcess } from 'node:child_process';
import type { Server } from 'node:http';
import { AppConfigService } from '../src/core/config/app-config.service.js';
import {
  jwtVerify,
  createLocalJWKSet,
  SignJWT,
  generateKeyPair,
  exportJWK,
} from 'jose';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { RequestContext } from '../src/core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../src/core/tenant/tenant-repository.js';
import { SystemTenantService } from '../src/modules/system/service/system-tenant.service.js';
import {
  SystemUser,
  SystemRole,
  SystemUserRole,
  SystemUserSupervisor,
  SystemOrg,
  SystemMenu,
} from '../src/modules/system/entity/system.entity.js';
import { PermissionRegistry } from '../src/core/permission/permission-registry.js';
import { PermissionService } from '../src/core/permission/permission.service.js';
import { SystemRoleField } from '../src/modules/system/entity/system-field.entity.js';
import {
  TenantPackage,
  SystemTenant,
  TenantQuotas,
} from '../src/modules/tenant/entity/tenant.entity.js';
import { DictionaryTags1794614400000 } from '../src/database/migrations/1794614400000-DictionaryTags.js';
import { CommonCodeRuleStatus1794618000000 } from '../src/database/migrations/1794618000000-CommonCodeRuleStatus.js';
import { DeliveryFailure } from '../src/modules/integration/service/notification-channel.js';
import { SystemOperationLog } from '../src/modules/system-log/entity/system-log.entity.js';
import { NotifyWorkerService } from '../src/modules/notify/service/notify-worker.service.js';
import { RedisService } from '../src/core/redis/redis.service.js';
import { McpPipeline } from '../src/scripts/mcp-pipeline.js';
import { reviewWorkflow } from '../src/scripts/review-workflow.js';
import {
  clearTestRedis,
  rawRedis,
  TEST_REDIS_PREFIX,
} from './support/test-redis.js';
import { verifyRealtimePeers } from './support/realtime-peers.js';
import { verifyWorkflowMigrations } from './support/workflow-migrations.js';
import { assertTestDatabase } from './support/test-database.js';
import {
  AiProvider,
  AiProviderFailure,
} from '../src/modules/ai/service/ai-provider.js';
import { AiService } from '../src/modules/ai/service/ai.service.js';
import { AiQueueService } from '../src/modules/ai/service/ai-queue.service.js';
import { AiTask } from '../src/modules/ai/entity/ai.entity.js';
import { AiFoundation1794722400000 } from '../src/database/migrations/1794722400000-AiFoundation.js';
await vi.hoisted(async () => {
  process.env.AI_MASTER_KEY = 'ab'.repeat(32);
  const { generateKeyPairSync, randomBytes } = await import('node:crypto');
  process.env.INTEGRATION_MASTER_KEY = randomBytes(32).toString('hex');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.OAUTH_ENABLED = 'true';
  process.env.MCP_ENABLED = 'true';
  process.env.OAUTH_ISSUER = 'http://127.0.0.1:3012/oauth';
  process.env.OAUTH_MASTER_KEY = 'cd'.repeat(32);
  process.env.OAUTH_COOKIE_KEYS = 'fixture-cookie-key-at-least-32-characters';
  process.env.OAUTH_DCR_ENABLED = 'true';
  process.env.OAUTH_DCR_TENANT_ID = '1';
  process.env.OAUTH_CIMD_ENABLED = 'true';
  process.env.OAUTH_CIMD_HOSTS = 'metadata.example';
  process.env.OAUTH_JWKS = JSON.stringify({
    keys: [
      {
        ...privateKey.export({ format: 'jwk' }),
        kid: 'fixture-key',
        alg: 'RS256',
        use: 'sig',
      },
    ],
  });
});
const provider = {
  async stream(
    _input: unknown,
    onText: (text: string) => Promise<void>,
  ): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
    const result = await provider.generate();
    await onText(result.text);
    return result;
  },
  count: vi.fn(async () => 200),
  generate: vi.fn(async () => ({
    text: '测试草稿，待人工校对',
    inputTokens: 200,
    outputTokens: 30,
  })),
};

/** 仅独立_test库；真实出题、认证、会话和权限，不替换正式身份来源。 */
describe('T48–T50 AI与OAuth真实身份定向验证', () => {
  let app: INestApplication;
  let peer: ChildProcess | undefined;
  let peerUrl: string;
  let db: DataSource;
  let context: RequestContext;
  let repos: TenantRepositoryFactory;
  const redis = rawRedis();
  const suffix = randomUUID().slice(0, 8);
  const codes = [`smokea-${suffix}`, `smokeb-${suffix}`];
  const tenants: string[] = [];
  const users: string[] = [];
  const orgs: string[] = [];
  const tokens: string[] = [];
  const password = 'SmokeFixturePassword8';
  let limitedToken = '';
  let packageId = '';
  let peerId = '',
    peerToken = '';
  const http = () => request(app.getHttpServer());
  const post = (path: string, token: string, body: object) =>
    http()
      .post('/admin/' + path)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  let oauthClientId = '',
    oauthClientRow = '',
    oauthAccess = '',
    oauthRefresh = '';
  const audience = 'http://127.0.0.1:3012/mcp';
  it('第三方登录按租户配置，三家平台可本人绑定、登录与解绑', async () => {
    const config = app.get(ConfigService);
    const oldOrigins = config.get('AUTH_ADMIN_ORIGINS');
    const origin = 'https://admin.example';
    config.set('AUTH_ADMIN_ORIGINS', `http://localhost:8848,${origin}`);
    const adapter = app.get(SocialLoginAdapter);
    const verify = vi.spyOn(adapter, 'verify').mockResolvedValue(undefined);
    const identity = vi
      .spyOn(adapter, 'identity')
      .mockResolvedValue('platform-fixture-employee');
    const browser = await import('supertest').then((m) => m.default);
    try {
      for (const platform of ['wecom', 'dingtalk', 'feishu'] as const) {
        const saved = await post('social/config/save', tokens[0], {
          platform,
          enabled: true,
          companyId: 'example-company',
          clientId: 'test-app',
          origin,
          secret: randomUUID(),
        }).expect(200);
        expect(saved.body.data.ok).toBe(true);
        const options = await http()
          .get('/admin/social/login/options')
          .set('X-Tenant-Code', codes[0])
          .expect(200);
        expect(options.body.data.platforms).toContain(platform);
        const other = await http()
          .get('/admin/social/login/options')
          .set('X-Tenant-Code', codes[1])
          .expect(200);
        expect(other.body.data.platforms).not.toContain(platform);

        const handshake = async (flow: 'binding' | 'login') => {
          const authenticated = flow === 'binding';
          const request = browser(app.getHttpServer())
            .post(`/admin/social/${flow}/start`)
            .set('Origin', origin)
            .set('X-Tenant-Code', codes[0])
            .set('Idempotency-Key', randomUUID());
          if (authenticated)
            request.set('Authorization', `Bearer ${tokens[0]}`);
          const start = await request.send({ platform }).expect(200);
          const state = new URL(start.body.data.url).searchParams.get('state')!;
          const cookies = start.headers['set-cookie'] as unknown as string[];
          return {
            cookie: cookies[0].split(';')[0],
            body: { platform, state, code: randomUUID() },
          };
        };
        const attach = await handshake('binding');
        const bind = () =>
          post('social/binding/exchange', tokens[0], attach.body)
            .set('Origin', origin)
            .set('Cookie', attach.cookie);
        await bind().expect(200);
        await bind().expect(400);

        const signIn = async () => {
          const attempt = await handshake('login');
          return http()
            .post('/admin/social/login/exchange')
            .set('Origin', origin)
            .set('X-Tenant-Code', codes[0])
            .set('Cookie', attempt.cookie)
            .send(attempt.body);
        };
        expect((await signIn()).body.data.accessToken).toBeTruthy();
        await post('social/binding/unlink', tokens[0], { platform })
          .set('Origin', origin)
          .expect(200);
        expect((await signIn()).status).toBe(400);
      }
      expect(verify).toHaveBeenCalledTimes(3);
      const configured = await http()
        .get('/admin/social/config')
        .set('Authorization', `Bearer ${tokens[0]}`)
        .expect(200);
      expect(configured.body.data.list).toHaveLength(3);
      expect(JSON.stringify(configured.body.data)).not.toContain('secret');
    } finally {
      verify.mockRestore();
      identity.mockRestore();
      config.set('AUTH_ADMIN_ORIGINS', oldOrigins);
    }
  }, 40000);
  const logoutTargets = new Map<string, string>();
  const deliveries: string[] = [];
  async function ssoCode(
    name: string,
    sourceSession: string,
    agent: ReturnType<typeof request.agent>,
    checkScope = false,
  ) {
    const verifier = 'sso-pkce-verifier-'.repeat(3);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const secret = randomUUID().replaceAll('-', '');
    const redirect = 'https://sso-test.example/callback';
    const created = await post('oauth/client/save', tokens[0], {
      name,
      enabled: true,
      authMethod: 'client_secret_basic',
      redirectUris: [redirect],
      scopes: [],
      secret,
    }).expect(200);
    const client = await post('oauth/client/info', tokens[0], {
      id: created.body.data.id,
    }).expect(200);
    const clientId: string = client.body.data.clientId;
    if (name.startsWith('T151'))
      logoutTargets.set(clientId, 'https://sso-test.example/logout');
    const params = {
      client_id: clientId,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'openid',
      state: randomUUID(),
      nonce: randomUUID(),
      code_challenge: challenge,
      code_challenge_method: 'S256',
    };
    if (checkScope) {
      const rejected = await agent.get('/oauth/authorize').query({
        ...params,
        resource: audience,
        scope: 'openid system:read',
      });
      expect(rejected.headers.location ?? rejected.body).toEqual(
        expect.not.stringMatching(/\/admin\/oauth\/interaction/),
      );
    }
    const begin = await agent.get('/oauth/authorize').query(params).expect(303);
    const uid = new URL(begin.headers.location).searchParams.get('redirect')!;
    expect(uid).toBeTruthy();
    const detail = await agent
      .get('/admin/oauth/interaction')
      .query({ uid })
      .set('Authorization', `Bearer ${sourceSession}`)
      .expect(200);
    expect(detail.body.data).toMatchObject({ sso: true, scopes: [] });
    const consent = await agent
      .post('/admin/oauth/interaction/complete')
      .set('Authorization', `Bearer ${sourceSession}`)
      .set('Idempotency-Key', randomUUID())
      .send({ uid, approve: true, scopes: [] })
      .expect(200);
    const resume = new URL(consent.body.data.redirectTo);
    const callback = await agent
      .get(resume.pathname + resume.search)
      .expect(303);
    const result = new URL(callback.headers.location);
    expect(result.searchParams.get('state')).toBe(params.state);
    return () =>
      agent
        .post('/oauth/token')
        .auth(clientId, secret)
        .type('form')
        .send({
          grant_type: 'authorization_code',
          code: result.searchParams.get('code'),
          redirect_uri: redirect,
          code_verifier: verifier,
        });
  }
  const userInfo = (value: string) =>
    http()
      .get('/oauth/userinfo')
      .set('Authorization', 'Bearer ' + value);
  it('T100 后台退出仅影响同会话的 A、B，独立会话 C 续用至组织变更，未兑换的授权码随会话失效', async () => {
    const agent = request.agent(app.getHttpServer());
    const otherBrowser = request.agent(app.getHttpServer());
    const browserSession = await login(0);
    const tenantId = tenants[0]!,
      userId = users[0]!,
      orgId = orgs[0]!;
    const sessions = app.get(SessionService);
    const created = await sessions.create({
      tenantId,
      userId,
      orgId,
      ip: '127.0.0.1',
      userAgent: 'sso-test',
      expectedEpoch: await sessions.userEpoch(tenantId, userId),
    });
    if (!created) throw Error('隔离测试会话未创建');
    const { sessionId, version } = created.session;
    const source = await app
      .get(TokenService)
      .sign({ tenantId, userId, orgId, sessionId, sessionVersion: version });
    // A、B 共用后台会话，C 在独立浏览器登录同一账号。
    const expectedSubject = tenantId + ':' + userId + ':0';
    const signIn = async (name: string, independent = false) => {
      const exchange = await ssoCode(
        '独立测试应用 ' + name,
        independent ? source : browserSession,
        independent ? otherBrowser : agent,
        name === 'A',
      );
      const token = await exchange().expect(200);
      expect(token.body.refresh_token).toBeUndefined();
      expect(token.body.scope).toBe('openid');
      expect(token.body.id_token).toBeTruthy();
      const identity = await userInfo(token.body.access_token).expect(200);
      expect(identity.body.sub).toBe(expectedSubject);
      return token.body.access_token as string;
    };
    const a = await signIn('A'),
      b = await signIn('B'),
      access = await signIn('C', true);
    await http()
      .post('/admin/auth/logout')
      .set('Origin', 'http://localhost:8848')
      .set('X-Tenant-Code', codes[0])
      .set('Authorization', 'Bearer ' + browserSession)
      .expect(200);
    await userInfo(a).expect(401);
    await userInfo(b).expect(401);
    const rotated = await sessions.rotate(tenantId, created.refreshToken);
    expect(rotated.status).toBe('ok');
    const key = TEST_REDIS_PREFIX + 't:' + tenantId + ':auth:sess:' + sessionId;
    const config = app.get(ConfigService);
    const previous = config.get('AUTH_IDLE_MINUTES');
    try {
      config.set('AUTH_IDLE_MINUTES', 5);
      expect(await redis.expire(key, 60)).toBe(1);
      await userInfo(access).expect(200);
      const left = await redis.ttl(key);
      expect(left).toBeGreaterThan(0);
      expect(left).toBeLessThanOrEqual(60);
    } finally {
      config.set('AUTH_IDLE_MINUTES', previous);
    }
    // 重新选择已授权组织也会变更会话版本。旧应用不能跟随进入新版本。
    const switched = await http()
      .post('/admin/session/switch-org')
      .set('Origin', 'http://localhost:8848')
      .set('X-Tenant-Code', codes[0])
      .set('Authorization', 'Bearer ' + source)
      .send({ orgId })
      .expect(200);
    await userInfo(access).expect(401);
    const next: string = switched.body.data.accessToken;
    const pending = await ssoCode('回调尚未完成的应用', next, otherBrowser);
    await sessions.revoke(tenantId, sessionId);
    const refused = await pending().expect(400);
    expect(refused.body.error).toBe('invalid_grant');
    expect(refused.body.id_token).toBeUndefined();
    expect(refused.body.access_token).toBeUndefined();
  }, 20000);
  it('T151 统一退出本人的全部 SSO 应用，保留后台身份，重复操作安全', async () => {
    const signIn = async (name: string, who: string) => {
      const exchange = await ssoCode(
        name,
        who,
        request.agent(app.getHttpServer()),
      );
      const result = await exchange().expect(200);
      const value: string = result.body.access_token;
      await userInfo(value).expect(200);
      return value;
    };
    const mock = vi
      .spyOn(app.get(AppConfigService), 'logoutTargets', 'get')
      .mockReturnValue(logoutTargets);
    const a = await signIn('T151 甲', tokens[0]);
    const b = await signIn('T151 乙', await login(0));
    const pending = await ssoCode(
      'T151 未兑换',
      tokens[0],
      request.agent(app.getHttpServer()),
    );
    const logout = (who: string) =>
      post('oauth/grant/sign-out-apps', who, {}).expect(200);
    expect((await logout(limitedToken)).body.data.revoked).toBe(0);
    await userInfo(a).expect(200);
    expect((await logout(tokens[0])).body.data.revoked).toBeGreaterThanOrEqual(
      3,
    );
    await userInfo(a).expect(401);
    await userInfo(b).expect(401);
    await pending().expect(400);
    expect((await logout(tokens[0])).body.data.revoked).toBe(0);
    expect(deliveries).toHaveLength(3);
    const monitor = async (token: string) =>
      (
        await http()
          .get('/admin/oauth/grant/logout-deliveries')
          .set('Authorization', 'Bearer ' + token)
          .expect(200)
      ).body.data.list as { state: string; attempts: number }[];
    const reports = await monitor(tokens[0]);
    expect(reports.filter((r) => r.state === 'retry')).toHaveLength(1);
    expect(JSON.stringify(reports)).not.toContain('https://');
    expect(await monitor(limitedToken)).toEqual([]);
    const scan = () =>
      context.run({ tenantId: tenants[0] }, () =>
        app.get(LogoutDelivery).tick(),
      );
    await scan();
    expect(deliveries).toHaveLength(3);
    await db.query(
      // 夹具明确设为已到期，避免 MySQL 毫秒时钟领先 Node 导致立即扫描漏掉记录。
      "UPDATE oauth_event SET due_at=DATE_SUB(NOW(3), INTERVAL 1 SECOND) WHERE tenant_id=? AND delivery_state='retry'",
      [tenants[0]],
    );
    await Promise.all([scan(), scan()]);
    expect(deliveries).toHaveLength(4);
    expect(
      (await monitor(tokens[0])).filter(
        (r) => r.attempts === 2 && r.state === 'delivered',
      ),
    ).toHaveLength(1);
    // 租约超时且次数已耗尽，或地址变更，不可继续发送。
    await db.query(
      "UPDATE oauth_event SET due_at=DATE_SUB(NOW(3), INTERVAL 1 SECOND),delivery_state='sending',attempts=4 WHERE tenant_id=? AND delivery_state='delivered' AND attempts=2",
      [tenants[0]],
    );
    await db.query(
      "UPDATE oauth_event SET due_at=DATE_SUB(NOW(3), INTERVAL 1 SECOND),delivery_state='retry',target_hash=NULL WHERE tenant_id=? AND delivery_state='delivered' AND attempts=1",
      [tenants[0]],
    );
    await scan();
    expect(deliveries).toHaveLength(4);
    expect(
      (await monitor(tokens[0])).filter((r) => r.state === 'failed'),
    ).toHaveLength(3);
    mock.mockRestore();
    const keys = createLocalJWKSet(
      (await http().get('/oauth/jwks').expect(200)).body,
    );
    const seen = new Set<string>();
    for (const token of deliveries) {
      const { payload } = await jwtVerify(token, keys, {
        issuer: process.env.OAUTH_ISSUER,
        audience: [...logoutTargets.keys()],
      });
      expect(payload.events).toEqual({
        'http://schemas.openid.net/event/backchannel-logout': {},
      });
      expect(payload.sub).toBe(tenants[0] + ':' + users[0] + ':0');
      expect(payload.jti).toBeTruthy();
      seen.add(String(payload.aud));
    }
    expect(seen.size).toBe(3);
    // 后面的协议测试共用回环地址，隔离这一批 OAuth 请求的计数。
    const counters = await redis.keys(
      TEST_REDIS_PREFIX + 't:0:oauth:rate:protocol:*',
    );
    if (counters.length) await redis.del(...counters);
  }, 20000);
  async function authorizeOAuth(
    scopes = ['ai:read'],
    sessionToken = tokens[0],
  ) {
    const agent = request.agent(app.getHttpServer()),
      verifier = 'fixture-pkce-verifier-'.repeat(3),
      challenge = createHash('sha256').update(verifier).digest('base64url');
    const start = await agent
      .get('/oauth/authorize')
      .query({
        client_id: oauthClientId,
        redirect_uri: 'https://client.example/callback',
        response_type: 'code',
        scope: ['openid', 'offline_access', ...scopes].join(' '),
        resource: audience,
        state: 'fixture-state',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'consent',
      })
      .expect(303);
    const uid = new URL(start.headers.location).searchParams.get('redirect')!;
    expect(uid).toBeTruthy();
    const persisted = await app
      .get(OAuthRuntimeService)
      .provider()
      .Interaction.find(uid);
    expect(persisted?.uid).toBe(uid);
    expect(persisted?.params?.client_id).toBe(oauthClientId);
    await agent
      .get('/admin/oauth/interaction')
      .query({ uid })
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect((response) => {
        if (response.status !== 200)
          throw new Error('授权详情响应：' + JSON.stringify(response.body));
      })
      .expect(200);
    const consent = await agent
      .post('/admin/oauth/interaction/complete')
      .set('Authorization', `Bearer ${sessionToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ uid, approve: true, scopes })
      .expect(200);
    const resume = new URL(consent.body.data.redirectTo);
    const redirected = await agent
      .get(resume.pathname + resume.search)
      .expect(303);
    const callback = new URL(redirected.headers.location);
    if (callback.origin !== 'https://client.example') {
      const next = await app
        .get(OAuthRuntimeService)
        .provider()
        .Interaction.find(callback.searchParams.get('redirect')!);
      throw new Error('再次要求授权：' + JSON.stringify(next?.prompt));
    }
    expect(callback.origin).toBe('https://client.example');
    expect(callback.searchParams.get('state')).toBe('fixture-state');
    const code = callback.searchParams.get('code');
    expect(code).toBeTruthy();
    const result = await http().post('/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      client_id: oauthClientId,
      redirect_uri: 'https://client.example/callback',
      code,
      code_verifier: verifier,
      resource: audience,
    });
    if (result.status !== 200)
      throw new Error('OAuth换令牌失败：' + JSON.stringify(result.body));
    return { result, code, verifier };
  }
  async function login(
    index: number,
    username = 'admin',
    candidate = password,
    oneTimePassword?: string,
    reject = false,
  ) {
    const challenge = await http()
      .get('/admin/auth/captcha')
      .set('X-Tenant-Code', codes[index])
      .query({ purpose: 'login', account: username })
      .expect(200);
    const captchaId = challenge.body.data.captchaId as string;
    const saved = await redis.get(
      `${TEST_REDIS_PREFIX}t:${tenants[index]}:auth:captcha:${captchaId}`,
    );
    expect(saved).not.toBeNull();
    const answer = (JSON.parse(saved!) as { answer: string }).answer;
    const response = await http()
      .post('/admin/auth/login')
      .set('X-Tenant-Code', codes[index])
      .send({
        username,
        password: candidate,
        captchaId,
        captchaCode: answer,
        oneTimePassword,
      })
      .expect(reject ? 400 : 200);
    if (reject) return '';
    expect(response.body.code).toBe(1000);
    return response.body.data.accessToken as string;
  }
  beforeAll(async () => {
    // 隔离上一轮 OAuth 请求的限流计数，保留本轮的真实限流校验。
    await clearTestRedis(redis);
    const blobs = new Map<string, Buffer>();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(BlobStore)
      .useValue({
        put: async (key: string, data: Buffer) => {
          blobs.set(key, data);
        },
        get: async (key: string) => blobs.get(key),
        discard: async (key: string) => {
          blobs.delete(key);
        },
      })
      .overrideProvider(AiProvider)
      .useValue(provider)
      .overrideProvider(OAuthMetadataFetcher)
      .useValue({
        fetch: async (input: unknown, init?: RequestInit) => {
          if (
            String(input) === 'https://sso-test.example/logout' &&
            init?.method === 'POST' &&
            init.body instanceof URLSearchParams
          ) {
            deliveries.push(init.body.get('logout_token') ?? '');
            return new Response(null, {
              status: deliveries.length === 1 ? 503 : 204,
            });
          }
          if (String(input) !== 'https://metadata.example/client.json')
            throw new Error('非测试元数据地址');
          return new Response(
            JSON.stringify({
              client_id: 'https://metadata.example/client.json',
              client_name: '测试CIMD客户端',
              redirect_uris: ['https://client.example/callback'],
              response_types: ['code'],
              grant_types: ['authorization_code', 'refresh_token'],
              token_endpoint_auth_method: 'none',
              scope: 'openid offline_access ai:read',
            }),
            { headers: { 'Content-Type': 'application/json' } },
          );
        },
      })
      .compile();
    app = module.createNestApplication();
    if (
      process.env.JIM_INSPECTION_E2E === '1' ||
      process.env.JIM_BUSINESS_LEVELS === '1' ||
      process.env.JIM_BUSINESS_WINDOWS === '1'
    )
      app.use((await import('./business-probe.js')).countQueries);
    configureApp(app);
    await app.init();
    db = app.get(DataSource);
    context = app.get(RequestContext);
    repos = app.get(TenantRepositoryFactory);
    assertTestDatabase(db.options.database, process.env.DB_NAME);
    // 其他套件会重建租户表，业务表却仍保留旧租户数据。为本轮冒烟租户分配新号段。
    await db.query(`ALTER TABLE sys_tenant AUTO_INCREMENT = ${Date.now()}`);
    const runner = db.createQueryRunner();
    try {
      await new ImportJob1814906215553().up(runner);
      await new DictionaryTags1794614400000().up(runner);
      await new CommonCodeRuleStatus1794618000000().up(runner);
      await new AiFoundation1794722400000().up(runner);
    } finally {
      await runner.release();
    }
    const system = app.get(SystemTenantService),
      hash = await system.passwordHash(password);
    await context.run({ tenantId: '0' }, () =>
      db.transaction(async (manager) => {
        const menuIds: string[] = [];
        for (const permission of app.get(PermissionRegistry).all()) {
          if (
            permission.code.startsWith('platform:') ||
            permission.code.startsWith('system:menu:')
          )
            continue;
          const page =
            process.env.JIM_INSPECTION_UI === '1'
              ? (
                  {
                    'equipment:inspection:page': {
                      title: '设备巡检单',
                      path: '/equipment/inspection',
                      component: 'equipment/inspection',
                    },
                    'workflow:instance:page': {
                      title: '审批工作台',
                      path: '/workflow/instance',
                      component: 'workflow/workbench',
                    },
                  } as Record<
                    string,
                    { title: string; path: string; component: string }
                  >
                )[permission.code]
              : undefined;
          menuIds.push(
            await repos.for(SystemMenu).insert(
              {
                type: page ? 'page' : 'button',
                scope: 'tenant',
                title: page?.title ?? permission.code,
                path: page?.path ?? '',
                component: page?.component ?? null,
                permission: permission.code,
                parentId: null,
                rank: 0,
                hidden: !page,
                keepAlive: false,
              },
              manager,
            ),
          );
        }
        packageId = await repos.for(TenantPackage).insert(
          {
            code: `smoke-${suffix}`,
            name: '冒烟独立套餐',
            enabled: true,
            menuIds,
            quotas: new TenantQuotas(),
          },
          manager,
        );
        for (const code of codes)
          tenants.push(
            await repos
              .for(SystemTenant)
              .insert(
                { code, name: code, packageId, domains: [], enabled: true },
                manager,
              ),
          );
      }),
    );
    for (const tenantId of tenants)
      await context.run({ tenantId }, () =>
        db.transaction(async (manager) => {
          const result = await system.initialize(
            manager,
            '冒烟组织',
            'admin',
            hash,
          );
          await repos.for(SystemUserRole).insert(
            {
              userId: result.userId,
              roleId: result.roleId,
              scopeOrgId: result.orgId,
            },
            manager,
          );
          users.push(result.userId);
          orgs.push(result.orgId);
        }),
      );
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        const roleId = await repos.for(SystemRole).insert(
          {
            code: 'limited',
            name: '无动作权限',
            enabled: true,
            allPermissions: false,
            permissions: [],
            dataScope: 'self',
            customOrgIds: [],
          },
          manager,
        );
        const userId = await repos.for(SystemUser).insert(
          {
            username: 'limited',
            nickname: '受限测试成员',
            passwordHash: hash,
            enabled: true,
            defaultOrgId: orgs[0],
            avatar: null,
            locale: 'zh-CN',
          },
          manager,
        );
        await repos
          .for(SystemUserRole)
          .insert({ userId, roleId, scopeOrgId: orgs[0] }, manager);
      }),
    );
    tokens.push(await login(0), await login(1));
    limitedToken = await login(0, 'limited');
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        const grant = await repos
          .for(SystemUserRole)
          .query('r', manager)
          .andWhere('r.userId=:id', { id: users[0] })
          .getOneOrFail();
        peerId = await repos.for(SystemUser).insert(
          {
            username: 'peer',
            nickname: '同组织测试成员',
            passwordHash: hash,
            enabled: true,
            defaultOrgId: orgs[0],
            avatar: null,
            locale: 'zh-CN',
          },
          manager,
        );
        await repos
          .for(SystemUserRole)
          .insert(
            { userId: peerId, roleId: grant.roleId, scopeOrgId: orgs[0] },
            manager,
          );
      }),
    );
    peerToken = await login(0, 'peer');
    if (process.env.JIM_RECOVERY_E2E === '1') {
      peer = fork('test/workflow-peer.mjs', [], {
        execArgv: [],
        env: { ...process.env, DB_SYNCHRONIZE: 'false' },
      });
      const [port] = await once(peer, 'message', {
        signal: AbortSignal.timeout(30000),
      });
      if (typeof port !== 'number') throw Error('审批对端未就绪');
      peerUrl = 'http://127.0.0.1:' + port;
    }
    app.get(ConfigService).set('OAUTH_DCR_TENANT_ID', tenants[0]);
  }, 120000);
  it('T89 T90 T95 旧审批数据迁移、租户隔离与回退保护', () =>
    verifyWorkflowMigrations(db));

  afterAll(async () => {
    if (peer?.connected) {
      const done = once(peer, 'exit', { signal: AbortSignal.timeout(15000) });
      peer.disconnect();
      await done;
    }
    await redis.quit();
    await app?.close();
  });

  it('迁移后启动健康、真实登录资料正确，无权限和跨租户资源被拒绝', async () => {
    await http().get('/health').expect(200);
    await http().post('/admin/system/org/page').send({}).expect(401);
    const profile = await http()
      .get('/admin/session/profile')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(profile.body.data.tenant.id).toBe(tenants[0]);
    await post('system/org/page', limitedToken, {}).expect(403);
    await post('system/org/info', tokens[1], { id: orgs[0] }).expect(404);
    await post('platform/tenant/page', tokens[0], {}).expect(403);
  });

  it('任务中心校验权限、跨租户、版本、互斥以及重复派发', async () => {
    const token = tokens[0];
    const body = {
      kind: 'health',
      name: '验收健康检查',
      rule: { ...nightly(), mode: 'interval', step: 10, unit: 'second' },
      enabled: true,
      notify: true,
      timeout: 10,
      retries: 1,
      retryDelay: 10,
      overlap: 'skip',
      missed: 'once',
    };
    await post('task/plan/save', limitedToken, body).expect(403);
    await post('task/plan/save', token, {
      ...body,
      kind: 'unregistered',
    }).expect(404);
    const preview = await post('task/plan/preview', token, body.rule).expect(
      200,
    );
    expect(preview.body.data.dates).toHaveLength(5);
    const result = await post('task/plan/save', token, body).expect(200);
    const ref = { id: result.body.data.id, version: 1 };
    await post('task/plan/detail', tokens[1], ref).expect(404);
    await post('task/plan/toggle', token, { ...ref, version: 2 }).expect(409);
    const run = await post('task/plan/run', token, ref).expect(200);
    await post('task/plan/run', token, ref).expect(400);
    const dispatch = app.get(DispatchService);
    await Promise.all(
      [1, 2].map(() => dispatch.execute(tenants[0], run.body.data.id)),
    );
    const log = await post('task/run/page', token, {
      page: 1,
      size: 20,
      eq: { planId: ref.id },
    }).expect(200);
    expect(log.body.data.list).toMatchObject([
      { status: 'succeeded', attempts: 1 },
    ]);
    const list = await post('task/plan/page', token, {
      page: 1,
      size: 20,
    }).expect(200);
    expect(list.body.data.list[0]).not.toHaveProperty('options');
    await post('task/plan/detail', token, ref).expect(200);
    await post('task/plan/toggle', token, {
      ...ref,
      version: list.body.data.list[0].version,
    }).expect(200);
    expect(
      await context.run({ tenantId: tenants[0] }, () =>
        dispatch.due(new Date(Date.now() + 50000)),
      ),
    ).toHaveLength(0);
  });
  it('到期只领取一次，失败重试不重复计次，耗尽后通知本人，旧配置不能覆盖新设置', async () => {
    const token = tokens[0],
      tenantId = tenants[0];
    const config = {
      kind: 'health',
      name: '重试用例',
      rule: {
        ...nightly(),
        mode: 'interval',
        step: 10,
        unit: 'second',
        afterFinish: true,
        limit: 1,
      },
      enabled: true,
      notify: true,
      timeout: 10,
      retries: 1,
      retryDelay: 5,
      overlap: 'skip',
      missed: 'once',
    };
    await post('task/plan/save', token, { ...config, rule: [] }).expect(400);
    const saved = await post('task/plan/save', token, config).expect(200);
    const ref = { id: String(saved.body.data.id), version: 1 };
    const dispatch = app.get(DispatchService);
    const execute = vi
      .spyOn(app.get(TaskCatalog), 'execute')
      .mockRejectedValue(new Error('模拟失败'));
    try {
      await context.run({ tenantId }, async () => {
        const now = new Date(Date.now() + 11000);
        await Promise.all([dispatch.due(now), dispatch.due(now)]);
        const runs = repos.for(TaskRun);
        const list = () =>
          runs.query('r').andWhere('r.planId = :id', { id: ref.id }).getMany();
        const rows = await list();
        expect(rows).toHaveLength(1);
        const id = rows[0].id;
        await dispatch.execute(tenantId, id);
        await dispatch.execute(tenantId, id);
        expect(await list()).toMatchObject([{ status: 'queued', attempts: 1 }]);
        await runs.update([id], { readyAt: new Date(Date.now() - 1000) });
        await dispatch.execute(tenantId, id);
        expect(await list()).toMatchObject([{ status: 'failed', attempts: 2 }]);
        expect(
          await repos
            .for(TaskPlan)
            .query('p')
            .andWhere('p.id = :id', { id: ref.id })
            .getOne(),
        ).toMatchObject({ enabled: false, fired: 1, nextAt: null });
        const messages = repos.for(NotifyMessage);
        const notice = await messages
          .query('n')
          .andWhere('n.eventKey = :key', { key: 'task-failed:' + id })
          .getOneOrFail();
        expect(notice).toMatchObject({
          recipientId: users[0],
          event: 'task.failed',
        });
        // 本套件其他用例会验证审批前收件箱为空，仅清除本用例生成的失败通知。
        await messages.remove([notice.id]);
      });
      await post('task/plan/save', token, {
        ...config,
        ...ref,
        enabled: false,
      }).expect(200);
      await post('task/plan/save', token, { ...config, ...ref }).expect(409);
    } finally {
      execute.mockRestore();
    }
  });
  it('实时通信默认关闭，重复启停释放监听，单次票据隔离租户，关闭后 HTTP 可用', async () => {
    const server = app.getHttpServer() as Server;
    const service = app.get(RealtimeService);
    const initial = server.listenerCount('upgrade');
    const platform = <T>(fn: () => Promise<T>) =>
      context.run({ tenantId: '0' }, fn);
    const set = async (enabled: boolean) =>
      platform(async () =>
        service.save(
          Object.assign(new RealtimeConfig(), {
            version: (await service.info()).version,
            enabled,
          }),
        ),
      );
    const issue = async () =>
      String(
        (await post('realtime/ticket', tokens[0], {}).expect(200)).body.data
          .ticket,
      );
    expect(await issue()).toBe('');
    const actor = { tenantId: '0', userId: users[0], orgId: null };
    const testPush = (connectionId: string, requestId: string) =>
      context.run(actor, () => service.testPush({ connectionId, requestId }));
    expect(await testPush(randomUUID(), randomUUID())).toEqual({
      accepted: false,
    });
    function platformStatus() {
      return context.run(actor, async () => service.status());
    }
    expect(await platformStatus()).toEqual({
      running: false,
      subscribed: false,
      connections: 0,
    });
    await post('platform/realtime/test', tokens[0], {
      connectionId: randomUUID(),
      requestId: randomUUID(),
    }).expect(403);
    await post(
      'platform/realtime/save',
      tokens[0],
      new RealtimeConfig(),
    ).expect(403);
    if (!server.listening) await app.listen(0, '127.0.0.1');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('测试地址无效');
    const connect = () =>
      new WebSocket('ws://127.0.0.1:' + address.port + '/admin/realtime/ws', {
        origin: 'http://localhost:8848',
      });
    try {
      await set(true);
      expect(server.listenerCount('upgrade')).toBe(initial + 1);
      const ticket = await issue();
      const ws = connect();
      await once(ws, 'open');
      ws.send(ticket);
      expect(String((await once(ws, 'message'))[0])).toBe('ready');
      const reused = connect();
      await once(reused, 'open');
      reused.send(ticket);
      await once(reused, 'close');
      const received = once(ws, 'message');
      await service.publish(tenants[1], users[0], 'tasks');
      await service.publish(tenants[0], users[0], 'counts');
      expect(String((await received)[0])).toBe('counts');
      const sessions = app.get(SessionService);
      const session = await sessions.create({
        ...actor,
        ip: '127.0.0.1',
        userAgent: 'ws-test',
        expectedEpoch: await sessions.userEpoch('0', actor.userId),
      });
      if (!session) throw Error('测试会话建立失败');
      const token = await app.get(TokenService).sign({
        ...actor,
        sessionId: session.session.sessionId,
        sessionVersion: session.session.version,
      });
      const openTab = async () => {
        const t = await context.run(actor, () => service.issue(token));
        const socket = connect();
        await once(socket, 'open');
        socket.send(t.ticket);
        expect(String((await once(socket, 'message'))[0])).toBe('ready');
        return { socket, connectionId: t.connectionId };
      };
      const first = await openTab(),
        second = await openTab();
      expect(await platformStatus()).toEqual({
        running: true,
        subscribed: true,
        connections: 3,
      });
      const target = once(first.socket, 'message'),
        other = once(second.socket, 'message');
      const requestId = randomUUID();
      expect(await testPush(first.connectionId, requestId)).toEqual({
        accepted: true,
      });
      expect(String((await target)[0])).toBe('test:' + requestId);
      await service.publish('0', actor.userId, 'counts');
      expect(String((await other)[0])).toBe('counts');
      const closed = once(ws, 'close');
      await set(false);
      await closed;
      expect(await platformStatus()).toEqual({
        running: false,
        subscribed: false,
        connections: 0,
      });
      expect(await testPush(first.connectionId, requestId)).toEqual({
        accepted: false,
      });
      await set(true);
    } finally {
      await set(false);
    }
    expect(server.listenerCount('upgrade')).toBe(initial);
    await http().get('/health').expect(200);
  }, 15000);
  it(
    'T64 双节点共享单次票据、定向推送、会话撤销与开关同步',
    () => verifyRealtimePeers(app, users[0]!, redis),
    15000,
  );
  it('审批选人按默认组织和有效组织角色筛选，包含子组织时仍隔离租户', async () => {
    const passwordHash = await app
      .get(SystemTenantService)
      .passwordHash(password);
    const { childOrgId, memberId, roleMemberId } = await context.run(
      { tenantId: tenants[0] },
      () =>
        db.transaction(async (manager) => {
          const childOrgId = await repos
            .for(SystemOrg)
            .insert(
              { name: '选人测试小组', parentId: orgs[0], enabled: true },
              manager,
            );
          const memberId = await repos.for(SystemUser).insert(
            {
              username: 'directory-member',
              nickname: '默认组织测试成员',
              passwordHash,
              enabled: true,
              defaultOrgId: childOrgId,
            },
            manager,
          );
          await repos.for(SystemUser).insert(
            {
              username: 'directory-disabled',
              nickname: '默认组织测试成员（已停用）',
              passwordHash,
              enabled: false,
              defaultOrgId: childOrgId,
            },
            manager,
          );
          const roleMemberId = await repos.for(SystemUser).insert(
            {
              username: 'directory-role-member',
              nickname: '组织角色测试成员',
              passwordHash,
              enabled: true,
              defaultOrgId: null,
            },
            manager,
          );
          const grant = await repos
            .for(SystemUserRole)
            .query('r', manager)
            .andWhere('r.userId = :id', { id: peerId })
            .getOneOrFail();
          await repos.for(SystemUserRole).insert(
            {
              userId: roleMemberId,
              roleId: grant.roleId,
              scopeOrgId: childOrgId,
            },
            manager,
          );
          return { childOrgId, memberId, roleMemberId };
        }),
    );
    const search = async (
      orgId: string,
      includeChildren = false,
      token = tokens[0],
    ) => {
      const response = await post('workflow/directory/page', token, {
        kind: 'users',
        keyword: '测试成员',
        orgId,
        includeChildren,
      }).expect(200);
      return response.body.data;
    };
    const member = { id: memberId, label: '默认组织测试成员' };
    const roleMember = { id: roleMemberId, label: '组织角色测试成员' };
    const peer = { id: peerId, label: '同组织测试成员' };
    expect(await search(childOrgId)).toEqual({
      list: [member, roleMember],
      total: 2,
    });
    expect(await search(orgs[0])).toEqual({
      list: expect.arrayContaining([peer]),
      total: 2,
    });
    expect(await search(orgs[0], true)).toEqual({
      list: expect.arrayContaining([peer, member, roleMember]),
      total: 4,
    });
    expect(await search(childOrgId, true, tokens[1])).toEqual({
      list: [],
      total: 0,
    });
  });

  it('当前账号可更新及清空自己的头像，校验 URL 和记录版本', async () => {
    const token = limitedToken;
    const me = () =>
      http()
        .get('/admin/system/user/me')
        .set('Authorization', `Bearer ${token}`);
    const before = (await me().expect(200)).body.data;
    const avatar = 'https://example.invalid/avatar.png';
    await post('system/user/change-avatar', token, {
      version: before.version,
      avatar: 'http://example.invalid/avatar.png',
    }).expect(400);
    await post('system/user/change-avatar', token, {
      version: before.version,
      avatar,
      id: '1',
    }).expect(400);
    const result = (
      await post('system/user/change-avatar', token, {
        version: before.version,
        avatar,
      }).expect(200)
    ).body.data;
    expect(result).toMatchObject({
      id: before.id,
      version: before.version + 1,
      avatar,
    });
    expect((await me().expect(200)).body.data).toEqual(result);
    const profile = await http()
      .get('/admin/session/profile')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(profile.body.data.user.avatar).toBe(avatar);
    await post('system/user/change-avatar', token, {
      version: before.version,
      avatar: null,
    }).expect(409);
    await post('system/user/change-avatar', token, {
      version: result.version,
      avatar: null,
    }).expect(200);
    expect((await me().expect(200)).body.data.avatar).toBeNull();
  });

  it('普通账号可以上传、读取和移除本人头像并更新个人资料', async () => {
    const token = limitedToken;
    const me = () =>
      http()
        .get('/admin/system/user/me')
        .set('Authorization', `Bearer ${token}`);
    const avatar = (access: string) =>
      http()
        .get('/admin/system/user/avatar')
        .set('Authorization', `Bearer ${access}`);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4VsAAAAASUVORK5CYII=',
      'base64',
    );
    const upload = (version: number, data: Buffer) =>
      http()
        .post('/admin/system/user/upload-avatar')
        .set('Authorization', `Bearer ${token}`)
        .field('version', String(version))
        .attach('file', data, {
          filename: 'avatar.png',
          contentType: 'image/png',
        });
    const before = (await me().expect(200)).body.data;
    await http().get('/admin/system/user/avatar').expect(401);
    await upload(before.version, Buffer.from('<svg/>')).expect(400);
    await upload(before.version, Buffer.alloc(256 * 1024 + 1)).expect(413);
    const updated = (await upload(before.version, png).expect(200)).body.data;
    expect(updated.avatar).toBe('/admin/system/user/avatar');
    const downloaded = await avatar(token)
      .buffer(true)
      .expect('Content-Type', 'image/png')
      .expect(200);
    expect(downloaded.body).toEqual(png);
    await avatar(tokens[1]).expect(404);
    await upload(before.version, png).expect(409);

    const fields = {
      nickname: '验收中的个人资料',
      fullName: 'Élodie Anne-Marie Smith',
      email: 'profile@example.test',
      phone: '+86 13800138000',
      bio: '隔离测试账号',
    };
    await post('system/user/update-profile', token, {
      ...fields,
      version: updated.version,
      id: '1',
    }).expect(400);
    await post('system/user/update-profile', token, {
      ...fields,
      version: updated.version,
      email: 'invalid',
    }).expect(400);
    const saved = (
      await post('system/user/update-profile', token, {
        ...fields,
        version: updated.version,
        nickname: `  ${fields.nickname}  `,
      }).expect(200)
    ).body.data;
    expect(saved).toMatchObject({
      ...fields,
      id: before.id,
      version: updated.version + 1,
    });
    expect((await me().expect(200)).body.data).toEqual(saved);
    const other = await http()
      .get('/admin/system/user/me')
      .set('Authorization', `Bearer ${tokens[1]}`)
      .expect(200);
    expect(other.body.data.email).toBeNull();
    const session = await http()
      .get('/admin/session/profile')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(session.body.data.user).toMatchObject({
      nickname: fields.nickname,
      avatar: '/admin/system/user/avatar',
    });
    expect(session.body.data.user).not.toHaveProperty('email');
    expect(session.body.data.user).not.toHaveProperty('fullName');
    const chinese = await post('system/user/update-profile', token, {
      ...fields,
      version: saved.version,
      fullName: '欧阳小明',
    }).expect(200);
    expect(chinese.body.data.fullName).toBe('欧阳小明');
    expect((await me().expect(200)).body.data.fullName).toBe('欧阳小明');
    const cleared = await post('system/user/change-avatar', token, {
      version: chinese.body.data.version,
      avatar: null,
    }).expect(200);
    await avatar(token).expect(404);
    expect(cleared.body.data.fullName).toBe('欧阳小明');
    await post('system/user/update-profile', token, {
      version: cleared.body.data.version,
      nickname: before.nickname,
      fullName: null,
      email: null,
      phone: null,
      bio: null,
    }).expect(200);
  });

  it('新增列表按统一页面描述开放查询，密文字段不能进入搜索和筛选', async () => {
    const queries: Record<string, Record<string, unknown>> = {
      'oauth/client': {
        clientId: 'unused',
        enabled: false,
        authMethod: 'none',
        serviceOrgId: orgs[0],
      },
      'oauth/grant': { clientId: 'unused', active: false, audience },
      'oauth/event': {
        action: 'unused',
        clientId: 'unused',
        grantId: 'unused',
      },
      'mcp/event': {
        event: 'unused',
        clientId: 'unused',
        resource: 'system.parameter',
        action: 'info',
        operationId: '1',
      },
      'ai/task': { feature: 'generate', status: 'queued', model: 'unused' },
      'ai/template': { code: 'generate', revision: 1 },
      'ai/reconciliation': { taskId: '1', charged: false },
      'notify/message': {
        event: 'task.created',
        instanceId: '1',
        readAt: null,
      },
      'integration/app': {
        platform: 'wecom',
        enabled: false,
        mountOrgId: orgs[0],
      },
      'integration/sync-log': { appId: '1', status: 'pending' },
      'workflow/record': {
        instanceId: '1',
        taskId: '1',
        actorId: '1',
        action: 'approve',
        round: 1,
      },
    };
    for (const [path, eq] of Object.entries(queries)) {
      const response = await http()
        .get(`/admin/${path}/schema`)
        .set('Authorization', `Bearer ${tokens[0]}`)
        .expect(200);
      const schema = response.body.data as {
        actions: { page: { keyWords: string[]; filterable: string[] } };
        query: { field: string }[];
      };
      expect(schema.actions.page.keyWords.length, path).toBeGreaterThan(0);
      expect(schema.query.map((item) => item.field)).toEqual(
        schema.actions.page.filterable,
      );
      expect(
        [
          ...schema.actions.page.keyWords,
          ...schema.actions.page.filterable,
        ].some((field) =>
          /secret|cipher|password|payload|formPatch/i.test(field),
        ),
        path,
      ).toBe(false);
      await post(`${path}/page`, tokens[0], {
        keyword: '不存在的查询回归标记',
        eq,
      }).expect((response) => {
        expect(
          response.status,
          `${path}: ${JSON.stringify(response.body)}`,
        ).toBe(200);
      });
    }
    await post('oauth/client/page', limitedToken, {}).expect(403);
    await post('oauth/grant/page', limitedToken, {}).expect(403);
    await http()
      .get('/admin/oauth/grant/mine')
      .set('Authorization', `Bearer ${limitedToken}`)
      .expect(200);
    await post('oauth/client/page', tokens[0], {
      eq: { secretHash: '不允许查询' },
    }).expect(400);
    await post('oauth/client/page', tokens[0], {
      eq: { enabled: 'false' },
    }).expect(400);
    await post('notify/message/page', tokens[0], {
      eq: { readAt: '2026-01-01T00:00:00.000Z' },
    }).expect(200);
  });

  it('OAuth应用关键词、布尔筛选和组合查询生效，通配符转义且不混入其他租户', async () => {
    const name = `查询_%${suffix}`;
    const secret = randomUUID().replaceAll('-', '');
    const create = (
      token: string,
      enabled: boolean,
      confidential = false,
      clientName = name,
    ) =>
      post('oauth/client/save', token, {
        name: clientName,
        enabled,
        authMethod: confidential ? 'client_secret_basic' : 'none',
        ...(confidential ? { secret } : {}),
        redirectUris: ['https://client.example/callback'],
        scopes: ['ai:read'],
      }).expect(200);
    const own = await create(tokens[0], true);
    await create(tokens[0], false, true);
    await create(tokens[0], true, false, `查询X${suffix}`);
    const other = await create(tokens[1], true);
    const all = await post('oauth/client/page', tokens[0], {
      keyword: name,
    }).expect(200);
    expect(all.body.data.total).toBe(2);
    expect(
      all.body.data.list.map((row: { id: string }) => row.id),
    ).not.toContain(other.body.data.id);
    const detail = await post('oauth/client/info', tokens[0], {
      id: own.body.data.id,
    }).expect(200);
    const selected = await post('oauth/client/page', tokens[0], {
      keyword: name,
      eq: { enabled: true },
      where: {
        op: 'and',
        items: [
          { field: 'authMethod', op: 'eq', value: 'none' },
          { field: 'clientId', op: 'eq', value: detail.body.data.clientId },
        ],
      },
    });
    expect(selected.status, JSON.stringify(selected.body)).toBe(200);
    expect(selected.body.data.total).toBe(1);
    expect(selected.body.data.list[0].id).toBe(own.body.data.id);
    const disabled = await post('oauth/client/page', tokens[0], {
      keyword: name,
      eq: { enabled: false },
    }).expect(200);
    expect(disabled.body.data.total).toBe(1);
    expect(disabled.body.data.list[0].authMethod).toBe('client_secret_basic');
    expect(JSON.stringify(all.body.data)).not.toContain(secret);
    expect(JSON.stringify(all.body.data)).not.toContain('secretHash');
    const miss = await post('oauth/client/page', tokens[0], {
      keyword: `${name}未命中`,
    }).expect(200);
    expect(miss.body.data.total).toBe(0);
  });

  it('初始化编码→分组发布→保存草稿→发起→站内信送达→并行审批办结', async () => {
    const token = tokens[0];
    const defaults = app.get(CodeRuleService);
    await context.run({ tenantId: tenants[0] }, () =>
      defaults.ensureDocumentDefaults(),
    );
    await context.run({ tenantId: tenants[0] }, () =>
      defaults.ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '冒烟表单',
          designer: {
            schemaVersion: 1,
            rule: [
              {
                type: 'input',
                field: 'reason',
                title: '原因',
                $required: true,
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    expect(form.code).toMatch(/^form_\d{8}000001$/);
    await post('form/definition/info', tokens[1], { id: form.id }).expect(404);
    const approval = (id: string, user: string) => ({
      id,
      name: id,
      type: 'approve',
      actor: { type: 'users', ids: [user] },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
      fieldPermissions: { reason: 'readonly' },
    });
    const definitionData = (secondUser: string) => ({
      name: '冒烟审批',
      category: '人事',
      description: '',
      formDefinitionId: form.id,
      designer: {
        schemaVersion: 1,
        nodes: [
          {
            id: 'parallel',
            name: '并行审批',
            type: 'parallel',
            branches: [
              {
                id: 'branch_a',
                name: '分支A',
                nodes: [approval('approve_a', peerId)],
              },
              {
                id: 'branch_b',
                name: '分支B',
                nodes: [approval('approve_b', secondUser)],
              },
            ],
          },
        ],
      },
    });
    await post('workflow/definition/add', token, {
      data: definitionData(peerId),
    }).expect(400);
    const definition = (
      await post('workflow/definition/add', token, {
        data: definitionData(users[0]!),
      }).expect(200)
    ).body.data;
    expect(definition.code).toMatch(/^wf_\d{8}000001$/);
    expect(
      (await post('workflow/definition/available', token, {}).expect(200)).body
        .data.total,
    ).toBe(0);
    await post('workflow/definition/publish', token, {
      id: definition.id,
      version: definition.version,
    }).expect(200);
    expect(
      (await post('workflow/definition/available', token, {}).expect(200)).body
        .data.list,
    ).toMatchObject([
      { id: definition.id, name: '冒烟审批', category: '人事' },
    ]);
    expect(
      (
        await post('workflow/definition/available', tokens[1], {
          id: definition.id,
        }).expect(200)
      ).body.data.total,
    ).toBe(0);
    const payload = {
      definitionId: definition.id,
      values: { reason: '独立测试库最短闭环' },
    };
    const base = { definitionId: definition.id, values: {} };
    await post('workflow/instance/start-application', token, base).expect(400);
    const draft = (
      await post('workflow/instance/draft-save', token, base).expect(200)
    ).body.data;
    expect(
      (await post('workflow/instance/draft-page', token, {}).expect(200)).body
        .data.list,
    ).toMatchObject([{ id: draft.id }]);
    await post('workflow/instance/draft-info', peerToken, {
      id: draft.id,
    }).expect(404);
    await post('workflow/instance/draft-info', tokens[1], {
      id: draft.id,
    }).expect(404);
    expect(
      (
        await post('workflow/instance/draft-info', token, {
          id: draft.id,
        }).expect(200)
      ).body.data.values,
    ).toEqual({});
    expect(
      (await post('workflow/instance/page', token, {}).expect(200)).body.data
        .total,
    ).toBe(0);
    expect(
      (await post('form/submission/page', token, {}).expect(200)).body.data
        .total,
    ).toBe(0);
    expect(
      (await post('notify/message/page', token, {}).expect(200)).body.data
        .total,
    ).toBe(0);
    const draftPayload = {
      ...payload,
      draftId: draft.id,
      version: draft.version,
    };
    const instance = (
      await post(
        'workflow/instance/start-application',
        token,
        draftPayload,
      ).expect(200)
    ).body.data;
    const instanceId = instance.id as string;
    expect(
      (
        await post(
          'workflow/instance/start-application',
          token,
          draftPayload,
        ).expect(200)
      ).body.data.id,
    ).toBe(instanceId);
    expect(
      (await post('workflow/instance/draft-page', token, {}).expect(200)).body
        .data.total,
    ).toBe(0);
    expect(
      (await post('form/submission/page', token, {}).expect(200)).body.data
        .total,
    ).toBe(1);

    const worker = app.get(NotifyWorkerService) as unknown as {
      consume(): Promise<void>;
      scan(): Promise<void>;
    };
    const platformKey = `fixture-platform-${randomUUID()}`;
    await context.run({ tenantId: '0' }, () =>
      repos.for(WorkflowOutbox).insert({
        eventKey: platformKey,
        event: 'task.created',
        instanceId,
        taskId: null,
        recipientId: peerId,
        status: 'pending',
      }),
    );
    await worker.scan();
    await worker.scan();
    const platformMessages = await context.run({ tenantId: '0' }, () =>
      repos
        .for(NotifyMessage)
        .query('m')
        .andWhere('m.eventKey = :key', { key: platformKey })
        .getMany(),
    );
    expect(platformMessages).toHaveLength(1);
    expect(platformMessages[0]).toMatchObject({
      recipientId: peerId,
      readAt: null,
    });
    const tasks = [];
    for (const assigneeToken of [peerToken, token]) {
      const inbox = (
        await post('notify/message/page', assigneeToken, {
          eq: { instanceId },
        }).expect(200)
      ).body.data.list;
      expect(inbox).toHaveLength(1);
      const receipt = (
        await post('notify/message/deliveries', assigneeToken, {
          id: inbox[0].id,
        }).expect(200)
      ).body.data;
      expect(receipt.rows[0]).toMatchObject({
        channel: 'inbox',
        status: 'sent',
      });
      await post(
        'notify/message/deliveries',
        assigneeToken === peerToken ? token : peerToken,
        { id: inbox[0].id },
      ).expect(404);
      expect(inbox[0]).toMatchObject({ event: 'task.created', instanceId });
      const pending = (
        await post('workflow/task/page', assigneeToken, {
          eq: { instanceId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list;
      const task = pending.find(
        (row: { id: string }) => row.id === inbox[0].taskId,
      );
      expect(task).toBeDefined();
      await post('workflow/instance/document', assigneeToken, {
        id: instanceId,
        taskId: task.id,
      }).expect(200);
      const unread = async () =>
        Number(
          (
            await http()
              .get('/admin/notify/message/unread')
              .set('Authorization', `Bearer ${assigneeToken}`)
              .expect(200)
          ).body.data.count,
        );
      const beforeRead = await unread();
      expect(inbox[0].readAt).toBeNull();
      if (assigneeToken === peerToken) {
        const readKey = randomUUID();
        const readAll = () =>
          post('notify/message/read-all', assigneeToken, {}).set(
            'Idempotency-Key',
            readKey,
          );
        expect((await readAll().expect(200)).body.data.count).toBe(beforeRead);
        expect((await readAll().expect(200)).body.data.count).toBe(beforeRead);
        expect(
          (await post('notify/message/read-all', assigneeToken, {}).expect(200))
            .body.data.count,
        ).toBe(0);
        expect(await unread()).toBe(0);
      } else {
        // 同租户另一收件人的未读状态不应被上一轮批量更新。
        await post('notify/message/read', assigneeToken, {
          id: inbox[0].id,
        }).expect(200);
        expect(await unread()).toBe(beforeRead - 1);
      }
      expect(
        (
          await post('workflow/task/page', assigneeToken, {
            page: 1,
            size: 1,
            eq: { instanceId, status: 'pending', kind: 'approve' },
          }).expect(200)
        ).body.data.total,
      ).toBe(1);
      tasks.push(task);
    }
    await post('workflow/instance/document', tokens[1], {
      id: instanceId,
    }).expect(404);
    const first = await post('workflow/task/approve', peerToken, {
      id: tasks[0].id,
      version: tasks[0].version,
    }).expect(200);
    expect(first.body.data.status).toBe('running');
    expect(
      (
        await post('workflow/task/page', peerToken, {
          page: 1,
          size: 1,
          eq: { instanceId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.total,
    ).toBe(0);
    const approved = await post('workflow/task/approve', token, {
      id: tasks[1].id,
      version: tasks[1].version,
    }).expect(200);
    expect(approved.body.data.status).toBe('approved');
    await post('workflow/task/approve', token, {
      id: tasks[1].id,
      version: tasks[1].version,
    }).expect(409);
    await context.run({ tenantId: tenants[0] }, () => worker.consume());
    const messages = (
      await post('notify/message/page', token, { eq: { instanceId } }).expect(
        200,
      )
    ).body.data.list;
    expect(
      messages.filter(
        (m: { event: string }) => m.event === 'instance.approved',
      ),
    ).toHaveLength(1);
    expect(messages[0]).not.toHaveProperty('values');
    expect(
      (await post('notify/message/page', tokens[1], {}).expect(200)).body.data
        .total,
    ).toBe(0);

    const key = randomUUID();
    const direct = () =>
      post('workflow/instance/start-application', token, payload).set(
        'Idempotency-Key',
        key,
      );
    const directResult = await direct().expect(200);
    expect((await direct().expect(200)).body.data.id).toBe(
      directResult.body.data.id,
    );
    expect(
      (await post('form/submission/page', token, {}).expect(200)).body.data
        .total,
    ).toBe(2);
  }, 60000);

  it('按发起人预览负责人和上级，发起后展示实际待办和审批意见', async () => {
    const token = tokens[0];
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        await repos
          .for(SystemOrg)
          .update([orgs[0]!], { leaderId: peerId }, manager);
        await repos
          .for(SystemUserSupervisor)
          .insert({ userId: users[0]!, supervisorId: peerId }, manager);
      }),
    );
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '审批预览表单',
          designer: {
            schemaVersion: 1,
            rule: [
              {
                type: 'input',
                field: 'reason',
                title: '原因',
                $required: true,
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const definition = (
      await post('workflow/definition/add', token, {
        data: {
          name: '预览负责人和上级',
          category: '人事',
          formDefinitionId: form.id,
          designer: {
            schemaVersion: 1,
            nodes: [
              {
                id: 'lead',
                name: '部门复核',
                actor: { type: 'department_leader', level: 1 },
              },
              {
                id: 'superior',
                name: '上级审批',
                actor: { type: 'supervisor', level: 1 },
              },
            ].map((node) => ({
              ...node,
              type: 'approve',
              mode: 'all',
              empty: 'stop',
              skipRepeated: false,
              rejectTo: 'applicant',
            })),
          },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: definition.id,
      version: definition.version,
    }).expect(200);
    const preview = (
      await post('workflow/definition/available', token, {
        id: definition.id,
      }).expect(200)
    ).body.data.list[0];
    expect(preview).not.toHaveProperty('designer');
    expect(preview.progress).toMatchObject([
      {
        id: 'lead',
        actorType: 'department_leader',
        members: [{ id: peerId, name: '同组织测试成员' }],
      },
      {
        id: 'superior',
        actorType: 'supervisor',
        members: [{ id: peerId, name: '同组织测试成员' }],
      },
    ]);
    const peerPreview = (
      await post('workflow/definition/available', peerToken, {
        id: definition.id,
      }).expect(200)
    ).body.data.list[0];
    expect(peerPreview.progress[1].members).toEqual([]);
    const instance = (
      await post('workflow/instance/start-application', token, {
        definitionId: definition.id,
        values: { reason: '预览和正式派单一致' },
      }).expect(200)
    ).body.data;
    const document = async () =>
      (
        await post('workflow/instance/document', token, {
          id: instance.id,
        }).expect(200)
      ).body.data;
    expect((await document()).progress).toMatchObject([
      { id: 'lead', status: 'pending', members: [{ id: peerId }] },
      { id: 'superior', status: 'waiting', members: [] },
    ]);
    const pending = (
      await post('workflow/task/page', peerToken, {
        eq: { instanceId: instance.id, status: 'pending' },
      }).expect(200)
    ).body.data.list[0];
    await post('workflow/task/approve', peerToken, {
      id: pending.id,
      version: pending.version,
      comment: '已核对，同意',
    }).expect(200);
    expect((await document()).progress).toMatchObject([
      { id: 'lead', status: 'approved' },
      { id: 'superior', status: 'pending', members: [{ id: peerId }] },
    ]);
    const records = (
      await post('workflow/record/page', token, {
        eq: { instanceId: instance.id },
      }).expect(200)
    ).body.data.list;
    expect(records).toContainEqual(
      expect.objectContaining({ comment: '已核对，同意' }),
    );

    const passwordHash = await app
      .get(SystemTenantService)
      .passwordHash(password);
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        const role = await repos
          .for(SystemRole)
          .query('r', manager)
          .andWhere('r.allPermissions = :all', { all: true })
          .getOneOrFail();
        const userId = await repos.for(SystemUser).insert(
          {
            username: 'global-applicant',
            nickname: '全局授权申请人',
            passwordHash,
            enabled: true,
            defaultOrgId: orgs[0],
            avatar: null,
            locale: 'zh-CN',
          },
          manager,
        );
        await repos
          .for(SystemUserRole)
          .insert({ userId, roleId: role.id, scopeOrgId: null }, manager);
        await repos
          .for(SystemUserSupervisor)
          .insert({ userId, supervisorId: peerId }, manager);
      }),
    );
    const globalToken = await login(0, 'global-applicant');
    const profile = await http()
      .get('/admin/session/profile')
      .set('Authorization', `Bearer ${globalToken}`)
      .expect(200);
    expect(profile.body.data.currentOrg).toBeNull();
    const globalPreview = await post(
      'workflow/definition/available',
      globalToken,
      { id: definition.id },
    ).expect(200);
    expect(globalPreview.body.data.list[0].progress[0].members).toMatchObject([
      { id: peerId },
    ]);
    const globalInstance = await post(
      'workflow/instance/start-application',
      globalToken,
      {
        definitionId: definition.id,
        values: { reason: '无当前组织时使用默认组织负责人' },
      },
    ).expect(200);
    const globalDocument = await post(
      'workflow/instance/document',
      globalToken,
      { id: globalInstance.body.data.id },
    ).expect(200);
    expect(globalDocument.body.data.progress[0]).toMatchObject({
      id: 'lead',
      status: 'pending',
      members: [{ id: peerId }],
    });
  });

  // 与审批流测试共用在职审批人，后续 AI 测试会停用该成员。
  it('T78 绑定表单、发起内容审核，审批前不公开，批准后发布', async () => {
    const token = tokens[0];
    const tenant = { tenantId: tenants[0] };
    const create = async (path: string, data: object) =>
      (await post(path + '/add', token, { data }).expect(200)).body.data;
    await context.run(tenant, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = await create('form/definition', {
      name: '内容审核',
      designer: {
        schemaVersion: 1,
        rule: [
          { type: 'input', field: 'title', title: '标题', $required: true },
        ],
      },
    });
    const reviewForm = await create('form/definition', {
      name: '关联送审版本',
      designer: {
        schemaVersion: 1,
        rule: [
          {
            type: 'input',
            field: 'source',
            title: '原稿',
            $required: true,
            meta: { reference: 'cms/content' },
          },
        ],
      },
    });
    const flow = await create('workflow/definition', {
      name: '内容审核',
      category: '内容',
      description: '',
      formDefinitionId: reviewForm.id,
      designer: {
        schemaVersion: 1,
        nodes: [
          {
            id: 'review',
            name: '审批',
            type: 'approve',
            actor: { type: 'users', ids: [peerId] },
            mode: 'all',
            empty: 'stop',
            skipRepeated: false,
            rejectTo: 'applicant',
            fieldPermissions: { source: 'readonly' },
          },
        ],
      },
    });
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    await create('cms/locale', { code: 'en', name: 'English' });
    const { id: siteId } = await create('cms/site', {
      code: 'journal',
      name: '发布测试',
      domains: ['journal.example.com'],
      locales: ['en'],
      defaultLocale: 'en',
      timezone: 'Asia/Shanghai',
    });
    const { id: channelId } = await create('cms/channel', {
      siteId,
      name: '首页',
      slug: 'home',
      type: 'page',
      sort: 0,
    });
    const typeId = (
      await post('cms/content/type', token, {
        name: '文章',
        code: 'article',
        formId: form.id,
        enabled: true,
      }).expect(200)
    ).body.data.id;
    await post('cms/content/configure', token, {
      siteId,
      workflowId: flow.id,
      version: 0,
      webhook: '',
    }).expect(200);
    const draft = {
      siteId,
      channelId,
      typeId,
      sort: 0,
      slug: 'welcome',
      locale: 'en',
      title: 'Welcome',
      body: '<p>内容</p>',
      summary: '摘要',
      extra: {},
      seo: {},
      mediaIds: [],
      translateStatus: 'reviewed',
      version: 0,
    };
    await post('cms/content/save', token, draft).expect(400);
    const contentId = (
      await post('cms/content/save', token, {
        ...draft,
        extra: { title: 'abc' },
      }).expect(200)
    ).body.data.id;
    await post('cms/content/action', token, {
      siteId,
      contentId,
      locale: 'en',
      version: 1,
      action: 'publish',
    }).expect(200);
    const edition = async () =>
      (await post('cms/content/page', token, { siteId }).expect(200)).body.data
        .list[0].editions[0];
    const tick = () =>
      context.run(tenant, () => app.get(CmsPublicationWorker).tick());
    await tick();
    const e = await edition();
    expect(e).toMatchObject({ online: false, status: 'review' });
    const ref = { versionId: e.draftId };
    expect(
      (await post('cms/content/reference', token, ref).expect(200)).body.data,
    ).toMatchObject({
      siteId,
      contentId,
      locale: 'en',
      title: 'Welcome',
      current: true,
      extra: { title: 'abc' },
    });
    await post('cms/content/reference', tokens[1], ref).expect(404);
    const publish = { siteId, contentId, locale: 'en', action: 'publish' };
    await post('cms/content/action', token, {
      ...publish,
      version: e.version,
    }).expect(400);
    const view = (
      await post('workflow/instance/document', token, {
        id: e.reviewId,
      }).expect(200)
    ).body.data;
    expect(view.instance).toMatchObject({
      businessType: 'cms/content',
      businessId: e.draftId + ':1',
    });
    expect(view.form.values.source).toBe(e.draftId);
    const submit = (source: string) =>
      post('form/submission/add', token, {
        data: { definitionId: reviewForm.id, values: { source } },
      });
    await submit('unknown').expect(400);
    await submit('999999999').expect(400);
    await submit(e.draftId).expect(200);
    const pending = (
      await post('workflow/task/page', peerToken, {
        eq: { instanceId: e.reviewId, status: 'pending' },
      }).expect(200)
    ).body.data.list[0];
    await post('workflow/task/approve', peerToken, {
      id: pending.id,
      version: pending.version,
      values: { source: '1' },
    }).expect(400);
    await post('workflow/task/approve', peerToken, {
      id: pending.id,
      version: pending.version,
      comment: '同意',
    }).expect(200);
    await tick();
    await tick();
    const live = await edition();
    expect(live).toMatchObject({ online: true, status: 'published' });
    await post('cms/content/save', token, {
      ...draft,
      contentId,
      version: live.version,
      title: 'Revision two',
      extra: { title: 'def' },
    }).expect(200);
    await submit(e.draftId).expect(400);
    expect(
      (await post('cms/content/reference', token, ref).expect(200)).body.data,
    ).toMatchObject({ title: 'Welcome', current: false });
    await post('cms/content/action', token, {
      ...publish,
      version: (await edition()).version,
    }).expect(200);
    const second = await edition();
    const next = (
      await post('workflow/task/page', peerToken, {
        eq: { instanceId: second.reviewId, status: 'pending' },
      }).expect(200)
    ).body.data.list[0];
    await post('workflow/task/reject', peerToken, {
      id: next.id,
      version: next.version,
      comment: '请修改',
    }).expect(200);
    await tick();
    const returned = await edition();
    expect(returned).toMatchObject({ status: 'returned', online: true });
    const old = (
      await post('workflow/instance/document', token, {
        id: second.reviewId,
      }).expect(200)
    ).body.data.instance;
    await post('workflow/instance/resubmit', token, {
      id: old.id,
      version: old.version,
    }).expect(409);
    await post('cms/content/action', token, {
      ...publish,
      version: returned.version,
    }).expect(200);
    expect((await edition()).reviewId).not.toBe(second.reviewId);

    // 站点选择直绑流程时不需要审批表单，普通申请入口也不能伪造送审单。
    const sources = (
      await post('workflow/definition/sources', token, {}).expect(200)
    ).body.data.list;
    expect(sources).toContainEqual(
      expect.objectContaining({
        businessType: 'cms/content',
        fields: expect.arrayContaining([
          expect.objectContaining({ field: 'title' }),
        ]),
      }),
    );
    const node = {
      id: 'review',
      name: '核对原稿',
      type: 'approve',
      actor: { type: 'applicant' },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
    };
    const route = {
      id: 'language',
      name: '按原稿语言分配',
      type: 'condition',
      branches: [
        {
          id: 'english',
          name: '英文',
          condition: {
            source: 'field',
            field: 'locale',
            operator: 'eq',
            value: 'en',
          },
          nodes: [node],
        },
        {
          id: 'fallback',
          name: '其他',
          default: true,
          nodes: [{ ...node, id: 'other', name: '其他语言复核' }],
        },
      ],
    };
    const data = {
      name: '原稿直审',
      category: '内容',
      description: '',
      businessType: 'cms/content',
      designer: { schemaVersion: 1, nodes: [route] },
    };
    for (const patch of [
      { formDefinitionId: form.id },
      { businessType: 'other' },
      {
        designer: {
          schemaVersion: 1,
          nodes: [
            {
              ...route,
              branches: [
                route.branches[0],
                { ...route.branches[1], nodes: [] },
              ],
            },
          ],
        },
      },
      {
        designer: {
          schemaVersion: 1,
          nodes: [{ ...node, actor: { type: 'self_select' } }],
        },
      },
      {
        designer: {
          schemaVersion: 1,
          nodes: [{ ...node, fieldPermissions: { title: 'editable' } }],
        },
      },
    ]) {
      await post('workflow/definition/add', token, {
        data: { ...data, ...patch },
      }).expect(400);
    }
    const direct = await create('workflow/definition', data);
    const definitions = (
      await post('workflow/definition/page', token, {
        keyword: '原稿直审',
      }).expect(200)
    ).body.data.list;
    expect(definitions).toContainEqual(
      expect.objectContaining({
        id: direct.id,
        businessType: 'cms/content',
        formDefinitionId: null,
      }),
    );
    await post('workflow/definition/publish', token, {
      id: direct.id,
      version: direct.version,
    }).expect(200);
    expect(
      (
        await post('workflow/definition/available', token, {
          id: direct.id,
        }).expect(200)
      ).body.data.total,
    ).toBe(0);
    for (const path of ['draft-save', 'start-application']) {
      await post('workflow/instance/' + path, token, {
        definitionId: direct.id,
        values: {},
      }).expect(400);
    }
    const site = await create('cms/site', {
      code: 'direct',
      name: '直接审批',
      domains: ['direct.example.com'],
      locales: ['en'],
      defaultLocale: 'en',
      timezone: 'Asia/Shanghai',
    });
    await post('cms/content/configure', token, {
      siteId: site.id,
      workflowId: direct.id,
      version: 0,
      webhook: '',
    }).expect(200);
    const item = (
      await post('cms/content/save', token, {
        ...draft,
        siteId: site.id,
        channelId: undefined,
        extra: { title: 'abc' },
      }).expect(200)
    ).body.data;
    await post('cms/content/action', token, {
      ...publish,
      siteId: site.id,
      contentId: item.id,
      version: 1,
    }).expect(200);
    const directEdition = async () =>
      (await post('cms/content/page', token, { siteId: site.id }).expect(200))
        .body.data.list[0].editions[0];
    const pendingEdition = await directEdition();
    expect(pendingEdition).toMatchObject({ online: false, status: 'review' });
    const doc = (
      await post('workflow/instance/document', token, {
        id: pendingEdition.reviewId,
      }).expect(200)
    ).body.data;
    expect(doc.form).toBeUndefined();
    expect(
      (
        await post('cms/content/reference', token, {
          versionId: doc.businessVersionId,
        }).expect(200)
      ).body.data.extraLabels,
    ).toEqual({ title: '标题' });
    expect(doc.businessVersionId).toBe(pendingEdition.draftId);
    expect(doc.instance.submissionId).toBeNull();
    await post('cms/content/reference', tokens[1], {
      versionId: doc.businessVersionId,
    }).expect(404);
    const task = (
      await post('workflow/task/page', token, {
        eq: { instanceId: pendingEdition.reviewId, status: 'pending' },
      }).expect(200)
    ).body.data.list[0];
    expect(task.name).toBe('核对原稿');
    const approve = { id: task.id, version: task.version, comment: '同意' };
    await post('workflow/task/approve', token, {
      ...approve,
      values: { title: '替换原稿' },
    }).expect(400);
    await post('workflow/task/approve', token, approve).expect(200);
    await tick();
    await tick();
    expect(await directEdition()).toMatchObject({
      online: true,
      status: 'published',
    });
  });

  it.each(['T94', 'T95'])(
    '%s 单人节点办理人交接、协作和委托范围',
    async (stage) => {
      const username = 'collaborator' + stage;
      const token = tokens[0]!;
      const passwordHash = await app
        .get(SystemTenantService)
        .passwordHash(password);
      const other = await context.run({ tenantId: tenants[0] }, async () => {
        await app.get(CodeRuleService).ensureDocumentDefaults();
        return db.transaction(async (m) => {
          const role = await repos
            .for(SystemRole)
            .query('r', m)
            .andWhere('r.allPermissions = :all', { all: true })
            .getOneOrFail();
          const userId = await repos.for(SystemUser).insert(
            {
              username,
              nickname: '协作成员',
              passwordHash,
              enabled: true,
              defaultOrgId: orgs[0],
              avatar: null,
              locale: 'zh-CN',
            },
            m,
          );
          await repos
            .for(SystemUserRole)
            .insert({ userId, roleId: role.id, scopeOrgId: orgs[0] }, m);
          return userId;
        });
      });
      const helper = await login(0, username);
      const form = (
        await post('form/definition/add', token, {
          data: {
            name: '会商主单' + stage,
            designer: {
              schemaVersion: 1,
              rule: [
                {
                  type: 'input',
                  field: 'memo',
                  title: '用途',
                  $required: true,
                },
              ],
            },
          },
        }).expect(200)
      ).body.data;
      const node = {
        id: 'review',
        name: '会商',
        type: 'approve',
        actor: { type: 'users', ids: [peerId] },
        mode: 'all',
        empty: 'stop',
        skipRepeated: false,
        rejectTo: 'applicant',
        allowCollaboration: stage === 'T94',
        allowDelegation: stage === 'T95',
      };
      const flow = (
        await post('workflow/definition/add', token, {
          data: {
            name: '方案会商' + stage,
            category: '行政',
            description: '征询其他部门',
            formDefinitionId: form.id,
            designer: { schemaVersion: 1, nodes: [node] },
          },
        }).expect(200)
      ).body.data;
      await post('workflow/definition/publish', token, {
        id: flow.id,
        version: flow.version,
      }).expect(200);
      if (stage === 'T95') {
        const save = (body: object) =>
          post('workflow/task/save-delegation', peerToken, body);
        const now = Date.now();
        const grant = {
          version: 0,
          enabled: true,
          delegateId: other,
          startsAt: now,
          endsAt: now + 3600000,
        };
        for (const patch of [
          { delegateId: peerId },
          { delegateId: users[1] },
          { endsAt: now - 1000 },
          { startsAt: now + 3600001 },
          { endsAt: now + 91 * 86400000 },
        ])
          await save({ ...grant, ...patch }).expect(400);
        const saved = (await save(grant).expect(200)).body.data;
        expect(saved.delegateId).toBe(other);
        expect(
          (await post('workflow/task/delegation', token, {}).expect(200)).body
            .data.version,
        ).toBe(0);
        await save({ ...grant, version: 0, endsAt: now + 7200000 }).expect(409);
        const start = async () =>
          (
            await post('workflow/instance/start-application', token, {
              definitionId: flow.id,
              values: { memo: '计划' },
            }).expect(200)
          ).body.data.id;
        const pending = async (instanceId: string, who: string) =>
          (
            await post('workflow/task/page', who, {
              eq: { instanceId, status: 'pending', kind: 'approve' },
            }).expect(200)
          ).body.data.list[0];
        const transferId = await start();
        const beforeMove = await pending(transferId, helper);
        const first = await start();
        expect(await pending(first, peerToken)).toBeUndefined();
        const assigned = await pending(first, helper);
        // 只调整本用例独立创建的受托人，复核派发时已停用或仅在别的组织有权限的情况。
        const setMembership = async (enabled: boolean, scopeOrgId: string) => {
          await context.run({ tenantId: tenants[0] }, () =>
            db.transaction(async (m) => {
              const link = await repos
                .for(SystemUserRole)
                .query('r', m)
                .andWhere('r.userId=:id', { id: other })
                .getOneOrFail();
              await repos
                .for(SystemUserRole)
                .update([link.id], { scopeOrgId }, m);
              await repos
                .for(SystemUser)
                .update([other], { enabled, defaultOrgId: scopeOrgId }, m);
            }),
          );
          await app.get(PermissionService).bumpVersion(tenants[0]);
        };
        const child = await context.run({ tenantId: tenants[0] }, () =>
          db.transaction((m) =>
            repos
              .for(SystemOrg)
              .insert(
                { name: '委托范围测试组', parentId: orgs[0], enabled: true },
                m,
              ),
          ),
        );
        await setMembership(false, orgs[0]!);
        const disabled = await start();
        expect((await pending(disabled, peerToken)).nodeId).toBe('review');
        await setMembership(true, child);
        const childSession = await login(0, username);
        expect(
          (await post('workflow/task/delegation', childSession, {}).expect(200))
            .body.data.version,
        ).toBe(0);
        // T147 调岗后的新组织不能接管原组织单据，原组织只能转给仍有审批权的人。
        const handoff = {
          id: beforeMove.id,
          version: beforeMove.version,
          targetId: peerId,
          comment: 'T147 调岗交接',
        };
        const exceptions = async (who: string) =>
          (
            await post('workflow/task/queue', who, {
              kind: 'exceptions',
            }).expect(200)
          ).body.data.rows;
        expect(await exceptions(childSession)).not.toContainEqual(
          expect.objectContaining({ id: beforeMove.id }),
        );
        expect(await exceptions(token)).toContainEqual(
          expect.objectContaining({ id: beforeMove.id, state: 'moved' }),
        );
        await post('workflow/task/handover', childSession, handoff).expect(404);
        await post('workflow/task/handover', token, {
          ...handoff,
          targetId: other,
        }).expect(400);
        await post('workflow/task/handover', token, handoff).expect(200);
        await post('workflow/task/handover', token, handoff).expect(409);
        const afterMove = await pending(transferId, peerToken);
        expect(afterMove.id).not.toBe(beforeMove.id);
        await post('workflow/task/approve', peerToken, {
          id: afterMove.id,
          version: afterMove.version,
          comment: 'T147 交接完成',
        }).expect(200);
        await save({ ...grant, version: saved.version }).expect(400);
        const moved = await start();
        expect((await pending(moved, peerToken)).nodeId).toBe('review');
        await setMembership(true, orgs[0]!);
        const restored = await start();
        expect((await pending(restored, helper)).nodeId).toBe('review');
        const future = (
          await save({
            ...grant,
            version: saved.version,
            startsAt: now + 1800000,
          }).expect(200)
        ).body.data;
        expect((await pending(await start(), peerToken)).nodeId).toBe('review');
        const self = (
          await save({
            ...grant,
            version: future.version,
            delegateId: users[0],
          }).expect(200)
        ).body.data;
        expect((await pending(await start(), peerToken)).nodeId).toBe('review');
        await save({ enabled: false, version: self.version }).expect(200);
        await post('workflow/task/approve', helper, {
          id: assigned.id,
          version: assigned.version,
        }).expect(200);
        const second = await start();
        expect(await pending(second, helper)).toBeUndefined();
        expect((await pending(second, peerToken)).nodeId).toBe('review');
        return;
      }
      for (const collaboration of ['sign', 'consult']) {
        const id = (
          await post('workflow/instance/start-application', token, {
            definitionId: flow.id,
            values: { memo: '计划' },
          }).expect(200)
        ).body.data.id;
        const pending = async (who: string) => {
          const row = (
            await post('workflow/task/page', who, {
              eq: { instanceId: id, status: 'pending', kind: 'approve' },
            }).expect(200)
          ).body.data.list[0];
          return { id: row.id, version: row.version };
        };
        const invite = (
          task: { id: string; version: number },
          targetUserId: string,
        ) =>
          post('workflow/task/transfer', peerToken, {
            ...task,
            targetUserId,
            collaboration,
          });
        const initial = await pending(peerToken);
        await invite(initial, users[0]!).expect(400);
        await invite(initial, other).expect(200);
        await post('workflow/task/approve', peerToken, initial).expect(409);
        const task = await pending(helper);
        const doc = (
          await post('workflow/instance/document', helper, {
            id,
            taskId: task.id,
          }).expect(200)
        ).body.data;
        expect(doc).toMatchObject({
          collaboration,
          allowTransfer: false,
          allowCollaboration: false,
        });
        await post('workflow/task/transfer', helper, {
          ...task,
          targetUserId: peerId,
        }).expect(400);
        if (collaboration === 'consult') {
          await post('workflow/task/reject', helper, task).expect(400);
          await post('workflow/task/approve', helper, task).expect(400);
        }
        await post('workflow/task/approve', helper, {
          ...task,
          comment: '可执行',
        }).expect(200);
        const finalTask = await pending(peerToken);
        await invite(finalTask, other).expect(400);
        await post('workflow/task/approve', peerToken, finalTask).expect(200);
        expect(
          (await post('workflow/instance/document', token, { id }).expect(200))
            .body.data.instance.status,
        ).toBe('approved');
      }
    },
  );
  it('T96 复用已发布流程，跨表单由子流程审批人独立填表，父子节点不可嵌套', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '复用评审主单',
          designer: {
            schemaVersion: 1,
            rule: [
              { type: 'input', field: 'memo', title: '用途', $required: true },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const input = (
      name: string,
      user: string,
      subprocessId?: string,
      formDefinitionId: string = form.id,
    ) => ({
      name,
      category: '行政',
      description: '复用审查',
      formDefinitionId,
      designer: {
        schemaVersion: 1,
        subprocessId,
        nodes: [
          {
            id: 'review',
            name: '复核',
            type: 'approve',
            actor: { type: 'users', ids: [user] },
            mode: 'all',
            empty: 'stop',
            skipRepeated: false,
            rejectTo: 'applicant',
          },
        ],
      },
    });
    const add = (...args: Parameters<typeof input>) =>
      post('workflow/definition/add', token, { data: input(...args) });
    const revise = (
      flow: { id: string; revision: number },
      data: ReturnType<typeof input>,
    ) =>
      post('workflow/definition/revise', token, {
        definitionId: flow.id,
        baseRevision: flow.revision,
        data,
      });
    const publish = (flow: { id: string; version: number }) =>
      post('workflow/definition/publish', token, {
        id: flow.id,
        version: flow.version,
      }).expect(200);
    const child = (await add('合规', peerId).expect(200)).body.data;
    await add('引用草稿', users[0]!, child.id).expect(404);
    await publish(child);
    await post('workflow/definition/info', limitedToken, {
      id: child.id,
    }).expect(403);
    await post('workflow/definition/info', tokens[1], { id: child.id }).expect(
      404,
    );
    const other = (
      await post('form/definition/add', token, {
        data: {
          name: '另一张评审单',
          designer: {
            schemaVersion: 1,
            rule: [
              { type: 'input', field: 'memo', title: '用途', $required: true },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const separate = (
      await add('不同主单', users[0]!, child.id, other.id).expect(200)
    ).body.data;
    await publish(separate);
    const instanceId = (
      await post('workflow/instance/start-application', token, {
        definitionId: separate.id,
        values: { memo: '主表内容' },
      }).expect(200)
    ).body.data.id;
    const current = async (who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    const mainTask = await current(token);
    await post('workflow/task/approve', token, {
      id: mainTask.id,
      version: mainTask.version,
    }).expect(200);
    const childTask = await current(peerToken);
    const readChild = async () =>
      (
        await post('workflow/instance/document', peerToken, {
          id: instanceId,
          taskId: childTask.id,
        }).expect(200)
      ).body.data;
    const second = await readChild();
    expect(second.taskForm).toMatchObject({
      definitionId: form.id,
      values: {},
    });
    expect(second.form.values.memo).toBeUndefined();
    const approval = { id: childTask.id, version: childTask.version };
    await post('workflow/task/approve', peerToken, {
      ...approval,
      taskValues: {},
    }).expect(400);
    await post('workflow/task/approve', peerToken, {
      ...approval,
      taskValues: { memo: '独立审核意见' },
    }).expect(200);
    const after = (
      await post('workflow/instance/document', token, {
        id: instanceId,
      }).expect(200)
    ).body.data;
    expect(after.form.values.memo).toBe('主表内容');
    expect((await readChild()).taskForms).toHaveLength(1);
    const parent = (await add('合同审查', users[0]!, child.id).expect(200)).body
      .data;
    await revise(child, input('自己不能引用自己', users[0]!, child.id)).expect(
      400,
    );
    // 主流程在草稿中已经选定 v1。子流程换了办理人，即使先发布 v2，旧绑定也不改变。
    const nextChild = (
      await revise(child, input('合规新版', users[0]!)).expect(200)
    ).body.data;
    await publish(nextChild);
    await publish(parent);
    const choices = (
      await post('workflow/definition/page', token, {
        eq: { status: 'published', formDefinitionId: form.id },
        keyword: '合规',
        page: 1,
        size: 20,
      }).expect(200)
    ).body.data.list;
    expect(choices).toMatchObject([
      {
        id: nextChild.id,
        revision: 2,
        code: child.code,
        designer: { schemaVersion: 1 },
      },
      {
        id: child.id,
        revision: 1,
        code: child.code,
        designer: { schemaVersion: 1 },
      },
    ]);
    await add('禁止嵌套', users[0]!, parent.id).expect(400);
    const id = (
      await post('workflow/instance/start-application', token, {
        definitionId: parent.id,
        values: { memo: '新项目' },
      }).expect(200)
    ).body.data.id;
    const pending = async (who: string, instanceId: string = id) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    expect(await pending(peerToken)).toBeUndefined();
    const first = await pending(token);
    await post('workflow/task/approve', token, {
      id: first.id,
      version: first.version,
    }).expect(200);
    const review = await pending(peerToken);
    expect(review.nodeId).toBe('sub' + child.id + '_0');
    expect(review.name).toContain('[合规 v1]');
    await post('workflow/task/reject', peerToken, {
      id: review.id,
      version: review.version,
      comment: '请补充',
    }).expect(200);
    // 即使主流程也已切换到新版，旧实例只补说明仍须从头走原版本。
    const nextParent = (
      await revise(
        parent,
        input('合同审查新版', users[0]!, nextChild.id),
      ).expect(200)
    ).body.data;
    await publish(nextParent);
    const returned = (
      await post('workflow/instance/document', token, { id }).expect(200)
    ).body.data;
    expect(returned.instance.status).toBe('returned');
    await post('workflow/instance/resubmit', token, {
      id,
      version: returned.instance.version,
      values: {},
      comment: '已补充',
    }).expect(200);
    expect(await pending(peerToken)).toBeUndefined();
    for (const who of [token, peerToken]) {
      const task = await pending(who);
      expect(task.nodeId).toBe(
        who === token ? 'review' : 'sub' + child.id + '_0',
      );
      await post('workflow/task/approve', who, {
        id: task.id,
        version: task.version,
      }).expect(200);
    }
    expect(
      (await post('workflow/instance/document', token, { id }).expect(200)).body
        .data.instance.status,
    ).toBe('approved');
    const fresh = (
      await post('workflow/instance/start-application', token, {
        definitionId: nextParent.id,
        values: { memo: '新版本' },
      }).expect(200)
    ).body.data.id;
    for (const expected of ['review', 'sub' + nextChild.id + '_0']) {
      const task = await pending(token, fresh);
      expect(task.nodeId).toBe(expected);
      await post('workflow/task/approve', token, {
        id: task.id,
        version: task.version,
      }).expect(200);
    }
  });
  it('T102 时长复算、节点钩子白名单、拦截后可继续办理和只读权限', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const catalog = (
      await post('workflow/definition/hooks', token, {}).expect(200)
    ).body.data.list;
    expect(catalog.map((h: { key: string }) => h.key)).toContain(
      'require-comment.v1',
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '区间核对',
          designer: {
            schemaVersion: 1,
            rule: [
              {
                type: 'duration',
                field: 'period',
                title: '时长',
                $required: true,
                props: { mode: 'weekdays', adjustable: true },
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const definition = (hooks: string[]) =>
      post('workflow/definition/add', token, {
        data: {
          name: hooks.includes('no-self-review.v1') ? '独立复核' : '时长复核',
          category: '行政',
          description: '核对时长',
          formDefinitionId: form.id,
          designer: {
            schemaVersion: 1,
            nodes: [
              {
                id: 'check',
                name: '复核',
                type: 'approve',
                actor: { type: 'users', ids: [users[0]] },
                mode: 'all',
                empty: 'stop',
                skipRepeated: false,
                rejectTo: 'applicant',
                fieldPermissions: { period: 'readonly' },
                hooks,
              },
            ],
          },
        },
      });
    await definition(['unregistered']).expect(400);
    const decisions: string[] = [];
    app.get(WorkflowNodeHooks).register({
      key: 'verify-rollback.v1',
      title: '验收',
      titleEn: 'Verify rollback',
      phase: 'afterDecision',
      run: async ({ comment, action }) => {
        if (comment === '模拟回滚') throw crudErrors.badRequest('回滚');
        decisions.push(action);
      },
    });
    const def = (
      await definition([
        'require-comment.v1',
        'audit-decision.v1',
        'verify-rollback.v1',
      ]).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: def.id,
      version: def.version,
    }).expect(200);
    const period = {
      start: '2026-12-18',
      end: '2026-12-21',
      automatic: 2,
      adjusted: 1.5,
      total: 1.5,
      reason: '首日上午在岗',
    };
    // 同一申请人兼任审批人，仅启用禁自审的流程拒绝启动，原有节点不受影响。
    const guarded = (await definition(['no-self-review.v1']).expect(200)).body
      .data;
    await post('workflow/definition/publish', token, {
      id: guarded.id,
      version: guarded.version,
    }).expect(200);
    await post('workflow/instance/start-application', token, {
      definitionId: guarded.id,
      values: { period },
    }).expect(400);
    const start = (automatic: number) =>
      post('workflow/instance/start-application', token, {
        definitionId: def.id,
        values: { period: { ...period, automatic } },
      });
    await start(5).expect(400);
    const id = (await start(2).expect(200)).body.data.id;
    const pending = async () =>
      (
        await post('workflow/task/page', token, {
          eq: { instanceId: id, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list;
    const task = (await pending())[0];
    const ref = { id: task.id, version: task.version };
    await post('workflow/task/approve', token, {
      ...ref,
      comment: '修改',
      values: { period: { ...period, adjusted: 1, total: 1 } },
    }).expect(400);
    await post('workflow/task/approve', token, { ...ref, comment: ' ' }).expect(
      400,
    );
    expect((await pending())[0].version).toBe(task.version);
    const doc = (
      await post('workflow/instance/document', token, {
        id,
        taskId: task.id,
      }).expect(200)
    ).body.data;
    expect(doc.requireApproveComment).toBe(true);
    expect(doc.form.values.period).toEqual(period);
    await post('workflow/task/approve', token, {
      ...ref,
      comment: '模拟回滚',
    }).expect(400);
    expect((await pending())[0].version).toBe(task.version);
    const approve = () =>
      post('workflow/task/approve', token, { ...ref, comment: '已核对' });
    const raced = await Promise.all([approve(), approve()]);
    expect(raced.filter((r) => r.status === 200)).toHaveLength(1);
    expect(raced.every((r) => [200, 400, 404, 409].includes(r.status))).toBe(
      true,
    );
    expect(decisions).toEqual(['approve']);
    expect(await pending()).toHaveLength(0);
    const nextId = (await start(2).expect(200)).body.data.id;
    const next = (
      await post('workflow/task/page', token, {
        eq: { instanceId: nextId, status: 'pending', kind: 'approve' },
      }).expect(200)
    ).body.data.list[0];
    await post('workflow/task/reject', token, {
      id: next.id,
      version: next.version,
      comment: '退回',
    }).expect(200);
    expect(decisions).toEqual(['approve', 'reject']);
  });
  it('T93 回退：本人收回、跨分支退回、汇合后整组重审与旧待办隔离', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '收回与并行复核',
          designer: {
            schemaVersion: 1,
            rule: [
              { type: 'input', field: 'memo', title: '说明', $required: true },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const step = (id: string, user: string) => ({
      id,
      name: id,
      type: 'approve',
      actor: { type: 'users', ids: [user] },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
      fieldPermissions: { memo: id === 'check' ? 'editable' : 'readonly' },
      timeout: { minutes: 30, action: 'remind' },
    });
    const owner = users[0]!;
    const nodes = [
      step('first', owner),
      step('check', peerId),
      step('lead', owner),
      {
        id: 'joint',
        name: '联合评审',
        type: 'parallel',
        branches: [
          { id: 'finance', name: '财务', nodes: [step('money', peerId)] },
          { id: 'legal', name: '法务', nodes: [step('law', owner)] },
        ],
      },
      step('final', peerId),
    ];
    const def = (
      await post('workflow/definition/add', token, {
        data: {
          name: '回退测试',
          category: '行政',
          description: '核对办理顺序',
          formDefinitionId: form.id,
          designer: { schemaVersion: 1, nodes },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: def.id,
      version: def.version,
    }).expect(200);
    const start = async () =>
      (
        await post('workflow/instance/start-application', token, {
          definitionId: def.id,
          values: { memo: '原文' },
        }).expect(200)
      ).body.data.id as string;
    let id = await start();
    const pending = async (who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId: id, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    const show = async (who: string, taskId?: string) =>
      (
        await post('workflow/instance/document', who, { id, taskId }).expect(
          200,
        )
      ).body.data;
    const info = async (who: string, taskId: string) =>
      (await post('workflow/task/info', who, { id: taskId }).expect(200)).body
        .data;
    const key = (t: { id: string; version: number }) => ({
      id: t.id,
      version: t.version,
    });
    const approve = async (who: string, nodeId: string, values?: object) => {
      const t = await pending(who);
      expect(t?.nodeId).toBe(nodeId);
      await post('workflow/task/approve', who, { ...key(t), values }).expect(
        200,
      );
      return t;
    };
    const attempt = async (who: string, taskId: string) => {
      const t = await info(who, taskId);
      const doc = await show(who, taskId);
      return {
        doc,
        body: {
          ...key(t),
          instanceVersion: doc.instance.version,
          comment: '请复核',
        },
      };
    };
    await approve(token, 'first');
    const check = await approve(peerToken, 'check', { memo: '已核对' });
    const lead = await pending(token);
    const recall = 'workflow/task/recall',
      rework = 'workflow/task/rework';
    const first = await attempt(peerToken, check.id);
    expect(first.doc.recallUntil).toBeTruthy();
    for (const who of [token, tokens[1]!])
      await post(recall, who, first.body).expect(404);
    await post(recall, peerToken, { ...first.body, comment: ' ' }).expect(400);
    await post(recall, peerToken, { ...first.body, instanceVersion: 1 }).expect(
      409,
    );
    await post(rework, peerToken, first.body).expect(409);
    const once = randomUUID();
    for (let i = 0; i < 2; i++)
      await post(recall, peerToken, first.body)
        .set('Idempotency-Key', once)
        .expect(200);
    await post(recall, peerToken, first.body).expect(409);
    await post('workflow/task/approve', token, key(lead)).expect(409);
    expect(
      (
        await db
          .getRepository(WorkflowTimer)
          .findOneByOrFail({ taskId: lead.id })
      ).status,
    ).toBe('cancelled');
    const newTask = await pending(peerToken);
    expect(newTask.round).toBe(2);
    expect((await show(peerToken, newTask.id)).form.values.memo).toBe('已核对');
    await approve(peerToken, 'check');
    await approve(token, 'lead');
    const finance = await pending(peerToken);
    const oldLaw = await pending(token);
    const inside = await attempt(peerToken, finance.id);
    expect(inside.doc.reworkTarget).toBe('lead');
    await post(rework, peerToken, { ...inside.body, comment: '' }).expect(400);
    await post(rework, peerToken, inside.body).expect(200);
    await post('workflow/task/approve', token, key(oldLaw)).expect(409);
    await approve(token, 'lead');
    await approve(token, 'law');
    await approve(peerToken, 'money');
    const final = await pending(peerToken);
    const joined = await attempt(peerToken, final.id);
    expect(joined.doc.reworkTarget).toBe('联合评审');
    await post(rework, peerToken, joined.body).expect(200);
    expect((await pending(token)).round).toBe(4);
    await approve(peerToken, 'money');
    expect(await pending(peerToken)).toBeUndefined();
    await approve(token, 'law');
    await approve(peerToken, 'final');
    expect((await show(token)).instance.status).toBe('approved');
    const history = (
      await post('workflow/record/page', token, {
        eq: { instanceId: id },
        size: 50,
      }).expect(200)
    ).body.data.list as { action: string }[];
    expect(history.filter((r) => r.action === 'recall')).toHaveLength(1);
    expect(history.filter((r) => r.action === 'rework')).toHaveLength(2);
    expect((await show(peerToken, final.id)).reworkTarget).toBeUndefined();
    await post(
      rework,
      peerToken,
      (await attempt(peerToken, final.id)).body,
    ).expect(409);

    id = await start();
    const expired = await approve(token, 'first');
    await context.run({ tenantId: tenants[0] }, () =>
      repos.for(WorkflowTask).update([expired.id], {
        completedAt: new Date(Date.now() - 11 * 60000),
      }),
    );
    const timed = await attempt(token, expired.id);
    expect(timed.doc.recallUntil).toBeUndefined();
    await post(recall, token, timed.body).expect(409);
    await approve(peerToken, 'check');
    await approve(token, 'lead');
    const branch = await pending(peerToken);
    const stale = await attempt(peerToken, branch.id);
    await approve(token, 'law');
    await post(rework, peerToken, stale.body).expect(409);
    await post(
      rework,
      peerToken,
      (await attempt(peerToken, branch.id)).body,
    ).expect(200);
    await approve(token, 'lead');
    expect((await pending(token)).nodeId).toBe('law');
    expect((await pending(peerToken)).nodeId).toBe('money');

    // 同时收回与同意只能成功一个，不能出现两个有效轮次。
    id = await start();
    const firstStep = await approve(token, 'first');
    const racing = await attempt(token, firstStep.id);
    const downstream = await pending(peerToken);
    const results = await Promise.all([
      post(recall, token, racing.body),
      post('workflow/task/approve', peerToken, key(downstream)),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect((await pending(token)).nodeId).toBe(
      results[0]!.status === 200 ? 'first' : 'lead',
    );
  });

  async function prepareApproval() {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '连续性测试',
          designer: {
            schemaVersion: 1,
            rule: ['memo', 'note'].map((field) => ({
              type: 'input',
              field,
              title: field,
            })),
          },
        },
      }).expect(200)
    ).body.data;
    const step = (id: string, user: string) => ({
      id,
      name: id,
      type: 'approve',
      actor: { type: 'users', ids: [user] },
      mode: 'any',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
      notification: 'inbox',
    });
    async function launch(designer: object) {
      const flow = (
        await post('workflow/definition/add', token, {
          data: {
            name: '连续性',
            category: '行政',
            description: '认领与交接',
            formDefinitionId: form.id,
            designer: { schemaVersion: 1, ...designer },
          },
        }).expect(200)
      ).body.data;
      await post('workflow/definition/publish', token, {
        id: flow.id,
        version: flow.version,
      }).expect(200);
      return (
        await post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { memo: 'A', note: 'X' },
        }).expect(200)
      ).body.data.id;
    }
    return { launch, step, token };
  }

  it('RC2 申请人手工催办仅对有效待办生效，同一小时并发只发一次', async () => {
    const { launch, step, token } = await prepareApproval();
    const id = await launch({ nodes: [step('manualReminder', peerId)] });
    const current = async () =>
      (await post('workflow/instance/document', token, { id }).expect(200)).body
        .data.instance;
    const tasks = async () =>
      (
        await post('workflow/task/page', peerToken, {
          eq: { instanceId: id, status: 'pending' },
        }).expect(200)
      ).body.data.list;
    const [task] = await tasks();
    const reminders = () =>
      db
        .getRepository(WorkflowOutbox)
        .countBy({ taskId: task.id, event: 'task.reminder' });
    const urge = (who: string, version: number) =>
      post('workflow/instance/urge', who, { id, version, comment: '请复核' });
    const { version } = await current();
    await urge(peerToken, version).expect(404);
    await urge(tokens[1]!, version).expect(404);
    await urge(limitedToken, version).expect(403);
    expect(await reminders()).toBe(0);
    const replies = await Promise.all([
      urge(token, version),
      urge(token, version),
    ]);
    expect(replies.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const latest = await current();
    // 用最新申请版本隔离频率校验与乐观锁冲突。
    await urge(token, latest.version).expect(409);
    expect(await reminders()).toBe(1);
    const age = (minutes: number) =>
      context.run({ tenantId: tenants[0] }, () =>
        repos.for(WorkflowTask).update([task.id], {
          lastUrgedAt: new Date(Date.now() - minutes * 60000),
        }),
      );
    await age(59);
    await urge(token, latest.version).expect(409);
    await age(61);
    await urge(token, latest.version).expect(200);
    expect(await reminders()).toBe(2);
    const pending = await tasks();
    expect(pending).toHaveLength(1);
    expect(pending[0].id).toBe(task.id);
    await post('workflow/task/approve', peerToken, {
      id: task.id,
      version: pending[0].version,
      comment: '核实',
    }).expect(200);
    await urge(token, (await current()).version).expect(409);
    expect(await reminders()).toBe(2);
  });

  it('T142–T145 认领不泄露单据，并发互斥、移交防自审、按实际变更重审', async () => {
    const { launch, step, token } = await prepareApproval();
    // 先消化同套件旧事件，避免抢占当前测试的 20 条批次。
    const priorWorker = app.get(NotifyWorkerService) as unknown as {
      consume(): Promise<void>;
    };
    await context.run({ tenantId: tenants[0] }, async () => {
      for (let i = 0; i < 30; i++) {
        if (
          !(await repos
            .for(WorkflowOutbox)
            .query('o')
            .andWhere("o.status = 'pending'")
            .getCount())
        )
          break;
        await priorWorker.consume();
      }
    });
    let id = await launch({
      nodes: [{ ...step('pool142', peerId), claimPool: true }],
    });
    const queue = async (who: string) =>
      (
        await post('workflow/task/queue', who, {}).expect(200)
      ).body.data.rows.find((r: { name: string }) => r.name === 'pool142');
    expect(await queue(token)).toBeUndefined();
    expect(await queue(tokens[1]!)).toBeUndefined();
    const item = await queue(peerToken);
    expect(item).toMatchObject({ state: 'open' });
    expect(item).not.toHaveProperty('instanceId');
    const key = ({ id, version }: { id: string; version: number }) => ({
      id,
      version,
    });
    const claim = () => post('workflow/task/claim', peerToken, key(item));
    expect(
      (
        await Promise.all([
          claim(),
          peer
            ? request(peerUrl)
                .post('/admin/workflow/task/claim')
                .set('Authorization', 'Bearer ' + peerToken)
                .set('Idempotency-Key', randomUUID())
                .send(key(item))
            : claim(),
        ])
      )
        .map((r) => r.status)
        .sort((a, b) => a - b),
    ).toEqual([200, 409]);
    expect(await queue(peerToken)).toBeUndefined();
    const pending = async (who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId: id, status: 'pending' },
        }).expect(200)
      ).body.data.list[0];
    const assigned = await post('workflow/task/queue', token, {
      kind: 'handover',
    }).expect(200);
    expect(assigned.body.data.rows).toContainEqual(
      expect.objectContaining({ id: item.id, state: 'assigned' }),
    );
    await post('workflow/task/queue', token, { kind: 'exceptions' }).expect(
      200,
    );
    await post('workflow/task/handover', token, {
      ...key(await pending(peerToken)),
      targetId: users[0],
      comment: '自审',
    }).expect(400);
    const act = async (who: string, action: string) =>
      post('workflow/task/' + action, who, {
        ...key(await pending(who)),
        comment: '复核',
      }).expect(200);
    // 真实发件箱和投递事务，仅替换外部网络边界，绝不调用企业微信。
    const worker = app.get(NotifyWorkerService) as unknown as {
      channel: unknown;
      consume(): Promise<void>;
      deliver(): Promise<void>;
    };
    const original = worker.channel;
    const tenant = async (fn: () => Promise<void>) =>
      context.run({ tenantId: tenants[0] }, fn);
    const receipt = async (instanceId: string) => {
      const msg = (
        await post('notify/message/page', peerToken, {
          eq: { instanceId },
        }).expect(200)
      ).body.data.list[0];
      const rows = (
        await post('notify/message/deliveries', peerToken, {
          id: msg.id,
        }).expect(200)
      ).body.data.rows;
      return { rows, messageId: msg.id };
    };
    let attempts = 0;
    try {
      worker.channel = {
        supportsIdempotency: () => true,
        channels: async (userId: string) =>
          userId === peerId ? ['wecom'] : [],
        send: async (_channel: string, message: { instanceId: string }) => {
          if (message.instanceId === id && ++attempts === 1)
            throw Error('test provider unavailable');
          return 'test-only';
        },
      };
      await tenant(async () => {
        await worker.consume();
      });
      expect((await receipt(id)).rows).toHaveLength(1);
      await act(peerToken, 'approve');
      id = await launch({
        nodes: [{ ...step('notify', peerId), notification: 'configured' }],
      });
      await tenant(async () => {
        await worker.consume();
        await worker.deliver();
      });
      const failed = await receipt(id);
      expect(failed.rows[1]).toMatchObject({
        channel: 'wecom',
        status: 'pending',
        attempts: 1,
        retryAt: expect.any(String),
      });
      await tenant(async () => {
        const job = await repos
          .for(NotifyDelivery)
          .query('d')
          .andWhere('d.messageId = :id', { id: failed.messageId })
          .getOneOrFail();
        await repos
          .for(NotifyDelivery)
          .update([job.id], { nextAttemptAt: new Date(0) });
        await worker.deliver();
      });
      expect((await receipt(id)).rows[1]).toMatchObject({
        status: 'sent',
        attempts: 2,
        retryAt: null,
      });
      expect(attempts).toBe(2);
      await act(peerToken, 'approve');
      for (const outcome of [
        'review',
        'unsent',
        'rejected',
        'downgrade',
        'retry',
      ] as const) {
        id = await launch({
          nodes: [{ ...step('review', peerId), notification: 'configured' }],
        });
        let keyed = outcome === 'downgrade';
        let sends = 0;
        worker.channel = {
          supportsIdempotency: () => keyed,
          channels: async (userId: string) =>
            userId === peerId ? ['wecom'] : [],
          send: async (_: string, m: { instanceId: string }) => {
            if (m.instanceId !== id) return null;
            sends++;
            if (outcome === 'retry' && sends === 2) return 'local-receipt';
            if (outcome === 'unsent' || outcome === 'rejected')
              throw new DeliveryFailure(outcome, 'private');
            throw Error('no receipt');
          },
        };
        await tenant(async () => {
          await worker.consume();
          await worker.deliver();
        });
        const first = await receipt(id);
        if (keyed) {
          keyed = false;
          await tenant(async () => {
            await repos.for(NotifyDelivery).update([first.rows[1].deliveryId], {
              nextAttemptAt: new Date(0),
            });
          });
        }
        await tenant(() => worker.deliver());
        const { rows, messageId } = await receipt(id);
        const { version, deliveryId, status } = rows[1];
        expect(status).toBe(
          ['downgrade', 'retry'].includes(outcome) ? 'review' : outcome,
        );
        expect(sends).toBe(1);
        const resolution =
          outcome === 'downgrade'
            ? 'received'
            : outcome === 'rejected'
              ? 'stop'
              : 'missing';
        const review = (who: string) =>
          post('notify/message/review-delivery', who, {
            id: messageId,
            deliveryId,
            version,
            resolution,
          });
        await review(token).expect(404);
        await review(tokens[1]!).expect(404);
        await review(limitedToken).expect(403);
        const replies = await Promise.all([
          review(peerToken),
          review(peerToken),
        ]);
        expect(replies.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 409,
        ]);
        await tenant(async () => {
          const log = await repos
            .for(SystemOperationLog)
            .query('l')
            .addSelect('l.snapshot')
            .andWhere('l.action=:action', { action: 'delivery.review' })
            .orderBy('l.id', 'DESC')
            .getOneOrFail();
          const data = JSON.stringify(log.snapshot);
          for (const field of [deliveryId, peerId, resolution])
            expect(data).toContain(field);
          expect(data).not.toContain('private');
        });
        if (outcome === 'retry') {
          // 任务仍有效时，人工补发只能产生一次有效回执。
          await tenant(() => worker.deliver());
          await tenant(() => worker.deliver());
          expect((await receipt(id)).rows[1]).toMatchObject({
            status: 'sent',
            attempts: 2,
          });
          expect(sends).toBe(2);
          await act(peerToken, 'approve');
          continue;
        }
        await act(peerToken, 'approve');
        await tenant(() => worker.deliver());
        expect(sends).toBe(1);
        expect((await receipt(id)).rows[1].status).toBe(
          resolution === 'received' ? 'confirmed' : 'cancelled',
        );
      }
    } finally {
      worker.channel = original;
    }
    id = await launch({
      smartReview: true,
      nodes: [
        { ...step('first', users[0]!), fieldPermissions: { note: 'hidden' } },
        step('second', peerId),
      ],
    });
    const submit = async (values: object) => {
      const doc = (
        await post('workflow/instance/document', token, { id }).expect(200)
      ).body.data;
      expect(doc.smartReview).toBe(true);
      await post('workflow/instance/resubmit', token, {
        id,
        version: doc.instance.version,
        values,
        comment: '更新',
      }).expect(200);
    };
    await act(token, 'approve');
    await act(peerToken, 'reject');
    await submit({ note: 'Y' });
    expect(await pending(token)).toBeUndefined();
    await act(peerToken, 'reject');
    await submit({ memo: 'B' });
    expect((await pending(token)).nodeId).toBe('first');
    await act(token, 'approve');
    await act(peerToken, 'approve');
  });
  it('T93 仅补充说明时回到驳回人，修改主单后从第一步重新审批', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '退回重提主单',
          designer: {
            schemaVersion: 1,
            rule: [
              { type: 'input', field: 'memo', title: '用途', $required: true },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const nodes = [users[0]!, peerId].map((id, i) => ({
      id: 'step' + i,
      name: '复核' + i,
      type: 'approve',
      actor: { type: 'users', ids: [id] },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
    }));
    const flow = (
      await post('workflow/definition/add', token, {
        data: {
          name: '补充说明',
          category: '行政',
          description: '驳回后补充说明',
          formDefinitionId: form.id,
          designer: { schemaVersion: 1, nodes, resumeRejected: true },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    const startRequest = async (): Promise<string> =>
      (
        await post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { memo: '外出' },
        }).expect(200)
      ).body.data.id;
    let id = await startRequest();
    const pending = async (who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId: id, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    const act = async (who: string, action: string) => {
      const task = await pending(who);
      await post('workflow/task/' + action, who, {
        id: task.id,
        version: task.version,
        comment: '补充说明',
      }).expect(200);
      return task.id;
    };
    const current = async () =>
      (await post('workflow/instance/document', token, { id }).expect(200)).body
        .data.instance;
    const submit = async (values: object) => {
      const doc = (
        await post('workflow/instance/document', token, { id }).expect(200)
      ).body.data;
      expect(doc.resumeRejected).toBe(true);
      await post('workflow/instance/resubmit', token, {
        id,
        version: doc.instance.version,
        comment: '已补充',
        values,
      }).expect(200);
    };
    await act(token, 'approve');
    const old = await act(peerToken, 'reject');
    const returned = { id, version: (await current()).version };
    for (const action of ['resubmit', 'withdraw']) {
      await post('workflow/instance/' + action, peerToken, returned).expect(
        404,
      );
      await post('workflow/instance/' + action, tokens[1]!, returned).expect(
        404,
      );
    }
    await submit({});
    await post('workflow/instance/withdraw', token, returned).expect(409);
    await post('workflow/instance/resubmit', token, returned).expect(409);
    expect(await pending(token)).toBeUndefined();
    expect((await pending(peerToken)).id).not.toBe(old);
    await act(peerToken, 'reject');
    await submit({ memo: '出差' });
    expect((await pending(token)).nodeId).toBe('step0');
    await act(token, 'approve');
    await act(peerToken, 'approve');
    expect((await current()).status).toBe('approved');

    // 新的一笔退回申请，撤回后即使拿到最新版本也不能重提。
    id = await startRequest();
    await act(token, 'approve');
    await act(peerToken, 'reject');
    await post('workflow/instance/withdraw', token, {
      id,
      version: (await current()).version,
    }).expect(200);
    const withdrawn = await current();
    expect(withdrawn.status).toBe('withdrawn');
    await post('workflow/instance/resubmit', token, {
      id,
      version: withdrawn.version,
      values: {},
    }).expect(409);
    expect(await pending(token)).toBeUndefined();
    expect(await pending(peerToken)).toBeUndefined();

    // 同一版本的重提和撤回并发，只有一个能落库，待办与胜出的状态必须一致。
    id = await startRequest();
    await act(token, 'approve');
    await act(peerToken, 'reject');
    const attempt = { id, version: (await current()).version };
    const [retry, cancel] = await Promise.all([
      post('workflow/instance/resubmit', token, {
        ...attempt,
        values: {},
        comment: '补充说明',
      }),
      post('workflow/instance/withdraw', token, attempt),
    ]);
    expect([retry.status, cancel.status].sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const last = await current();
    expect(last.status).toBe(retry.status === 200 ? 'running' : 'withdrawn');
    expect(await pending(token)).toBeUndefined();
    if (retry.status === 200) {
      expect((await pending(peerToken)).nodeId).toBe('step1');
      await act(peerToken, 'approve');
    } else expect(await pending(peerToken)).toBeUndefined();
  });
  it('T91 T92 自选范围与会签人数按发布版本校验，拒绝越界、重复和不足人数', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '会审意见',
          designer: {
            schemaVersion: 1,
            rule: [
              {
                type: 'input',
                field: 'title',
                title: '申请事项',
                $required: true,
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const pool = [users[0]!, peerId];
    const role = await context.run({ tenantId: tenants[0] }, () =>
      db.getRepository(SystemUserRole).findOneByOrFail({ userId: peerId }),
    );
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction((manager) =>
        repos.for(SystemOrg).update([orgs[0]!], { leaderId: peerId }, manager),
      ),
    );
    for (const kind of ['users', 'roles', 'orgs']) {
      const selected = kind === 'orgs' ? orgs[0]! : peerId;
      const actor = {
        type: 'self_select',
        field: 'title',
        candidateType: kind,
        ids: [kind === 'roles' ? role.roleId : selected],
      };
      const step = {
        id: 'routing',
        name: '指定复核',
        type: 'approve',
        actor,
        mode: 'all',
        empty: 'stop',
        allowTransfer: false,
        skipRepeated: false,
        rejectTo: 'applicant',
      };
      const create = (node: object) =>
        post('workflow/definition/add', token, {
          data: {
            name: '主单选人' + kind,
            description: '主单派单',
            category: '行政',
            formDefinitionId: form.id,
            designer: { schemaVersion: 1, nodes: [node] },
          },
        });
      await create({ ...step, actor: { ...actor, field: 'missing' } }).expect(
        400,
      );
      await create({ ...step, allowTransfer: true }).expect(400);
      await create({ ...step, fieldPermissions: { title: 'editable' } }).expect(
        400,
      );
      const flow = (await create(step).expect(200)).body.data;
      await post('workflow/definition/publish', token, {
        id: flow.id,
        version: flow.version,
      }).expect(200);
      const preview = (
        await post('workflow/definition/available', token, {
          id: flow.id,
          selections: { routing: [selected] },
        }).expect(200)
      ).body.data.list[0];
      expect(preview.selections[0].field).toBe('title');
      expect(
        preview.selections[0].candidates.map((o: { id: string }) => o.id),
      ).toContain(selected);
      expect(preview.progress[0].members[0].id).toBe(peerId);
      const launch = (value: string, extra = {}) =>
        post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { title: value },
          ...extra,
        });
      await launch('99999999999').expect(400);
      await launch(selected, { selections: { routing: [users[0]] } }).expect(
        400,
      );
      const instanceId = (await launch(selected).expect(200)).body.data.id;
      const task = (
        await post('workflow/task/page', peerToken, {
          eq: { instanceId, status: 'pending' },
        }).expect(200)
      ).body.data.list[0];
      expect(task.nodeId).toBe('routing');
      const pendingView = (
        await post('workflow/instance/document', peerToken, {
          id: instanceId,
          taskId: task.id,
        }).expect(200)
      ).body.data;
      expect(pendingView.form.fields[0].options).toMatchObject([
        { value: selected },
      ]);
      await post('workflow/task/approve', peerToken, {
        id: task.id,
        version: task.version,
      }).expect(200);
    }
    for (const candidateType of ['users', 'roles']) {
      const node = {
        id: 'review',
        name: '方案会审',
        type: 'approve',
        actor: {
          type: 'self_select',
          candidateType,
          ids: candidateType === 'users' ? pool : [role.roleId],
        },
        mode: 'all',
        minApprovals: 2,
        empty: 'stop',
        skipRepeated: false,
        rejectTo: 'applicant',
      };
      const flow = (
        await post('workflow/definition/add', token, {
          data: {
            name: '联合会审' + candidateType,
            category: '行政',
            description: '两人联合会审',
            formDefinitionId: form.id,
            designer: { schemaVersion: 1, nodes: [node] },
          },
        }).expect(200)
      ).body.data;
      await post('workflow/definition/publish', token, {
        id: flow.id,
        version: flow.version,
      }).expect(200);
      const info = (
        await post('workflow/definition/available', token, {
          id: flow.id,
        }).expect(200)
      ).body.data.list[0];
      expect(info.selections[0].minApprovals).toBe(2);
      expect(
        info.selections[0].candidates.map((item: { id: string }) => item.id),
      ).toEqual(expect.arrayContaining(pool));
      // 可以分次填写，但不能把下次预览无法解析的选人数据存进草稿。
      const save = (
        selections: object,
        draft?: { id: string; version: number },
      ) =>
        post('workflow/instance/draft-save', token, {
          definitionId: flow.id,
          values: { title: '会审草稿' },
          selections,
          ...(draft ? { draftId: draft.id, version: draft.version } : {}),
        });
      const draft = (await save({ review: [] }).expect(200)).body.data;
      for (const invalid of [
        { other: pool },
        { review: peerId },
        { review: [peerId, peerId] },
        { review: ['0'] },
        { review: [7] },
        { review: Array.from({ length: 51 }, (_, i) => String(i + 1)) },
      ])
        await save(invalid, draft).expect(400);
      const partial = (await save({ review: [peerId] }, draft).expect(200)).body
        .data;
      expect(partial.selections).toEqual({ review: [peerId] });
      await save({ review: pool }, draft).expect(409);
      await post('workflow/definition/available', token, {
        id: flow.id,
        selections: partial.selections,
      }).expect(200);
      const start = (review: string[]) =>
        post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { title: '年度计划' },
          selections: { review },
        });
      for (const invalid of [[peerId], [peerId, peerId], [peerId, users[1]!]])
        await start(invalid).expect(400);
      const id = (await start(pool).expect(200)).body.data.id;
      const act = async (who: string, action: string) => {
        const task = (
          await post('workflow/task/page', who, {
            eq: { instanceId: id, status: 'pending', kind: 'approve' },
          }).expect(200)
        ).body.data.list[0];
        await post('workflow/task/' + action, who, {
          id: task.id,
          version: task.version,
          comment: '已复核',
        }).expect(200);
      };
      const status = async () =>
        (await post('workflow/instance/document', token, { id }).expect(200))
          .body.data.instance.status;
      await act(peerToken, 'approve');
      expect(await status()).toBe('running');
      await act(token, candidateType === 'users' ? 'approve' : 'reject');
      expect(await status()).toBe(
        candidateType === 'users' ? 'approved' : 'returned',
      );
    }
  });
  it('T90 审批通过才写考勤，写入失败整体回滚且重复消费幂等', async () => {
    const token = tokens[0]!;
    const run = <T>(fn: () => Promise<T>) =>
      context.run({ tenantId: tenants[0] }, fn);
    await run(() => app.get(CodeRuleService).ensureDocumentDefaults());
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '单日请假',
          designer: {
            schemaVersion: 1,
            rule: [
              {
                type: 'datePicker',
                field: 'leaveDay',
                title: '请假日期',
                props: { valueFormat: 'YYYY-MM-DD' },
                $required: true,
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const review = {
      id: 'review',
      name: '请假确认',
      type: 'approve',
      actor: { type: 'users', ids: [peerId] },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
    };
    const data = {
      name: '考勤审批',
      category: '人事',
      description: '请假通过后登记考勤',
      formDefinitionId: form.id,
      designer: {
        schemaVersion: 1,
        attendanceDateField: 'leaveDay',
        nodes: [review],
      },
    };
    await post('workflow/definition/add', token, {
      data: {
        ...data,
        designer: { ...data.designer, attendanceDateField: 'missing' },
      },
    }).expect(400);
    const flow = (
      await post('workflow/definition/add', token, { data }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    const date = '2026-12-17';
    const start = async () =>
      (
        await post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { leaveDay: date },
        }).expect(200)
      ).body.data.id as string;
    const show = async (id: string) =>
      (await post('workflow/instance/document', token, { id }).expect(200)).body
        .data;
    const process = async (id: string, action: string) => {
      const task = (
        await post('workflow/task/page', peerToken, {
          eq: { instanceId: id, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
      await post('workflow/task/' + action, peerToken, {
        id: task.id,
        version: task.version,
        comment: '已核对',
      }).expect(200);
    };
    const cancelled = await start();
    await post('workflow/instance/withdraw', token, {
      id: cancelled,
      version: (await show(cancelled)).instance.version,
    }).expect(200);
    await process(await start(), 'reject');
    const id = await start();
    await process(id, 'approve');
    expect((await show(id)).attendanceStatus).toBe('pending');
    const worker = app.get(NotifyWorkerService) as unknown as {
      consume(): Promise<void>;
      scan(): Promise<void>;
      deliver(): Promise<void>;
      tenants: { activeTenantIds(): Promise<string[]> };
      logger: { error(event: object): void };
    };
    const drain = async () => {
      for (let i = 0; i < 12; i++) await run(() => worker.consume());
    };
    const consumer = app.get(AttendanceResult);
    const original = consumer.approved.bind(consumer);
    const spy = vi
      .spyOn(consumer, 'approved')
      .mockImplementation(async (input, m) => {
        await original(input, m);
        throw new Error('模拟写入失败');
      });
    const records = () =>
      run(() =>
        db.getRepository(AttendanceLeave).findBy({ tenantId: tenants[0]! }),
      );
    // A 的考勤回调连续失败时，不能拖住 B 的站内信或已入队的渠道任务。
    const otherKey = 'other-' + randomUUID();
    const directory = vi
      .spyOn(worker.tenants, 'activeTenantIds')
      .mockResolvedValue([...tenants]);
    const delivered: string[] = [];
    const delivery = vi
      .spyOn(worker, 'deliver')
      .mockImplementation(async () => {
        delivered.push(context.current().tenantId);
      });
    const failures = vi
      .spyOn(worker.logger, 'error')
      .mockImplementation(() => {});
    try {
      await expect(drain()).rejects.toThrow('模拟写入失败');
      expect(await records()).toHaveLength(0);
      await context.run({ tenantId: tenants[1] }, () =>
        repos.for(WorkflowOutbox).insert({
          eventKey: otherKey,
          event: 'task.created',
          instanceId: '1',
          taskId: null,
          recipientId: users[1],
          status: 'pending',
        }),
      );
      await worker.scan();
      expect(await records()).toHaveLength(0);
      expect((await show(id)).attendanceStatus).toBe('pending');
      expect(delivered).toEqual(expect.arrayContaining(tenants));
      expect(failures).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'notify.consume.failed',
          tenantId: tenants[0],
        }),
      );
      expect(JSON.stringify(failures.mock.calls)).not.toContain('模拟写入失败');
      const otherMessages = () =>
        db.getRepository(NotifyMessage).findBy({ eventKey: otherKey });
      expect(await otherMessages()).toMatchObject([
        { tenantId: tenants[1], recipientId: users[1] },
      ]);
      spy.mockImplementation(original);
      delivered.length = 0;
      delivery.mockImplementation(async () => {
        const tenantId = context.current().tenantId;
        if (tenantId === tenants[0]) throw new Error('模拟渠道异常');
        delivered.push(tenantId);
      });
      await worker.scan();
      expect(delivered).toContain(tenants[1]);
      expect(await otherMessages()).toHaveLength(1);
      await drain();
      expect((await show(id)).attendanceStatus).toBe('recorded');
      await run(() =>
        db.transaction((m) => original(spy.mock.calls[0]![0], m)),
      );
      expect(await records()).toMatchObject([
        { instanceId: id, date, endDate: null, applicantId: users[0] },
      ]);
    } finally {
      failures.mockRestore();
      delivery.mockRestore();
      directory.mockRestore();
      spy.mockRestore();
    }
  });
  it('T90 多日请假在发起、重提和审批改期时校验区间，按最终值只登记一次', async () => {
    const token = tokens[0]!;
    const run = <T>(fn: () => Promise<T>) =>
      context.run({ tenantId: tenants[0] }, fn);
    await run(() => app.get(CodeRuleService).ensureDocumentDefaults());
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '区间请假',
          designer: {
            schemaVersion: 1,
            rule: ['leaveStart', 'leaveEnd'].map((field, i) => ({
              type: 'datePicker',
              field,
              title: i ? '结束日期' : '开始日期',
              props: { valueFormat: 'YYYY-MM-DD' },
              $required: true,
            })),
          },
        },
      }).expect(200)
    ).body.data;
    const flow = (
      await post('workflow/definition/add', token, {
        data: {
          name: '请假日期复核',
          category: '人事',
          formDefinitionId: form.id,
          designer: {
            schemaVersion: 1,
            attendanceDateField: 'leaveStart',
            attendanceEndDateField: 'leaveEnd',
            nodes: [
              {
                id: 'review',
                name: '核对',
                type: 'approve',
                actor: { type: 'users', ids: [peerId] },
                mode: 'all',
                empty: 'stop',
                skipRepeated: false,
                rejectTo: 'applicant',
                fieldPermissions: {
                  leaveStart: 'readonly',
                  leaveEnd: 'editable',
                },
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    const start = (leaveEnd: string) =>
      post('workflow/instance/start-application', token, {
        definitionId: flow.id,
        values: { leaveStart: '2028-02-29', leaveEnd },
      });
    await start('2028-02-28').expect(400);
    const id = (await start('2028-02-29').expect(200)).body.data.id;
    const task = async () =>
      (
        await post('workflow/task/page', peerToken, {
          eq: { instanceId: id, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    const initial = await task();
    await post('workflow/task/reject', peerToken, {
      id: initial.id,
      version: initial.version,
      comment: '补充结束时间',
    }).expect(200);
    const show = async () =>
      (await post('workflow/instance/document', token, { id }).expect(200)).body
        .data;
    const version = (await show()).instance.version;
    const resubmit = (leaveEnd: string) =>
      post('workflow/instance/resubmit', token, {
        id,
        version,
        values: { leaveEnd },
      });
    await resubmit('2028-02-28').expect(400);
    await resubmit('2028-03-01').expect(200);
    const review = await task();
    const approve = (leaveEnd: string) =>
      post('workflow/task/approve', peerToken, {
        id: review.id,
        version: review.version,
        values: { leaveEnd },
        comment: '核对结束日期',
      });
    await approve('2028-02-27').expect(400);
    expect((await task()).version).toBe(review.version);
    await approve('2028-03-03').expect(200);
    expect((await show()).attendanceStatus).toBe('pending');
    const worker = app.get(NotifyWorkerService);
    await run(async () => {
      for (let i = 0; i < 12; i++) await worker['consume']();
      const records = await repos
        .for(AttendanceLeave)
        .query('r')
        .andWhere('r.instanceId = :id', { id })
        .getMany();
      expect(records).toMatchObject([
        { date: '2028-02-29', endDate: '2028-03-03', applicantId: users[0] },
      ]);
      const row = records[0]!;
      await expect(
        db.transaction((manager) =>
          app.get(AttendanceResult).approved(
            {
              businessId: row.submissionId,
              eventKey: row.eventKey,
              leave: {
                instanceId: id,
                submissionId: row.submissionId,
                orgId: row.orgId,
                applicantId: row.applicantId,
                date: row.date,
                endDate: '2028-03-04',
              },
            },
            manager,
          ),
        ),
      ).rejects.toThrow('考勤结果不一致');
    });
    expect((await show()).attendanceStatus).toBe('recorded');
  });

  it('T89 租户查询、认领和退避写入失败不阻塞其他计时器', async () => {
    const scheduler = app.get(WorkflowTimerService);
    const timers = repos.for(WorkflowTimer);
    // 借助无对应待办的计时器验证真实认领和取消，不产生业务办理或通知。
    const [first, second] = [tenants[0]!, tenants[1]!];
    const create = (tenantId: string, taskId: string) =>
      context.run({ tenantId }, async () => {
        const id = await timers.insert({
          instanceId: taskId,
          taskId,
          action: 'remind',
          dueAt: new Date('2020-01-01T00:00:00Z'),
        });
        return {
          id,
          get: () =>
            context.run({ tenantId }, () =>
              timers.query('t').andWhere('t.id = :id', { id }).getOneOrFail(),
            ),
        };
      });
    const dir = scheduler['tenants'];
    const list = vi
      .spyOn(dir, 'activeTenantIds')
      .mockResolvedValue([first, second]);
    const lookup = vi.spyOn(dir, 'byId');
    const tx = vi.spyOn(db, 'transaction');
    const timeout = vi.spyOn(app.get(WorkflowRuntimeService), 'timeout');
    const log = vi
      .spyOn(scheduler['logger'], 'error')
      .mockImplementation(() => {});
    const failure = new Error('测试异常内容不应记入日志');
    try {
      const sharedTask = String(Date.now());
      const a = await create(first, sharedTask);
      const b = await create(second, sharedTask);
      const platform = await create('0', sharedTask);
      lookup.mockRejectedValueOnce(failure);
      await scheduler['scan']();
      expect(await a.get()).toMatchObject({ status: 'pending', attempts: 0 });
      expect(await b.get()).toMatchObject({ status: 'cancelled', attempts: 1 });
      expect(await platform.get()).toMatchObject({
        status: 'cancelled',
        attempts: 1,
      });
      const c = await create(second, sharedTask + '2');
      tx.mockRejectedValueOnce(failure);
      await scheduler['scan']();
      expect(await a.get()).toMatchObject({ status: 'pending', attempts: 0 });
      expect(await c.get()).toMatchObject({ status: 'cancelled', attempts: 1 });
      expect(log).toHaveBeenCalledTimes(2);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'workflow.timer.tenant_failed',
          tenantId: first,
        }),
      );
      const d = await create(first, sharedTask + '2');
      const e = await create(second, sharedTask + '3');
      timeout.mockImplementationOnce(async () => {
        tx.mockRejectedValueOnce(failure);
        throw failure;
      });
      await scheduler['scan']();
      const lease = await a.get();
      expect(lease).toMatchObject({ status: 'claimed', attempts: 1 });
      expect(await d.get()).toMatchObject({ status: 'cancelled', attempts: 1 });
      expect(await e.get()).toMatchObject({ status: 'cancelled', attempts: 1 });
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'workflow.timer.retry_failed',
          tenantId: first,
          timerId: a.id,
        }),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain(failure.message);
      await context.run({ tenantId: first }, () =>
        timers.update([a.id], { claimedUntil: new Date(Date.now() - 1000) }),
      );
      await scheduler['scan']();
      expect(await a.get()).toMatchObject({
        status: 'cancelled',
        attempts: 2,
        claimToken: null,
        claimedUntil: null,
      });
    } finally {
      log.mockRestore();
      timeout.mockRestore();
      tx.mockRestore();
      lookup.mockRestore();
      list.mockRestore();
    }
  });
  it('T89 并发扫描只处理一次，超时转上级遵守候选范围，过期租约恢复后跳过错过的周期', async () => {
    const token = tokens[0]!;
    const owner = users[0]!;
    const run = <T>(fn: () => Promise<T>) =>
      context.run({ tenantId: tenants[0] }, fn);
    await run(async () => {
      await app.get(CodeRuleService).ensureDocumentDefaults();
      // 单独运行时也准备好本租户的上级关系。
      const links = repos.for(SystemUserSupervisor);
      if (
        !(await links
          .query('s')
          .andWhere('s.userId = :owner AND s.supervisorId = :peerId', {
            owner,
            peerId,
          })
          .getOne())
      )
        await links.insert({ userId: owner, supervisorId: peerId });
    });
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '超时提醒验证',
          designer: {
            schemaVersion: 1,
            rule: [{ type: 'input', field: 'reason', title: '申请事项' }],
          },
        },
      }).expect(200)
    ).body.data;
    const tasks = repos.for(WorkflowTask);
    const timers = repos.for(WorkflowTimer);
    const pending = (instanceId: string) =>
      tasks
        .query('t')
        .andWhere('t.instanceId = :instanceId AND t.status = :status', {
          instanceId,
          status: 'pending',
        });
    const timerFor = (taskId: string) =>
      timers
        .query('r')
        .andWhere('r.taskId = :taskId', { taskId })
        .getOneOrFail();
    const reminders = (taskId: string) =>
      repos
        .for(WorkflowOutbox)
        .query('o')
        .andWhere('o.taskId = :taskId AND o.event = :event', {
          taskId,
          event: 'task.reminder',
        })
        .getMany();
    const start = async (
      name: string,
      ids: string[],
      repeat = false,
      allowTransfer = false,
    ) => {
      const flow = (
        await post('workflow/definition/add', token, {
          data: {
            name,
            category: '人事',
            formDefinitionId: form.id,
            designer: {
              schemaVersion: 1,
              nodes: [
                {
                  id: 'review',
                  name: '审核',
                  type: 'approve',
                  actor: { type: 'self_select', candidateType: 'users', ids },
                  mode: 'all',
                  skipRepeated: false,
                  empty: 'stop',
                  rejectTo: 'applicant',
                  allowTransfer,
                  timeout: repeat
                    ? {
                        minutes: 60,
                        action: 'remind',
                        repeatMinutes: 15,
                        repeatCount: 2,
                      }
                    : { minutes: 60, action: 'supervisor' },
                },
              ],
            },
          },
        }).expect(200)
      ).body.data;
      await post('workflow/definition/publish', token, {
        id: flow.id,
        version: flow.version,
      }).expect(200);
      const instanceId = (
        await post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { reason: name },
          selections: { review: [owner] },
        }).expect(200)
      ).body.data.id as string;
      return run(async () => {
        const task = await pending(instanceId).getOneOrFail();
        const timer = await timerFor(task.id);
        const deadline = new Date(Date.now() - (repeat ? 16 * 60000 : 1000));
        await tasks.update([task.id], { deadline });
        await timers.update([timer.id], {
          dueAt: deadline,
          ...(repeat
            ? {
                status: 'claimed' as const,
                claimedUntil: deadline,
                claimToken: randomUUID(),
              }
            : {}),
        });
        return { taskId: task.id, instanceId, deadline };
      });
    };
    const blocked = await start('上级不在候选组', [owner]);
    const allowed = await start('上级在候选组', [owner, peerId]);
    const late = await start('重复提醒恢复', [owner], true);
    const scheduler = app.get(WorkflowTimerService);
    // 模拟两个调度实例竞争同一批任务，再跑一次检查重复投递。
    await Promise.all([scheduler['scan'](), scheduler['scan']()]);
    await scheduler['scan']();
    for (const [item, assignee, outcome] of [
      [blocked, owner, '无符合条件的上级，已提醒原办理人'],
      [allowed, peerId, '超时转交上级'],
    ] as const) {
      const records = (
        await post('workflow/record/page', token, {
          eq: { instanceId: item.instanceId },
        }).expect(200)
      ).body.data.list as { action: string; comment: string }[];
      expect(
        records.filter((r) => r.action === 'timeout').map((r) => r.comment),
      ).toEqual([outcome]);
      await run(async () => {
        expect(await timerFor(item.taskId)).toMatchObject({
          status: 'done',
          claimToken: null,
          claimedUntil: null,
          lastError: null,
        });
        const current = await pending(item.instanceId).getMany();
        expect(current.map((t) => t.assigneeId)).toEqual([assignee]);
        expect(
          (await reminders(item.taskId)).map((e) => e.recipientId),
        ).toEqual(item === blocked ? [owner] : []);
      });
    }
    await run(async () => {
      expect(await timerFor(late.taskId)).toMatchObject({
        status: 'pending',
        attempts: 0,
        claimToken: null,
        claimedUntil: null,
        dueAt: new Date(late.deadline.getTime() + 30 * 60000),
      });
      expect((await reminders(late.taskId)).length).toBe(1);
    });
    // 售后工单允许转派，先截取旧页面的版本，再与两次超时扫描竞争办结。
    const ticket = await start('售后工单', [owner, peerId], true, true);
    const old = await run(() => pending(ticket.instanceId).getOneOrFail());
    const stale = { id: old.id, version: old.version };
    await post('workflow/task/transfer', token, {
      ...stale,
      targetUserId: peerId,
      comment: '转交维修',
    }).expect(200);
    const task = await run(async () => {
      const moved = await pending(ticket.instanceId).getOneOrFail();
      expect(moved.assigneeId).toBe(peerId);
      const dueAt = new Date(Date.now() - 1000);
      await tasks.update([moved.id], { deadline: dueAt });
      await timers.update([(await timerFor(moved.id)).id], { dueAt });
      return pending(ticket.instanceId).getOneOrFail();
    });
    expect(
      (await post('workflow/task/approve', token, stale)).status,
    ).toBeOneOf([404, 409]);
    const finish = (version: number) =>
      post('workflow/task/approve', peerToken, { id: task.id, version });
    const [done] = await Promise.all([
      finish(task.version),
      scheduler['scan'](),
      scheduler['scan'](),
    ]);
    if (done.status === 409) {
      const refreshed = await run(() =>
        pending(ticket.instanceId).getOneOrFail(),
      );
      await finish(refreshed.version).expect(200);
    } else expect(done.status).toBe(200);
    await scheduler['scan']();
    const events = await run(async () => {
      expect(await pending(ticket.instanceId).getCount()).toBe(0);
      expect(await reminders(old.id)).toHaveLength(0);
      return reminders(task.id);
    });
    expect(events.length).toBeLessThanOrEqual(1);
    const trail = (
      await post('workflow/record/page', token, {
        eq: { instanceId: ticket.instanceId },
      }).expect(200)
    ).body.data.list as { action: string }[];
    expect(trail.filter((r) => r.action === 'approve')).toHaveLength(1);
    expect(trail.filter((r) => r.action === 'transfer')).toHaveLength(1);
    expect(trail.filter((r) => r.action === 'timeout')).toHaveLength(
      events.length,
    );
  });
  it('T87 T89 主单仅本节点必填，空提交、权限收回和并行分支互不绕过', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = (
      await post('form/definition/add', token, {
        data: {
          name: '采购付款申请',
          designer: {
            schemaVersion: 1,
            rule: [
              {
                type: 'input',
                field: 'purpose',
                title: '付款事由',
                $required: true,
              },
              {
                type: 'input',
                field: 'method',
                title: '付款方式',
                $required: true,
              },
              { type: 'input', field: 'receipt', title: '打款流水号' },
            ],
            linkages: [
              {
                source: 'method',
                operator: 'eq',
                value: '银行转账',
                target: 'receipt',
                action: 'visible',
                whenTrue: true,
                whenFalse: false,
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    const step = (id: string, name: string, user: string) => ({
      id,
      name,
      type: 'approve',
      actor: { type: 'users', ids: [user] },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
    });
    const finance = {
      ...step('finance', '财务核验', peerId),
      allowTransfer: false,
      requireRejectComment: true,
      timeout: {
        minutes: 60,
        action: 'remind',
        advanceMinutes: 10,
        repeatMinutes: 15,
        repeatCount: 2,
      },
      fieldPermissions: { receipt: 'editable' },
      requiredFields: ['receipt'],
    };
    const warehouse = step('warehouse', '仓库复核', users[0]!);
    const flow = (
      await post('workflow/definition/add', token, {
        data: {
          name: '采购付款会审',
          category: '采购',
          description: '财务办理银行转账时补录打款流水号',
          formDefinitionId: form.id,
          designer: {
            schemaVersion: 1,
            nodes: [
              {
                id: 'parallel',
                name: '付款会审',
                type: 'parallel',
                branches: [
                  { id: 'fin', name: '财务', nodes: [finance] },
                  { id: 'wh', name: '仓库', nodes: [warehouse] },
                ],
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    const start = async (method = '银行转账') =>
      (
        await post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { purpose: '办公设备采购', method },
        }).expect(200)
      ).body.data.id as string;
    const pending = async (id: string, who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId: id, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0] as { id: string; version: number; nodeId: string };
    const id = await start();
    const fin = await pending(id, peerToken),
      wh = await pending(id, token);
    const timerRepo = db.getRepository(WorkflowTimer);
    const timer = await context.run({ tenantId: tenants[0] }, async () => {
      const timer = await timerRepo.findOneByOrFail({ taskId: fin.id });
      const deadline = (
        await db.getRepository(WorkflowTask).findOneByOrFail({ id: fin.id })
      ).deadline!;
      expect(deadline.getTime() - timer.dueAt.getTime()).toBe(600000);
      const fire = async () => {
        const claim = crypto.randomUUID();
        await timerRepo.update(timer.id, {
          status: 'claimed',
          claimToken: claim,
          claimedUntil: new Date(Date.now() + 60000),
        });
        const handle = () =>
          context.run({ tenantId: tenants[0] }, () =>
            app.get(WorkflowRuntimeService).timeout(timer.id, claim),
          );
        await handle();
        await handle();
        return timerRepo.findOneByOrFail({ id: timer.id });
      };
      expect((await fire()).dueAt).toEqual(deadline);
      const past = new Date(Date.now() - 1000);
      await db.getRepository(WorkflowTask).update(fin.id, { deadline: past });
      await timerRepo.update(timer.id, { dueAt: past });
      expect((await fire()).dueAt.getTime()).toEqual(past.getTime() + 900000);
      expect(
        await db
          .getRepository(WorkflowOutbox)
          .countBy({ taskId: fin.id, event: 'task.reminder' }),
      ).toBe(2);
      return timer;
    });
    const staleClaim = randomUUID();
    await context.run({ tenantId: tenants[0] }, () =>
      timerRepo.update(timer.id, {
        status: 'claimed',
        claimToken: staleClaim,
        claimedUntil: new Date(Date.now() + 60000),
      }),
    );
    fin.version = (await pending(id, peerToken)).version;
    const document = async (who: string, taskId: string) =>
      (
        await post('workflow/instance/document', who, { id, taskId }).expect(
          200,
        )
      ).body.data.form;
    const approve = (who: string, task: typeof fin, values?: object) =>
      post('workflow/task/approve', who, {
        id: task.id,
        version: task.version,
        values,
      });
    expect((await document(peerToken, fin.id)).fields).toContainEqual(
      expect.objectContaining({ field: 'receipt', required: true }),
    );
    expect((await document(token, wh.id)).fields).toContainEqual(
      expect.objectContaining({ field: 'receipt', required: false }),
    );
    await approve(token, wh, { receipt: '伪造' }).expect(400);
    await approve(token, wh).expect(200);
    for (const patch of [undefined, {}, { receipt: null }, { receipt: '   ' }])
      await approve(peerToken, fin, patch).expect(400);
    const preview = await post('workflow/instance/preview', peerToken, {
      id,
      taskId: fin.id,
      values: {},
    }).expect(200);
    expect(preview.body.data.form.fields).toContainEqual(
      expect.objectContaining({ field: 'receipt', required: true }),
    );
    expect((await pending(id, peerToken)).id).toBe(fin.id);
    const within = <T>(fn: (manager: EntityManager) => Promise<T>) =>
      context.run(
        { tenantId: tenants[0], userId: users[0], orgId: orgs[0] },
        () => db.transaction(fn),
      );
    const catalog = repos.for(SystemField);
    const rule = await within((m) =>
      catalog.insert(
        {
          resource: dynamicFieldResource('form', form.code),
          field: 'receipt',
          state: 'editable',
          delegable: 'hidden',
          enabled: true,
        },
        m,
      ),
    );
    try {
      const blocked = await document(peerToken, fin.id);
      expect(blocked.blocked).toBe(true);
      expect(
        blocked.fields.some((f: { field: string }) => f.field === 'receipt'),
      ).toBe(false);
      await approve(peerToken, fin).expect(400);
      await approve(peerToken, fin, { receipt: '禁止填写' }).expect(400);
    } finally {
      await within((m) => catalog.update([rule], { enabled: false }, m));
    }
    const result = await approve(peerToken, fin, {
      receipt: 'BANK-873',
    }).expect(200);
    expect(result.body.data.status).toBe('approved');
    // 工作者拿到租约后办理人先完成，迟到回调不能再产生提醒。
    await context.run({ tenantId: tenants[0] }, async () => {
      await app.get(WorkflowRuntimeService).timeout(timer.id, staleClaim);
      expect(
        await db
          .getRepository(WorkflowOutbox)
          .countBy({ taskId: fin.id, event: 'task.reminder' }),
      ).toBe(2);
    });
    expect((await timerRepo.findOneByOrFail({ id: timer.id })).status).toBe(
      'cancelled',
    );
    const done = await document(peerToken, fin.id);
    expect(done.values.receipt).toBe('BANK-873');
    expect(done.fieldStates.receipt).toBe('readonly');
    const cash = await start('现金');
    await approve(peerToken, await pending(cash, peerToken)).expect(200);
    const again = await start();
    const back = await pending(again, peerToken);
    const op = { id: back.id, version: back.version };
    expect(
      (
        await post('workflow/instance/document', peerToken, {
          id: again,
          taskId: back.id,
        }).expect(200)
      ).body.data,
    ).toMatchObject({ allowTransfer: false, requireRejectComment: true });
    await post('workflow/task/transfer', peerToken, {
      ...op,
      targetUserId: users[0],
    }).expect(400);
    await post('workflow/task/reject', peerToken, {
      ...op,
      comment: '  ',
    }).expect(400);
    await post('workflow/task/reject', peerToken, op).expect(400);
    await post('workflow/task/reject', peerToken, {
      id: back.id,
      version: back.version,
      comment: '请补充付款信息',
    }).expect(200);
  });

  it('T192–T193 导入仅允许本人、当前租户和新增字段，重复提交及并行执行只落一份', async () => {
    const resource = 'purchasing/supplier',
      token = tokens[0]!;
    const send = (name: string, params: object = {}, actor = token) =>
      post('task/import/' + name, actor, { resource, ...params });
    await send('template', {}, limitedToken).expect(403);
    await send('template', { resource: 'system/user' }).expect(404);
    await send('template').expect(200);
    await send('preview', {
      workbookBase64: await book([
        ['name', 'contactPhone'],
        ['test', 'hidden'],
      ]),
    }).expect(400);
    const bad = (
      await send('preview', {
        workbookBase64: await book([
          ['name', 'enabled'],
          ['', '是'],
          ['A', 'false'],
          ['A', false],
        ]),
      }).expect(200)
    ).body.data;
    expect(bad.total).toBe(3);
    expect(bad.invalid).toBe(2);
    expect(bad.report).toBeTruthy();
    const workbookBase64 = await book([
      ['name', 'enabled'],
      ['T196-SHEET', true],
      ['T196-OTHER', '否'],
    ]);
    const preview = (await send('preview', { workbookBase64 }).expect(200)).body
      .data;
    expect(preview.invalid).toBe(0);
    await send('submit', { workbookBase64, digest: 'a'.repeat(64) }).expect(
      400,
    );
    const input = { workbookBase64, digest: preview.digest };
    const [a, b] = await Promise.all([
      send('submit', input).expect(200),
      send('submit', input).expect(200),
    ]);
    const id = a.body.data.id;
    expect(id).toBe(b.body.data.id);
    await send('status', { id }, tokens[1]!).expect(404);
    const service = app.get(ImportService);
    await Promise.all([
      service.execute(tenants[0], id),
      service.execute(tenants[0], id),
    ]);
    const result = (await send('status', { id }).expect(200)).body.data;
    expect(result).toMatchObject({ processed: 2, failed: 0, state: 'done' });
    expect((await send('submit', input).expect(200)).body.data.id).toBe(id);
    const page = await post(resource + '/page', token, {
      page: 1,
      size: 10,
      keyword: 'T196-SHEET',
    }).expect(200);
    expect(
      page.body.data.list.filter(
        (r: { name: string }) => r.name === 'T196-SHEET',
      ),
    ).toHaveLength(1);
    await send('retry', { id }).expect(404);
    const second = await book([
      ['name', 'enabled'],
      ['T196-RETRY-1', true],
      ['T196-RETRY-2', false],
    ]);
    const check = await send('preview', { workbookBase64: second }).expect(200);
    const key = (
      await send('submit', {
        workbookBase64: second,
        digest: check.body.data.digest,
      }).expect(200)
    ).body.data.id;
    const importer = app.get(CrudRuntime).importers.get(resource)!;
    const insert = importer.add;
    const failure = vi
      .spyOn(importer, 'add')
      .mockImplementationOnce(insert)
      .mockRejectedValueOnce(new Error('temporary'));
    try {
      await expect(service.execute(tenants[0], key, true)).rejects.toThrow();
    } finally {
      failure.mockRestore();
    }
    expect(
      (await send('status', { id: key }).expect(200)).body.data,
    ).toMatchObject({ processed: 1, state: 'failed' });
    await send('retry', { id: key }).expect(200);
    await service.execute(tenants[0], key);
    expect(
      (await send('status', { id: key }).expect(200)).body.data.state,
    ).toBe('done');
    const after = await post(resource + '/page', token, {
      page: 1,
      size: 10,
      keyword: 'T196-RETRY-',
    }).expect(200);
    expect(after.body.data.list).toHaveLength(2);
  });
  it('T107 供应商只读名称快照、跨租户隔离、并发送审与回写', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const schema = (
      await request(app.getHttpServer())
        .get('/admin/purchasing/supplier/schema')
        .set('Authorization', 'Bearer ' + token)
        .expect(200)
    ).body.data;
    expect(schema.actions.page.keyWords).toEqual(['name']);
    expect(schema.actions.page.sortable).not.toContain('contactPhone');
    const added = await post('purchasing/supplier/add', token, {
      data: { name: '测试供应商', enabled: true, contactPhone: '13800001234' },
    }).expect(200);
    const row = added.body.data;
    const lookup = () =>
      post('purchasing/supplier/info', limitedToken, { id: row.id });
    await lookup().expect(403);
    const role = await context.run({ tenantId: tenants[0] }, () =>
      repos
        .for(SystemRole)
        .query('r')
        .andWhere('r.code=:code', { code: 'limited' })
        .getOneOrFail(),
    );
    const configure = (
      permissions: string[],
      dataScope: typeof role.dataScope,
    ) =>
      context.run({ tenantId: tenants[0] }, async () => {
        await repos
          .for(SystemRole)
          .update([role.id], { permissions, dataScope });
        await app.get(PermissionService).bumpVersion(tenants[0]);
      });
    try {
      const permissions = [
        'purchasing:supplier:page',
        'purchasing:supplier:info',
      ];
      await configure(permissions, 'self');
      await lookup().expect(404);
      await configure(permissions, 'all');
      const masked = (await lookup().expect(200)).body.data;
      expect(masked.contactPhone).toBe('138****1234');
      expect(masked._fieldState.contactPhone).toBe('masked');
      await post('purchasing/supplier/review-plan', limitedToken, {}).expect(
        403,
      );
    } finally {
      await configure(role.permissions, role.dataScope);
    }
    const flow = (
      await post('workflow/definition/add', token, {
        data: {
          name: '供应商准入审批',
          category: '采购',
          description: '核对准入资格',
          businessType: 'purchasing/supplier',
          designer: {
            schemaVersion: 1,
            nodes: [
              {
                id: 'review',
                name: '供应商复核',
                type: 'approve',
                actor: { type: 'users', ids: [users[0]!] },
                mode: 'all',
                empty: 'stop',
                skipRepeated: false,
                rejectTo: 'applicant',
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    const submit = (version: number, auth = token) =>
      post('purchasing/supplier/submit', auth, {
        id: row.id,
        version,
        definitionId: flow.id,
      });
    const pending = async (instanceId: string) =>
      (
        await post('workflow/task/page', token, {
          eq: { instanceId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    const info = async () =>
      (
        await post('purchasing/supplier/info', token, { id: row.id }).expect(
          200,
        )
      ).body.data;

    await post('purchasing/supplier/info', tokens[1]!, { id: row.id }).expect(
      404,
    );
    const results = await Promise.all([submit(1), submit(1)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.every((r) => [200, 409, 400].includes(r.status))).toBe(true);
    const instanceId = results.find((r) => r.status === 200)!.body.data
      .instanceId;
    expect(await info()).toMatchObject({
      approvalStatus: 'running',
      approvalId: instanceId,
    });
    await post('purchasing/supplier/update', token, {
      id: row.id,
      version: 2,
      data: { name: '修改' },
    }).expect(400);
    const task = await pending(instanceId);
    const document = await post('workflow/instance/document', token, {
      id: instanceId,
    }).expect(200);
    expect(document.body.data.businessSnapshot).toEqual({ name: '测试供应商' });
    await post('workflow/task/approve', token, {
      id: task.id,
      version: task.version,
    }).expect(200);
    expect(await info()).toMatchObject({ approvalStatus: 'approved' });
    await post('purchasing/supplier/delete', token, { ids: [row.id] }).expect(
      400,
    );
  });
  // 两组用例都需要一份已退回并修改数量的单据。单独运行 MCP 时也必须建好两次快照。
  async function prepareComparison(orderNo: string) {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const order = async (orderNo: string, qty: number, unitPrice: string) =>
      context.run(
        { tenantId: tenants[0], userId: users[0], orgId: orgs[0] },
        () =>
          db.transaction(async (manager) => ({
            id: await repos
              .for(TestEntity)
              .insert({ orderNo, unitPrice, qty, state: '1' }, manager),
            version: 1,
          })),
      );
    const row = await order(orderNo, 3, '12.50');
    const flow = (
      await post('workflow/definition/add', token, {
        data: {
          name: '订单核价审批',
          category: '采购',
          description: '核对单价与数量',
          businessType: 'order/test',
          designer: {
            schemaVersion: 1,
            nodes: [
              {
                id: 'review',
                name: '订单复核',
                type: 'approve',
                actor: { type: 'users', ids: [users[0]!] },
                mode: 'all',
                empty: 'stop',
                skipRepeated: false,
                rejectTo: 'applicant',
              },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    const submit = (version: number, auth = token) =>
      post('order/test/submit', auth, {
        id: row.id,
        version,
        definitionId: flow.id,
      });
    const pending = async (instanceId: string) =>
      (
        await post('workflow/task/page', token, {
          eq: { instanceId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    const info = async () =>
      (await post('order/test/info', token, { id: row.id }).expect(200)).body
        .data;
    const update = (version: number) =>
      post('order/test/update', token, {
        id: row.id,
        version,
        data: { qty: 9 },
      });
    const read = async (id: string) =>
      (await post('workflow/instance/document', token, { id }).expect(200)).body
        .data;
    expect(
      (await post('order/test/review-plan', token, {}).expect(200)).body.data
        .definitionId,
    ).toBe(flow.id);
    await submit(1, tokens[1]!).expect(404);
    const first = (await submit(1).expect(200)).body.data.instanceId;
    expect(await info()).toMatchObject({
      approvalStatus: 'running',
      approvalId: first,
      version: 2,
    });
    await submit(1).expect(409);
    await update(2).expect(400);
    await post('order/test/delete', token, { ids: [row.id] }).expect(400);
    const task = await pending(first);
    await post('workflow/task/reject', token, {
      id: task.id,
      version: task.version,
      comment: '请调整数量',
    }).expect(200);
    expect(await info()).toMatchObject({
      approvalStatus: 'returned',
      version: 3,
    });
    await update(3).expect(200);
    expect((await read(first)).businessSnapshot.qty).toBe('3');
    const second = (await submit(4).expect(200)).body.data.instanceId;
    const doc = await read(second);
    expect(doc.businessSnapshot.qty).toBe('9');
    await post('workflow/instance/withdraw', token, {
      id: second,
      version: doc.instance.version,
    }).expect(200);
    expect(await info()).toMatchObject({
      approvalStatus: 'withdrawn',
      version: 6,
    });
    return { token, row, first, second, submit, pending, info, update };
  }
  it('T86 送审锁单、驳回再送、撤回、审批回写失败回滚和历史快照', async () => {
    const { token, row, first, second, submit, pending, info, update } =
      await prepareComparison('T86-001');
    const third = (await submit(6).expect(200)).body.data.instanceId;
    const last = await pending(third);
    const approve = () =>
      post('workflow/task/approve', token, {
        id: last.id,
        version: last.version,
      });
    const fault = vi
      .spyOn(app.get(BusinessSources), 'writeBack')
      .mockRejectedValueOnce(new Error('T86 rollback'));
    try {
      await approve().expect(500);
    } finally {
      fault.mockRestore();
    }
    expect((await pending(third)).id).toBe(last.id);
    expect((await info()).approvalStatus).toBe('running');
    await approve().expect(200);
    const replay = (id: string, version: number) =>
      context.run(
        { tenantId: tenants[0], userId: users[0], orgId: orgs[0] },
        () =>
          db.transaction((manager) =>
            app.get(BusinessSources).writeBack(
              {
                id,
                status: 'approved',
                businessType: 'order/test',
                businessId: row.id + ':' + version,
              },
              manager,
            ),
          ),
      );
    await replay(third, 6);
    await expect(replay(first, 1)).rejects.toThrow();
    await approve().expect(409);
    expect(await info()).toMatchObject({
      approvalStatus: 'approved',
      approvalId: third,
      version: 8,
    });
    await update(8).expect(400);
    const history = 'workflow/instance/submission-history';
    const list = (await post(history, token, { id: third }).expect(200)).body
      .data;
    expect(list).toEqual({
      more: false,
      list: [
        { id: third, status: 'approved', createdAt: expect.any(String) },
        { id: second, status: 'withdrawn', createdAt: expect.any(String) },
        { id: first, status: 'returned', createdAt: expect.any(String) },
      ],
    });
    expect(
      (await post(history, token, { id: first, before: second }).expect(200))
        .body.data.list,
    ).toEqual([list.list[2]]);
    await post(history, tokens[1]!, { id: third }).expect(404);
    await post(history, token, { id: third, before: 'bad' }).expect(400);
    await submit(8).expect(400);
  });

  it('T85 业务引用复用订单分页、版本、停用和当前权限，快照与实时字段分离', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const config = {
      source: 'order/test',
      fields: ['orderNo', 'unitPrice', 'qty'],
    };
    const create = (business: object) =>
      post('form/definition/add', token, {
        data: {
          name: '订单复核',
          designer: {
            schemaVersion: 1,
            rule: [
              {
                type: 'input',
                field: 'order',
                title: '关联订单',
                $required: true,
                meta: { business, queryable: false },
              },
            ],
          },
        },
      });
    await create({ ...config, fields: ['orderNo', 'createdBy'] }).expect(400);
    const form = (await create(config).expect(200)).body.data;
    const submit = (value: string) =>
      post('form/submission/add', token, {
        data: { definitionId: form.id, values: { order: value } },
      });
    const search = (who: string) =>
      post('form/reference/search', who, { ...config, keyword: 'T85' });
    const read = (who: string, value: string) =>
      post('form/reference/read', who, { ...config, value });
    await search(limitedToken).expect(403);
    await post('form/reference/search', token, {
      ...config,
      source: 'system/user',
    }).expect(400);
    const order = async (orderNo: string, qty: number, unitPrice: string) =>
      context.run(
        { tenantId: tenants[0], userId: users[0], orgId: orgs[0] },
        () =>
          db.transaction(async (manager) => ({
            id: await repos
              .for(TestEntity)
              .insert({ orderNo, unitPrice, qty, state: '1' }, manager),
            version: 1,
          })),
      );
    const row = await order('T85-001', 3, '12.50');
    expect((await search(tokens[1]).expect(200)).body.data.list).toEqual([]);
    const first = (await search(token).expect(200)).body.data.list[0];
    expect(first.cells).toEqual({
      orderNo: 'T85-001',
      qty: '3',
      unitPrice: '12.50',
    });
    await submit('123').expect(400);
    const answer = (await submit(first.value).expect(200)).body.data;
    const saved = (
      await post('form/submission/info', token, { id: answer.id }).expect(200)
    ).body.data.values.order;
    expect(saved).toMatch(/^ref:/);
    await read(tokens[1], saved).expect(400);
    await read(limitedToken, saved).expect(403);
    const { role, hidden, bump } = await context.run(
      { tenantId: tenants[0] },
      async () => {
        const role = await repos
          .for(SystemRole)
          .query('r')
          .andWhere('r.code=:code', { code: 'limited' })
          .getOneOrFail();
        const bump = () => app.get(PermissionService).bumpVersion(tenants[0]);
        const hidden = await repos.for(SystemRoleField).insert({
          roleId: role.id,
          resource: 'order:test',
          field: 'unitPrice',
          state: 'hidden',
          mask: null,
        });

        await repos.for(SystemRole).update([role.id], {
          permissions: ['order:test:page'],
          dataScope: 'self',
        });
        await bump();
        return { role, hidden, bump };
      },
    );
    try {
      expect((await search(limitedToken).expect(200)).body.data.list).toEqual(
        [],
      );
      await read(limitedToken, saved).expect(404);
      await context.run({ tenantId: tenants[0] }, () =>
        repos.for(SystemRole).update([role.id], { dataScope: 'all' }),
      );
      await bump();
      expect(
        (await read(limitedToken, saved).expect(200)).body.data.cells,
      ).toEqual({ orderNo: 'T85-001', qty: '3' });
    } finally {
      await context.run({ tenantId: tenants[0] }, async () => {
        await repos.for(SystemRoleField).remove([hidden]);
        await repos.for(SystemRole).update([role.id], {
          permissions: role.permissions,
          dataScope: role.dataScope,
        });
        await bump();
      });
    }
    await read(limitedToken, saved).expect(403);
    const update = (version: number, data: object) =>
      post('order/test/update', token, { id: row.id, version, data });
    await update(row.version, { qty: 5, unitPrice: '29.00' }).expect(200);
    await submit(first.value).expect(400);
    expect((await read(token, saved).expect(200)).body.data).toMatchObject({
      changed: true,
      cells: { orderNo: 'T85-001', qty: '5', unitPrice: '12.50' },
    });
    const current = (await search(token).expect(200)).body.data.list[0];
    expect(current.cells.unitPrice).toBe('29.00');
    await update(row.version + 1, { state: '0' }).expect(200);
    expect((await search(token).expect(200)).body.data.list).toEqual([]);
    await read(token, saved).expect(404);
    await submit(current.value).expect(400);
  });
  it('T84 主单和办理表单的附件及明细按权限查阅', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4VsAAAAASUVORK5CYII=',
      'base64',
    );
    const upload = async (who: string, path = 'form-upload') =>
      (
        await http()
          .post('/admin/file/asset/' + path)
          .set('Authorization', 'Bearer ' + who)
          .set('Idempotency-Key', randomUUID())
          .attach('file', png, {
            filename: 'quote.png',
            contentType: 'image/png',
          })
          .expect(200)
      ).body.data.id as string;
    const quote = await upload(token),
      receipt = await upload(peerToken);
    await post('file/asset/download', token, { id: quote }).expect(404);
    await post('file/asset/info', token, { id: quote }).expect(404);
    const create = async (name: string, label: string) =>
      (
        await post('form/definition/add', token, {
          data: {
            name,
            designer: {
              schemaVersion: 1,
              rule: [
                {
                  type: 'detailTable',
                  field: 'items',
                  title: '采购明细',
                  $required: true,
                  props: {
                    columns: [
                      { field: 'item', kind: 'text', title: '商品' },
                      { field: 'qty', kind: 'quantity', title: '数量' },
                      { field: 'price', kind: 'price', title: '单价' },
                    ],
                  },
                },
                {
                  type: 'attachments',
                  field: 'files',
                  title: label,
                  $required: true,
                  props: { max: 2 },
                },
              ],
            },
          },
        }).expect(200)
      ).body.data.id as string;
    const main = await create('采购报价', '报价单'),
      finance = await create('凭证核验', '付款凭证');
    const node = (id: string, name: string, user: string) => ({
      id,
      name,
      type: 'approve',
      actor: { type: 'users', ids: [user] },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
    });
    const flow = (
      await post('workflow/definition/add', token, {
        data: {
          name: '采购审批',
          formDefinitionId: main,
          designer: {
            schemaVersion: 1,
            nodes: [
              { ...node('finance', '财务核验', peerId), taskFormId: finance },
              { ...node('review', '复核', users[0]!), reviewForms: true },
            ],
          },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    const items = [{ item: '办公椅', qty: 12, price: 99.99 }];
    const start = (files: string[]) =>
      post('workflow/instance/start-application', token, {
        definitionId: flow.id,
        values: { items, files },
      });
    for (const invalid of [
      [],
      [quote, quote],
      [receipt],
      [await upload(token, 'upload')],
    ])
      await start(invalid).expect(400);
    const id = (await start([quote]).expect(200)).body.data.id;
    const pending = async (who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId: id, status: 'pending' },
        }).expect(200)
      ).body.data.list[0];
    const fin = await pending(peerToken);
    const file = (who: string, fileId: string, extra: object = {}) =>
      post('workflow/instance/form-attachment', who, {
        id,
        fileId,
        field: 'files',
        ...extra,
      });
    await file(peerToken, quote, { taskId: fin.id })
      .expect(200)
      .expect('Content-Type', /image\/png/);
    await file(peerToken, quote, { field: 'items' }).expect(404);
    await file(tokens[1], quote).expect(404);
    await file(token, receipt).expect(404);
    const approve = (files: string[], rows: object[]) =>
      post('workflow/task/approve', peerToken, {
        id: fin.id,
        version: fin.version,
        taskValues: { items: rows, files },
      });
    await approve([quote], items).expect(400);
    await approve([receipt], [...items, { ...items[0], price: 1.111 }]).expect(
      400,
    );
    await approve([receipt], items).expect(200);
    const review = await pending(token);
    const doc = (
      await post('workflow/instance/document', token, {
        id,
        taskId: review.id,
      }).expect(200)
    ).body.data;
    const entry = doc.taskForms[0].form;
    expect(entry.values).toEqual({ items, files: [receipt] });
    await file(token, receipt, { taskId: review.id, entryId: entry.id }).expect(
      200,
    );
    await file(token, quote, { taskId: review.id, entryId: entry.id }).expect(
      404,
    );
    await post('workflow/task/approve', token, {
      id: review.id,
      version: review.version,
    }).expect(200);
    await file(peerToken, receipt, { entryId: entry.id }).expect(200);
  });
  it('T83 并行办理各填一表，版本固定、权限隔离、重复提交和驳回重提', async () => {
    const token = tokens[0]!;
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(CodeRuleService).ensureDocumentDefaults(),
    );
    const form = async (name: string, title: string) =>
      (
        await post('form/definition/add', token, {
          data: {
            name,
            designer: {
              schemaVersion: 1,
              rule: [{ type: 'input', field: 'note', title, $required: true }],
            },
          },
        }).expect(200)
      ).body.data;
    const main = await form('采购申请', '采购事由');
    const finance = await form('财务核验', '预算科目');
    const warehouse = await form('仓库登记', '收货库位');
    const node = (
      id: string,
      name: string,
      user: string,
      taskFormId?: string,
    ) => ({
      id,
      name,
      type: 'approve',
      actor: { type: 'users', ids: [user] },
      mode: 'all',
      empty: 'stop',
      skipRepeated: false,
      rejectTo: 'applicant',
      taskFormId,
    });
    const financeNode = node('finance', '财务核验', peerId, finance.id);
    const warehouseNode = node(
      'warehouse',
      '仓库登记',
      users[0]!,
      warehouse.id,
    );
    const flowData = {
      name: '采购会审',
      category: '采购',
      description: '按部门独立填写',
      formDefinitionId: main.id,
      designer: {
        schemaVersion: 1,
        nodes: [
          {
            id: 'parallel',
            type: 'parallel',
            name: '部门会审',
            branches: [
              { id: 'b_fin', name: '财务', nodes: [financeNode] },
              { id: 'b_wh', name: '仓库', nodes: [warehouseNode] },
            ],
          },
          { ...node('review', '复核', users[0]!), reviewForms: true },
        ],
      },
    };
    for (const invalid of [
      { empty: 'pass' },
      { skipRepeated: true },
      { taskFormId: '0' },
    ]) {
      await post('workflow/definition/add', token, {
        data: {
          ...flowData,
          designer: {
            schemaVersion: 1,
            nodes: [{ ...financeNode, ...invalid }],
          },
        },
      }).expect(400);
    }
    const flow = (
      await post('workflow/definition/add', token, { data: flowData }).expect(
        200,
      )
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: flow.id,
      version: flow.version,
    }).expect(200);
    await post('form/definition/revise', token, {
      definitionId: finance.id,
      baseRevision: 1,
      data: {
        name: '财务核验新版',
        designer: {
          schemaVersion: 1,
          rule: [{ type: 'input', field: 'newNote', title: '新版本' }],
        },
      },
    }).expect(200);
    await post('form/definition/set-archived', token, {
      id: finance.id,
      version: finance.version,
      archived: true,
    }).expect(400);
    const start = async () =>
      (
        await post('workflow/instance/start-application', token, {
          definitionId: flow.id,
          values: { note: '办公椅 12 把' },
        }).expect(200)
      ).body.data.id as string;
    const id = await start();
    const pending = async (who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId: id, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0] as { id: string; version: number; nodeId: string };
    const read = async (who: string, taskId?: string) =>
      (
        await post('workflow/instance/document', who, { id, taskId }).expect(
          200,
        )
      ).body.data;
    const action = (
      who: string,
      task: { id: string; version: number },
      note?: string,
    ) =>
      post('workflow/task/approve', who, {
        id: task.id,
        version: task.version,
        ...(note ? { taskValues: { note } } : {}),
      });
    const fin = await pending(peerToken),
      wh = await pending(token);
    expect((await read(peerToken, fin.id)).taskForm).toMatchObject({
      definitionId: finance.id,
      revision: 1,
      values: {},
    });
    await post('workflow/instance/document', token, {
      id,
      taskId: fin.id,
    }).expect(404);
    await post('workflow/instance/document', tokens[1], {
      id,
      taskId: wh.id,
    }).expect(404);
    await action(token, wh).expect(400);
    await post('workflow/task/approve', token, {
      id: wh.id,
      version: wh.version,
      taskValues: {},
    }).expect(400);
    await post('workflow/task/approve', token, {
      id: wh.id,
      version: wh.version,
      taskValues: { note: 'A-01', other: 1 },
    }).expect(400);
    await post('workflow/task/approve', peerToken, {
      id: fin.id,
      version: fin.version,
      taskValues: { note: '不应保存' },
      attachmentIds: ['999999999'],
    }).expect(400);
    expect((await read(peerToken, fin.id)).taskForms).toBeUndefined();
    await action(peerToken, fin, '设备费').expect(200);
    expect((await read(token, wh.id)).taskForms).toBeUndefined();
    expect((await read(peerToken, fin.id)).taskForms[0].form.values.note).toBe(
      '设备费',
    );
    await post('workflow/task/reject', token, {
      id: wh.id,
      version: wh.version,
      comment: '请核对数量',
    }).expect(200);
    const returned = await read(token);
    await post('workflow/instance/resubmit', token, {
      id,
      version: returned.instance.version,
      values: {},
    }).expect(200);
    await action(peerToken, fin, '过期').expect(409);
    const nextWh = await pending(token),
      nextFin = await pending(peerToken);
    expect((await read(peerToken, nextFin.id)).taskForm.values).toEqual({});
    const replies = await Promise.all([
      action(token, nextWh, 'A-02'),
      action(token, nextWh, 'A-02'),
    ]);
    expect(replies.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    await action(peerToken, nextFin, '办公费').expect(200);
    const review = await pending(token);
    expect(review.nodeId).toBe('review');
    const doc = await read(token, review.id);
    expect(doc.form.values.note).toBe('办公椅 12 把');
    expect(doc.taskForms).toMatchObject([
      {
        round: 2,
        form: {
          definitionId: finance.id,
          fieldStates: { note: 'readonly' },
          values: { note: '办公费' },
        },
      },
      {
        round: 2,
        form: { definitionId: warehouse.id, values: { note: 'A-02' } },
      },
    ]);
    await action(token, review, '不能伪造').expect(400);
    await action(token, review).expect(200);
    expect((await read(token)).instance.status).toBe('approved');
    expect(
      (await read(peerToken)).taskForms.map(
        (item: { round: number }) => item.round,
      ),
    ).toEqual([2, 1]);
    expect(
      (
        await post('form/submission/page', token, {
          eq: { definitionId: finance.id },
        }).expect(200)
      ).body.data.total,
    ).toBe(0);
    const handoff = (
      await post('workflow/definition/add', token, {
        data: {
          ...flowData,
          name: '转交登记',
          designer: { schemaVersion: 1, nodes: [warehouseNode] },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: handoff.id,
      version: handoff.version,
    }).expect(200);
    const handoffId = (
      await post('workflow/instance/start-application', token, {
        definitionId: handoff.id,
        values: { note: '转交仓库' },
      }).expect(200)
    ).body.data.id;
    const taskOf = async (who: string) =>
      (
        await post('workflow/task/page', who, {
          eq: { instanceId: handoffId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
    const previous = await taskOf(token);
    const transfer = {
      id: previous.id,
      version: previous.version,
      targetUserId: peerId,
    };
    await post('workflow/task/transfer', token, {
      ...transfer,
      taskValues: { note: '不保存' },
    }).expect(400);
    await post('workflow/task/transfer', token, transfer).expect(200);
    await action(token, previous, '过期待办').expect(409);
    const next = await taskOf(peerToken);
    const fresh = (
      await post('workflow/instance/document', peerToken, {
        id: handoffId,
        taskId: next.id,
      }).expect(200)
    ).body.data;
    expect(fresh.taskForm.values).toEqual({});
    await action(peerToken, next, 'C-03').expect(200);
    expect(
      (
        await post('workflow/instance/document', token, {
          id: handoffId,
        }).expect(200)
      ).body.data.taskForms,
    ).toBeUndefined();
    const both = {
      ...warehouseNode,
      actor: { type: 'users', ids: [users[0], peerId] },
    };
    const counter = (
      await post('workflow/definition/add', token, {
        data: {
          ...flowData,
          name: '仓库会签',
          designer: { schemaVersion: 1, nodes: [both] },
        },
      }).expect(200)
    ).body.data;
    await post('workflow/definition/publish', token, {
      id: counter.id,
      version: counter.version,
    }).expect(200);
    const counterId = (
      await post('workflow/instance/start-application', token, {
        definitionId: counter.id,
        values: { note: '仓库盘点' },
      }).expect(200)
    ).body.data.id;
    for (const [who, note] of [
      [token, 'A-01'],
      [peerToken, 'B-05'],
    ] as const) {
      const task = (
        await post('workflow/task/page', who, {
          eq: { instanceId: counterId, status: 'pending', kind: 'approve' },
        }).expect(200)
      ).body.data.list[0];
      await action(who, task, note).expect(200);
    }
    for (const [who, note] of [
      [token, 'A-01'],
      [peerToken, 'B-05'],
    ] as const) {
      const data = (
        await post('workflow/instance/document', who, { id: counterId }).expect(
          200,
        )
      ).body.data;
      expect(data.instance.status).toBe('approved');
      expect(data.taskForms).toMatchObject([{ form: { values: { note } } }]);
    }
  }, 30000);
  it('AI配置不回传密钥，模板版本不可变，非法变量拒绝', async () => {
    await post('ai/config/save', tokens[0], {
      enabled: true,
      model: 'fixture-model',
      maxOutputTokens: 1024,
      apiKey: 'fixture-api-key-never-real',
      version: 0,
    }).expect(200);
    const config = await http()
      .get('/admin/ai/config')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(config.body.data.hasTenantKey).toBe(true);
    expect(JSON.stringify(config.body)).not.toContain('fixture-api-key');
    const templates = await http()
      .get('/admin/ai/template/available')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(templates.body.data.list).toHaveLength(3);
    await post('ai/template/save', tokens[0], {
      code: 'generate',
      content: '品牌要求 {{text}} {{instruction}}',
      revision: 0,
    }).expect(200);
    await post('ai/template/save', tokens[0], {
      code: 'generate',
      content: '新版 {{text}}',
      revision: 0,
    }).expect(409);
    await post('ai/template/save', tokens[0], {
      code: 'generate',
      content: '{{text}} {{password}}',
      revision: 1,
    }).expect(400);
  });
  it('AI预占、幂等、真实回执结算、加密草稿和跨租户/无权限拒绝', async () => {
    const key = randomUUID(),
      body = { feature: 'generate', text: '不可出现在历史接口中的测试原文' };
    const submit = () =>
      http()
        .post('/admin/ai/task/submit')
        .set('Authorization', `Bearer ${tokens[0]}`)
        .set('Idempotency-Key', key)
        .send(body);
    const first = await submit().expect(200),
      replay = await submit().expect(200);
    expect(replay.body.data).toEqual(first.body.data);
    const id = first.body.data.id as string;
    const before = await http()
      .get('/admin/ai/task/usage')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(BigInt(before.body.data.reservedTokens)).toBeGreaterThan(0n);
    const stored = await context.run({ tenantId: tenants[0] }, () =>
      repos
        .for(AiTask)
        .query('t')
        .addSelect('t.requestCipher')
        .andWhere('t.id=:id', { id })
        .getOneOrFail(),
    );
    expect(stored.requestCipher).not.toContain(body.text);
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(AiService).runPending(),
    );
    const result = await post('ai/task/result', tokens[0], { id }).expect(200);
    expect(result.body.data).toMatchObject({
      status: 'succeeded',
      text: '测试草稿，待人工校对',
    });
    const after = await http()
      .get('/admin/ai/task/usage')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(after.body.data).toMatchObject({
      usedTokens: '230',
      reservedTokens: '0',
    });
    const history = await post('ai/task/page', tokens[0], {}).expect(200);
    expect(JSON.stringify(history.body)).not.toMatch(
      /测试原文|测试草稿|requestCipher|resultCipher|keyCipher/,
    );
    await post('ai/task/result', tokens[1], { id }).expect(404);
    await post('ai/task/result', peerToken, { id }).expect(404);
    await post('ai/task/result', limitedToken, { id }).expect(403);
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });
  it('AI明确拒绝释放预占，账号停用的排队任务不发给模型', async () => {
    const first = await post('ai/task/submit', tokens[0], {
      feature: 'rewrite',
      text: '明确失败样例',
    }).expect(200);
    provider.generate.mockRejectedValueOnce(new AiProviderFailure(true));
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(AiService).runPending(),
    );
    const failed = await post('ai/task/result', tokens[0], {
      id: first.body.data.id,
    }).expect(200);
    expect(failed.body.data.status).toBe('failed');
    const before = provider.generate.mock.calls.length;
    const second = await post('ai/task/submit', peerToken, {
      feature: 'rewrite',
      text: '账号停用前排队',
    }).expect(200);
    await context.run({ tenantId: tenants[0] }, () =>
      repos.for(SystemUser).update([peerId], { enabled: false }),
    );
    try {
      await context.run({ tenantId: tenants[0] }, () =>
        app.get(AiService).runPending(),
      );
      const stopped = await context.run({ tenantId: tenants[0] }, () =>
        repos
          .for(AiTask)
          .query('t')
          .andWhere('t.id=:id', { id: second.body.data.id })
          .getOneOrFail(),
      );
      expect(stopped.status).toBe('failed');
      expect(provider.generate).toHaveBeenCalledTimes(before);
    } finally {
      // 停用只服务于本次排队校验。后续巡检与登录基准复用这个测试账号。
      await context.run({ tenantId: tenants[0] }, () =>
        repos.for(SystemUser).update([peerId], { enabled: true }),
      );
    }
    const usage = await http()
      .get('/admin/ai/task/usage')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(usage.body.data.reservedTokens).toBe('0');
  });
  it('AI套餐零配额、并发入队以及计费不确定时不重发并保留预占', async () => {
    const previous = provider.generate.mock.calls.length;
    const setLimit = (limit: number) =>
      context.run({ tenantId: '0' }, () =>
        repos.for(TenantPackage).update([packageId], {
          quotas: Object.assign(new TenantQuotas(), { aiTokensMonthly: limit }),
        }),
      );
    await setLimit(0);
    await post('ai/task/submit', tokens[0], {
      feature: 'rewrite',
      text: '测试内容',
    }).expect(400);
    expect(provider.generate).toHaveBeenCalledTimes(previous);
    await setLimit(3000);
    const responses = await Promise.all([
      post('ai/task/submit', tokens[0], { feature: 'rewrite', text: '并发一' }),
      post('ai/task/submit', tokens[0], { feature: 'rewrite', text: '并发二' }),
    ]);
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 400,
    ]);
    provider.generate.mockRejectedValueOnce(new AiProviderFailure(false));
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(AiService).runPending(),
    );
    const id = responses.find((r) => r.status === 200)!.body.data.id as string;
    const uncertain = await post('ai/task/result', tokens[0], { id }).expect(
      200,
    );
    expect(uncertain.body.data.status).toBe('uncertain');
    const usage = await http()
      .get('/admin/ai/task/usage')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(BigInt(usage.body.data.reservedTokens)).toBeGreaterThan(0n);
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(AiService).runPending(),
    );
    expect(provider.generate).toHaveBeenCalledTimes(previous + 1);
    await setLimit(100000);
  });
  it('AI进程中断租约到期只转待核对，不重复调用模型', async () => {
    const first = await post('ai/task/submit', tokens[0], {
      feature: 'generate',
      text: '模拟执行进程中断',
    }).expect(200);
    const count = provider.generate.mock.calls.length;
    await context.run({ tenantId: tenants[0] }, () =>
      repos.for(AiTask).update([first.body.data.id], {
        status: 'running',
        claimToken: randomUUID(),
        leaseUntil: new Date(Date.now() - 1000),
      }),
    );
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(AiService).runPending(),
    );
    const result = await post('ai/task/result', tokens[0], {
      id: first.body.data.id,
    }).expect(200);
    expect(result.body.data.status).toBe('uncertain');
    expect(provider.generate).toHaveBeenCalledTimes(count);
  });
  it('批量原子预占、BullMQ真实调度、SSE结果与一次性账单核对', async () => {
    const first = await post('ai/task/batch', tokens[0], {
      items: [
        { feature: 'generate', text: '批量一' },
        { feature: 'rewrite', text: '批量二' },
      ],
    }).expect(200);
    const ids = first.body.data.ids as string[];
    expect(ids).toHaveLength(2);
    await post('ai/task/batch', tokens[0], {
      items: [
        { feature: 'generate', text: '应回滚' },
        { feature: 'translate', text: '缺少语言' },
      ],
    }).expect(400);
    await context.run({ tenantId: tenants[0] }, () =>
      app.get(AiQueueService).dispatch(),
    );
    await expect
      .poll(
        async () =>
          (await post('ai/task/result', tokens[0], { id: ids[1] }).expect(200))
            .body.data.status,
        { timeout: 10000 },
      )
      .toBe('succeeded');
    const stream = await http()
      .get('/admin/ai/task/events')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .query({ id: ids[0] })
      .expect(200);
    expect(stream.headers['content-type']).toContain('text/event-stream');
    expect(stream.text).toContain('测试草稿');
    const uncertain = await http()
      .get('/admin/ai/reconciliation/uncertain')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    const task = uncertain.body.data.list[0] as { id: string; version: number };
    expect(task).toBeDefined();
    const body = {
      id: task.id,
      version: task.version,
      charged: false,
      inputTokens: 0,
      outputTokens: 0,
      evidence: '测试账单确认未计费',
    };
    await post('ai/reconciliation/settle', tokens[1], body).expect(404);
    await post('ai/reconciliation/settle', tokens[0], body).expect(200);
    await post('ai/reconciliation/settle', tokens[0], body).expect(409);
  }, 20000);
  it('OAuth发现文档、应用登记、PKCE授权及固定租户/组织scope校验', async () => {
    app.get(OAuthRuntimeService).provider();
    const metadata = await http()
      .get('/oauth/.well-known/openid-configuration')
      .expect(200);
    expect(metadata.body.code_challenge_methods_supported).toEqual(['S256']);
    const created = await post('oauth/client/save', tokens[0], {
      name: '测试公共客户端',
      enabled: true,
      authMethod: 'none',
      redirectUris: ['https://client.example/callback'],
      scopes: ['ai:read'],
    }).expect(200);
    oauthClientRow = created.body.data.id as string;
    const info = await post('oauth/client/info', tokens[0], {
      id: oauthClientRow,
    }).expect(200);
    oauthClientId = info.body.data.clientId as string;
    const { result, code, verifier } = await authorizeOAuth();
    oauthAccess = result.body.access_token as string;
    oauthRefresh = result.body.refresh_token as string;
    const ownGrants = await post('oauth/grant/page', tokens[0], {
      keyword: oauthClientId,
      eq: { active: true },
    }).expect(200);
    expect(ownGrants.body.data.total).toBe(1);
    expect(ownGrants.body.data.list[0].clientId).toBe(oauthClientId);
    const otherGrants = await post('oauth/grant/page', tokens[1], {
      keyword: oauthClientId,
    }).expect(200);
    expect(otherGrants.body.data.total).toBe(0);
    expect(oauthAccess.split('.')).toHaveLength(3);
    expect(oauthRefresh).toBeTruthy();
    const principal = await app
      .get(OAuthRuntimeService)
      .runAuthorized(oauthAccess, audience, 'ai:task:info', async () =>
        context.current(),
      );
    expect(principal).toMatchObject({
      tenantId: tenants[0],
      userId: users[0],
      orgId: orgs[0],
    });
    await expect(
      app
        .get(OAuthRuntimeService)
        .runAuthorized(oauthAccess, audience, 'ai:task:add', async () => true),
    ).rejects.toThrow();
    await expect(
      app
        .get(OAuthRuntimeService)
        .runAuthorized(
          oauthAccess,
          'http://127.0.0.1:3012/open',
          'ai:task:info',
          async () => true,
        ),
    ).rejects.toThrow();
    await http()
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: oauthClientId,
        redirect_uri: 'https://client.example/callback',
        code,
        code_verifier: verifier,
        resource: audience,
      })
      .expect(400);
  }, 20000);
  it('OAuth PKCE缺失、回调地址不匹配、本人撤销后旧令牌拒绝', async () => {
    const fresh = await authorizeOAuth();
    const freshAccess = fresh.result.body.access_token as string;
    const without = await http().get('/oauth/authorize').query({
      client_id: oauthClientId,
      redirect_uri: 'https://client.example/callback',
      response_type: 'code',
      scope: 'openid ai:read',
      resource: audience,
    });
    expect([400, 303]).toContain(without.status);
    if (without.status === 303)
      expect(new URL(without.headers.location).searchParams.get('error')).toBe(
        'invalid_request',
      );
    await http()
      .get('/oauth/authorize')
      .query({
        client_id: oauthClientId,
        redirect_uri: 'https://evil.example/callback',
        response_type: 'code',
        scope: 'openid ai:read',
      })
      .expect(400);
    const mine = await http()
      .get('/admin/oauth/grant/mine')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    const grant = mine.body.data.list.find(
      (item: { active: boolean }) => item.active,
    ) as { id: string };
    expect(grant).toMatchObject({
      clientId: oauthClientId,
      orgId: orgs[0],
      audience,
      active: true,
      scopes: expect.arrayContaining(['ai:read']),
    });
    await post('oauth/grant/revoke-mine', tokens[1], { id: grant.id }).expect(
      404,
    );
    await post('oauth/grant/revoke-mine', tokens[0], { id: grant.id }).expect(
      200,
    );
    const after = await http()
      .get('/admin/oauth/grant/mine')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .expect(200);
    expect(after.body.data.list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: grant.id, active: false }),
      ]),
    );
    await expect(
      app
        .get(OAuthRuntimeService)
        .runAuthorized(freshAccess, audience, 'ai:task:info', async () => true),
    ).rejects.toThrow();
  });
  it('OAuth发现文档的撤销端点可撤销刷新凭据并阻断同授权的访问', async () => {
    const discovery = await http()
      .get('/oauth/.well-known/openid-configuration')
      .expect(200);
    const endpoint = new URL(discovery.body.revocation_endpoint as string);
    expect(endpoint.pathname).toBe('/oauth/revoke');
    const { result } = await authorizeOAuth();
    const { access_token, refresh_token } = result.body as {
      access_token: string;
      refresh_token: string;
    };
    expect(refresh_token).toBeTruthy();
    const useAccess = () =>
      app
        .get(OAuthRuntimeService)
        .runAuthorized(
          access_token,
          audience,
          'ai:task:info',
          async () => true,
        );
    await expect(useAccess()).resolves.toBe(true);
    const revoke = () =>
      http().post(endpoint.pathname).type('form').send({
        client_id: oauthClientId,
        token: refresh_token,
        token_type_hint: 'refresh_token',
      });
    await revoke().expect(200);
    await expect(useAccess()).rejects.toThrow();
    await revoke().expect(200);
    await http()
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: oauthClientId,
        refresh_token,
        resource: audience,
      })
      .expect(400);
  });
  it('OAuth公共客户端DCR与受信CIMD注册及授权', async () => {
    const registered = await http()
      .post('/oauth/register')
      .send({
        client_name: '自动注册测试',
        redirect_uris: ['https://client.example/callback'],
        response_types: ['code'],
        grant_types: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_method: 'none',
        scope: 'openid offline_access ai:read',
      })
      .expect(201);
    expect(registered.body.client_id).toMatch(
      new RegExp('^' + tenants[0] + '\\.'),
    );
    const saved = oauthClientId;
    oauthClientId = 'https://metadata.example/client.json';
    const { result } = await authorizeOAuth();
    expect(result.body.access_token).toBeTruthy();
    oauthClientId = saved;
    const unsafe = await http().get('/oauth/authorize').query({
      client_id: 'https://127.0.0.1/private.json',
      redirect_uri: 'https://client.example/callback',
      response_type: 'code',
      scope: 'openid',
    });
    expect(unsafe.status).toBe(400);
  }, 20000);
  it('OAuth服务账号不能登录，客户端凭证只取得绑定账号的固定组织身份', async () => {
    const service = await post('oauth/service-account/create', tokens[0], {
        name: '测试服务账号',
        orgId: orgs[0],
      }).expect(200),
      serviceId = service.body.data.id as string;
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        const grant = await repos
          .for(SystemUserRole)
          .query('r', manager)
          .andWhere('r.userId=:id', { id: users[0] })
          .getOneOrFail();
        await repos
          .for(SystemUserRole)
          .insert(
            { userId: serviceId, roleId: grant.roleId, scopeOrgId: orgs[0] },
            manager,
          );
      }),
    );
    const interactive = await context.run(
      { tenantId: tenants[0] },
      async () => {
        const row = await repos
          .for(SystemUser)
          .query('u')
          .andWhere('u.id=:id', { id: serviceId })
          .getOneOrFail();
        return app.get(AuthUserStore).findForLogin(tenants[0], row.username);
      },
    );
    expect(interactive).toBeNull();
    const secret = 'a1'.repeat(32),
      created = await post('oauth/client/save', tokens[0], {
        name: '测试服务应用',
        enabled: true,
        authMethod: 'client_secret_basic',
        secret,
        redirectUris: ['https://client.example/callback'],
        scopes: ['ai:read'],
        serviceUserId: serviceId,
        serviceOrgId: orgs[0],
      }).expect(200);
    const client = await post('oauth/client/info', tokens[0], {
      id: created.body.data.id,
    }).expect(200);
    expect(JSON.stringify(client.body)).not.toContain(secret);
    const clientId = client.body.data.clientId as string;
    const token = await http()
      .post('/oauth/token')
      .auth(clientId, secret)
      .type('form')
      .send({
        grant_type: 'client_credentials',
        scope: 'ai:read',
        resource: audience,
      });
    if (token.status !== 200)
      throw new Error('客户端凭证响应：' + JSON.stringify(token.body));
    expect(token.body.refresh_token).toBeUndefined();
    const identity = await app
      .get(OAuthRuntimeService)
      .runAuthorized(
        token.body.access_token,
        audience,
        'ai:task:info',
        async () => context.current(),
      );
    expect(identity).toMatchObject({
      userId: serviceId,
      tenantId: tenants[0],
      orgId: orgs[0],
    });
    await app.get(SessionService).revokeUser(tenants[0], serviceId);
    await expect(
      app
        .get(OAuthRuntimeService)
        .runAuthorized(
          token.body.access_token,
          audience,
          'ai:task:info',
          async () => true,
        ),
    ).rejects.toThrow();
  }, 20000);
  it('OAuth私钥签名客户端的并发重放只有一个可换取令牌', async () => {
    const service = await post('oauth/service-account/create', tokens[0], {
        name: '签名测试服务账号',
        orgId: orgs[0],
      }).expect(200),
      serviceId = service.body.data.id as string;
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        const grant = await repos
          .for(SystemUserRole)
          .query('r', manager)
          .andWhere('r.userId=:id', { id: users[0] })
          .getOneOrFail();
        await repos
          .for(SystemUserRole)
          .insert(
            { userId: serviceId, roleId: grant.roleId, scopeOrgId: orgs[0] },
            manager,
          );
      }),
    );
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const publicJwk = {
      ...(await exportJWK(publicKey)),
      kid: 'client-fixture',
      alg: 'RS256',
      use: 'sig',
    };
    const created = await post('oauth/client/save', tokens[0], {
      name: '签名客户端',
      enabled: true,
      authMethod: 'private_key_jwt',
      jwks: { keys: [publicJwk] },
      redirectUris: ['https://client.example/callback'],
      scopes: ['ai:read'],
      serviceUserId: serviceId,
      serviceOrgId: orgs[0],
    }).expect(200);
    const client = await post('oauth/client/info', tokens[0], {
        id: created.body.data.id,
      }).expect(200),
      clientId = client.body.data.clientId as string;
    const assertion = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'client-fixture' })
      .setIssuer(clientId)
      .setSubject(clientId)
      .setAudience('http://127.0.0.1:3012/oauth')
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime('1m')
      .sign(privateKey);
    const exchange = () =>
      http().post('/oauth/token').type('form').send({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_assertion_type:
          'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion,
        resource: audience,
        scope: 'ai:read',
      });
    const loaded = await app
      .get(OAuthRuntimeService)
      .provider()
      .Client.find(clientId);
    expect(loaded?.metadata().jwks).toEqual({ keys: [publicJwk] });
    const results = await Promise.all([exchange(), exchange()]);
    if (!results.some((result) => result.status === 200))
      throw new Error(
        '签名认证被拒绝：' +
          JSON.stringify({
            responses: results.map((result) => ({
              status: result.status,
              error: result.body.error,
            })),
          }),
      );
    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
    expect(
      results.filter((result) => [400, 401].includes(result.status)),
    ).toHaveLength(1);
  }, 20000);
  it('OAuth刷新轮换与旧令牌重用使授权族立即失效', async () => {
    const { result } = await authorizeOAuth();
    const oldRefresh = result.body.refresh_token as string;
    const refreshed = await http()
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        refresh_token: oldRefresh,
        client_id: oauthClientId,
        resource: audience,
      })
      .expect(200);
    expect(refreshed.body.refresh_token).not.toBe(oldRefresh);
    await http()
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        refresh_token: oldRefresh,
        client_id: oauthClientId,
        resource: audience,
      })
      .expect(400);
    await expect(
      app
        .get(OAuthRuntimeService)
        .runAuthorized(
          refreshed.body.access_token,
          audience,
          'ai:task:info',
          async () => true,
        ),
    ).rejects.toThrow();
  }, 20000);
  // 仅在按内置 inspection.json 生成并登记的独立项目运行，使用套件的隔离租户和登录会话。
  it.runIf(process.env.JIM_INSPECTION_E2E === '1')(
    'T218 T224 T225 T231 T232 T247 T252 巡检双账号审批、超时竞争与通知恢复',
    async () => {
      const token = tokens[0],
        source = 'equipment/inspection';
      await context.run({ tenantId: tenants[0] }, () =>
        app.get(CodeRuleService).ensureDocumentDefaults(),
      );
      const added = await post(source + '/add', token, {
        data: { inspectionNo: randomUUID(), inspector: '初检', enabled: true },
        children: {
          line: {
            added: [{ clientId: 'line-1', item: '设备外壳', result: '待复核' }],
          },
        },
      }).expect(200);
      const id = added.body.data.id;
      const info = async () =>
        (await post(source + '/info', token, { id }).expect(200)).body.data;
      await post(source + '/info', tokens[1], { id }).expect(404);
      await post(source + '/info', limitedToken, { id }).expect(403);
      const definition = (
        await post('workflow/definition/add', token, {
          data: {
            name: '设备巡检复核',
            category: '巡检',
            description: '复核巡检记录',
            businessType: source,
            designer: {
              schemaVersion: 1,
              nodes: [
                {
                  id: 'check',
                  name: '复核',
                  type: 'approve',
                  actor: { type: 'users', ids: [peerId] },
                  mode: 'all',
                  empty: 'stop',
                  skipRepeated: false,
                  rejectTo: 'applicant',
                  timeout: { minutes: 60, action: 'remind' },
                },
              ],
            },
          },
        }).expect(200)
      ).body.data;
      await post('workflow/definition/publish', token, {
        id: definition.id,
        version: definition.version,
      }).expect(200);
      const submit = async (auth: string, version: number) =>
        post(source + '/submit', auth, {
          id,
          version,
          definitionId: definition.id,
        });
      const task = async (instanceId: string) => {
        const row = (
          await post('workflow/task/page', peerToken, {
            eq: { instanceId, status: 'pending' },
          }).expect(200)
        ).body.data.list[0];
        return { id: row.id, version: row.version };
      };
      const snapshot = async (instanceId: string) =>
        (
          await post('workflow/instance/document', token, {
            id: instanceId,
          }).expect(200)
        ).body.data.businessSnapshot;
      const version = (await info()).version;
      const self = await submit(peerToken, version);
      expect(self.status).toBe(400);
      expect(self.body.message).toContain('申请人不能审批自己的申请');
      expect((await info()).version).toBe(version);
      const first = await submit(token, version);
      expect(first.status).toBe(200);
      const before = first.body.data.instanceId;
      const saved = await snapshot(before);
      const locked = await post(source + '/delete', token, {
        ids: [id],
      }).expect(400);
      expect(locked.body.message).toContain('不可修改或删除');
      expect((await info()).approvalStatus).toBe('running');
      expect(saved.inspector).toBe('初检');
      expect(JSON.parse(saved._reviewLines)).toEqual([
        { item: '设备外壳', result: '待复核' },
      ]);
      await post('workflow/task/reject', peerToken, {
        ...(await task(before)),
        comment: '补充巡检人',
      }).expect(200);
      const returned = await info();
      expect(returned.approvalStatus).toBe('returned');
      await post(source + '/update', token, {
        id,
        version: returned.version,
        data: { inspector: '复检' },
      }).expect(200);
      const second = await submit(token, (await info()).version);
      expect(second.status).toBe(200);
      const after = second.body.data.instanceId;
      expect(after).not.toBe(before);
      expect(await snapshot(before)).toEqual(saved);
      expect((await snapshot(after)).inspector).toBe('复检');
      const review = await task(after);
      // T232 模拟调度实例认领后退出。过期租约由下一轮扫描接管，与人工办理并发。
      const within = <T>(fn: () => Promise<T>) =>
        context.run({ tenantId: tenants[0] }, fn);
      const expired = new Date(Date.now() - 60000);
      const timerForReview = () =>
        repos
          .for(WorkflowTimer)
          .query('r')
          .andWhere('r.taskId=:id', { id: review.id })
          .getOneOrFail();
      await within(async () => {
        const timer = await timerForReview();
        await repos
          .for(WorkflowTask)
          .update([review.id], { deadline: expired });
        await repos.for(WorkflowTimer).update([timer.id], {
          dueAt: expired,
          status: 'claimed',
          claimedUntil: expired,
          claimToken: randomUUID(),
        });
      });
      const scan = () =>
        within(() => app.get(WorkflowTimerService)['scanTenant'](tenants[0]));
      const latest = await task(after);
      const [outcome] = await Promise.all([
        post('workflow/task/approve', peerToken, latest),
        scan(),
        peer
          ? (async () => {
              const reply = once(peer!, 'message', {
                signal: AbortSignal.timeout(10000),
              });
              peer!.send(tenants[0]);
              expect((await reply)[0]).toBe('scanned');
            })()
          : scan(),
      ]);
      expect([200, 409]).toContain(outcome.status);
      if (outcome.status === 409) {
        expect((await info()).approvalStatus).toBe('running');
        await post(
          'workflow/task/approve',
          peerToken,
          await task(after),
        ).expect(200);
      }
      await post('workflow/task/approve', peerToken, latest).expect(409);
      await scan();
      expect((await info()).approvalStatus).toBe('approved');
      const events = () =>
        repos
          .for(WorkflowOutbox)
          .query('o')
          .andWhere('o.instanceId=:id', { id: after })
          .getMany();
      await within(async () => {
        const timer = await timerForReview();
        expect(['done', 'cancelled']).toContain(timer.status);
        expect(timer.claimToken).toBeNull();
        expect(
          await repos
            .for(WorkflowTask)
            .query('t')
            .andWhere("t.instanceId=:id AND t.status='pending'", { id: after })
            .getCount(),
        ).toBe(0);
        const rows = await events();
        expect(
          rows.filter((r) => r.event === 'task.reminder').length,
        ).toBeLessThanOrEqual(1);
        expect(
          rows.filter(
            (r) => r.event === 'instance.approved' && r.status === 'pending',
          ),
        ).toHaveLength(2);
        // 重新创建消费工作器，只保留数据库中已提交的事件。外部渠道关闭。
        const { ModuleRef } = await import('@nestjs/core');
        const { NotifyModule } =
          await import('../src/modules/notify/notify.module.js');
        const ref = app.select(NotifyModule).get(ModuleRef, { strict: true });
        const worker = await ref.create(NotifyWorkerService);
        try {
          for (let i = 0; i < 3; i++) await worker['consume']();
          const done = (await events()).filter(
            (r) => r.event === 'instance.approved',
          );
          expect(done).toHaveLength(2);
          expect(done.every((e) => e.status === 'sent')).toBe(true);
          const applicant = done.find((e) => e.recipientId === users[0])!;
          expect(
            await repos
              .for(NotifyMessage)
              .query('m')
              .andWhere('m.eventKey=:key', { key: applicant.eventKey })
              .getCount(),
          ).toBe(1);
        } finally {
          await worker.onModuleDestroy();
        }
      });
      await app.get(SessionService).revokeUser(tenants[0], peerId);
      await post(source + '/info', peerToken, { id }).expect(401);
      peerToken = await login(0, 'peer');
      if (process.env.JIM_INSPECTION_BROWSER === '1') {
        const { createRequire } = await import('node:module');
        const inspect = createRequire(import.meta.url)(
          '../../admin/test/inspection-live.cjs',
        );
        if (!app.getHttpServer().listening) await app.listen(0, '127.0.0.1');
        app
          .get(ConfigService)
          .set(
            'AUTH_ADMIN_ORIGINS',
            'http://127.0.0.1:18859,http://localhost:8848',
          );
        await inspect({
          port: app.getHttpServer().address().port,
          tenant: codes[0],
          password,
          answer: async (captchaId: string) =>
            JSON.parse(
              (await redis.get(
                `${TEST_REDIS_PREFIX}t:${tenants[0]}:auth:captcha:${captchaId}`,
              ))!,
            ).answer,
          create: async (lang: string) =>
            (
              await post(source + '/add', token, {
                data: {
                  inspectionNo: 'T224-' + lang,
                  inspector: '初检',
                  enabled: true,
                },
                children: {
                  line: {
                    added: [
                      {
                        clientId: 'browser',
                        item: '设备外壳',
                        result: '待复核',
                      },
                    ],
                  },
                },
              }).expect(200)
            ).body.data.id,
          info: async (key: string) =>
            (await post(source + '/info', token, { id: key }).expect(200)).body
              .data,
          task,
          checkScope: checkInspectionScope,
          revoke: async () => {
            await app.get(SessionService).revokeUser(tenants[0], peerId);
            peerToken = await login(0, 'peer');
          },
        });
      } else await checkInspectionScope(id, before);
      await checkInspectionSubmission();
    },
    process.env.JIM_INSPECTION_BROWSER === '1' ? 240000 : 60000,
  );
  async function checkInspectionSubmission() {
    const tenantId = tenants[0],
      actor = tokens[0],
      source = 'equipment/inspection',
      resource = 'equipment.inspection';
    const within = <T>(work: () => Promise<T>) =>
      context.run({ tenantId }, work);
    const scopes = ['equipment:read', 'equipment:risk'];
    const created = await post('oauth/client/save', actor, {
      name: '巡检送审',
      enabled: true,
      authMethod: 'none',
      redirectUris: ['https://client.example/callback'],
      scopes,
    }).expect(200);
    oauthClientId = (
      await post('oauth/client/info', actor, {
        id: created.body.data.id,
      }).expect(200)
    ).body.data.clientId;
    const issue = async () =>
      (await authorizeOAuth(scopes, actor)).result.body.access_token as string;
    let bearer = await issue();
    const usage = () =>
      within(
        async () =>
          (
            await repos
              .for(McpUsage)
              .query('u')
              .andWhere('u.month=:month', {
                month: new Date().toISOString().slice(0, 7),
              })
              .getOne()
          )?.calls ?? 0,
      );
    const tool = async (name: string, args: object) => {
      const reply = await http()
        .post('/mcp')
        .set('Authorization', 'Bearer ' + bearer)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: randomUUID(),
          method: 'tools/call',
          params: { name, arguments: args },
        })
        .expect(200);
      const line = reply.text
        .split('\n')
        .findLast((s) => s.startsWith('data: '));
      const response = line ? JSON.parse(line.slice(6)) : reply.body;
      if (!response.result || response.result.isError)
        throw new Error(
          name +
            ' failed ' +
            (response.error?.code ??
              response.result?.content?.[0]?.text?.slice(0, 90)),
        );
      return response.result.structuredContent.data;
    };
    const original = await within(() =>
      repos
        .for(SystemUserRole)
        .query('r')
        .andWhere('r.userId=:id', { id: users[0] })
        .getMany(),
    );
    const grantIds = original.map((g) => g.id);
    const roles = repos.for(SystemUserRole);
    const bump = () => app.get(PermissionService).bumpVersion(tenantId);
    for (const scenario of [
      'normal',
      'version',
      'role',
      'org',
      'revoked',
      'before-lock',
      'late-role',
      'late-membership',
      'late-pair-role-first',
      'late-pair-org-first',
      'after-pair-role-first',
      'late-user',
      'late-client',
      'after-membership',
      'after-user',
      'after-client',
      'race',
    ]) {
      const id = (
        await post(source + '/add', actor, {
          data: {
            inspectionNo: randomUUID(),
            inspector: '巡检员',
            enabled: true,
          },
          children: {
            line: {
              added: [{ clientId: 'test', item: '仪表', result: '正常' }],
            },
          },
        }).expect(200)
      ).body.data.id;
      const start = await usage();
      const { definitionId, version, previewDigest } = await tool(
        'workflow.preview_submission',
        { resource, id },
      );
      const args = {
        resource,
        id,
        version,
        definitionId,
        previewDigest,
        requestId: randomUUID(),
      };
      const request = () => tool('workflow.request_submission', args);
      const { operationId, status } = await request();
      expect(status).toBe('pending');
      expect((await request()).operationId).toBe(operationId);
      const confirm = (session = actor) =>
        post('mcp/operation/decide', session, {
          id: operationId,
          approve: true,
        });
      const check = async (success: boolean) => {
        const info = (await post(source + '/info', actor, { id }).expect(200))
          .body.data;
        expect(info.approvalStatus === 'running').toBe(success);
        await within(async () => {
          const instances = await repos
            .for(WorkflowInstance)
            .query('w')
            .andWhere('w.businessType=:source AND w.businessId=:key', {
              source,
              key: id + ':' + version,
            })
            .getCount();
          expect(instances).toBe(success ? 1 : 0);
          const events = await repos
            .for(McpEvent)
            .query('e')
            .andWhere('e.operationId=:operationId', { operationId })
            .getMany();
          expect(
            events.filter((e) => e.event === 'operation.created'),
          ).toHaveLength(1);
          expect(
            events.filter((e) => e.event === 'operation.confirmed-executed'),
          ).toHaveLength(success ? 1 : 0);
        });
      };
      await check(false);
      expect(await usage()).toBe(start + 3);
      if (scenario === 'normal') {
        await confirm(peerToken).expect(404);
        await confirm().expect(200);
        // 授权变化晚于提交。请求不能凭旧身份重新执行，恢复后仍只有一条流程。
        await within(() =>
          repos
            .for(SystemRole)
            .update([original[0]!.roleId], { enabled: false }),
        );
        try {
          await bump();
          await expect(request()).rejects.toThrow();
        } finally {
          await within(() =>
            repos
              .for(SystemRole)
              .update([original[0]!.roleId], { enabled: true }),
          );
          await bump();
        }
        await confirm().expect(200);
        expect((await request()).operationId).toBe(operationId);
        expect(await tool('operation_status', { operationId })).toMatchObject({
          operationId,
          status: 'succeeded',
        });
        await check(true);
        expect(await usage()).toBe(start + 5);
        continue;
      }
      if (scenario.startsWith('late-') || scenario.startsWith('after-')) {
        const oauth = app.get(OAuthRuntimeService);
        const lock = oauth.lockDelegation.bind(oauth);
        const restricted = await within(() =>
          repos
            .for(SystemRole)
            .query('r')
            .andWhere('r.code=:code', { code: 'limited' })
            .getOneOrFail(),
        );
        const change = async (restore: boolean) =>
          within(async () => {
            if (scenario.includes('-pair-')) {
              // T290 两个管理员分别提交全局角色降权、移除签发组织成员。
              // 每次事务后独立失效缓存，避免把两次管理操作当成原子变更。
              const global = original.find((g) => g.scopeOrgId === null)!;
              const member = original.find((g) => g.scopeOrgId === orgs[0])!;
              const downgrade = () =>
                db.transaction((manager) =>
                  roles.update(
                    [global.id],
                    {
                      roleId: restore ? global.roleId : restricted.id,
                    },
                    manager,
                  ),
                );
              const membership = () =>
                db.transaction(async (manager) => {
                  if (restore) {
                    member.id = await roles.insert(
                      {
                        userId: users[0],
                        roleId: member.roleId,
                        scopeOrgId: member.scopeOrgId,
                      },
                      manager,
                    );
                  } else
                    expect(await roles.remove([member.id], manager)).toBe(1);
                });
              const steps = scenario.endsWith('role-first')
                ? [downgrade, membership]
                : [membership, downgrade];
              const before = await app.get(PermissionService).version(tenantId);
              for (const step of restore ? steps.reverse() : steps) {
                await step();
                await bump();
              }
              expect(await app.get(PermissionService).version(tenantId)).toBe(
                before + 2,
              );
            } else if (scenario.endsWith('-client')) {
              await repos
                .for(OAuthClient)
                .update([created.body.data.id], { enabled: restore });
            } else if (scenario.endsWith('-user')) {
              await repos
                .for(SystemUser)
                .update([users[0]], { enabled: restore });
            } else if (scenario === 'late-role') {
              await repos
                .for(SystemRole)
                .update([original[0]!.roleId], { enabled: restore });
            } else {
              // 全局超管在所有组织有效。模拟仅保留全局普通角色、失去签发组织的成员资格。
              for (const g of original) {
                if (g.scopeOrgId === null)
                  await roles.update([g.id], {
                    roleId: restore ? g.roleId : restricted.id,
                  });
                else if (restore)
                  g.id = await roles.insert({
                    userId: users[0],
                    roleId: g.roleId,
                    scopeOrgId: g.scopeOrgId,
                  });
                else await roles.remove([g.id]);
              }
            }
          });
        if (scenario.startsWith('after-')) {
          await confirm().expect(200);
          try {
            await change(false);
            await bump();
            await expect(request()).rejects.toThrow();
          } finally {
            await change(true);
            await bump();
          }
          if (scenario.endsWith('-client')) bearer = await issue();
          await check(true);
          expect(await usage()).toBe(start + 3);
          continue;
        }
        // 在外部动作的异步上下文之外模拟另一名管理员提交变更。
        let release!: () => void;
        const changed = new Promise<void>((resolve) => {
          release = resolve;
        }).then(() => change(false));
        const barrier = vi
          .spyOn(oauth, 'lockDelegation')
          .mockImplementationOnce(async (identity, manager) => {
            release();
            await changed;
            return lock(identity, manager);
          });
        try {
          const reply = await confirm();
          expect(barrier).toHaveBeenCalledOnce();
          expect([401, 403]).toContain(reply.status);
        } finally {
          barrier.mockRestore();
          await change(true);
          await bump();
        }
        if (scenario === 'late-client') bearer = await issue();
      } else if (scenario === 'version') {
        await post(source + '/update', actor, {
          id,
          version,
          data: { inspector: '已修改' },
        }).expect(200);
        await confirm().expect(409);
      } else if (scenario === 'role') {
        const restricted = await within(() =>
          repos
            .for(SystemRole)
            .query('r')
            .andWhere('r.code=:code', { code: 'limited' })
            .getOneOrFail(),
        );
        try {
          await within(() => roles.update(grantIds, { roleId: restricted.id }));
          await bump();
          await confirm().expect(403);
        } finally {
          for (const g of original)
            await within(() => roles.update([g.id], { roleId: g.roleId }));
          await bump();
        }
      } else if (scenario === 'org') {
        const alt = await within(() =>
          repos
            .for(SystemOrg)
            .query('o')
            .andWhere('o.name=:name', { name: '分厂' })
            .getOneOrFail(),
        );
        const second = await within(() =>
          db.transaction((m) =>
            roles.insert(
              {
                userId: users[0],
                roleId: original[0]!.roleId,
                scopeOrgId: alt.id,
              },
              m,
            ),
          ),
        );
        try {
          await bump();
          const session = await login(0);
          const switched = await http()
            .post('/admin/session/switch-org')
            .set('Origin', 'http://localhost:8848')
            .set('X-Tenant-Code', codes[0])
            .set('Authorization', 'Bearer ' + session)
            .send({ orgId: alt.id })
            .expect(200);
          await confirm(switched.body.data.accessToken).expect(403);
        } finally {
          await within(() => roles.remove([second]));
          await bump();
        }
      } else {
        const grants = await http()
          .get('/admin/oauth/grant/mine')
          .set('Authorization', 'Bearer ' + actor)
          .expect(200);
        const grant = grants.body.data.list.find(
          (g: { clientId: string; active: boolean }) =>
            g.active && g.clientId === oauthClientId,
        );
        const revoke = () =>
          post('oauth/grant/revoke-mine', actor, { id: grant.id }).expect(200);
        if (scenario === 'race') {
          const [res] = await Promise.all([confirm(), revoke()]);
          expect([200, 403]).toContain(res.status);
          await check(res.status === 200);
          expect(await usage()).toBe(start + 3);
          continue;
        }
        if (scenario === 'before-lock') {
          // 初次检查已通过，写事务即将锁定授权。让另一条 HTTP 请求先提交撤权。
          const oauth = app.get(OAuthRuntimeService);
          const lock = oauth.lockDelegation.bind(oauth);
          const barrier = vi
            .spyOn(oauth, 'lockDelegation')
            .mockImplementationOnce(async (identity, manager) => {
              await revoke();
              return lock(identity, manager);
            });
          try {
            await confirm().expect(403);
            expect(barrier).toHaveBeenCalledOnce();
          } finally {
            barrier.mockRestore();
          }
        } else {
          await revoke();
          await confirm().expect(403);
        }
        bearer = await issue();
      }
      await check(false);
      expect(await usage()).toBe(start + 3);
    }
  }
  async function checkInspectionScope(
    id: string,
    instanceId: string,
    inBrowser?: (org: string) => Promise<void>,
  ) {
    const tenantId = tenants[0],
      source = 'equipment/inspection';
    const actor = peerToken;
    const access = [
      'equipment:inspection:page',
      'equipment:inspection:info',
      'equipment:inspection:add',
      'workflow:instance:info',
      'mcp:use',
    ];
    const within = <T>(work: () => Promise<T>) =>
      context.run({ tenantId }, work);
    const bump = () => app.get(PermissionService).bumpVersion(tenantId);
    const { grant, roleId, alt, second } = await within(() =>
      db.transaction(async (manager) => {
        const grant = await repos
          .for(SystemUserRole)
          .query('r', manager)
          .andWhere('r.userId=:id', { id: peerId })
          .getOneOrFail();
        const roleId = await repos.for(SystemRole).insert(
          {
            code: 'inspect' + suffix,
            name: '本组织巡检复核',
            enabled: true,
            allPermissions: false,
            permissions: access,
            dataScope: 'org',
            customOrgIds: [],
          },
          manager,
        );
        const alt = await repos
          .for(SystemOrg)
          .insert({ name: '分厂', enabled: true, parentId: orgs[0] }, manager);
        await repos.for(SystemUserRole).update([grant.id], { roleId }, manager);
        const second = await repos
          .for(SystemUserRole)
          .insert({ userId: peerId, roleId, scopeOrgId: alt }, manager);
        return { grant, roleId, alt, second };
      }),
    );
    await bump();
    try {
      const detail = async () =>
        (await post(source + '/info', actor, { id }).expect(200)).body.data;
      const history = async () =>
        (
          await post('workflow/instance/document', actor, {
            id: instanceId,
          }).expect(200)
        ).body.data.businessSnapshot;
      const template = () =>
        post('task/import/template', actor, { resource: source });
      expect((await detail()).inspector).toBe('复检');
      expect((await history()).inspector).toBe('初检');
      await template().expect(200);
      await post('mcp/config/save', tokens[0], {
        enabled: true,
        blocked: [],
        confirmPermissions: [],
      }).expect(200);
      const client = await post('oauth/client/save', tokens[0], {
        name: '巡检只读',
        enabled: true,
        authMethod: 'none',
        redirectUris: ['https://client.example/callback'],
        scopes: ['equipment:read'],
      }).expect(200);
      oauthClientId = (
        await post('oauth/client/info', tokens[0], {
          id: client.body.data.id,
        }).expect(200)
      ).body.data.clientId;
      const token = (await authorizeOAuth(['equipment:read'], actor)).result
        .body.access_token as string;
      const viaMcp = () =>
        app
          .get(OAuthRuntimeService)
          .withDelegation(token, audience, (identity) =>
            app
              .get(McpService)
              .call(identity, 'equipment.inspection', 'info', { id }),
          );
      expect(await viaMcp()).toMatchObject({ inspector: '复检' });
      const restrict = async (resource: string, field: string) =>
        post('system/role-field/save', tokens[0], {
          roleId,
          changes: [{ resource, field, state: 'hidden', version: 0 }],
        }).expect(200);
      await restrict('equipment:inspection.line', 'result');
      expect((await detail()).children.line[0]).not.toHaveProperty('result');
      expect(await history()).toBeUndefined();
      await restrict('equipment:inspection', 'inspector');
      const list = await post(source + '/page', actor, {}).expect(200);
      expect(list.body.data.list.length).toBeGreaterThan(0);
      expect(
        list.body.data.list.every(
          (r: object) => !Object.hasOwn(r, 'inspector'),
        ),
      ).toBe(true);
      for (const r of [await detail(), await viaMcp()]) {
        expect(r).not.toHaveProperty('inspector');
        expect(r).toHaveProperty('children.line.0.item', '设备外壳');
        expect(r).not.toHaveProperty('children.line.0.result');
      }
      expect(await history()).toBeUndefined();
      expect([400, 403, 404]).toContain((await template()).status);
      await inBrowser?.(alt);
      const switched = await http()
        .post('/admin/session/switch-org')
        .set('Origin', 'http://localhost:8848')
        .set('X-Tenant-Code', codes[0])
        .set('Authorization', 'Bearer ' + actor)
        .send({ orgId: alt })
        .expect(200);
      const other = switched.body.data.accessToken;
      await post(source + '/info', actor, { id }).expect(401);
      await post(source + '/info', other, { id }).expect(404);
      expect(
        (await post(source + '/page', other, {}).expect(200)).body.data.list,
      ).toEqual([]);
      const past = await post('workflow/instance/document', other, {
        id: instanceId,
      });
      expect([200, 403, 404]).toContain(past.status);
      expect(past.body.data?.businessSnapshot).toBeUndefined();
      // T243 同一 PKCE 授权仍绑定签发组织。只替换计费月份，不延长令牌或修改认证时钟。
      const { measureRequests } = await import('./business-probe.js');
      const original = await context.run({ tenantId: '0' }, () =>
        repos
          .for(TenantPackage)
          .query('p')
          .andWhere('p.id=:id', { id: packageId })
          .getOneOrFail(),
      );
      const setQuota = (limit: number | null | undefined) =>
        context.run({ tenantId: '0' }, () =>
          repos.for(TenantPackage).update([packageId], {
            quotas:
              limit === undefined
                ? original.quotas
                : Object.assign(new TenantQuotas(), original.quotas, {
                    mcpCallsMonthly: limit,
                  }),
          }),
        );
      const clock = vi.spyOn(
        app.get(McpService) as unknown as { billingMonth: () => string },
        'billingMonth',
      );
      const usage = (tenantId: string, month: string) =>
        context.run(
          { tenantId },
          async () =>
            (
              await repos
                .for(McpUsage)
                .query('u')
                .andWhere('u.month=:month', { month })
                .getOne()
            )?.calls ?? 0,
        );
      const query = async () => {
        const response = await http()
          .post('/mcp')
          .set('Authorization', 'Bearer ' + token)
          .set('Accept', 'application/json, text/event-stream')
          .send({
            jsonrpc: '2.0',
            id: randomUUID(),
            method: 'tools/call',
            params: {
              name: 'get',
              arguments: { resource: 'equipment.inspection', input: { id } },
            },
          });
        if ([401, 403].includes(response.status)) return 'denied';
        expect(response.status).toBe(200);
        const line = response.text
          .split('\n')
          .findLast((s) => s.startsWith('data: '));
        const reply = line ? JSON.parse(line.slice(6)) : response.body;
        if (reply.error) {
          expect(reply.result).toBeUndefined();
          expect(reply.error.code).toBe(-32602);
          return 'hidden';
        }
        const result = reply.result;
        expect(result).toBeDefined();
        if (result.isError) {
          expect(result.structuredContent?.data).toBeUndefined();
          return result.content[0].text.includes('MCP月度调用上限')
            ? 'limited'
            : 'forbidden';
        }
        const row = JSON.parse(result.content[0].text);
        expect(row.id).toBe(id);
        expect(row).not.toHaveProperty('inspector');
        expect(row).not.toHaveProperty('children.line.0.result');
        return 'ok';
      };
      if (!app.getHttpServer().listening) await app.listen(0, '127.0.0.1');
      try {
        await setQuota(1);
        const samples = [];
        for (const month of ['2098-12', '2099-01']) {
          clock.mockReturnValue(month);
          const batch = await measureRequests(db, query, 2);
          expect(batch.results.slice().sort()).toEqual(['limited', 'ok']);
          const retry = await measureRequests(db, query, 1);
          expect(retry.results).toEqual(['limited']);
          expect(await usage(tenantId, month)).toBe(1);
          expect(await usage(tenants[1], month)).toBe(0);
          samples.push({ month, batch, retry });
        }
        await setQuota(3);
        await within(() =>
          repos.for(SystemRole).update([roleId], { permissions: ['mcp:use'] }),
        );
        await bump();
        const forbidden = await measureRequests(db, query, 1);
        expect(forbidden.results).toEqual(['hidden']);
        // 角色失去该资源后工具不再可见，无法进入计费回调。
        expect(await usage(tenantId, '2099-01')).toBe(1);
        await within(() =>
          repos.for(SystemRole).update([roleId], { permissions: [] }),
        );
        await bump();
        const denied = await measureRequests(db, query, 1);
        expect(denied.results).toEqual(['denied']);
        expect(await usage(tenantId, '2099-01')).toBe(1);
        console.log('T243', JSON.stringify({ samples, forbidden, denied }));
      } finally {
        clock.mockRestore();
        await setQuota(undefined);
      }
      await post(source + '/page', other, {}).expect(403);
      await expect(viaMcp()).rejects.toThrow();
    } finally {
      await within(async () => {
        await repos.for(SystemUserRole).remove([second]);
        await repos
          .for(SystemUserRole)
          .update([grant.id], { roleId: grant.roleId });
      });
      await bump();
      peerToken = await login(0, 'peer');
    }
  }
  it.runIf(process.env.JIM_INSPECTION_E2E === '1')(
    'T226 巡检主子表并发编辑、重复删除、编号冲突和批次恢复',
    async () => {
      if (!app.getHttpServer().listening) await app.listen(0, '127.0.0.1');
      const token = tokens[0],
        source = 'equipment/inspection/',
        inspectionNo = randomUUID();
      const send = (action: string, body: object) =>
        post(source + action, token, body);
      const create = async (inspector: string) =>
        (
          await send('add', {
            data: { inspectionNo, inspector, enabled: true },
            children: {
              line: {
                added: [{ clientId: 'original', item: '电机', result: '正常' }],
              },
            },
          }).expect(200)
        ).body.data.id;
      const id = await create('初检');
      const read = async () =>
        (await send('info', { id }).expect(200)).body.data;
      const original = await read();
      const change = (inspector: string) =>
        send('update', {
          id,
          version: original.version,
          data: { inspector },
          children: {
            line: {
              added: [{ clientId: 'new', item: inspector, result: '已检查' }],
            },
          },
        });
      const updates = await Promise.all([change('甲'), change('乙')]);
      expect(updates.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      await change('过期').expect(409);
      const winner = await read();
      expect(winner.children.line).toHaveLength(2);
      expect(winner.children.line).toContainEqual(
        expect.objectContaining({ item: winner.inspector }),
      );
      const remove = (key: string) => send('delete', { ids: [key] });
      await remove(id).expect(200);
      await remove(id).expect(404);
      const recycled = async () =>
        (
          await send('recycle/page', { keyword: inspectionNo }).expect(200)
        ).body.data.list.find((row: { id: string }) => row.id === id);
      const deleted = await recycled();
      const restore = (version: number) =>
        send('restore', { items: [{ id, version }] });
      await restore(winner.version).expect(409);
      const occupied = await create('占号');
      const conflict = await restore(deleted.version).expect(400);
      expect(conflict.body.message).toMatch(/已存在|冲突|占用/);
      expect((await recycled()).version).toBe(deleted.version);
      await send('info', { id }).expect(404);
      await remove(occupied).expect(200);
      await restore(deleted.version).expect(200);
      const restored = await read();
      expect(restored.inspector).toBe(winner.inspector);
      expect(restored.children.line).toHaveLength(2);
      for (const { id: lineId, item, result } of winner.children.line)
        expect(restored.children.line).toContainEqual(
          expect.objectContaining({ id: lineId, item, result }),
        );
      expect((await restore(deleted.version)).status).toBe(404);
    },
    30000,
  );
  let mcpToken = '';
  const mcpCall = (
    resource: string,
    action: string,
    input: Record<string, unknown>,
    requestId = randomUUID(),
  ) =>
    app
      .get(OAuthRuntimeService)
      .withDelegation(mcpToken, audience, (identity) =>
        app.get(McpService).call(identity, resource, action, input, requestId),
      );
  async function parameter() {
    const result = await post('system/parameter/add', tokens[0], {
      data: { key: `mcp.${randomUUID()}`, value: '旧值', description: null },
    }).expect(200);
    return result.body.data as { id: string; version: number };
  }
  it.runIf(process.env.JIM_BUSINESS_BENCH === '1')(
    'T198 isolated business benchmark',
    async () => {
      const { measure } = await import('./business-probe.js');
      const { compareBusiness } =
        await import('../src/scripts/business-metrics.js');
      // 并发时共用稳定的本机监听端口，避免 Supertest 单个请求结束时关闭临时监听。
      if (
        (process.env.JIM_BUSINESS_PAIRS === '1' ||
          process.env.JIM_BUSINESS_LEVELS === '1') &&
        !app.getHttpServer().listening
      )
        await app.listen(0, '127.0.0.1');
      await setupMcpQuery();
      for (let i = 0; i < 20; i++) await parameter();
      const page = (path: string, size: number) => async () => {
        const res = await post(path + '/page', tokens[0], {
          page: 1,
          size,
        }).expect(200);
        expect(res.body.code).toBe(1000);
        if (path === 'system/parameter')
          expect(res.body.data.list).toHaveLength(size);
      };
      const queryMcp = async () => {
        const res = await http()
          .post('/mcp')
          .set('Authorization', 'Bearer ' + mcpToken)
          .set('Accept', 'application/json, text/event-stream')
          .send({
            jsonrpc: '2.0',
            id: randomUUID(),
            method: 'tools/call',
            params: {
              name: 'query',
              arguments: {
                resource: 'system.parameter',
                input: { page: 1, size: 5 },
              },
            },
          })
          .expect(200);
        const event = res.text
          .split('\n')
          .findLast((line) => line.startsWith('data: '));
        const message = event ? JSON.parse(event.slice(6)) : res.body;
        expect(JSON.parse(message.result.content[0].text).list).toHaveLength(5);
      };
      const list = page('system/parameter', 20);
      const tasks = page('workflow/task', 20);
      const { measurePairs, measureLevels } =
        await import('./business-probe.js');
      const stats = {
        scope: 'isolated-business-v1',
        crudOne: await measure(db, page('system/parameter', 1)),
        crudPage: await measure(db, list),
        workflow: await measure(db, tasks),
        mcp: await measure(db, queryMcp),
        login: await measure(db, () => login(0, 'peer'), 3),
        ...(process.env.JIM_BUSINESS_LEVELS === '1'
          ? { levels: await measureLevels(db, queryMcp) }
          : {}),
        ...(process.env.JIM_BUSINESS_PAIRS === '1'
          ? {
              pairs: {
                crudPage: await measurePairs(db, list),
                workflow: await measurePairs(db, tasks),
                mcp: await measurePairs(db, queryMcp),
              },
            }
          : {}),
      };
      process.stdout.write('JIM_BUSINESS ' + JSON.stringify(stats) + '\n');
      expect(compareBusiness(stats, stats).valid).toBe(true);
      // 此夹具涵盖新月份首次记账，审计事件不能逐条回读。
      expect(stats.mcp.maxQueries).toBeLessThanOrEqual(24);
      if (stats.levels) {
        const grants = await http()
          .get('/admin/oauth/grant/mine')
          .set('Authorization', 'Bearer ' + tokens[0])
          .expect(200);
        const grant = grants.body.data.list.find(
          (g: { clientId: string }) => g.clientId === oauthClientId,
        );
        await post('oauth/grant/revoke-mine', tokens[1], {
          id: grant.id,
        }).expect(404);
        await post('oauth/grant/revoke-mine', tokens[0], {
          id: grant.id,
        }).expect(200);
        await Promise.all(
          Array.from({ length: 10 }, () =>
            http()
              .post('/mcp')
              .set('Authorization', 'Bearer ' + mcpToken)
              .set('Accept', 'application/json, text/event-stream')
              .send({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/list' })
              .expect(401),
          ),
        );
      }
    },
    process.env.JIM_BUSINESS_LEVELS === '1' ? 150000 : 60000,
  );
  it.runIf(process.env.JIM_BUSINESS_WINDOWS === '1')(
    'T229 MCP 跨窗口限流、用量核账、连接释放与撤权',
    async () => {
      const { measureWindows } = await import('./business-probe.js');
      if (!app.getHttpServer().listening) await app.listen(0, '127.0.0.1');
      await setupMcpQuery();
      const month = new Date().toISOString().slice(0, 7);
      const calls = () =>
        context.run(
          { tenantId: tenants[0] },
          async () =>
            (
              await repos
                .for(McpUsage)
                .query('u')
                .andWhere('u.month=:month', { month })
                .getOne()
            )?.calls ?? 0,
        );
      const request = async () => {
        const res = await http()
          .post('/mcp')
          .set('Authorization', 'Bearer ' + mcpToken)
          .set('Accept', 'application/json, text/event-stream')
          .send({
            jsonrpc: '2.0',
            id: randomUUID(),
            method: 'tools/call',
            params: {
              name: 'query',
              arguments: {
                resource: 'system.parameter',
                input: { page: 1, size: 5 },
              },
            },
          });
        if (res.status === 429 && res.body.error === 'rate_limit_exceeded')
          return 'limited';
        if (res.status === 401 && res.body.error === 'invalid_token')
          return 'denied';
        if (res.status !== 200) return 'failed';
        const line = res.text
          .split('\n')
          .findLast((s) => s.startsWith('data: '));
        const reply = line ? JSON.parse(line.slice(6)) : res.body;
        return !reply.result?.isError &&
          Array.isArray(JSON.parse(reply.result.content[0].text).list)
          ? 'success'
          : 'failed';
      };
      const before = await calls();
      const windows = await measureWindows(db, request);
      const grants = await http()
        .get('/admin/oauth/grant/mine')
        .set('Authorization', 'Bearer ' + tokens[0])
        .expect(200);
      const grant = grants.body.data.list.find(
        (g: { clientId: string }) => g.clientId === oauthClientId,
      );
      await post('oauth/grant/revoke-mine', tokens[0], { id: grant.id }).expect(
        200,
      );
      const revoked = await Promise.all(Array.from({ length: 5 }, request));
      const billed = (await calls()) - before;
      const denied = revoked.filter((v) => v === 'denied').length;
      process.stdout.write(
        'JIM_WINDOWS ' + JSON.stringify({ windows, denied, billed }) + '\n',
      );
      expect(new Date().toISOString().slice(0, 7)).toBe(month);
      expect(denied).toBe(5);
      for (const sample of windows) {
        expect(sample).toMatchObject({
          success: 60,
          limited: 5,
          denied: 0,
          failed: 0,
          unreleased: 0,
        });
        expect(sample.maxQueries).toBeLessThanOrEqual(24);
      }
      expect(billed).toBe(windows.reduce((sum, w) => sum + w.success, 0));
    },
    210000,
  );
  it.runIf(process.env.JIM_BUSINESS_BOUNDARY === '1')(
    'T236 MCP跨月末次额度、重试和撤权竞争',
    async () => {
      const { measure } = await import('./business-probe.js');
      await setupMcpQuery();
      const month = '2099-12',
        next = '2100-01';
      const original = await context.run({ tenantId: '0' }, () =>
        repos
          .for(TenantPackage)
          .query('p')
          .andWhere('p.id=:id', { id: packageId })
          .getOneOrFail(),
      );
      const usage = (tenantId: string, targetMonth = month) =>
        context.run(
          { tenantId },
          async () =>
            (
              await repos
                .for(McpUsage)
                .query('u')
                .andWhere('u.month=:month', { month: targetMonth })
                .getOne()
            )?.calls ?? 0,
        );
      const setLimit = (limit: number | null) =>
        context.run({ tenantId: '0' }, () =>
          repos.for(TenantPackage).update([packageId], {
            quotas: Object.assign(new TenantQuotas(), original.quotas, {
              mcpCallsMonthly: limit,
            }),
          }),
        );

      const runners = new Set<ReturnType<DataSource['createQueryRunner']>>();
      const old = await usage(tenants[0]),
        fresh = await usage(tenants[0], next);
      expect([old, fresh]).toEqual([0, 0]);
      try {
        await setLimit(1);
        // 仅在受权回调内部控制 Date，避免伪造或延长令牌有效期。
        const sample = await app
          .get(OAuthRuntimeService)
          .withDelegation(mcpToken, audience, async (identity) => {
            const budget = () => app.get(McpService).budget(identity);
            let index = 0;
            vi.useFakeTimers({ toFake: ['Date'] });
            try {
              return await measure(
                db,
                async () => {
                  vi.setSystemTime(
                    new Date(
                      index++ === 0
                        ? '2099-12-31T23:59:59.999Z'
                        : '2100-01-01T00:00:00.000Z',
                    ),
                  );
                  const result = await Promise.allSettled([budget(), budget()]);
                  expect(
                    result.filter((r) => r.status === 'fulfilled'),
                  ).toHaveLength(1);
                  const error = result.find((r) => r.status === 'rejected');
                  expect(error?.reason.message).toContain('MCP月度调用上限');
                  await expect(budget()).rejects.toThrow('MCP月度调用上限');
                },
                2,
                runners,
              );
            } finally {
              vi.useRealTimers();
            }
          });
        expect(runners.size).toBeGreaterThan(0);
        expect([...runners].every((r) => r.isReleased)).toBe(true);
        for (const bucket of [month, next]) {
          expect(await usage(tenants[0], bucket)).toBe(1);
          expect(await usage(tenants[1], bucket)).toBe(0);
        }
        await setLimit(null);
        const grants = await http()
          .get('/admin/oauth/grant/mine')
          .set('Authorization', 'Bearer ' + tokens[0])
          .expect(200);
        const grant = grants.body.data.list.find(
          (g: { clientId: string }) => g.clientId === oauthClientId,
        );

        const query = async () => {
          const r = await http()
            .post('/mcp')
            .set('Authorization', 'Bearer ' + mcpToken)
            .set('Accept', 'application/json, text/event-stream')
            .send({
              jsonrpc: '2.0',
              id: randomUUID(),
              method: 'tools/call',
              params: { name: 'list_resources', arguments: {} },
            });
          if (r.status === 401) {
            expect(r.body.error).toBe('invalid_token');
            return 'denied';
          }
          expect(r.status).toBe(200);
          const line = r.text
            .split('\n')
            .findLast((s) => s.startsWith('data: '));
          const reply = line ? JSON.parse(line.slice(6)) : r.body;
          expect(reply.result).toBeDefined();
          expect(reply.result.isError).not.toBe(true);
          return 'success';
        };
        const [raced] = await Promise.all([
          Promise.all([query(), query()]),
          post('oauth/grant/revoke-mine', tokens[0], { id: grant.id }).expect(
            200,
          ),
        ]);
        const after = await Promise.all([query(), query()]);
        expect(after).toEqual(['denied', 'denied']);
        process.stdout.write(
          'JIM_BOUNDARY ' +
            JSON.stringify({ sample, runners: runners.size, raced, after }) +
            '\n',
        );
      } finally {
        await context.run({ tenantId: '0' }, () =>
          repos
            .for(TenantPackage)
            .update([packageId], { quotas: original.quotas }),
        );
      }
    },
    30000,
  );
  async function setupMcpQuery() {
    // 各场景创建独立客户端，但共用同一用户。只隔离本测试用户上一场景的分钟计数。
    const digest = createHash('sha256')
      .update(stableStringify(users[0]))
      .digest('hex');
    await redis.del(
      TEST_REDIS_PREFIX + 't:' + tenants[0] + ':mcp:rate:user:' + digest,
    );
    const challenge = await http().post('/mcp').send({}).expect(401);
    expect(challenge.headers['www-authenticate']).toContain(
      'resource_metadata',
    );
    const metadata = await http()
      .get('/.well-known/oauth-protected-resource/mcp')
      .expect(200);
    expect(metadata.body.resource).toBe(audience);
    await post('mcp/config/save', tokens[0], {
      enabled: true,
      blocked: [],
      confirmPermissions: [],
    }).expect(200);
    const created = await post('oauth/client/save', tokens[0], {
      name: 'MCP测试客户端',
      enabled: true,
      authMethod: 'none',
      redirectUris: ['https://client.example/callback'],
      scopes: [
        'system:read',
        'system:write',
        'system:risk',
        'ai:read',
        'order:read',
        'order:risk',
        'workflow:read',
      ],
    }).expect(200);
    const info = await post('oauth/client/info', tokens[0], {
      id: created.body.data.id,
    }).expect(200);
    oauthClientId = info.body.data.clientId as string;
    mcpToken = (
      await authorizeOAuth([
        'system:read',
        'system:write',
        'system:risk',
        'ai:read',
        'order:read',
        'order:risk',
      ])
    ).result.body.access_token as string;
    await mcpCall('system.parameter', 'page', { page: 1, size: 5 });
  }
  it('MCP资源发现、真实协议工具与原控制器权限/DTO管道', async () => {
    const { first: previousInstanceId, second: currentInstanceId } =
      await prepareComparison('MCP-001');
    const comparisonIds = { previousInstanceId, currentInstanceId };
    await setupMcpQuery();
    const result = await http()
      .post('/mcp')
      .set('Authorization', `Bearer ${mcpToken}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'query',
          arguments: {
            resource: 'system.parameter',
            input: { page: 1, size: 5 },
          },
        },
      })
      .expect(200);
    const message = result.text.includes('data: ')
      ? JSON.parse(
          result.text
            .split('\n')
            .filter((line) => line.startsWith('data: '))
            .at(-1)!
            .slice(6),
        )
      : result.body;
    expect(message.result?.isError).not.toBe(true);
    expect(JSON.parse(message.result.content[0].text)).toHaveProperty('list');
    const protocolRequest = async (
      method: string,
      params: object = {},
      bearer = mcpToken,
    ) => {
      const reply = await http()
        .post('/mcp')
        .set('Authorization', `Bearer ${bearer}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: randomUUID(), method, params })
        .expect(200);
      const event = reply.text
        .split('\n')
        .findLast((line) => line.startsWith('data: '));
      return event ? JSON.parse(event.slice(6)) : reply.body;
    };
    const available = await protocolRequest('tools/list');
    const names = available.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('query');
    expect(names).not.toContain('workflow.compare_submissions');
    const discovered = await protocolRequest('tools/call', {
      name: 'list_resources',
      arguments: {},
    });
    expect(discovered.result.structuredContent.data).toEqual(
      JSON.parse(discovered.result.content[0].text),
    );
    expect(JSON.parse(discovered.result.content[0].text).resources).toContain(
      'system.parameter',
    );
    expect(discovered.result.structuredContent.data.review).toBeUndefined();
    const review = (
      await protocolRequest('tools/call', {
        name: 'list_resources',
        arguments: { review: true },
      })
    ).result.structuredContent.data.review;
    expect(review).toContainEqual(
      expect.objectContaining({
        resource: 'system.parameter',
        action: 'page',
        classification: 'inferred',
      }),
    );
    expect(
      review.every((a: { resource: string }) =>
        discovered.result.structuredContent.data.resources.includes(a.resource),
      ),
    ).toBe(true);
    const concreteResources = await protocolRequest('resources/list');
    expect(concreteResources.result.resources).toEqual([]);
    const templates = await protocolRequest('resources/templates/list');
    expect(templates.result.resourceTemplates).toContainEqual(
      expect.objectContaining({ uriTemplate: 'jim-admin://schema/{resource}' }),
    );
    const defaultQuery = await protocolRequest('tools/call', {
      name: 'query',
      arguments: { resource: 'system.parameter' },
    });
    expect(defaultQuery.result.isError).not.toBe(true);
    expect(JSON.parse(defaultQuery.result.content[0].text)).toHaveProperty(
      'list',
    );
    const uri = 'jim-admin://schema/system.parameter';
    const schema = await protocolRequest('resources/read', { uri });
    expect(schema.result.contents[0]).toMatchObject({
      uri,
      mimeType: 'application/json',
    });
    expect(JSON.parse(schema.result.contents[0].text)).toMatchObject({
      resource: 'system.parameter',
    });
    const hidden = await protocolRequest('resources/read', {
      uri: 'jim-admin://schema/mcp.operation',
    });
    expect(hidden.error).toBeDefined();
    expect(hidden.result).toBeUndefined();
    const compare = 'workflow.compare_submissions';
    const restricted = (await authorizeOAuth(['workflow:read'])).result.body
      .access_token as string;
    const denied = await protocolRequest(
      'tools/call',
      { name: compare, arguments: comparisonIds },
      restricted,
    );
    expect(denied.result.isError).toBe(true);
    expect(denied.result.structuredContent?.data).toBeUndefined();
    const readToken = (await authorizeOAuth(['workflow:read', 'order:read']))
      .result.body.access_token as string;
    const readTools = await protocolRequest('tools/list', {}, readToken);
    const readNames = readTools.result.tools.map(
      (t: { name: string }) => t.name,
    );
    expect(readNames).toContain(compare);
    expect(readNames).not.toContain('delete');
    const compared = await protocolRequest(
      'tools/call',
      { name: compare, arguments: comparisonIds },
      readToken,
    );
    expect(compared.result.structuredContent.data.changes).toContainEqual({
      field: 'qty',
      previous: '3',
      current: '9',
    });
    // T133 同一对送审快照，交替采样；只记录响应字节与本地耗时，不输出单据内容。
    const generic = (id: string, bearer = readToken) =>
      protocolRequest(
        'tools/call',
        {
          name: 'invoke_action',
          arguments: {
            resource: 'workflow.instance',
            action: 'document',
            input: { id },
          },
        },
        bearer,
      );
    expect(
      (await generic(comparisonIds.currentInstanceId, restricted)).result
        .isError,
    ).toBe(true);
    const times = { generic: [] as number[], specialized: [] as number[] };
    let bytes = 0,
      compact = 0;
    for (let round = 0; round < 3; round++) {
      const baseline = async () => {
        const start = performance.now();
        const a = await generic(comparisonIds.previousInstanceId),
          b = await generic(comparisonIds.currentInstanceId);
        times.generic.push(Math.round(performance.now() - start));
        bytes +=
          Buffer.byteLength(JSON.stringify(a)) +
          Buffer.byteLength(JSON.stringify(b));
        const left = a.result.structuredContent.data.businessSnapshot,
          right = b.result.structuredContent.data.businessSnapshot;
        return Object.keys(left)
          .filter(
            (k) =>
              k !== '_reviewLines' &&
              Object.hasOwn(right, k) &&
              left[k] !== right[k],
          )
          .map((field) => ({
            field,
            previous: left[field],
            current: right[field],
          }));
      };
      const dedicated = async () => {
        const start = performance.now();
        const result = await protocolRequest(
          'tools/call',
          { name: compare, arguments: comparisonIds },
          readToken,
        );
        times.specialized.push(Math.round(performance.now() - start));
        compact += Buffer.byteLength(JSON.stringify(result));
        return result.result.structuredContent.data.changes;
      };
      if (round % 2) expect(await dedicated()).toEqual(await baseline());
      else expect(await baseline()).toEqual(await dedicated());
    }
    expect(compact).toBeLessThan(bytes);
    if (process.env.JIM_MCP_BENCH === '1')
      process.stdout.write(
        'T133 ' + JSON.stringify({ times, bytes, compact }) + '\n',
      );
    const reversed = await protocolRequest(
      'tools/call',
      {
        name: compare,
        arguments: {
          previousInstanceId: comparisonIds.currentInstanceId,
          currentInstanceId: comparisonIds.previousInstanceId,
        },
      },
      readToken,
    );
    expect(reversed.result.isError).toBe(true);
    const id = await context.run(
      { tenantId: tenants[0], userId: users[0], orgId: orgs[0] },
      () =>
        db.transaction((manager) =>
          repos
            .for(TestEntity)
            .insert(
              { orderNo: 'T132-TEST', unitPrice: '2.50', qty: 3, state: '1' },
              manager,
            ),
        ),
    );
    const analytics = async (name: string, args: object, bearer = readToken) =>
      (await protocolRequest('tools/call', { name, arguments: args }, bearer))
        .result;
    const order = { resource: 'order.test' };
    expect(readNames).toContain('data.aggregate');
    expect(
      (
        await analytics('permission.explain', {
          ...order,
          action: 'page',
          field: 'qty',
        })
      ).structuredContent.data,
    ).toMatchObject({ allowed: true, queryable: true, actionOnly: true });
    expect(
      (
        await analytics(
          'permission.explain',
          { ...order, action: 'page' },
          restricted,
        )
      ).structuredContent.data,
    ).toEqual({ allowed: false, reason: 'not_visible' });
    const grouped = await analytics('data.aggregate', {
      ...order,
      groupBy: 'state',
      sum: 'qty',
      eq: { qty: 3 },
    });
    expect(grouped.structuredContent.data.groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          bucket: '1',
          count: expect.any(Number),
          sum: expect.any(String),
        }),
      ]),
    );
    expect(
      (await analytics('data.aggregate', { ...order, day: true }))
        .structuredContent.data.groups.length,
    ).toBeGreaterThan(0);
    expect(
      (await analytics('data.aggregate', { ...order, groupBy: 'orderNo' }))
        .isError,
    ).toBe(true);
    expect((await analytics('data.aggregate', order, restricted)).isError).toBe(
      true,
    );
    expect(readNames).toContain('workflow.analyze_bottlenecks');
    expect(
      (await analytics('workflow.analyze_bottlenecks', { days: 7 }))
        .structuredContent.data,
    ).toMatchObject({ scope: 'mine', nodes: expect.any(Array) });
    const submitToken = mcpToken;
    const resource = 'order.test';
    const preview = {
      name: 'workflow.preview_submission',
      arguments: { resource, id },
    };
    expect(readNames).not.toContain(preview.name);
    const response = await protocolRequest('tools/call', preview, submitToken);
    const plan = response.result.structuredContent.data;
    expect(plan).toMatchObject({
      id,
      version: 1,
      requiresConfirmation: true,
      previewDigest: expect.any(String),
    });
    const { definitionId, version, previewDigest } = plan;
    const request = {
      name: 'workflow.request_submission',
      arguments: {
        id,
        version,
        definitionId,
        resource,
        previewDigest,
        requestId: randomUUID(),
      },
    };
    const send = (args: object) =>
      protocolRequest('tools/call', args, submitToken);
    expect(
      (
        await send({
          ...request,
          arguments: { ...request.arguments, version: 2 },
        })
      ).result.isError,
    ).toBe(true);
    expect(
      (
        await send({
          name: 'invoke_action',
          arguments: {
            resource,
            action: 'submit',
            input: { id, version, definitionId },
            requestId: randomUUID(),
          },
        })
      ).result.isError,
    ).toBe(true);
    const assistant = await reviewWorkflow(
      async (name, args) => (await send({ name, arguments: args })).result,
      async ({ data }) => ({ summary: String(data.qty), questions: [] }),
      { resource, id },
      { fields: ['qty'], when: { field: 'qty', equals: 3 } },
    );
    if (assistant.state !== 'human_review') throw Error('未到人工复核');
    expect(assistant.advice.summary).toBe('3');
    const receipt = await assistant.requestConfirmation({
      reviewedDigest: previewDigest,
      requestId: request.arguments.requestId,
    });
    expect(receipt.status).toBe('pending');
    expect(
      (await send(request)).result.structuredContent.data.operationId,
    ).toBe(receipt.operationId);
    const submissionInfo = async () =>
      (await post('order/test/info', tokens[0], { id }).expect(200)).body.data;
    expect((await submissionInfo()).version).toBe(1);
    await post('mcp/operation/decide', tokens[0], {
      id: receipt.operationId,
      approve: true,
    }).expect(200);
    expect((await submissionInfo()).approvalStatus).toBe('running');
    expect(await receipt.statusCheck()).toMatchObject({
      operationId: receipt.operationId,
    });
    expect(
      (await send(request)).result.structuredContent.data.operationId,
    ).toBe(receipt.operationId);
    await expect(
      mcpCall('system.parameter', 'add', { data: { key: '', value: 1 } }),
    ).rejects.toThrow();
    await expect(mcpCall('mcp.operation', 'decide', {})).rejects.toThrow();
    await http()
      .post('/mcp')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({})
      .expect(401);
    await http()
      .post('/mcp')
      .set('Authorization', `Bearer ${mcpToken}`)
      .set('Origin', 'https://evil.example')
      .send({})
      .expect(403);
  }, 20000);
  it('MCP月度额度在真实工具入口计数，零额度、并发上限、失败调用及租户/月隔离生效', async () => {
    const current = new Date();
    const month = current.toISOString().slice(0, 7);
    const previousMonth = new Date(
      Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 1, 1),
    )
      .toISOString()
      .slice(0, 7);
    const original = await context.run({ tenantId: '0' }, () =>
      repos
        .for(TenantPackage)
        .query('p')
        .andWhere('p.id=:id', { id: packageId })
        .getOneOrFail(),
    );
    const usage = (tenantId: string, targetMonth = month) =>
      context.run(
        { tenantId },
        async () =>
          (
            await repos
              .for(McpUsage)
              .query('u')
              .andWhere('u.month=:month', { month: targetMonth })
              .getOne()
          )?.calls ?? 0,
      );
    const setLimit = (limit: number | null) =>
      context.run({ tenantId: '0' }, () =>
        repos.for(TenantPackage).update([packageId], {
          quotas: Object.assign(new TenantQuotas(), original.quotas, {
            mcpCallsMonthly: limit,
          }),
        }),
      );
    const send = async (name = 'list_resources', args = {}) => {
      const result = await http()
        .post('/mcp')
        .set('Authorization', `Bearer ${mcpToken}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: randomUUID(),
          method: 'tools/call',
          params: { name, arguments: args },
        })
        .expect(200);
      const message = result.text.includes('data: ')
        ? JSON.parse(
            result.text
              .split('\n')
              .filter((line) => line.startsWith('data: '))
              .at(-1)!
              .slice(6),
          )
        : result.body;
      return message.result as {
        isError?: boolean;
        content: { text: string }[];
      };
    };
    const before = await usage(tenants[0]);
    const otherBefore = await usage(tenants[1]);
    try {
      await context.run({ tenantId: tenants[0] }, () =>
        repos.for(McpUsage).insert({ month: previousMonth, calls: 9999 }),
      );
      await setLimit(0);
      const denied = await send();
      expect(denied.isError).toBe(true);
      expect(denied.content[0].text).toContain('MCP月度调用上限');
      expect(await usage(tenants[0])).toBe(before);
      await setLimit(null);
      expect((await send()).isError).not.toBe(true);
      expect(await usage(tenants[0])).toBe(before + 1);
      await setLimit(before + 2);
      const concurrent = await Promise.all([send(), send()]);
      expect(
        concurrent.filter((result) => result.isError !== true),
      ).toHaveLength(1);
      expect(
        concurrent.filter((result) => result.isError === true),
      ).toHaveLength(1);
      expect(await usage(tenants[0])).toBe(before + 2);
      await setLimit(null);
      const failed = await send('query', {
        resource: 'missing.resource',
        input: {},
      });
      expect(failed.isError).toBe(true);
      expect(await usage(tenants[0])).toBe(before + 3);
      expect(await usage(tenants[0], previousMonth)).toBe(9999);
      expect(await usage(tenants[1])).toBe(otherBefore);
    } finally {
      await context.run({ tenantId: '0' }, () =>
        repos
          .for(TenantPackage)
          .update([packageId], { quotas: original.quotas }),
      );
    }
  });

  it('MCP新版URL询问只引导后台，伪造客户端accept不能执行', async () => {
    const target = await parameter(),
      requestId = randomUUID();
    const requestBody = (responses?: object) => ({
      jsonrpc: '2.0',
      id: 71,
      method: 'tools/call',
      params: {
        name: 'delete',
        arguments: {
          resource: 'system.parameter',
          input: { ids: [target.id] },
          requestId,
        },
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': {
            name: '验收替身',
            version: '1',
          },
          'io.modelcontextprotocol/clientCapabilities': {
            elicitation: { url: {} },
          },
        },
        ...(responses ? { inputResponses: responses } : {}),
      },
    });
    const send = (body: object) =>
      http()
        .post('/mcp')
        .set('Authorization', `Bearer ${mcpToken}`)
        .set('Accept', 'application/json, text/event-stream')
        .set('MCP-Protocol-Version', '2026-07-28')
        .set('Mcp-Method', 'tools/call')
        .set('Mcp-Name', 'delete')
        .send(body);
    const first = await send(requestBody());
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.result?.resultType).toBe('input_required');
    expect(first.body.result?.inputRequests?.confirm).toBeDefined();
    await send(requestBody({ confirm: { action: 'accept' } })).expect(200);
    await post('system/parameter/info', tokens[0], { id: target.id }).expect(
      200,
    );
  });
  it('MCP低风险写入同事务登记、同键重试只返回回执且不重复写', async () => {
    const key = randomUUID(),
      input = {
        data: {
          key: `mcp.${randomUUID()}`,
          value: '不可重复',
          description: null,
        },
      };
    const first = await mcpCall('system.parameter', 'add', input, key);
    expect(first).toMatchObject({
      status: 'succeeded',
      result: { completed: true },
    });
    expect(await mcpCall('system.parameter', 'add', input, key)).toEqual(first);
    await expect(
      mcpCall(
        'system.parameter',
        'add',
        { ...input, data: { ...input.data, value: '篡改' } },
        key,
      ),
    ).rejects.toThrow();
  });
  it('MCP高风险待确认、异人/跨租户拒绝，本人确认一次执行', async () => {
    const target = await parameter();
    const pending = (await mcpCall('system.parameter', 'delete', {
      ids: [target.id],
    })) as { operationId: string; status: string };
    expect(pending.status).toBe('pending');
    const operationList = await post('mcp/operation-list/page', tokens[0], {
      keyword: 'system.parameter',
      eq: { action: 'delete' },
      page: 1,
      size: 1,
    }).expect(200);
    expect(operationList.body.data.total).toBeGreaterThan(0);
    expect(operationList.body.data.list).toHaveLength(1);
    expect(operationList.body.data.list[0].id).toBe(pending.operationId);
    expect(operationList.body.data.list[0].status).toBe('pending');
    for (const field of [
      'payloadCipher',
      'receipt',
      'grantId',
      'requestHash',
      'digest',
    ])
      expect(operationList.body.data.list[0]).not.toHaveProperty(field);
    await post('mcp/operation-list/info', tokens[1], {
      id: pending.operationId,
    }).expect(404);
    await post('mcp/operation-list/page', limitedToken, {}).expect(403);
    await http()
      .get('/admin/mcp/operation/mine')
      .set('Authorization', `Bearer ${limitedToken}`)
      .expect(200);
    const otherOperations = await post(
      'mcp/operation-list/page',
      tokens[1],
      {},
    ).expect(200);
    expect(otherOperations.body.data.total).toBe(0);
    await post('mcp/operation-list/update', tokens[0], {}).expect(404);
    await post('system/parameter/info', tokens[0], { id: target.id }).expect(
      200,
    );
    await post('mcp/operation/decide', limitedToken, {
      id: pending.operationId,
      approve: true,
    }).expect(404);
    await post('mcp/operation/decide', tokens[1], {
      id: pending.operationId,
      approve: true,
    }).expect(404);
    const confirms = await Promise.all([
      post('mcp/operation/decide', tokens[0], {
        id: pending.operationId,
        approve: true,
      }),
      post('mcp/operation/decide', tokens[0], {
        id: pending.operationId,
        approve: true,
      }),
    ]);
    expect(confirms.some((result) => result.status === 200)).toBe(true);
    expect(confirms.every((result) => [200, 409].includes(result.status))).toBe(
      true,
    );
    await post('system/parameter/info', tokens[0], { id: target.id }).expect(
      404,
    );
    const repeat = await post('mcp/operation/decide', tokens[0], {
      id: pending.operationId,
      approve: true,
    }).expect(200);
    expect(repeat.body.data.status).toBe('succeeded');
  });
  it('MCP目标版本变化/过期/拒绝均不能继续执行', async () => {
    const target = await parameter();
    const pending = (await mcpCall('system.parameter', 'delete', {
      ids: [target.id],
    })) as { operationId: string };
    await post('system/parameter/update', tokens[0], {
      id: target.id,
      version: target.version,
      data: { value: '已更新' },
    }).expect(200);
    await post('mcp/operation/decide', tokens[0], {
      id: pending.operationId,
      approve: true,
    }).expect(409);
    await post('system/parameter/info', tokens[0], { id: target.id }).expect(
      200,
    );
    const expired = (await mcpCall('system.parameter', 'delete', {
      ids: [target.id],
    })) as { operationId: string };
    await context.run({ tenantId: tenants[0] }, () =>
      repos.for(McpOperation).update([expired.operationId], {
        expiresAt: new Date(Date.now() - 1000),
      }),
    );
    const expiredView = await post('mcp/operation-list/info', tokens[0], {
      id: expired.operationId,
    }).expect(200);
    expect(expiredView.body.data.status).toBe('expired');
    const unchanged = await context.run({ tenantId: tenants[0] }, () =>
      repos
        .for(McpOperation)
        .query('o')
        .andWhere('o.id=:id', { id: expired.operationId })
        .getOneOrFail(),
    );
    expect(unchanged.status).toBe('pending');
    await post('mcp/operation/decide', tokens[0], {
      id: expired.operationId,
      approve: true,
    }).expect(409);
    const rejected = (await mcpCall('system.parameter', 'delete', {
      ids: [target.id],
    })) as { operationId: string };
    await post('mcp/operation/decide', tokens[0], {
      id: rejected.operationId,
      approve: false,
    }).expect(200);
    const denied = await post('mcp/operation/decide', tokens[0], {
      id: rejected.operationId,
      approve: true,
    }).expect(200);
    expect(denied.body.data.status).toBe('rejected');
    await post('system/parameter/info', tokens[0], { id: target.id }).expect(
      200,
    );
  });
  it('MCP服务账号指定真人确认、精确免确认审计提醒与撤销即时生效', async () => {
    const service = await post('oauth/service-account/create', tokens[0], {
        name: 'MCP服务',
        orgId: orgs[0],
      }).expect(200),
      serviceId = service.body.data.id as string;
    await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        const role = await repos
          .for(SystemUserRole)
          .query('r', manager)
          .andWhere('r.userId=:id', { id: users[0] })
          .getOneOrFail();
        await repos
          .for(SystemUserRole)
          .insert(
            { userId: serviceId, roleId: role.roleId, scopeOrgId: orgs[0] },
            manager,
          );
      }),
    );
    const secret = 'b2'.repeat(32),
      created = await post('oauth/client/save', tokens[0], {
        name: 'MCP服务应用',
        enabled: true,
        authMethod: 'client_secret_basic',
        secret,
        redirectUris: ['https://client.example/callback'],
        scopes: ['system:read', 'system:risk'],
        serviceUserId: serviceId,
        serviceOrgId: orgs[0],
      }).expect(200);
    const client = await post('oauth/client/info', tokens[0], {
        id: created.body.data.id,
      }).expect(200),
      clientId = client.body.data.clientId as string;
    const token = await http()
      .post('/oauth/token')
      .auth(clientId, secret)
      .type('form')
      .send({
        grant_type: 'client_credentials',
        scope: 'system:read system:risk',
        resource: audience,
      })
      .expect(200);
    const call = (id: string) =>
      app
        .get(OAuthRuntimeService)
        .withDelegation(token.body.access_token, audience, (identity) =>
          app
            .get(McpService)
            .call(
              identity,
              'system.parameter',
              'delete',
              { ids: [id] },
              randomUUID(),
            ),
        );
    const target = await parameter();
    await expect(call(target.id)).rejects.toThrow('审批人');
    await post('mcp/config/delegation', tokens[0], {
      clientId,
      approverId: users[0],
    }).expect(200);
    const pending = (await call(target.id)) as {
      status: string;
      operationId: string;
    };
    expect(pending.status).toBe('pending');
    await post('mcp/operation/decide', tokens[0], {
      id: pending.operationId,
      approve: true,
    }).expect(200);
    await post('mcp/config/delegation', tokens[0], {
      clientId,
      approverId: users[0],
      permission: 'system:parameter:delete',
      enabled: true,
    }).expect(200);
    const exemptTarget = await parameter(),
      executed = (await call(exemptTarget.id)) as {
        status: string;
        operationId: string;
      };
    expect(executed.status).toBe('succeeded');
    const notice = await context.run({ tenantId: tenants[0] }, () =>
      repos
        .for(NotifyMessage)
        .query('n')
        .andWhere('n.eventKey=:key', {
          key: `mcp-exempt:${executed.operationId}`,
        })
        .getOne(),
    );
    expect(notice?.recipientId).toBe(users[0]);
    await post('mcp/config/delegation', tokens[0], {
      clientId,
      approverId: users[0],
      permission: 'system:parameter:delete',
      enabled: false,
    }).expect(200);
    const next = await parameter();
    expect(await call(next.id)).toMatchObject({ status: 'pending' });
    await post('system/parameter/info', tokens[0], { id: next.id }).expect(200);
  }, 20000);
  it('MCP策略关闭和追加确认实时生效，不能由工具移除风险', async () => {
    const settings = async () =>
      (
        await http()
          .get('/admin/mcp/config')
          .set('Authorization', `Bearer ${tokens[0]}`)
          .expect(200)
      ).body.data;
    const catalog = await settings();
    expect(catalog.writePermissions).toEqual(
      expect.arrayContaining([
        'system:parameter:add',
        'system:parameter:delete',
      ]),
    );
    expect(catalog.writePermissions).not.toContain('system:parameter:info');
    expect(catalog.writePermissions).not.toContain('mcp:config:update');
    expect(catalog.defaultConfirmPermissions).toContain(
      'system:parameter:delete',
    );
    expect(catalog.defaultConfirmPermissions).not.toContain(
      'system:parameter:add',
    );
    await post('mcp/config/save', tokens[0], {
      enabled: true,
      blocked: [],
      confirmPermissions: ['system:parameter:add'],
    }).expect(200);
    expect((await settings()).confirmPermissions).toEqual([
      'system:parameter:add',
    ]);
    const pending = (await mcpCall('system.parameter', 'add', {
      data: { key: `mcp.${randomUUID()}`, value: '需确认' },
    })) as { operationId: string; status: string };
    expect(pending.status).toBe('pending');
    await post('mcp/config/save', tokens[0], {
      enabled: true,
      blocked: ['system'],
      confirmPermissions: [],
    }).expect(200);
    await post('mcp/operation/decide', tokens[0], {
      id: pending.operationId,
      approve: true,
    }).expect(403);
    await expect(mcpCall('system.parameter', 'page', {})).rejects.toThrow();
    await post('mcp/config/save', tokens[0], {
      enabled: true,
      blocked: [],
      confirmPermissions: [],
    }).expect(200);
  });
  it('MCP准入、字段隐藏和本人数据范围与后台一致，收回准入立即拒绝', async () => {
    const codes = [
      'system:parameter:page',
      'system:parameter:info',
      'form:submission:page',
    ];
    const roleId = await context.run({ tenantId: tenants[0] }, async () => {
      const role = await repos
        .for(SystemRole)
        .query('r')
        .andWhere('r.code=:code', { code: 'limited' })
        .getOneOrFail();
      await repos.for(SystemRole).update([role.id], { permissions: codes });
      await repos.for(SystemRoleField).insert({
        roleId: role.id,
        resource: 'system:parameter',
        field: 'value',
        state: 'hidden',
        mask: null,
      });
      await app.get(PermissionService).bumpVersion(tenants[0]);
      return role.id;
    });
    const created = await post('oauth/client/save', tokens[0], {
      name: '受限MCP应用',
      enabled: true,
      authMethod: 'none',
      redirectUris: ['https://client.example/callback'],
      scopes: ['system:read', 'form:read'],
    }).expect(200);
    oauthClientId = (
      await post('oauth/client/info', tokens[0], {
        id: created.body.data.id,
      }).expect(200)
    ).body.data.clientId as string;
    const token = (
      await authorizeOAuth(['system:read', 'form:read'], limitedToken)
    ).result.body.access_token as string;
    const call = (resource: string, action: string, input = {}) =>
      app
        .get(OAuthRuntimeService)
        .withDelegation(token, audience, (identity) =>
          app.get(McpService).call(identity, resource, action, input),
        );
    await expect(call('system.parameter', 'page')).rejects.toThrow();
    await context.run({ tenantId: tenants[0] }, async () => {
      await repos
        .for(SystemRole)
        .update([roleId], { permissions: [...codes, 'mcp:use'] });
      await app.get(PermissionService).bumpVersion(tenants[0]);
    });
    const target = await parameter(),
      row = await call('system.parameter', 'info', { id: target.id });
    const restrictedOperations = await post(
      'mcp/operation-list/page',
      limitedToken,
      {},
    ).expect(200);
    expect(restrictedOperations.body.data.total).toBe(0);
    const assigned = (await mcpCall('system.parameter', 'delete', {
      ids: [target.id],
    })) as { operationId: string };
    const maskedField = await context.run({ tenantId: tenants[0] }, () =>
      db.transaction(async (manager) => {
        const viewer = await repos
          .for(SystemUser)
          .query('u', manager)
          .andWhere('u.username=:name', { name: 'limited' })
          .getOneOrFail();
        await repos
          .for(McpOperation)
          .update([assigned.operationId], { approverId: viewer.id }, manager);
        return repos.for(SystemRoleField).insert(
          {
            roleId,
            resource: 'mcp:operation-list',
            field: 'status',
            state: 'masked',
            mask: 'all',
          },
          manager,
        );
      }),
    );
    await app.get(PermissionService).bumpVersion(tenants[0]);
    try {
      const assignedView = await post('mcp/operation-list/info', limitedToken, {
        id: assigned.operationId,
      }).expect(200);
      expect(assignedView.body.data._fieldState.status).toBe('masked');
      expect(assignedView.body.data.status).not.toBe('pending');
      expect(assignedView.body.data).not.toHaveProperty('payloadCipher');
    } finally {
      await context.run({ tenantId: tenants[0] }, () =>
        repos.for(SystemRoleField).remove([maskedField]),
      );
      await app.get(PermissionService).bumpVersion(tenants[0]);
    }
    // T146 使用普通业务租户的 PKCE 令牌经过实际 Streamable HTTP 入口。
    const remoteGet = (
      args = { resource: 'system.parameter', input: { id: target.id } },
    ) =>
      http()
        .post('/mcp')
        .set('Authorization', 'Bearer ' + token)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: randomUUID(),
          method: 'tools/call',
          params: { name: 'get', arguments: args },
        });
    await post('oauth/grant/sign-out-apps', limitedToken, {}).expect(200);
    const invoke = async (
      _name: string,
      args: { resource: string; input: { id: string } },
    ) => {
      const reply = await remoteGet(args).expect(200);
      const envelope = reply.text.includes('data: ')
        ? JSON.parse(
            reply.text
              .split('\n')
              .filter((line) => line.startsWith('data: '))
              .at(-1)!
              .slice(6),
          )
        : reply.body;
      return envelope.result;
    };
    const record = (
      await invoke('get', {
        resource: 'system.parameter',
        input: { id: target.id },
      })
    ).structuredContent.data;
    // 检查点与 HTTP 调用使用同一份已验签的委托身份。
    const actor = await app
      .get(OAuthRuntimeService)
      .withDelegation(
        token,
        audience,
        async ({ tenantId, userId, orgId, clientId }) => ({
          tenantId,
          userId,
          orgId,
          clientId,
        }),
      );
    expect(actor).toMatchObject({
      tenantId: tenants[0],
      orgId: orgs[0],
      clientId: oauthClientId,
    });
    const signingKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32)));
    const host = () => new McpPipeline(app.get(RedisService), signingKey);
    const runId = randomUUID();
    const plan = {
      steps: [
        {
          name: 'first',
          resource: 'system.parameter',
          id: target.id,
          fields: ['id'],
          pause: true,
        },
        {
          name: 'second',
          resource: 'system.parameter',
          id: { from: 'first', field: 'id' },
          fields: ['id'],
        },
      ],
    };
    const paused = await host().run(actor, runId, plan, invoke);
    expect(paused.state).toBe('paused');
    expect(
      await host().status({ ...actor, clientId: randomUUID() }, runId),
    ).toBeNull();
    expect(
      await host().status({ ...actor, tenantId: tenants[1]! }, runId),
    ).toBeNull();
    expect(
      (await host().run(actor, runId, plan, invoke, paused.version)).state,
    ).toBe('completed');
    const blockedId = randomUUID();
    const blocked = await host().run(actor, blockedId, plan, invoke);
    expect(record.id).toBe(target.id);
    expect(record).not.toHaveProperty('value');
    expect(row).not.toHaveProperty('value');
    expect(
      JSON.stringify(await call('system.parameter', 'schema')),
    ).not.toContain('"field":"value"');
    expect(await call('form.submission', 'page')).toMatchObject({
      list: [],
      total: 0,
    });
    await context.run({ tenantId: tenants[0] }, async () => {
      await repos.for(SystemRole).update([roleId], { permissions: codes });
      await app.get(PermissionService).bumpVersion(tenants[0]);
    });
    await expect(call('system.parameter', 'page')).rejects.toThrow();
    await context.run({ tenantId: tenants[0] }, async () => {
      await repos
        .for(SystemRole)
        .update([roleId], { permissions: [...codes, 'mcp:use'] });
      await app.get(PermissionService).bumpVersion(tenants[0]);
    });
    const grants = await http()
      .get('/admin/oauth/grant/mine')
      .set('Authorization', 'Bearer ' + limitedToken)
      .expect(200);
    const grant = grants.body.data.list.find(
      (g: { clientId: string }) => g.clientId === oauthClientId,
    );
    await post('oauth/grant/revoke-mine', limitedToken, {
      id: grant.id,
    }).expect(200);
    await remoteGet().expect(401);
    await expect(
      host().run(actor, blockedId, plan, invoke, blocked.version),
    ).rejects.toThrow();
    await context.run({ tenantId: tenants[0] }, async () => {
      await repos.for(SystemRole).update([roleId], { permissions: codes });
      await app.get(PermissionService).bumpVersion(tenants[0]);
    });
  }, 20000);
  it('租户系统对接自动绑定服务身份和角色，无回调即可换取独立凭据令牌', async () => {
    const roleId = await context.run(
      { tenantId: tenants[0] },
      async () =>
        (
          await repos
            .for(SystemRole)
            .query('r')
            .andWhere('r.code=:code', { code: 'limited' })
            .getOneOrFail()
        ).id,
    );
    const secret = 'd4'.repeat(32),
      body = {
        name: '自动身份ERP',
        enabled: true,
        orgId: orgs[0],
        roleIds: [roleId],
        secret,
      },
      key = randomUUID();
    const save = () =>
      http()
        .post('/admin/oauth/client/integration-save')
        .set('Authorization', `Bearer ${tokens[0]}`)
        .set('Idempotency-Key', key)
        .send(body);
    const result = await save().expect(200),
      repeated = await save().expect(200);
    expect(repeated.body).toEqual(result.body);
    expect(JSON.stringify(result.body)).not.toContain(secret);
    const id = result.body.data.id as string;
    const info = await http()
      .get('/admin/oauth/client/integration')
      .set('Authorization', `Bearer ${tokens[0]}`)
      .query({ id })
      .expect(200);
    expect(info.body.data).toMatchObject({
      roleIds: [roleId],
      orgId: orgs[0],
      scopes: ['form:read', 'system:read'],
    });
    const client = await post('oauth/client/info', tokens[0], { id }).expect(
        200,
      ),
      clientId = info.body.data.clientId as string;
    expect(client.body.data.redirectUris).toEqual([]);
    expect(client.body.data.serviceUserId).toBeTruthy();
    await http()
      .get('/admin/oauth/client/integration')
      .set('Authorization', `Bearer ${tokens[1]}`)
      .query({ id })
      .expect(404);
    const issue = (credential: string) =>
      http().post('/oauth/token').auth(clientId, credential).type('form').send({
        grant_type: 'client_credentials',
        scope: 'system:read',
        resource: audience,
      });
    const token = await issue(secret).expect(200);
    expect(token.body.refresh_token).toBeUndefined();
    await app
      .get(OAuthRuntimeService)
      .runAuthorized(
        token.body.access_token,
        audience,
        'system:parameter:info',
        async () => {
          expect(context.current()).toMatchObject({
            tenantId: tenants[0],
            userId: client.body.data.serviceUserId,
            orgId: orgs[0],
          });
        },
      );
    await http()
      .get('/oauth/authorize')
      .query({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: 'https://client.example/callback',
        scope: 'openid',
      })
      .expect(400);
    const newSecret = 'e5'.repeat(32);
    await post('oauth/client/integration-save', tokens[0], {
      ...body,
      id,
      version: info.body.data.version,
      secret: newSecret,
    }).expect(200);
    const updated = await post('oauth/client/info', tokens[0], { id }).expect(
      200,
    );
    expect(updated.body.data.serviceUserId).toBe(
      client.body.data.serviceUserId,
    );
    await issue(secret).expect(401);
    await issue(newSecret).expect(200);
    await expect(
      app
        .get(OAuthRuntimeService)
        .runAuthorized(
          token.body.access_token,
          audience,
          'system:parameter:info',
          async () => true,
        ),
    ).rejects.toThrow();
  }, 20000);
  it('自动身份拒绝超级管理员/跨租户角色，失败不遗留账号或应用', async () => {
    const counts = () =>
      context.run({ tenantId: tenants[0] }, async () => ({
        users: await repos.for(SystemUser).query('u').getCount(),
        clients: await repos.for(OAuthClient).query('c').getCount(),
      }));
    const before = await counts();
    const ownAdmin = await context.run(
      { tenantId: tenants[0] },
      async () =>
        (
          await repos
            .for(SystemRole)
            .query('r')
            .andWhere('r.allPermissions=1')
            .getOneOrFail()
        ).id,
    );
    const otherAdmin = await context.run(
      { tenantId: tenants[1] },
      async () =>
        (
          await repos
            .for(SystemRole)
            .query('r')
            .andWhere('r.allPermissions=1')
            .getOneOrFail()
        ).id,
    );
    const body = {
      name: '不应保留',
      enabled: true,
      orgId: orgs[0],
      roleIds: [ownAdmin],
      secret: 'f6'.repeat(32),
    };
    await post('oauth/client/integration-save', tokens[0], body).expect(400);
    await post('oauth/client/integration-save', tokens[0], {
      ...body,
      roleIds: [otherAdmin],
    }).expect(400);
    await post('oauth/client/integration-save', tokens[0], {
      ...body,
      roleIds: ['999999999999999999'],
    }).expect(400);
    expect(await counts()).toEqual(before);
  });

  it('本人改密拒绝错误原密码，改密成功后旧会话失效并能用新密码登录', async () => {
    const endpoint = 'system/user/change-password';
    const username = 'password-regression';
    const passwordHash = await app
      .get(SystemTenantService)
      .passwordHash(password);
    const id = await context.run({ tenantId: tenants[0] }, () =>
      repos.for(SystemUser).insert({
        username,
        nickname: '改密测试成员',
        passwordHash,
        enabled: true,
        locale: 'zh-CN',
      }),
    );
    const me = (token: string) =>
      http()
        .get('/admin/system/user/me')
        .set('Authorization', `Bearer ${token}`);
    const session = await login(0, username);
    const { version } = (await me(session).expect(200)).body.data;
    const nextPassword = `Regression9!${randomUUID()}`;
    await post(endpoint, session, {
      version,
      oldPassword: 'wrong-test-password',
      password: nextPassword,
    }).expect(400);
    expect((await me(session).expect(200)).body.data.version).toBe(version);
    await post(endpoint, session, {
      version,
      oldPassword: password,
      password: nextPassword,
    }).expect(200);
    await me(session).expect(401);
    const nextSession = await login(0, username, nextPassword);
    expect((await me(nextSession).expect(200)).body.data).toMatchObject({
      id,
      username,
      version: version + 1,
    });
  });
  it('T183/T185 恢复码并发单次消费、换绑、本人绑定、动态码单次消费、解除和旧会话失效', async () => {
    // 前序协议用例共用回环 IP，仅清除隔离库之前的请求速率窗口。
    for (const key of ['login', 'captcha']) {
      const keys = await redis.keys(TEST_REDIS_PREFIX + 'rl:' + key + ':*');
      if (keys.length) await redis.del(...keys);
    }
    const { URI } = await import('otpauth');
    const config = app.get(AppConfigService);
    const mock = vi
      .spyOn(config, 'totpKey', 'get')
      .mockReturnValue(createHash('sha256').update(randomUUID()).digest('hex'));
    try {
      const path = 'session/authenticator/';
      const change = (
        token: string,
        action: string,
        oneTimePassword?: string,
      ) =>
        post(path + action, token, { password, oneTimePassword }).set(
          'Origin',
          'http://localhost:8848',
        );
      const status = (token: string) =>
        http()
          .get('/admin/' + path + 'status')
          .set('Authorization', 'Bearer ' + token);
      const session = await login(1, 'admin');
      const setup = await change(session, 'begin').expect(200);
      expect(setup.headers['cache-control']).toContain('no-store');
      const otp = URI.parse(setup.body.data.uri);
      if (otp instanceof (await import('otpauth')).HOTP)
        throw Error('动态码类型错误');
      const phase = Date.now() % 30000;
      if (phase > 26000)
        await new Promise((resolve) => setTimeout(resolve, 30100 - phase));
      const now = Date.now();
      const first = otp.generate({ timestamp: now - 30000 });
      await change(session, 'confirm', first).expect(200);
      await status(session).expect(401);
      await login(1, 'admin', password, undefined, true);
      await login(1, 'admin', password, first, true);
      const code = otp.generate({ timestamp: now });
      const fresh = await login(1, 'admin', password, code);
      expect((await status(fresh).expect(200)).body.data).toEqual({
        bound: true,
        available: true,
        canReplace: false,
        supportsRecovery: true,
      });
      await change(fresh, 'disable', code).expect(400);
      const batch = await change(
        fresh,
        'recovery-codes',
        otp.generate({ timestamp: now + 30000 }),
      ).expect(200);
      expect(batch.headers['cache-control']).toContain('no-store');
      const codes = batch.body.data.recoveryCodes as string[];
      expect(new Set(codes).size).toBe(8);
      const attempts = await Promise.allSettled([
        login(1, 'admin', password, codes[0]),
        login(1, 'admin', password, codes[0]),
      ]);
      const sessions = attempts.flatMap((r) =>
        r.status === 'fulfilled' ? [r.value] : [],
      );
      expect(sessions).toHaveLength(1);
      const restored = sessions[0];
      await login(1, 'admin', password, codes[0], true);
      expect((await status(restored).expect(200)).body.data.canReplace).toBe(
        true,
      );
      const replace = await change(restored, 'begin').expect(200);
      const next = URI.parse(replace.body.data.uri);
      if (next instanceof (await import('otpauth')).HOTP)
        throw Error('动态码类型错误');
      await change(
        restored,
        'confirm',
        next.generate({ timestamp: now - 30000 }),
      ).expect(200);
      await status(restored).expect(401);
      await login(1, 'admin', password, codes[1], true);
      const current = await login(
        1,
        'admin',
        password,
        next.generate({ timestamp: now }),
      );
      await change(
        current,
        'disable',
        next.generate({ timestamp: now + 30000 }),
      ).expect(200);
      await status(fresh).expect(401);
      await login(1, 'admin');
    } finally {
      mock.mockRestore();
    }
  }, 30000);
});
