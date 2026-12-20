import { Injectable, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Server, IncomingMessage } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { WebSocket, WebSocketServer } from 'ws';
import type { WsAdapter } from '@nestjs/platform-ws';
import { Interval } from '@nestjs/schedule';
import { HttpDrain } from '../../../core/health/drain.js';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { SessionService } from '../../../core/auth/session.service.js';
import {
  TokenService,
  type AccessClaims,
} from '../../../core/auth/token.service.js';
import { unauthorized } from '../../../core/auth/http.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantSource } from '../../../core/tenant/tenant-source.js';
import { PlatformContext } from '../../../core/tenant/platform-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { RealtimeSetting } from '../entity/realtime.entity.js';
import { PLATFORM_TENANT_ID } from '../../../core/tenant/tenant.constants.js';
import { RealtimeConfig, type TestPush } from '../dto/realtime.dto.js';

type Topic = 'counts' | 'tasks';
interface Transport {
  adapter: WsAdapter;
  server: WebSocketServer;
  sub: Redis;
  timer: NodeJS.Timeout;
}
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger('Realtime');
  private config = new RealtimeConfig();
  private transport?: Transport;
  private clients = new Map<
    WebSocket,
    AccessClaims & { connectionId: string }
  >();
  private pending = Promise.resolve();
  private stopped = false;
  constructor(
    private host: HttpAdapterHost,
    private drain: HttpDrain,
    private env: AppConfigService,
    private redis: RedisService,
    private sessions: SessionService,
    private tokens: TokenService,
    private tenants: TenantSource,
    private context: RequestContext,
    private platform: PlatformContext,
    private repos: TenantRepositoryFactory,
    private ledger: IdempotencyLedger,
  ) {}
  private get channel() {
    return (
      this.env.redis.keyPrefix + this.redis.tenantKey('0', 'realtime', 'events')
    );
  }
  private current() {
    return this.context.runFresh({ tenantId: '0' }, async () => {
      const row = await this.repos.for(RealtimeSetting).query('s').getOne();
      return row
        ? Object.assign(new RealtimeConfig(), row.config, {
            version: row.version,
          })
        : new RealtimeConfig();
    });
  }
  info() {
    this.platform.assertPlatform();
    return this.current();
  }
  status() {
    this.platform.assertPlatform();
    return {
      running: !!this.transport,
      subscribed: this.transport?.sub.status === 'ready',
      connections: this.clients.size,
    };
  }
  async testPush({ connectionId, requestId }: TestPush) {
    this.platform.assertPlatform();
    const { tenantId, userId, orgId } = this.context.current();
    if (!userId) throw unauthorized();
    if (!this.transport) return { accepted: false };
    // 只发布诊断信号，接收节点还要核对身份、组织、连接和会话。HTTP 响应不代表浏览器已收到。
    const listeners = await this.redis.call((r) =>
      r.publish(
        this.channel,
        JSON.stringify({
          topic: 'test',
          tenantId,
          userId,
          orgId,
          connectionId,
          requestId,
        }),
      ),
    );
    return { accepted: listeners > 0 };
  }
  async save(body: RealtimeConfig) {
    this.platform.assertPlatform();
    const repo = this.repos.for(RealtimeSetting);
    const result = await this.ledger.transaction(async (m) => {
      const row = await repo
        .query('s', m)
        .setLock('pessimistic_write')
        .getOne();
      if ((row?.version ?? 0) !== body.version)
        throw crudErrors.versionConflict();
      if (row) await repo.update([row.id], { config: body }, m);
      else await repo.insert({ key: 'ws', config: body }, m);
      return Object.assign(new RealtimeConfig(), body, {
        version: body.version + 1,
      });
    });
    await this.reload();
    return result;
  }
  onApplicationBootstrap() {
    return this.reconcile();
  }
  // 未开启时仅沿用系统调度核对配置，没有 WS 监听、心跳和专用 Redis 连接。
  @Interval(15000)
  async reconcile() {
    if (
      this.env.role === 'worker' ||
      this.env.openApiExport ||
      this.env.nodeEnv === 'test' ||
      !this.host.httpAdapter
    )
      return;
    try {
      await this.reload();
    } catch {
      this.logger.error('实时通信配置同步失败，稍后重试');
    }
  }
  reload() {
    this.pending = this.pending
      .catch(() => undefined)
      .then(async () => {
        if (this.stopped) return;
        const next = await this.current();
        if (
          next.version === this.config.version &&
          next.enabled === !!this.transport
        )
          return;
        await this.stop();
        this.config = next;
        if (next.enabled) await this.start();
      });
    return this.pending;
  }
  async onModuleDestroy() {
    this.stopped = true;
    await this.pending.catch(() => undefined);
    await this.stop();
  }
  private async stop() {
    const t = this.transport;
    this.transport = undefined;
    if (!t) return;
    clearInterval(t.timer);
    t.sub.disconnect();
    this.clients.clear();
    await t.adapter.close(t.server);
    await t.adapter.dispose();
  }
  private async start() {
    const { WsAdapter } = await import('@nestjs/platform-ws');
    const adapter = new WsAdapter(
      this.host.httpAdapter.getHttpServer() as Server,
    );
    const sub = this.redis.client.duplicate({
      keyPrefix: '',
      lazyConnect: true,
    });
    sub.on('error', () => this.logger.warn('实时通信订阅暂不可用'));
    try {
      await sub.connect();
      await sub.subscribe(this.channel);
      sub.on('message', (_channel, raw) => {
        void this.deliver(raw);
      });
      const server = adapter.create(0, {
        path: '/admin/realtime/ws',
        maxPayload: 512,
        perMessageDeflate: false,
        verifyClient: ({ req }: { req: IncomingMessage }) =>
          !this.drain.started &&
          !!req.headers.origin &&
          this.env.auth.adminOrigins.includes(req.headers.origin),
      }) as WebSocketServer;
      server.on('connection', (socket) => this.connect(socket));
      const alive = new WeakSet<WebSocket>();
      server.on('connection', (socket) => {
        alive.add(socket);
        socket.on('pong', () => {
          const wasWaiting = !alive.has(socket);
          alive.add(socket);
          if (
            wasWaiting &&
            this.clients.get(socket)?.tenantId === PLATFORM_TENANT_ID &&
            socket.readyState === 1
          )
            socket.send('heartbeat');
        });
      });
      const timer = setInterval(() => {
        for (const [socket, claims] of this.clients) {
          if (!alive.delete(socket) || socket.bufferedAmount > 8192) {
            socket.terminate();
            continue;
          }
          socket.ping();
          void this.valid(claims).then((ok) => {
            if (!ok) socket.terminate();
          });
        }
      }, this.config.heartbeat * 1000);
      timer.unref();
      this.transport = { sub, server, adapter, timer };
    } catch (error) {
      sub.disconnect();
      await adapter.dispose();
      throw error;
    }
  }
  async issue(token: string) {
    const { messages, approvals, reconnect } = this.config;
    const reply = {
      messages,
      approvals,
      reconnect,
      ticket: '',
      connectionId: '',
    };
    if (!this.transport) return reply;
    const claims = await this.tokens.verify(token);
    const ctx = this.context.current();
    if (
      !claims ||
      claims.userId !== ctx.userId ||
      claims.tenantId !== ctx.tenantId ||
      claims.orgId !== ctx.orgId
    )
      throw unauthorized();
    const connectionId = randomUUID();
    const nonce = randomBytes(24).toString('hex');
    await this.redis.call((r) =>
      r.set(
        this.redis.tenantKey(claims.tenantId, 'ws', nonce),
        JSON.stringify({ ...claims, connectionId }),
        'EX',
        15,
      ),
    );
    return { ...reply, connectionId, ticket: claims.tenantId + '.' + nonce };
  }
  private async valid(c: AccessClaims) {
    try {
      const s = await this.sessions.verify(
        c.tenantId,
        c.sessionId,
        c.userId,
        c.sessionVersion,
        false,
      );
      return (
        !!s &&
        s.orgId === c.orgId &&
        !!(await this.tenants.byId(c.tenantId))?.enabled
      );
    } catch {
      return false;
    }
  }
  private connect(socket: WebSocket) {
    const timer = setTimeout(() => socket.terminate(), 5000);
    socket.once('close', () => {
      clearTimeout(timer);
      this.clients.delete(socket);
    });
    socket.once('message', (data, binary) => {
      socket.on('message', () => socket.terminate());
      if (binary || !Buffer.isBuffer(data)) {
        socket.terminate();
        return;
      }
      void this.identify(socket, data.toString())
        .then((ok) => {
          if (ok) clearTimeout(timer);
          else socket.terminate();
        })
        .catch(() => socket.terminate());
    });
  }
  private async identify(socket: WebSocket, ticket: string) {
    if (!/^\d{1,20}\.[0-9a-f]{48}$/.test(ticket)) return false;
    const [tenant, nonce] = ticket.split('.');
    const data = await this.redis.call((r) =>
      r.getdel(this.redis.tenantKey(tenant, 'ws', nonce)),
    );
    if (!data) return false;
    const c = JSON.parse(data) as AccessClaims & { connectionId: string };
    if (
      c.tenantId !== tenant ||
      !(await this.valid(c)) ||
      socket.readyState !== 1 ||
      !this.transport
    )
      return false;
    this.clients.set(socket, c);
    socket.send('ready');
    return true;
  }
  // 通知只携带刷新信号，数据仍通过当前用户的 HTTP 权限链读取。
  async publish(tenantId: string, userId: string, topic: Topic) {
    // 独立 Worker 没有 WS 监听，仍需通知其他 API 节点上的订阅者。
    if (!this.transport && this.env.role !== 'worker') return;
    await this.redis
      .call((r) =>
        r.publish(this.channel, JSON.stringify({ tenantId, userId, topic })),
      )
      .catch(() => this.logger.warn('实时通知投递失败'));
  }
  private async deliver(raw: string) {
    try {
      const event = JSON.parse(raw) as { tenantId: string; userId: string } & (
        { topic: Topic } | ({ topic: 'test'; orgId: string | null } & TestPush)
      );
      const { tenantId, userId, topic } = event;
      if (topic === 'test') {
        if (
          tenantId !== PLATFORM_TENANT_ID ||
          !/^[0-9a-f-]{36}$/.test(event.requestId)
        )
          return;
      } else if (
        topic === 'tasks'
          ? !this.config.tasks
          : topic !== 'counts' ||
            (!this.config.messages && !this.config.approvals)
      )
        return;
      for (const [socket, c] of this.clients) {
        if (c.tenantId !== tenantId || c.userId !== userId) continue;
        if (
          topic === 'test' &&
          (c.connectionId !== event.connectionId || c.orgId !== event.orgId)
        )
          continue;
        if (!(await this.valid(c)) || socket.bufferedAmount > 8192) {
          socket.terminate();
          continue;
        }
        if (socket.readyState === 1)
          socket.send(topic === 'test' ? 'test:' + event.requestId : topic);
      }
    } catch {
      this.logger.warn('实时通知解析失败');
    }
  }
}
