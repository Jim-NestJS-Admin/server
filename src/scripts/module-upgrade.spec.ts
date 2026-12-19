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
