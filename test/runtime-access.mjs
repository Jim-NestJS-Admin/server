// 仅供已登记 asset/access 并发布双人流程的一次性导出项目。使用真实管理请求，SQL 只做行锁和结果核对。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import mysql from 'mysql2/promise';

export async function accessRace({ launch, call, login, redis }) {
  const env = process.env;
  assert.equal(env.JIM_ACCESS_LAB, '1');
  assert.equal(env.JIM_CLUSTER_TEST, '1');
  assert.equal(env.DB_HOST, '127.0.0.1');
  assert.equal(env.DB_NAME, 'jim_admin_local');
  assert(
    existsSync('../jim-project.json') &&
      existsSync('src/modules/asset/access.jim.json'),
    '仅在临时设备工程执行',
  );
  const db = await mysql.createConnection({
    host: env.DB_HOST,
    port: Number(env.DB_PORT),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  const query = async (text, values = []) => (await db.query(text, values))[0];
  try {
    const peers = await Promise.all([launch('api'), launch('api')]);
    const admin = await login(...peers);
    const { currentOrg } = await call(peers[0], 'session/profile', admin);
    const { definitionId } = await call(
      peers[1],
      'asset/access/review-plan',
      admin,
      {},
    );
    assert(definitionId, '请先发布指向独立审批人的设备领用流程');
    const permissions = [
      'asset:access:page',
      'asset:access:info',
      'asset:access:add',
      'asset:access:update',
      'asset:access:submit',
      'workflow:instance:add',
      'workflow:instance:info',
      'workflow:instance:page',
    ];
    const version = async () =>
      Number(await redis.get(env.REDIS_KEY_PREFIX + 't:1:perm:ver'));
    for (const [a, b] of [peers, [peers[1], peers[0]]]) {
      for (const submitFirst of [false, true]) {
        const name = 'lab' + randomUUID().replaceAll('-', '').slice(0, 12);
        const password = 'Aa1!' + randomUUID();
        const user = await call(a, 'system/user/create', admin, {
          username: name,
          nickname: name,
          password,
          defaultOrgId: currentOrg.id,
          enabled: true,
        });
        const role = await call(b, 'system/role/add', admin, {
          data: {
            name,
            code: name,
            enabled: true,
            dataScope: 'self',
            permissions,
            customOrgIds: [],
          },
        });
        const binding = await call(a, 'system/user-role/add', admin, {
          data: { userId: user.id, roleId: role.id, scopeOrgId: currentOrg.id },
        });
        const s = await login(a, b, 'default', env.REDIS_KEY_PREFIX, {
          username: name,
          password,
        });
        const row = await call(a, 'asset/access/add', s, {
          data: { device: name, reason: '双节点验收', enabled: true },
        });
        const key = randomUUID(),
          params = { id: row.id, version: row.version, definitionId };
        const submit = (node) =>
          call(
            node,
            'asset/access/submit',
            s,
            params,
            [200, 401, 403, 409],
            key,
          );
        const before = await version();
        await db.beginTransaction();
        let request;
        try {
          await query('SELECT id FROM asset_access WHERE id=? FOR UPDATE', [
            row.id,
          ]);
          request = submit(a);
          let waiting = false;
          for (let i = 0; i < 100; i++) {
            const list = await query('SHOW FULL PROCESSLIST');
            if (
              list.some((r) => /asset_access.*for update/is.test(r.Info ?? ''))
            ) {
              waiting = true;
              break;
            }
            await wait(30);
          }
          assert(waiting, '未观察到另一进程等待目标单据行锁');
          assert.equal(await submit(b), 409);
          if (submitFirst) {
            await db.commit();
            assert.equal(await request, 200);
            assert.equal(await submit(b), 200);
          }
          await Promise.all([
            call(b, 'system/role/update', admin, {
              id: role.id,
              version: role.version,
              data: { permissions: ['asset:access:page'] },
            }),
            call(a, 'system/user-role/delete', admin, { ids: [binding.id] }),
          ]);
        } finally {
          await db.rollback();
        }
        assert.equal(await version(), before + 2);
        assert.equal(await request, submitFirst ? 200 : 401);
        assert.equal(await submit(b), 401);
        const [stored] = await query(
          'SELECT version,approval_status FROM asset_access WHERE id=?',
          [row.id],
        );
        assert.equal(stored.approval_status, submitFirst ? 'running' : 'draft');
        assert.equal(Number(stored.version), row.version + Number(submitFirst));
        const instances = await query(
          "SELECT id FROM wf_instance WHERE tenant_id=1 AND business_type='asset/access' AND business_id=?",
          [row.id + ':' + row.version],
        );
        assert.equal(instances.length, Number(submitFirst));
        const audit = await query(
          "SELECT success FROM sys_operation_log WHERE tenant_id=1 AND created_by=? AND action='asset:access:submit'",
          [user.id],
        );
        assert.equal(audit.length, 1);
        assert.equal(Number(audit[0].success), Number(submitFirst));
        console.log(
          a === peers[0] ? 'A' : 'B',
          submitFirst ? '送审先提交' : '先撤权',
          instances.length,
          '个实例，权限版本增加 2',
        );
      }
    }
  } finally {
    await db.end();
  }
}
