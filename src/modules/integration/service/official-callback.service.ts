import { Injectable } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { UNRESOLVED_TENANT_ID } from '../../../core/tenant/tenant.constants.js';

type SignedQuery = { timestamp: string; nonce: string; signature: string };
const invalid = () => crudErrors.badRequest('公众号回调无效');

/** 仅接收扁平明文信封。没有通用 XML 解释器，不展开实体或读取外部资源。 */
function delivery(body: unknown, account: string, openid?: string) {
  if (typeof body !== 'string' || Buffer.byteLength(body) > 65536)
    throw invalid();
  const xml = body.trim();
  if (!xml.startsWith('<xml>') || !xml.endsWith('</xml>')) throw invalid();
  const fields = new Map<string, string>();
  const tag =
    /\s*<(ToUserName|FromUserName|CreateTime|MsgType|Event|EventKey|Ticket|MsgId|Content|MsgDataId|Idx)>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<&]*))<\/\1>/y;
  const inner = xml.slice(5, -6).trim();
  while (tag.lastIndex < inner.length) {
    const item = tag.exec(inner);
    if (!item || fields.has(item[1]) || (item[2] ?? item[3]).includes(']]>'))
      throw invalid();
    fields.set(item[1], item[2] ?? item[3]);
  }
  const from = fields.get('FromUserName') ?? '';
  const created = fields.get('CreateTime') ?? '';
  if (
    fields.get('ToUserName') !== account ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(from) ||
    (openid !== undefined && openid !== from) ||
    !/^\d{10,11}$/.test(created)
  )
    throw invalid();
  const type = fields.get('MsgType');
  const event = fields.get('Event');
  const id = fields.get('MsgId');
  if (
    type === 'text' &&
    !fields.has('Event') &&
    fields.has('Content') &&
    id &&
    /^\d{1,20}$/.test(id)
  )
    return [account, type, id];
  if (
    type === 'event' &&
    !fields.has('Content') &&
    (event === 'subscribe' || event === 'unsubscribe')
  )
    return [account, type, from, event, created];
  throw invalid();
}

@Injectable()
export class OfficialCallbackService {
  constructor(
    private readonly config: AppConfigService,
    private readonly context: RequestContext,
    private readonly redis: RedisService,
  ) {}

  verify(query: SignedQuery) {
    const {
      officialToken: token,
      officialAccountId: account,
      officialTenantId: tenantId,
    } = this.config.integration;
    if (
      !token ||
      !account ||
      !tenantId ||
      tenantId === UNRESOLVED_TENANT_ID ||
      tenantId !== this.context.current().tenantId
    )
      throw crudErrors.notFound();
    const { timestamp, nonce, signature } = query;
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) throw invalid();
    const expected = createHash('sha1')
      .update([token, timestamp, nonce].sort().join(''))
      .digest();
    const received = Buffer.from(signature, 'hex');
    if (
      received.length !== expected.length ||
      !timingSafeEqual(expected, received)
    )
      throw invalid();
    return { account, tenantId };
  }

  async receive(query: SignedQuery & { openid?: string }, body: unknown) {
    const { account, tenantId } = this.verify(query);
    // 公众号明文协议的签名不覆盖正文。只确认传输，绝不据此建立身份、执行业务或转发。
    const identity = delivery(body, account, query.openid);
    const hash = createHash('sha256')
      .update(JSON.stringify(identity))
      .digest('hex');
    const key = this.redis.tenantKey(tenantId, 'integration', 'official', hash);
    await this.redis.call((r) => r.set(key, '1', 'EX', 600, 'NX'));
    return 'success';
  }
}
