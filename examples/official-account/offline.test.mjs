// 只验证授权和消息投递的业务约束。输入为平台适配器验签、解析之后的合成数据。
// 无网络、凭据、真实用户或数据库；不能作为 HTTP 接收端。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

function sandbox() {
  const grants = new Map();
  const inbox = new Map();
  const key = (tenant, app, id) => JSON.stringify([tenant, app, id]);
  return {
    start(tenant, app, now) {
      const state = randomUUID();
      grants.set(key(tenant, app, state), now + 300_000);
      return state;
    },
    async authorize(tenant, app, state, now, exchange) {
      const id = key(tenant, app, state);
      const until = grants.get(id);
      if (!grants.delete(id) || now >= until) throw Error('无效或过期授权');
      const result = await exchange();
      if (result.app !== app || !result.subject) throw Error('身份不匹配');
      return { tenant, app, subject: result.subject };
    },
    receive(tenant, app, verified, event) {
      if (
        !verified ||
        event.channel !== 'official-account' ||
        event.allowOutbound !== false ||
        !event.delivery ||
        !event.subject ||
        !['subscribe', 'unsubscribe', 'text'].includes(event.event)
      ) {
        throw Error('拒绝投递');
      }
      const id = key(tenant, app, event.delivery);
      if (inbox.has(id)) {
        const prior = inbox.get(id);
        if (prior.event !== event.event || prior.subject !== event.subject)
          throw Error('投递冲突');
        return 'duplicate';
      }
      inbox.set(id, { event: event.event, subject: event.subject });
      return 'accepted';
    },
  };
}

test('模拟授权限定租户和应用，过期或重复回调不换取身份', async () => {
  const client = sandbox();
  const state = client.start('alpha', 'news', 0);
  let calls = 0;
  const exchange = async () => {
    calls++;
    return { app: 'news', subject: 'synthetic-follower' };
  };
  await assert.rejects(client.authorize('beta', 'news', state, 1, exchange));
  await assert.rejects(client.authorize('alpha', 'other', state, 1, exchange));
  assert.equal(
    (await client.authorize('alpha', 'news', state, 1, exchange)).subject,
    'synthetic-follower',
  );
  await assert.rejects(client.authorize('alpha', 'news', state, 2, exchange));
  const expired = client.start('alpha', 'news', 0);
  await assert.rejects(
    client.authorize('alpha', 'news', expired, 300_000, exchange),
  );
  assert.equal(calls, 1);
});

test('合成关注事件与消息按租户和应用去重，拒绝未验证输入和外发', () => {
  const client = sandbox();
  const event = {
    channel: 'official-account',
    event: 'subscribe',
    subject: 'synthetic-follower',
    delivery: 'fixture-01',
    allowOutbound: false,
  };
  const receive = (body, verified = true) =>
    client.receive('alpha', 'news', verified, body);
  assert.throws(() => receive(event, false));
  assert.throws(() => receive({ ...event, allowOutbound: true }));
  assert.equal(receive(event), 'accepted');
  assert.equal(receive(event), 'duplicate');
  assert.throws(() => receive({ ...event, event: 'text' }));
  assert.equal(
    receive({ ...event, event: 'text', delivery: 'fixture-02' }),
    'accepted',
  );
  assert.equal(client.receive('beta', 'news', true, event), 'accepted');
  assert.equal(client.receive('alpha', 'other', true, event), 'accepted');
});
