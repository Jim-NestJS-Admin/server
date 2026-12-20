import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { Redis } from 'ioredis';
import { DataSource } from 'typeorm';
import { expect, vi } from 'vitest';
import { WebSocket } from 'ws';
import { AppConfigService } from '../../src/core/config/app-config.service.js';
import { RedisService } from '../../src/core/redis/redis.service.js';
import { SessionService } from '../../src/core/auth/session.service.js';
import { TokenService } from '../../src/core/auth/token.service.js';
import { IdempotencyLedger } from '../../src/core/security/idempotency.ledger.js';
import { PlatformContext } from '../../src/core/tenant/platform-context.js';
import { RequestContext } from '../../src/core/tenant/request-context.js';
import { TenantSource } from '../../src/core/tenant/tenant-source.js';
import { TenantRepositoryFactory } from '../../src/core/tenant/tenant-repository.js';
import { RealtimeConfig } from '../../src/modules/realtime/dto/realtime.dto.js';
import { RealtimeService } from '../../src/modules/realtime/service/realtime.service.js';
import { HttpDrain } from '../../src/core/health/drain.js';
import { assertTestDatabase } from './test-database.js';
import { TEST_REDIS_PREFIX } from './test-redis.js';

async function open(server: Server, ticket: string) {
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('测试地址无效');
  const ws = new WebSocket(
    'ws://127.0.0.1:' + address.port + '/admin/realtime/ws',
    { origin: 'http://localhost:8848' },
  );
  const messages: string[] = [];
  ws.on('message', (data, binary) =>
    messages.push(
      !binary && Buffer.isBuffer(data) ? data.toString('utf8') : '非文本帧',
    ),
  );
  await once(ws, 'open');
  ws.send(ticket);
  return { ws, messages };
}

/** 第二个 Nest 节点使用独立 HTTP、WS 和 Redis 连接，共用测试库，不重复同步表结构。 */
export async function verifyRealtimePeers(
  app: INestApplication,
  userId: string,
  redis: Redis,
) {
  assertTestDatabase(app.get(DataSource).options.database, process.env.DB_NAME);
  expect(app.get(AppConfigService).redis.keyPrefix).toBe(TEST_REDIS_PREFIX);
  const module = await Test.createTestingModule({
    providers: [
      RealtimeService,
      HttpDrain,
      RedisService,
      SessionService,
      TokenService,
      ...[
        AppConfigService,
        TenantSource,
        RequestContext,
        PlatformContext,
        TenantRepositoryFactory,
        IdempotencyLedger,
      ].map((provide) => ({ provide, useValue: app.get(provide) })),
    ],
  }).compile();
  const peer = module.createNestApplication();
  const a = app.get(RealtimeService),
    b = peer.get(RealtimeService);
  const first = app.getHttpServer() as Server,
    second = peer.getHttpServer() as Server;
  const initial = [first, second].map((s) => s.listenerCount('upgrade'));
  const channel =
    TEST_REDIS_PREFIX +
    app.get(RedisService).tenantKey('0', 'realtime', 'events');
  const subscribers = (count: number) =>
    vi.waitFor(async () => {
      expect(await redis.pubsub('NUMSUB', channel)).toEqual([channel, count]);
    });
  const actor = { tenantId: '0', userId, orgId: null };
  const context = app.get(RequestContext);
  const run = <T>(fn: () => Promise<T>) => context.run(actor, fn);
  const status = (node: RealtimeService) => run(async () => node.status());
  const set = (enabled: boolean) =>
    run(async () =>
      a.save(
        Object.assign(new RealtimeConfig(), {
          version: (await a.info()).version,
          enabled,
        }),
      ),
    );
  const sessions = app.get(SessionService);
  let sid: string | undefined;
  try {
    if (!first.listening) await app.listen(0, '127.0.0.1');
    await peer.listen(0, '127.0.0.1');
    await subscribers(0);
    const stale = await run(() => b.info());
    await set(true);
    await expect(run(() => b.save(stale))).rejects.toMatchObject({
      status: 409,
    });
    // 测试环境禁用定时器，主动执行从库读取的同步步骤，重复核对不额外挂监听。
    await Promise.all([b.reload(), b.reload(), a.reload()]);
    await subscribers(2);
    expect(first.listenerCount('upgrade')).toBe(initial[0] + 1);
    expect(second.listenerCount('upgrade')).toBe(initial[1] + 1);
    const session = await sessions.create({
      ...actor,
      ip: '127.0.0.1',
      userAgent: '双节点测试',
      expectedEpoch: await sessions.userEpoch('0', userId),
    });
    if (!session) throw Error('测试会话建立失败');
    sid = session.session.sessionId;
    const token = await app.get(TokenService).sign({
      ...actor,
      sessionId: sid,
      sessionVersion: session.session.version,
    });
    const remoteTicket = await run(() => a.issue(token));
    const remote = await open(second, remoteTicket.ticket);
    await vi.waitFor(() => expect(remote.messages).toEqual(['ready']));
    const replay = await open(first, remoteTicket.ticket);
    await vi.waitFor(() => expect(replay.ws.readyState).toBe(WebSocket.CLOSED));
    expect(replay.messages).toEqual([]);
    const local = await open(first, (await run(() => b.issue(token))).ticket);
    await vi.waitFor(() => expect(local.messages).toEqual(['ready']));
    for (const node of [a, b])
      expect(await status(node)).toEqual({
        running: true,
        subscribed: true,
        connections: 1,
      });

    const push = {
      connectionId: remoteTicket.connectionId,
      requestId: randomUUID(),
    };
    await context.run({ ...actor, orgId: '42' }, () =>
      a.testPush({ ...push, requestId: randomUUID() }),
    );
    expect(await run(() => a.testPush(push))).toEqual({ accepted: true });
    await vi.waitFor(() =>
      expect(remote.messages).toEqual(['ready', 'test:' + push.requestId]),
    );
    await b.publish('0', userId, 'tasks');
    await vi.waitFor(() => {
      expect(local.messages).toEqual(['ready', 'tasks']);
      expect(remote.messages).toEqual([
        'ready',
        'test:' + push.requestId,
        'tasks',
      ]);
    });

    // 第二个节点摘流后，即使已有可用票据也拒绝新的升级请求。
    const unused = await run(() => a.issue(token));
    await peer.get(HttpDrain).begin();
    await expect(open(second, unused.ticket)).rejects.toThrow(/401/);

    // 会话在 A 撤销后，两端在下一次分发前都必须重新校验。
    await sessions.revoke('0', sid);
    await a.publish('0', userId, 'counts');
    await vi.waitFor(() => {
      expect(local.ws.readyState).toBe(WebSocket.CLOSED);
      expect(remote.ws.readyState).toBe(WebSocket.CLOSED);
    });
    expect([...local.messages, ...remote.messages]).not.toContain('counts');
    await set(false);
    await subscribers(1);
    await Promise.all([b.reload(), b.reload()]);
    await subscribers(0);
    for (const node of [a, b])
      expect(await status(node)).toEqual({
        running: false,
        subscribed: false,
        connections: 0,
      });
    expect([first, second].map((s) => s.listenerCount('upgrade'))).toEqual(
      initial,
    );
  } finally {
    try {
      if (sid) await sessions.revoke('0', sid);
      if ((await run(() => a.info())).enabled) await set(false);
    } finally {
      await peer.close();
    }
  }
}
