import { bootstrapCredentials } from './bootstrap-credentials.js';
import { projectDoctor } from './project-doctor.js';
import { parseEnv } from 'node:util';
import { auditModule } from './module-audit.js';
import { supplier } from './codegen-guide.js';
import { modulePlan } from './module-plan.js';
import { runJim, selectModules } from './jim.js';
import { execFileSync } from 'node:child_process';
import { onTestFinished } from 'vitest';
import {
  rmSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('离线计划与示例权限一致，审批须单独登记', () => {
  const result = runJim(['plan', 'supplier', '--approval']);
  expect(result).toMatchObject({
    valid: true,
    privateFields: ['contactPhone'],
    permissions: expect.arrayContaining(['purchasing:supplier:recycle']),
    review: { adapter: 'DocumentReviewService' },
  });
  expect(selectModules('member,supplier,member')).toEqual([
    'cms',
    'member',
    'supplier',
  ]);
  expect(selectModules(undefined)).toEqual([]);
  expect(() => selectModules('unknown')).toThrow();
  expect(() => runJim(['plan', 'supplier', '--apply'])).toThrow();
});
it('命令行校验复核策略与升级复检，缺少预览时不能验收', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-cli-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'spec.json');
  writeFileSync(file, JSON.stringify({ fields: ['qty'] }));
  expect(runJim(['workflow', file])).toMatchObject({
    automaticConfirmation: false,
    policy: { pauseOnQuestions: true },
  });
  writeFileSync(file, JSON.stringify(supplier));
  expect(runJim(['upgrade', file, file, '--check'])).toMatchObject({
    valid: false,
    conflicts: ['require_clean_preview'],
  });
});
it('初始化只导出两个仓库的已跟踪源码，预览、目录保护和模块选择生效', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-init-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const repo of ['server', 'admin']) {
    const cwd = join(root, repo);
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' });
    mkdirSync(join(cwd, 'src'), { recursive: true });
    git('init', '-q');
    writeFileSync(join(cwd, 'package.json'), '{}');
    writeFileSync(
      join(cwd, 'src/examples.ts'),
      'export const selected: readonly string[] = [];',
    );
    writeFileSync(join(cwd, '.env.local'), 'ignore');
    if (repo === 'server')
      writeFileSync(
        join(cwd, '.env.example'),
        readFileSync(join(process.cwd(), '.env.example')),
      );
    writeFileSync(join(cwd, '.npmrc'), 'ignore');
    if (repo === 'admin')
      expect(runJim(['doctor'], join(root, 'server'))).toMatchObject({
        ready: false,
        sources: expect.arrayContaining([
          expect.objectContaining({ revision: null }),
        ]),
      });
    mkdirSync(join(cwd, 'examples'));
    writeFileSync(join(cwd, 'examples/sample.txt'), 'demo');
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      '测试',
    );
    writeFileSync(join(cwd, 'notes.md'), 'ignore');
  }
  const server = join(root, 'server'),
    target = join(root, 'demo');
  const args = ['init', target, '--modules', 'member,supplier'];
  expect(runJim(args, server)).toMatchObject({
    created: false,
    selected: ['cms', 'file', 'member', 'supplier'],
    dependencies: {
      order: ['file', 'cms', 'member', 'supplier'],
      added: ['cms'],
    },
  });
  expect(existsSync(target)).toBe(false);
  expect(() =>
    runJim(['init', join(server, 'nested'), '--apply'], server),
  ).toThrow();
  expect(runJim([...args, '--apply'], server)).toMatchObject({ created: true });
  const start = readFileSync(join(target, 'START.md'), 'utf8');
  expect(start).toContain(
    'plan .agents/skills/jim-crud/references/resource.json',
  );
  expect(start).not.toMatch(/采购|inspection|receiving/);
  expect(existsSync(join(target, 'server/examples'))).toBe(false);
  const extra = join(root, 'extra');
  expect(
    runJim(['init', extra, '--with-examples', '--apply'], server),
  ).toMatchObject({ withExamples: true, selected: ['file'] });
  expect(existsSync(join(extra, 'server/examples/sample.txt'))).toBe(true);
  expect(start).toMatch(
    /--offline.*inspect_module[\s\S]+Remove --offline and reconnect.*preview_spec.*write_spec.*preview_module_sync/,
  );
  expect(() => runJim([...args, '--apply'], server)).toThrow();
  expect(
    readFileSync(join(target, 'server/src/examples.ts'), 'utf8'),
  ).toContain("['cms', 'file', 'member', 'supplier']");
  for (const repo of ['server', 'admin']) {
    for (const file of ['notes.md', '.env.local', '.git'])
      expect(existsSync(join(target, repo, file))).toBe(false);
  }
  expect(readFileSync(join(target, 'admin/.npmrc'), 'utf8')).not.toContain(
    'ignore',
  );
  const demo = join(root, 'configured');
  const setup = runJim(['init', demo, '--setup', '--apply'], server);
  for (const dir of [target, demo]) {
    const instructions = readFileSync(join(dir, 'START.md'), 'utf8');
    expect(instructions).toMatch(/pnpm build[\s\S]+pnpm jim doctor/);
    expect(instructions).toContain('Skip documentation checks');
  }
  const vars = readFileSync(join(demo, 'server/.env'), 'utf8');
  const creds = bootstrapCredentials(parseEnv(vars));
  expect(creds.password.length).toBeGreaterThanOrEqual(32);
  const doctor = projectDoctor(join(demo, 'server'));
  expect(doctor.bootstrap.status).toBe('pass');
  expect(JSON.stringify([setup, doctor])).not.toContain(creds.password);
  const key = vars.match(/^AUTH_TOTP_KEY=([0-9a-f]{64})$/m)?.[1];
  expect(key).toBeTruthy();
  expect(JSON.stringify(setup)).not.toContain(key!);
  expect(readFileSync(join(demo, 'admin/.env.local'), 'utf8')).toContain(
    'http://127.0.0.1:3000',
  );
  const check = runJim(['release-check', join(demo, 'server/.env')], server);
  expect(check).toMatchObject({
    ready: false,
    deployed: false,
    blockers: expect.arrayContaining(['production.mode']),
  });
  expect(JSON.stringify(check)).not.toContain(key!);
  writeFileSync(join(server, 'package.json'), '[]');
  expect(() =>
    runJim(['init', join(root, 'second'), '--apply'], server),
  ).toThrow();
}, 30000);

it('单表审批必须显式选择公开字段，生成菜单、服务和显示配置', () => {
  const plan = (reviewFields: string[]) =>
    modulePlan(
      Object.assign({}, supplier, {
        options: Object.assign({}, supplier.options, { reviewFields }),
      }),
    );
  expect(plan(['name'])).toMatchObject({
    valid: true,
    review: { generated: true },
    document: {
      submissionHistory: 'workflowInstanceSubmissionHistory',
      localeKeys: expect.arrayContaining([
        'documents.purchasing.supplier.title',
        'documents.purchasing.supplier.name',
      ]),
      sharedLabels: 'businessDoc.fields',
    },
    files: expect.arrayContaining([
      'server/src/modules/purchasing/supplier.review.ts',
      'admin/src/views/purchasing/supplier/review.document.json',
    ]),
    permissions: expect.arrayContaining(['purchasing:supplier:submit']),
  });
  for (const keys of [
    [],
    ['contactPhone'],
    ['name', 'name'],
    ['unknown'],
    ['approvalStatus'],
  ])
    expect(plan(keys).valid).toBe(false);
});
it('缺少套餐权限清单时不会判断为已交付', () => {
  expect(runJim(['audit', 'supplier', '--approval'])).toMatchObject({
    valid: true,
    ready: false,
    checks: { menu: true, approval: true, package: null },
  });
});

it('实际权限缺口、未发布来源与程序注册分开核对', () => {
  const plan = modulePlan(supplier, true);
  if (!plan.valid || !plan.review) throw Error('plan');
  const grants = [
    ...plan.permissions,
    ...plan.review.requiredPermissions,
    plan.review.submitPermission,
  ];
  const evidence = {
    migrations: ['CreatePurchasingSupplier1814906215544'],
    permissions: grants,
    components: [plan.component],
    publishedSources: [plan.component],
  };
  expect(
    auditModule(supplier, true, grants, process.cwd(), evidence),
  ).toMatchObject({
    checks: { appModule: true, package: true },
    runtime: {
      workflow: true,
      menu: true,
      missingMigrations: [],
      missingPermissions: [],
    },
  });
  expect(
    auditModule(supplier, true, grants, process.cwd(), {
      ...evidence,
      permissions: [],
      publishedSources: [],
    }),
  ).toMatchObject({
    ready: false,
    runtime: {
      workflow: false,
      missingPermissions: expect.arrayContaining(['workflow:instance:add']),
    },
  });
});

it('旧项目在业务表前显式创建元数据表可通过，缺失时阻断', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-legacy-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'src/database/migrations');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'src/scripts'));
  const name = '1792193351160-CreatePurchasingSupplier';
  writeFileSync(
    join(root, 'src/scripts/bootstrap-local.ts'),
    "import {CreatePurchasingSupplier1792193351160} from '../database/migrations/" +
      name +
      ".js';const migrations=[CreatePurchasingSupplier1792193351160];",
  );
  const file = join(dir, name + '.ts');
  const check = (table: string, ok: boolean) => {
    writeFileSync(
      file,
      "async up(q){ await q.createTable(new Table({ name: '" +
        table +
        "' })); }",
    );
    expect(auditModule(supplier, false, [], root)).toMatchObject({
      checks: { migrations: ok },
    });
  };
  check('purchasing_supplier', false);
  check('typeorm_metadata', true);
});

it('T143–T145 CLI 和 MCP 共用离线流程配置检查，禁止与自动通过、任意外部渠道混用', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-workflow-check-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'flow.json');
  const input = {
    designer: {
      schemaVersion: 1,
      nodes: [
        {
          id: 'warehouse',
          name: 'Warehouse',
          type: 'approve',
          actor: { type: 'users', ids: ['12', '15'] },
          mode: 'any',
          claimPool: true,
          notification: 'inbox',
          empty: 'stop',
          skipRepeated: false,
          allowTransfer: false,
          rejectTo: 'applicant',
        },
      ],
    },
  };
  const check = (patch: object) => {
    writeFileSync(
      file,
      JSON.stringify({
        designer: {
          ...input.designer,
          nodes: [{ ...input.designer.nodes[0], ...patch }],
        },
      }),
    );
    return runJim(['workflow-check', file]);
  };
  expect(check({})).toMatchObject({
    valid: true,
    queues: ['warehouse'],
    inboxOnly: ['warehouse'],
  });
  for (const patch of [
    { mode: 'all' },
    { notification: 'url' },
    { empty: 'pass' },
    { allowTransfer: true },
    { skipRepeated: true },
    { timeout: { minutes: 30, action: 'remind' } },
  ])
    expect(check(patch)).toMatchObject({ valid: false });
});

it('只有同一个干净开发分支的单模块提交能按摘要回退，不改变历史', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-undo-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: root, encoding: 'utf8', windowsHide: true, stdio: 'pipe' },
    ).trim();
  git('init', '-q', '-b', 'feature');
  const dir = join(root, 'src/modules/demo');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'example.ts');
  for (const content of ['first', 'second']) {
    writeFileSync(file, content);
    git('add', '.');
    git('commit', '-qm', '测试');
  }
  const hash = git('rev-parse', 'HEAD');
  const args = ['rollback', hash];
  const preview = runJim(args, root) as { digest: string };
  expect(readFileSync(file, 'utf8')).toBe('second');
  expect(() => runJim([...args, '--apply', 'bad'], root)).toThrow();
  expect(runJim([...args, '--apply', preview.digest], root)).toMatchObject({
    applied: true,
    databaseChanged: false,
  });
  expect(readFileSync(file, 'utf8')).toBe('first');
  expect(git('rev-parse', 'HEAD')).toBe(hash);
  expect(() => runJim([...args, '--apply', preview.digest], root)).toThrow();
}, 20000);

it('无 Git 历史不能通过工作区检查', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-unversioned-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const repo of ['server', 'admin']) mkdirSync(join(root, repo));
  expect(runJim(['doctor'], join(root, 'server'))).toMatchObject({
    ready: false,
    checks: expect.arrayContaining([
      expect.objectContaining({
        name: 'git.clean',
        status: 'skipped',
        hint: expect.stringContaining('server、admin'),
      }),
    ]),
  });
});

it('完整初始化拒绝缺失、弱口令、同名和超长凭据，错误不带配置值', () => {
  for (const password of [
    undefined,
    '',
    'weak',
    'lettersOnly',
    'operator7',
    'A1' + '界'.repeat(24),
  ]) {
    const run = () =>
      bootstrapCredentials({
        BOOTSTRAP_USERNAME: 'Operator7',
        BOOTSTRAP_PASSWORD: password,
      });
    expect(run).toThrow('BOOTSTRAP_PASSWORD');
    if (password) expect(run).not.toThrow(password);
  }
  expect(projectDoctor('missing-server').bootstrap.status).toBe('fail');
});
