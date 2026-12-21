// 独立演练库。仅用合成数据，调用端必须从登录上下文取租户及办理人。
import { DatabaseSync } from 'node:sqlite';

export function openLedger(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS posting (
      tenant TEXT, document TEXT, version INTEGER, approval TEXT, serial TEXT, actor TEXT,
      PRIMARY KEY(tenant,document), UNIQUE(tenant,approval), UNIQUE(tenant,serial)
    );
    CREATE TABLE IF NOT EXISTS movement (
      tenant TEXT, document TEXT, line INTEGER, item TEXT, quantity INTEGER CHECK(quantity>0),
      PRIMARY KEY(tenant,document,line)
    );
    CREATE TABLE IF NOT EXISTS attempt (
      tenant TEXT, key TEXT, document TEXT, version INTEGER, PRIMARY KEY(tenant,key)
    );
    CREATE TABLE IF NOT EXISTS delivery (
      tenant TEXT, event TEXT, attempt INTEGER, state TEXT, effects INTEGER,
      PRIMARY KEY(tenant,event)
    );`);
  return db;
}

// 每次（含重试）都由受信任的适配器经当前会话读单据、供应商及审批快照。
export async function receive(db, access, { id, version, key }, afterLine) {
  const { tenant, actor, load } = access;
  const { order, supplier, document } = await load(id);
  const { instance, businessSnapshot: snap } = document;
  if (
    !actor ||
    !tenant ||
    !key ||
    order.id !== id ||
    order.version !== version ||
    !order.enabled ||
    order.approvalStatus !== 'approved' ||
    !supplier.enabled ||
    supplier.id !== order.supplierId ||
    supplier.id !== snap.supplierId ||
    order.orderNo !== snap.orderNo ||
    order.reviewTotal !== snap.reviewTotal ||
    instance.status !== 'approved' ||
    instance.id !== order.approvalId ||
    instance.businessType !== 'receiving/request' ||
    instance.businessId.split(':')[0] !== id
  )
    throw Error('unapproved');
  const lines = JSON.parse(snap._reviewLines);
  if (
    !Array.isArray(lines) ||
    !lines.length ||
    lines.length > 200 ||
    lines.some(
      (row) =>
        !row.item?.trim() ||
        !/^\d{1,10}$/.test(row.quantity) ||
        Number(row.quantity) < 1,
    )
  )
    throw Error('lines');
  // 事务内没有网络请求。业务主键独立于请求键和重试时的办理人。
  db.exec('BEGIN IMMEDIATE');
  try {
    const prev = db
      .prepare('SELECT * FROM attempt WHERE tenant=? AND key=?')
      .get(tenant, key);
    if (prev && (prev.document !== id || prev.version !== version))
      throw Error('key conflict');
    const old = db
      .prepare('SELECT * FROM posting WHERE tenant=? AND document=?')
      .get(tenant, id);
    if (old && (old.version !== version || old.approval !== instance.id))
      throw Error('revision conflict');
    if (!prev)
      db.prepare('INSERT INTO attempt VALUES (?,?,?,?)').run(
        tenant,
        key,
        id,
        version,
      );
    if (!old) {
      db.prepare('INSERT INTO posting VALUES (?,?,?,?,?,?)').run(
        tenant,
        id,
        version,
        instance.id,
        order.orderNo,
        actor,
      );
      const move = db.prepare('INSERT INTO movement VALUES (?,?,?,?,?)');
      lines.forEach(({ item, quantity }, i) => {
        move.run(tenant, id, i, item, Number(quantity));
        afterLine?.(i);
      });
    }
    db.exec('COMMIT');
    return { id, version, approval: instance.id, count: lines.length };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// 先持久化核对状态。崩溃或连接中断后只查询，明确拒绝才允许新尝试。
export function claim(db, tenant, event) {
  return db
    .prepare(
      `INSERT INTO delivery VALUES (?,?,1,'unknown',0)
    ON CONFLICT(tenant,event) DO UPDATE SET attempt=attempt+1,state='unknown'
    WHERE state='rejected' RETURNING attempt`,
    )
    .get(tenant, event)?.attempt;
}
export function reconcile(db, tenant, event, attempt, result) {
  if (!['accepted', 'rejected'].includes(result))
    throw Error('unexpected result');
  return db
    .prepare(
      `UPDATE delivery SET state=?,effects=effects+?
    WHERE tenant=? AND event=? AND attempt=? AND state='unknown'`,
    )
    .run(result, Number(result === 'accepted'), tenant, event, attempt).changes;
}
