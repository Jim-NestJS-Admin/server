import type { INestApplication } from '@nestjs/common';
import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { Agent, request, type Server, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HealthService } from '../health/health.service.js';
import {
  signedServer,
  WireBusy,
  wireConcurrency,
  wirePoolOptions,
} from '../services/wire.js';
import type { ModuleDefinition } from './definition.js';
import { moduleRequests } from './internal.js';
import {
  describeModule,
  envelope,
  keyPattern,
  reply,
  type ModuleInput,
} from './protocol.js';
import { JimModuleRegistry } from './registry.js';

function uri(input: ModuleInput) {
  return input.path + (input.query ? '?' + input.query : '');
}

// 只向自己的临时回环端口发送 JSON；域名用于原租户绑定校验，绝不作为网络目标。
async function dispatch(
  agent: Agent,
  port: number,
  input: ModuleInput,
  ticket: string,
) {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    request(
      {
        hostname: '127.0.0.1',
        port,
        method: input.method,
        path: uri(input),
        signal: AbortSignal.timeout(30000),
        agent,
        headers: {
          'x-jim-ticket': ticket,
          'x-request-id': input.requestId,
          ...(input.body !== undefined
            ? { 'content-type': 'application/json' }
            : {}),
          host: input.host,
          authorization: 'Bearer ' + input.token,
          ...(input.key ? { 'idempotency-key': input.key } : {}),
        },
      },
      resolve,
    )
      .once('error', reject)
      .end(JSON.stringify(input.body));
  });
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > 2 * 1024 * 1024) throw Error('独立模块响应超限');
    chunks.push(chunk);
  }
  return reply.parse({
    status: response.statusCode,
    body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
  });
}

/** 调用方先创建并配置独立 Nest 应用，返回的签名服务由调用方监听并负责依次关闭服务及应用。 */
export async function createModuleWorker(
  def: ModuleDefinition,
  secret: string,
  app: INestApplication,
): Promise<Server> {
  const tickets = new Map<string, ModuleInput>();
  const gate: RequestHandler = (req, res, next) => {
    const ticket = req.header('x-jim-ticket');
    const input = ticket && tickets.get(ticket);
    if (
      !ticket ||
      !input ||
      uri(input) !== req.originalUrl ||
      input.method !== req.method
    ) {
      res.status(404).end();
      return;
    }
    tickets.delete(ticket);
    delete req.headers['x-jim-ticket'];
    moduleRequests.set(req, input);
    next();
  };
  app.get(JimModuleRegistry).asWorker(def);
  const health = app.get(HealthService);
  app.use(gate);
  await app.listen(0, '127.0.0.1');
  const address = (app.getHttpServer() as Server).address() as AddressInfo;
  const agent = new Agent(wirePoolOptions);
  let closed = false;
  let calls = 0,
    inFlight = 0;
  const server = signedServer('jim-module', secret, async (raw) => {
    const req = envelope.parse(raw);
    if (
      req.name !== def.name ||
      req.release !== def.version ||
      req.contract !== def.contract ||
      req.fingerprint !== def.fingerprint
    )
      throw Error('独立模块声明不匹配');
    if (inFlight >= wireConcurrency) throw new WireBusy();
    inFlight++;
    try {
      if (req.probe) {
        if (req.input || (await health.run(1000)).status !== 'ok')
          throw Error('模块依赖不可用');
        return describeModule(def, calls, inFlight - 1);
      }
      const input = req.input;
      const route = def.routes.find(
        (r) => r.path === input?.path && r.method === input.method,
      );
      if (
        !input ||
        !route ||
        (!route.read &&
          (input.query || !input.key || !keyPattern.test(input.key)))
      )
        throw Error('未声明的模块动作或缺少幂等键');
      const ticket = randomUUID();
      tickets.set(ticket, input);
      calls++;
      try {
        return await dispatch(agent, address.port, input, ticket);
      } finally {
        tickets.delete(ticket);
      }
    } finally {
      inFlight--;
      if (closed && !inFlight) agent.destroy();
    }
  });
  server.once('close', () => {
    closed = true;
    if (!inFlight) agent.destroy();
  });
  return server;
}
