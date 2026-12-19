import { planUpgrade } from './module-upgrade.js';
import { supplier as before } from './codegen-guide.js';
it('增量规划阻断破坏性修改和手改冲突，复检必须无差异', () => {
  const after = structuredClone(before);
  after.fields.push({
    property: 'alias',
    label: '别名',
    column: 'alias',
    type: 'string',
    length: 30,
    nullable: true,
  });
  const input = { before, after };
  const upgrade = (to: string) =>
    planUpgrade({ ...input, versions: { from: '1.9.0', to } });
  expect(upgrade('1.9.1').conflicts).toContain('version:minor');
  expect(upgrade('1.10.0')).toMatchObject({
    valid: true,
    minimumBump: 'minor',
    rollback: 'review_schema_first',
  });
  expect(upgrade('1.8.0').valid).toBe(false);
  expect(() => upgrade('latest')).toThrow();
  expect(planUpgrade(input)).toMatchObject({
    valid: true,
    converged: false,
    migrations: ['add:purchasing_supplier.alias'],
    compatibility: {
      labels: ['purchasing_supplier.alias'],
      verification: ['old_rows', 'old_snapshots', 'zh', 'en', 'repeat_preview'],
    },
    databaseChanged: false,
  });
  expect(planUpgrade({ ...input, check: true }).valid).toBe(false);
  const preview = {
    spec: after,
    files: [{ key: 'admin:file', action: 'skip-modified' }],
  };
  expect(planUpgrade({ ...input, preview }).valid).toBe(false);
  preview.files[0].action = 'unchanged';
  const verified = planUpgrade({ ...input, preview, check: true });
  expect(verified.converged).toBe(true);
  expect(verified.next).not.toContain('write_spec');
  expect(() =>
    planUpgrade({ ...input, preview: { ...preview, spec: before } }),
  ).toThrow();
  expect(planUpgrade({ before: after, after: before }).valid).toBe(false);
  after.fields[0].unique = true;
  expect(planUpgrade(input).valid).toBe(false);
});

it('按操作要求列与唯一索引证据，删除和改列仍需人工审查', () => {
  const after = structuredClone(before);
  after.title += '新版';
  const evidence = () => planUpgrade({ before, after }).diagnostics.evidence;
  expect(evidence()).toMatchObject({
    columns: 'not_applicable',
    indexes: 'not_applicable',
  });
  const field = after.fields[0];
  field.unique = true;
  expect(evidence()).toMatchObject({
    columns: 'not_applicable',
    indexes: 'missing',
  });
  const migration = '1866886546294-UpdatePurchasingSupplier-abc1234567.ts';
  const row = { table: before.tableName, column: field.column, migration };
  const history = {
    registered: ['1866886546292-CreatePurchasingSupplier.ts', migration],
    applied: [
      'CreatePurchasingSupplier1866886546292',
      'UpdatePurchasingSupplierabc12345671866886546294',
    ],
  };
  const index = (actual: unknown, drop = false) =>
    planUpgrade({
      before: drop ? after : before,
      after: drop ? before : after,
      history: { ...history, indexes: [{ ...row, actual }] },
    }).diagnostics.evidence.indexes;
  expect(
    index({
      unique: true,
      columns: ['tenant_id', field.column, 'active_guard'],
    }),
  ).toBe('verified');
  expect(index(null)).toBe('conflict');
  expect(index(null, true)).toBe('verified');
  expect(index({ unique: true, columns: [field.column] })).toBe('conflict');
  after.fields.push({
    property: 'memo',
    column: 'memo',
    type: 'string',
    length: 30,
    label: '备注',
    nullable: true,
  });
  expect(evidence()).toMatchObject({ columns: 'missing', indexes: 'missing' });
  field.length = 110;
  expect(evidence().columns).toBe('conflict');
});
it('按模块对照迁移历史，识别缺口、乱序、跨模块文件和待执行增量', () => {
  const registered = [
    '1866886546292-CreatePurchasingSupplier.ts',
    '1866886546294-UpdatePurchasingSupplier-abc1234567.ts',
  ];
  const applied = [
    'CreatePurchasingSupplier1866886546292',
    'UpdatePurchasingSupplierabc12345671866886546294',
  ];
  const input = {
    before,
    after: before,
    preview: {
      spec: before,
      files: [{ key: 'server:entity', action: 'unchanged' }],
    },
  };
  const compare = (done: string[], files = registered, check = true) =>
    planUpgrade({
      ...input,
      history: { registered: files, applied: done },
      check,
    });
  expect(compare(applied)).toMatchObject({
    valid: true,
    converged: true,
    remainingMigrations: [],
    databaseChanged: false,
  });
  const pending = compare(applied.slice(0, 1), registered, false);
  expect(pending).toMatchObject({
    valid: true,
    converged: false,
    remainingMigrations: registered.slice(1),
  });
  expect(pending.next).not.toContain('write_spec');
  expect(compare([]).conflicts).toContain('history:pending');
  expect(compare(applied.slice(1)).conflicts).toContain('history:diverged');
  expect(
    compare([], [registered[0], registered[1], registered[1]]).conflicts,
  ).toContain('history:order');
  expect(compare([], ['1866886546292-CreateOther.ts']).conflicts).toContain(
    'history:tables',
  );
  expect(compare(applied).digest).not.toBe(pending.digest);
});
it('逐列对照登记、执行与结构，已生效但未记账的 DDL 不得重放', () => {
  const after = structuredClone(before);
  after.fields.push({
    property: 'alias',
    column: 'alias',
    type: 'string',
    label: '别名',
    length: 30,
    nullable: true,
  });
  const migration = '1866886546294-UpdatePurchasingSupplier-abc1234567.ts';
  const registered = ['1866886546292-CreatePurchasingSupplier.ts', migration];
  const applied = [
    'CreatePurchasingSupplier1866886546292',
    'UpdatePurchasingSupplierabc12345671866886546294',
  ];
  const column = {
    migration,
    table: after.tableName,
    column: 'alias',
    actual: { type: 'varchar(30)', nullable: true },
  };
  const audit = {
    component: after.moduleName + '/' + after.businessName,
    checks: { migrations: true, package: null },
  };
  const run = (actual: typeof column.actual | null, done = true) =>
    planUpgrade({
      before,
      after,
      audit,
      history: {
        registered,
        applied: applied.slice(0, done ? 2 : 1),
        observed: [{ ...column, actual }],
      },
    });
  const partial = run(column.actual, false);
  expect(partial.valid).toBe(false);
  expect(partial.diagnostics).toMatchObject({
    version: 3,
    preview: null,
    evidence: {
      history: true,
      audit: true,
      columns: 'conflict',
      indexes: 'not_applicable',
    },
  });
  const report = planUpgrade({
    before,
    after,
    preview: {
      spec: after,
      fingerprint: 'preview-a',
      files: [{ key: 'server:a', action: 'unchanged' }],
    },
  });
  expect(report.diagnostics.target).toBe(partial.diagnostics.target);
  expect(report.diagnostics.preview).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(report)).not.toContain('preview-a');
  expect(planUpgrade({ before, after: before }).diagnostics.target).not.toBe(
    report.diagnostics.target,
  );
  expect(partial.diagnostics.issues).toEqual([
    'grants_unknown',
    'schema',
    'pending',
    'blocked',
  ]);
  expect(partial.next).not.toContain('verify_migration');
  expect(run(null, false).valid).toBe(true);
  expect(run(null).valid).toBe(false);
  expect(run({ ...column.actual, type: 'varchar(10)' }).valid).toBe(false);
  expect(run({ ...column.actual, nullable: false }).valid).toBe(false);
  expect(run(column.actual).valid).toBe(true);
  expect(
    planUpgrade({
      before,
      after,
      history: { registered, applied, observed: [] },
    }).valid,
  ).toBe(false);
  expect(
    planUpgrade({
      before,
      after,
      audit: { ...audit, checks: { migrations: false, package: false } },
    }).diagnostics.issues,
  ).toEqual(expect.arrayContaining(['grants_missing', 'registration']));
  expect(() =>
    planUpgrade({ before, after, audit: { ...audit, component: 'other/key' } }),
  ).toThrow();
});
