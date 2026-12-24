import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  Agent,
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { z } from 'zod';

import { serviceSecret, validOrigin } from './config.js';

export class WireBusy extends Error {
  constructor() {
    super('独立服务繁忙，请核对写入结果');
  }
}

export const wireConcurrency = 32;
export const wirePoolOptions = {
  keepAlive: true,
  maxSockets: wireConcurrency,
  maxFreeSockets: 4,
  timeout: 4000,
};

// 按目标复用。限制在途数，避免 Agent 无限排队；空闲的连接池自动退出。
type Pool = { agent: Agent; active: number; idle?: NodeJS.Timeout };
const pools = new Map<string, Pool>();
let pending = 0;
function acquire(origin: string) {
  if (pending >= 128) throw new WireBusy();
  let pool = pools.get(origin);
  if (!pool) {
    if (pools.size >= 128) {
      const idle = Array.from(pools).find(([, item]) => !item.active);
      if (!idle) throw new WireBusy();
      clearTimeout(idle[1].idle);
      idle[1].agent.destroy();
      pools.delete(idle[0]);
    }
    const Transport = origin.startsWith('https:') ? HttpsAgent : Agent;
    pool = { agent: new Transport(wirePoolOptions), active: 0 };
    pools.set(origin, pool);
  }
  if (pool.active >= wireConcurrency) throw new WireBusy();
  clearTimeout(pool.idle);
  pending++;
  pool.active++;
  return pool;
}
function release(origin: string, pool: Pool) {
  pending--;
  if (--pool.active) return;
  pool.idle = setTimeout(() => {
    pool.agent.destroy();
    pools.delete(origin);
  }, wirePoolOptions.timeout).unref();
}

type Channel = 'jim-service' | 'jim-module';
const headers = z.object({
  nonce: z.uuid(),
  sent: z.int(),
  version: z.literal(1),
});
function limits(channel: Channel) {
  if (channel === 'jim-module')
    return {
      endpoint: '/internal/jim-module',
      scope: 'jim-module-v1/',
      limit: 2 * 1024 * 1024,
    };
  return {
    endpoint: '/internal/' + channel,
    scope: 'jim-service-v1/',
    limit: 65536,
  };
}
function mac(secret: string, context: string, body: string) {
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(context + '\n')
    .update(body)
    .digest('hex');
}
function verify(message: IncomingMessage, expected: string) {
  const header = message.headers['x-jim-signature'];
  if (
    typeof header !== 'string' ||
    !/^[a-f0-9]{64}$/.test(header) ||
    !timingSafeEqual(Buffer.from(header), Buffer.from(expected))
  )
    throw Error('服务认证失败');
}
// 在读入正文前即可限速。独立签名域只证明当前请求遇到容量限制，不授权执行或重试。
function busy(
  req: IncomingMessage,
  res: ServerResponse,
  secret: string,
  scope: string,
) {
  const signature = req.headers['x-jim-signature'];
  if (typeof signature === 'string' && /^[a-f0-9]{64}$/.test(signature))
    res.setHeader(
      'x-jim-signature',
      mac(secret, scope + 'busy/429', signature),
    );
  res
    .writeHead(429, { 'cache-control': 'no-store', 'content-length': 0 })
    .end();
}
async function readBody(message: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of message) {
    bytes += chunk.length;
    if (bytes > limit) throw Error('调用数据过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function signedServer(
  channel: Channel,
  secret: string,
  handle: (data: unknown) => Promise<unknown>,
) {
  serviceSecret.parse(secret);
  const { endpoint, scope, limit } = limits(channel);
  let start = Date.now(),
    count = 0;
  const seen = new Map<string, number>();
  const server = createServer(
    { requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 4096 },
    async (req, res) => {
      if (req.method !== 'POST' || req.url !== endpoint) {
        res.writeHead(404).end();
        return;
      }
      try {
        if (Date.now() - start >= 1000) {
          count = 0;
          start = Date.now();
        }
        if (++count > 200) {
          busy(req, res, secret, scope);
          return;
        }
        const body = await readBody(req, limit);
        verify(req, mac(secret, scope + 'request', body));
        const parsed: unknown = JSON.parse(body);
        const { nonce, sent } = headers.parse(parsed);
        const now = Date.now();
        // 每个实例只保存短时防重放标识，不保存业务输入。
        for (const [id, expiry] of seen) {
          if (expiry >= now) break;
          seen.delete(id);
        }
        if (
          Math.abs(now - sent) > 15000 ||
          seen.has(nonce) ||
          seen.size >= 10000
        )
          throw Error('过期、重复或超限');
        seen.set(nonce, now + 30000);
        const data = JSON.stringify(await handle(parsed));
        if (Buffer.byteLength(data) > limit) throw Error('响应数据过大');
        res
          .writeHead(200, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-jim-signature': mac(secret, scope + 'response/' + nonce, data),
          })
          .end(data);
      } catch (error) {
        if (error instanceof WireBusy) busy(req, res, secret, scope);
        else res.writeHead(400).end();
      }
    },
  );
  server.maxConnections = 128;
  server.setTimeout(channel === 'jim-module' ? 15000 : 5000, (socket) =>
    socket.destroy(),
  );
  return server;
}

export async function signedCall(
  channel: Channel,
  { origin, secret }: { origin: string; secret: string },
  payload: Record<string, unknown>,
) {
  const { endpoint, scope, limit } = limits(channel);
  if (!validOrigin(origin)) throw Error('独立服务地址不合法');
  const nonce = randomUUID();
  const body = JSON.stringify({
    ...payload,
    version: 1,
    nonce,
    sent: Date.now(),
  });
  if (Buffer.byteLength(body) > limit) throw Error('调用数据过大');
  const request = origin.startsWith('https:') ? httpsRequest : httpRequest;
  const signature = mac(secret, scope + 'request', body);
  const pool = acquire(origin);
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      request(
        origin + endpoint,
        {
          method: 'POST',
          agent: pool.agent,
          signal: AbortSignal.timeout(
            channel === 'jim-module' && !payload.probe ? 12000 : 1500,
          ),
          headers: {
            'content-type': 'application/json',
            'x-jim-signature': signature,
          },
        },
        resolve,
      )
        .once('error', reject)
        .end(body);
    });
    if (response.statusCode === 429) {
      await readBody(response, 0);
      verify(response, mac(secret, scope + 'busy/429', signature));
      throw new WireBusy();
    }
    if (response.statusCode !== 200) {
      response.destroy();
      throw Error('独立服务拒绝请求');
    }
    const data = await readBody(response, limit);
    verify(response, mac(secret, scope + 'response/' + nonce, data));

    return JSON.parse(data) as unknown;
  } finally {
    release(origin, pool);
  }
}
