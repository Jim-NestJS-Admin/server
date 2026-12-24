import { assertJimCommand, DevelopmentDenied } from './development-context.js';
import { upgradePair } from './platform-upgrade.js';
import { compareBusiness } from './business-metrics.js';
import { projectChecks } from '../modules/codegen/project-checks.js';
import { boundaries } from './readiness.js';
import { rollback } from './module-rollback.js';
import {
  readiness,
  benchmark,
  compareBenchmark,
  releaseCheck,
} from './readiness.js';
import { localSetup } from './local-setup.js';
import { profile } from './profile.js';
import { inventory } from './inventory.js';
import { planComposition, modulePolicy } from '../core/composition/plan.js';
import 'reflect-metadata';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
} from 'node:fs';
import {
  basename,
  dirname,
  join,
  resolve,
  relative,
  isAbsolute,
} from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { localChecks, projectDoctor } from './project-doctor.js';
import { supplier } from './codegen-guide.js';
import { auditEvidence, auditModule } from './module-audit.js';
import { catalog, resolveModules } from './module-catalog.js';
import { searchGuide, readGuide } from './local-guide.js';
import { planPipeline } from './mcp-pipeline.js';
import { workflowSteps, reviewPolicy } from './review-workflow.js';
import { installation, moduleTarget, syncModules } from './module-install.js';
import { checkWorkflow } from './workflow-check.js';
import { planUpgrade } from './module-upgrade.js';
import { importPlan, modulePlan } from './module-plan.js';

import { delivery } from './module-delivery.js';
import { inspectRuntime, observeRuntime } from './runtime-check.js';
import { inspectDeployment } from './deployment-check.js';
import { readRecoveryJson } from './recovery-check.js';
import { serviceCommand, ServiceAdvice } from './service-cli.js';
import { pluginCommand } from './plugin-cli.js';
const help =
  'npm run jim -- plugin --help | service --help | module --help | deployment | reconcile manifest.json | runtime [--live] | review | impact <server/src/...> ... | verify | upgrade-check <server-ref> [admin-ref] | compare-business <current.json> <baseline.json> | readiness [--check] | release-check <env-file> [--compare baseline.json current.json] | benchmark <port> [--baseline previous.json] | delivery [--check | --apply digest | --local digest] | sync [--module area/key --state enabled|disabled|archived] [--check | --apply digest] | compose plan.json [--policy policy.json] | profile [cms,member,file,order,supplier|none] [--apply digest] | pipeline plan.json | workflow-check flow.json | workflow [policy.json] | rollback <HEAD-sha> [--admin] [--apply digest] | upgrade before.json after.json [--from x.y.z --to x.y.z] [--preview preview.json] [--history history.json] [--audit audit.json] [--check] | install <spec.json> [--requires area/key,...] [--optional area/key,...] [--adopt] [--disable | --uninstall] [--apply digest] | discover | modules [member,supplier] | docs [query] [--lang zh|en] | read <topic> [--lang zh|en] [--offset n] | doctor [spec.json] [--grants grants.json] [--evidence evidence.json] [--live] | audit <spec.json> [--approval] [--grants grants.json] [--evidence evidence.json] | import-plan <supplier 或规格.json> | plan <supplier 或规格.json> [--approval] | init <新目录> [--modules cms,member,file,order,supplier] [--with-examples] [--setup] [--apply]';
export function selectModules(list: string | undefined) {
  const modules = new Set(
    list === undefined ? [] : list.split(',').map((s) => s.trim()),
  );
  return resolveModules([...modules]).order.sort();
}
const projects = ['server', 'admin'] as const;
function git(root: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
}
function source(root: string) {
  if (
    !existsSync(join(root, 'package.json')) ||
    realpathSync(git(root, 'rev-parse', '--show-toplevel').trim()) !==
      realpathSync(root)
  )
    throw Error('请在并排放置的 server 和 admin 仓库中使用');
  const revision = git(root, 'rev-parse', 'HEAD').trim();
  const dirty = !!git(
    root,
    'status',
    '--porcelain',
    '--untracked-files=no',
  ).trim();
  const entries = git(root, 'ls-files', '--stage', '-z')
    .split('\0')
    .filter(Boolean);
  const files: string[] = [];
  for (const entry of entries) {
    const file = entry.slice(entry.indexOf('\t') + 1);
    if (
      /^(?:shots|\.github|\.husky)\//.test(file) ||
      (/(^|\/)(?:\.env[^/]*|\.git|\.npmrc|node_modules|dist|\.ssh|\.cache|data)(?:\/|$)|\.(?:pem|key|log|pfx|p12|sqlite|sql\.gz)$/i.test(
        file,
      ) &&
        file !== '.env.example')
    )
      continue;
    if (
      !/^100(644|755) /.test(entry) ||
      file.split('/').some((p) => !p || p === '..' || p === '.') ||
      /[\\:\r\n]/.test(file)
    )
      throw Error('无法安全导出该索引条目 ' + file);
    files.push(file);
  }
  return { root, files, revision, dirty };
}
function inside(root: string, target: string) {
  const part = relative(root, target);
  return !isAbsolute(part) && !/^\.\.(?:[\\/]|$)/.test(part);
}
function runJimAudit(args: string[], server: string) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      approval: { type: 'boolean' },
      grants: { type: 'string' },
      evidence: { type: 'string' },
    },
  });
  const [name] = positionals;
  if (
    positionals.length !== 1 ||
    !(name === 'supplier' || name.endsWith('.json'))
  )
    throw Error(help);
  const grants = values.grants
    ? (JSON.parse(readFileSync(String(values.grants), 'utf8')) as unknown)
    : undefined;
  if (
    grants !== undefined &&
    (!Array.isArray(grants) || !grants.every((p) => typeof p === 'string'))
  )
    throw Error('套餐权限应为字符串数组');
  return auditModule(
    name === 'supplier' ? supplier : JSON.parse(readFileSync(name, 'utf8')),
    !!values.approval,
    grants,
    server,
    values.evidence
      ? auditEvidence.parse(
          JSON.parse(readFileSync(String(values.evidence), 'utf8')),
        )
      : undefined,
  );
}
export function runJim(argv: string[], server = process.cwd()) {
  assertJimCommand(argv, server);
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help') return { help };
  if (cmd === 'plugin') return pluginCommand(rest, server);
  if (cmd === 'deployment' && !rest.length) return inspectDeployment(server);
  if (cmd === 'reconcile' && rest.length === 1) {
    let input: string;
    try {
      input = readFileSync(rest[0], 'utf8');
    } catch {
      return readRecoveryJson('');
    }
    return readRecoveryJson(input);
  }
  if (cmd === 'runtime' && !rest.length) return inspectRuntime(server);
  if (cmd === 'review' && !rest.length) {
    const report = boundaries(server);
    const complete = !!(report.counts.server && report.counts.admin);
    return {
      valid: complete && !report.violations.length,
      complete,
      ...report,
    };
  }
  if (cmd === 'impact' && rest.length && rest.length <= 20) {
    const report = boundaries(server, rest);
    return {
      valid: !report.impact.missing.length && !report.violations.length,
      ...report,
    };
  }
  if (cmd === 'upgrade-check' && rest.length >= 1 && rest.length <= 2)
    return upgradePair(server, rest[0], rest[1]);
  if (cmd === 'compare-business' && rest.length === 2)
    return compareBusiness(
      JSON.parse(readFileSync(rest[0], 'utf8').replace(/^\uFEFF/, '')),
      JSON.parse(readFileSync(rest[1], 'utf8').replace(/^\uFEFF/, '')),
    );
  if (cmd === 'delivery') {
    const { values } = parseArgs({
      args: rest,
      options: {
        apply: { type: 'string' },
        local: { type: 'string' },
        check: { type: 'boolean' },
      },
    });
    if (values.local !== undefined) {
      if (values.check || values.apply !== undefined || !values.local)
        throw Error('单独使用 delivery --local 与登记后的摘要');
      const report = delivery(server);
      if (
        values.local !== report.digest ||
        report.files.length ||
        report.problems.some((p) => p.includes(' / incomplete'))
      )
        throw Error('请先完成登记，再重新预检');
      const execute = (args: string[]) => {
        const child = spawnSync(process.execPath, args, {
          cwd: server,
          stdio: ['ignore', 2, 2],
        });
        if (child.status !== 0)
          throw Error('本机安装未完成，请检查构建与本地数据库状态后再试');
      };
      execute(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']);
      if (delivery(server).digest !== values.local)
        throw Error('构建期间预览发生变化');
      execute(['dist/scripts/bootstrap-local.js', '--menus-only']);
      return {
        localSyncComplete: true,
        runtimeVerified: false,
        nextSteps: report.nextSteps.slice(1),
      };
    }
    if (values.check && values.apply !== undefined)
      throw Error('检查模式不能写入');
    const { valid, ...report } = delivery(server, values.apply);
    return values.check
      ? { ...report, valid }
      : { ...report, staticReady: valid };
  }
  if (cmd === 'sync') {
    const { values } = parseArgs({
      args: rest,
      options: {
        module: { type: 'string' },
        state: { type: 'string' },
        apply: { type: 'string' },
        check: { type: 'boolean' },
      },
    });
    if (values.check && values.apply !== undefined)
      throw Error('检查模式不能写入');
    const target =
      values.module === undefined && values.state === undefined
        ? undefined
        : moduleTarget.parse({ source: values.module, state: values.state });
    const plan = syncModules(server, values.apply, target);
    return values.check
      ? { ...plan, valid: plan.files.length === 0 && !plan.changedDeclaration }
      : plan;
  }
  if (cmd === 'profile') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { apply: { type: 'string' } },
    });
    if (positionals.length > 1) throw Error(help);
    return profile(
      server,
      positionals[0] === 'none' ? [] : positionals[0]?.split(','),
      values.apply,
    );
  }
  if (cmd === 'compose') {
    const { positionals, values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { policy: { type: 'string' } },
    });
    if (positionals.length !== 1) throw Error(help);
    const policy =
      values.policy === undefined
        ? undefined
        : modulePolicy.parse(JSON.parse(readFileSync(values.policy, 'utf8')));
    return planComposition(
      JSON.parse(readFileSync(positionals[0], 'utf8')),
      policy,
    );
  }
  if (cmd === 'pipeline') {
    if (rest.length !== 1) throw Error(help);
    return planPipeline(JSON.parse(readFileSync(rest[0]!, 'utf8')));
  }
  if (cmd === 'workflow') {
    if (rest.length > 1) throw Error(help);
    const policy = rest.length
      ? reviewPolicy.parse(JSON.parse(readFileSync(rest[0], 'utf8')))
      : undefined;
    return {
      mode: 'offline',
      policy,
      steps: workflowSteps,
      host: 'dist/scripts/review-workflow.js',
      prompt: 'review-submission',
      automaticConfirmation: false,
    };
  }
  if (cmd === 'discover') {
    if (rest.length) throw Error(help);
    return { modules: inventory(server), readOnly: true };
  }
  if (cmd === 'modules') {
    if (rest.length > 1) throw Error(help);
    return {
      catalog,
      ...resolveModules(rest[0]?.split(',').map((s) => s.trim()) ?? []),
    };
  }
  if (cmd === 'docs' || cmd === 'read') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        lang: { type: 'string', default: 'zh' },
        offset: { type: 'string' },
      },
    });
    if (
      positionals.length > 1 ||
      (values.lang !== 'zh' && values.lang !== 'en') ||
      (cmd === 'docs' && values.offset !== undefined)
    )
      throw Error(help);
    return cmd === 'docs'
      ? searchGuide(positionals[0] ?? '', values.lang, server)
      : readGuide(
          positionals[0] ?? '',
          values.lang,
          Number(values.offset ?? 0),
          server,
        );
  }
  if (cmd === 'release-check' && rest.length === 4 && rest[1] === '--compare')
    return releaseCheck(server, rest[0], {
      baseline: rest[2],
      current: rest[3],
    });
  if (cmd === 'release-check' && rest.length === 1)
    return releaseCheck(server, rest[0]);
  if (
    cmd === 'readiness' &&
    (!rest.length || (rest.length === 1 && rest[0] === '--check'))
  )
    return readiness(server);
  if (cmd === 'doctor') {
    const sources = projects.map((project) => {
      const root = resolve(server, '..', project);
      if (!existsSync(join(root, '.git'))) return { project, versioned: false };
      const head = spawnSync(
        'git',
        ['rev-parse', '--verify', '--quiet', 'HEAD'],
        { cwd: root, windowsHide: true },
      );
      if (head.status === 1)
        return { project, versioned: true, revision: null, dirty: true };
      const { revision, files, dirty } = source(root);
      return { project, versioned: true, revision, files: files.length, dirty };
    });
    const audit = rest.length ? runJimAudit(rest, server) : undefined;
    const report = projectDoctor(server, audit);
    const missing = sources.filter((s) => !s.versioned).map((s) => s.project);
    const clean = !missing.length && !sources.some((s) => s.dirty);
    report.checks.push(
      missing.length
        ? {
            name: 'git.clean',
            status: 'skipped',
            hint:
              missing.join('、') +
              ' 未初始化 Git，请分别建仓并审查首次提交后再检查。',
          }
        : clean
          ? { name: 'git.clean', status: 'pass' }
          : {
              name: 'git.clean',
              status: 'fail',
              hint: sources.some((s) => s.revision === null)
                ? '仓库尚无提交，请先审查并完成首次提交'
                : '存在已跟踪文件修改，请先审查差异再初始化项目',
            },
    );
    return {
      ...report,
      sources,
      ready: report.ready && clean,
    };
  }
  if (cmd === 'workflow-check') {
    if (rest.length !== 1) throw Error(help);
    return checkWorkflow(JSON.parse(readFileSync(rest[0]!, 'utf8')));
  }
  if (cmd === 'rollback') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { admin: { type: 'boolean' }, apply: { type: 'string' } },
    });
    if (positionals.length !== 1) throw Error(help);
    return rollback(
      values.admin ? resolve(server, '..', 'admin') : server,
      positionals[0],
      values.apply,
    );
  }
  if (cmd === 'upgrade') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        from: { type: 'string' },
        to: { type: 'string' },
        preview: { type: 'string' },
        history: { type: 'string' },
        audit: { type: 'string' },
        check: { type: 'boolean' },
      },
    });
    if (positionals.length !== 2) throw Error(help);
    const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
    return planUpgrade({
      before: read(positionals[0]),
      versions:
        values.from !== undefined || values.to !== undefined
          ? { from: values.from, to: values.to }
          : undefined,
      after: read(positionals[1]),
      preview: values.preview ? read(values.preview) : undefined,
      history: values.history ? read(values.history) : undefined,
      audit: values.audit ? read(values.audit) : undefined,
      check: values.check,
    });
  }
  if (cmd === 'install') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        requires: { type: 'string' },
        optional: { type: 'string' },
        adopt: { type: 'boolean' },
        disable: { type: 'boolean' },
        uninstall: { type: 'boolean' },
        apply: { type: 'string' },
      },
    });
    if (positionals.length !== 1 || !positionals[0].endsWith('.json'))
      throw Error(help);
    return installation(
      server,
      JSON.parse(readFileSync(positionals[0], 'utf8')),
      {
        ...values,
        requires: values.requires?.split(','),
        optional: values.optional === '' ? [] : values.optional?.split(','),
      },
    );
  }
  if (cmd === 'audit') return runJimAudit(rest, server);
  if (cmd === 'import-plan' && rest.length === 1) {
    const path = rest[0];
    if (path !== 'supplier' && !path.endsWith('.json')) throw Error(help);
    return importPlan(
      path === 'supplier' ? supplier : JSON.parse(readFileSync(path, 'utf8')),
    );
  }
  if (cmd === 'plan') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        approval: { type: 'boolean' },
      },
    });
    if (positionals.length !== 1) throw Error(help);
    const name = positionals[0];
    if (name !== 'supplier' && !name.endsWith('.json')) throw Error(help);

    return modulePlan(
      name === 'supplier' ? supplier : JSON.parse(readFileSync(name, 'utf8')),
      values.approval,
    );
  }
  if (cmd !== 'init') throw Error(help);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      modules: { type: 'string' },
      'with-examples': { type: 'boolean' },
      setup: { type: 'boolean' },
      apply: { type: 'boolean' },
    },
  });
  if (positionals.length !== 1) throw Error(help);
  const sources = projects.map((project) =>
    source(resolve(server, '..', project)),
  );
  const withExamples = !!values['with-examples'];
  if (!withExamples)
    for (const item of sources)
      item.files = item.files.filter((file) => !file.startsWith('examples/'));
  const summary = sources.map(({ revision, files, dirty }, i) => ({
    project: projects[i],
    revision,
    files: files.length,
    dirty,
  }));
  // 新项目默认保留文件上传。预览和落盘使用同一份依赖清单。
  const requested = values.modules?.split(',').map((s) => s.trim()) ?? [];
  const dependencies = resolveModules([...requested, 'file']);
  const selected = [...dependencies.order].sort();
  const dest = resolve(server, positionals[0]);
  const name = basename(dest);
  if (!/^[a-zA-Z0-9][\w-]{0,63}$/.test(name))
    throw Error('新目录名称只允许英文、数字、下划线和连字符');
  const target = join(realpathSync(dirname(dest)), name);
  if (existsSync(target) || sources.some((s) => inside(s.root, target)))
    throw Error('必须使用源仓库外尚不存在的新目录');
  const result = {
    target,
    selected,
    dependencies,
    sources: summary,
    withExamples,
    setup: !!values.setup,
    created: false,
  };
  if (!values.apply) return result;
  if (sources.some((s) => s.dirty))
    throw Error('请先提交前后端已跟踪文件的修改');
  // 固定导出已经核对过的 Git 索引，不包含未跟踪文件、仓库凭据或自动发布配置。
  mkdirSync(target);
  for (const [i, s] of sources.entries()) {
    const out = join(target, projects[i]);
    mkdirSync(out);
    if (
      git(s.root, 'rev-parse', 'HEAD').trim() !== s.revision ||
      git(s.root, 'diff', '--cached', '--name-only')
    )
      throw Error('源仓库已变化，请检查目标目录并重新预览');
    execFileSync(
      'git',
      [
        'checkout-index',
        '--stdin',
        '-z',
        '--prefix=' + out.replaceAll('\\', '/') + '/',
      ],
      { cwd: s.root, input: s.files.join('\0') + '\0', windowsHide: true },
    );
  }
  writeFileSync(
    join(target, 'admin/.npmrc'),
    'shell-emulator=true\nshamefully-hoist=true\nenable-pre-post-scripts=false\nstrict-peer-dependencies=false\n',
    { flag: 'wx' },
  );
  if (values.setup) localSetup(target);
  const config = join(target, 'server/src/examples.ts');
  const text = readFileSync(config, 'utf8');
  const next = text.replace(
    /export const selected[^;]+;/,
    'export const selected: readonly string[] = ' +
      '[' +
      selected.map((s) => "'" + s + "'").join(', ') +
      ']' +
      ';',
  );
  if (!/export const selected[^;]+;/.test(text))
    throw Error('模板缺少可选模块配置');
  writeFileSync(config, next);
  writeFileSync(
    join(target, 'jim-project.json'),
    JSON.stringify({ ...result, created: true, target: name }, null, 2) + '\n',
    { flag: 'wx' },
  );
  writeFileSync(
    join(target, 'START.md'),
    [
      '# Jim · Local development / 本地开发',
      '1. server 和 admin 分别初始化 Git 并运行 pnpm install --frozen-lockfile。Use separate Git repositories. 在 server 先运行 `pnpm build`，再使用 CLI 或 MCP。Build server before running the CLI or MCP. 导出 OpenAPI 后先核对并在 server 提交，再运行前端 gen:api。Commit the reviewed server contract before generating the client.',
      values.setup
        ? '2. Local credentials generated in server/.env. 用 pnpm jim doctor 核对 bootstrap.credentials，确认隔离环境与端口后再执行 pnpm bootstrap:local，切勿提交 .env。'
        : '2. Copy .env.example locally. 配置独立 MySQL、测试库、Redis 和随机密钥，设置 BOOTSTRAP_USERNAME 和 BOOTSTRAP_PASSWORD，禁止提交 .env。先检查 pnpm jim doctor 的 bootstrap.credentials，确认目标后运行 pnpm bootstrap:local。',
      '3. Start server and admin separately. 按需配置业务租户、菜单、套餐和角色。',
      '4. 离线规划 / Offline planning. In server run `node dist/scripts/jim.js plan .agents/skills/jim-crud/references/resource.json`. 用 `node dist/scripts/codegen-mcp.js --offline` 启动只读 MCP，调用 inspect_module 核对资料条目和权限。No database or writes.',
      '   本机生成 / Local generation. 核对本机数据库与生成目录，设置 NODE_ENV=development、CODEGEN_ENABLED=true。Remove --offline and reconnect. validate_spec → preview_spec → review. 仅获准后用同一规格和预览指纹调用 write_spec。Review .jim.json with preview_module_sync and pnpm jim sync before applying. 无声明的旧模块才用 preview_install。',
      '5. pnpm jim review → inspect_impact. Review value cycles and repair suggestions before changing code. 复核工作流、历史快照和字段权限，测试桌面、中英文及窄屏。Never grant menus automatically. 独立项目未附 doc/，仅维护文档仓时执行文档同步和构建。Skip documentation checks without the separate doc repository.',
      '6. pnpm jim profile 显示全部可选模块。新项目保留文件上传。Use jim profile with the complete keep list to preview changes. Use jim compose to validate a local transaction plan.',
      '7. pnpm jim sync 检查 *.jim.json 的登记计划。Review all affected modules and permissions before applying. Never push or deploy automatically.',
      '8. pnpm jim modules member → pnpm jim docs approval --lang en → pnpm jim read approval --lang en. 查看依赖与当前版本的本地指南。',
      '9. 复制规格到 resource-v2.json，在 fields 追加可空备注。Append {"property":"note","column":"note","type":"string","label":"备注","length":120,"nullable":true}. Run pnpm jim upgrade .agents/skills/jim-crud/references/resource.json resource-v2.json --from 1.0.0 --to 1.1.0. Compare plan_upgrade in offline MCP. 只比较规格，不执行迁移。',
      '10. 逐项核对 written 的差异。Review failed and skipped, preserve manual edits and preview again. 不自动覆盖手改文件。',
      ...(withExamples
        ? [
            '可选示例 / Optional samples in server/examples/. Remove this directory when no longer needed.',
          ]
        : []),
      'Skills: https://github.com/Jim-NestJS-Admin/skills',
    ].join('\n') + '\n',
    { flag: 'wx' },
  );
  return { ...result, created: true };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    assertJimCommand(args, process.cwd());
    async function verify() {
      const checks = await projectChecks(process.cwd(), resolve('..', 'admin'));
      const valid = checks.every((c) => c.ok);
      return { valid, checks, runtimeVerified: false };
    }
    const live = args[0] === 'doctor' && args.includes('--live');
    const result =
      args[0] === 'service' || args[0] === 'module'
        ? await serviceCommand(args.slice(1), process.cwd(), args[0])
        : args.length === 2 && args[0] === 'runtime' && args[1] === '--live'
          ? await observeRuntime(process.cwd())
          : args.length === 1 && args[0] === 'verify'
            ? await verify()
            : args[0] === 'benchmark' &&
                args.length === 4 &&
                args[2] === '--baseline'
              ? compareBenchmark(
                  await benchmark(Number(args[1])),
                  JSON.parse(readFileSync(args[3], 'utf8')),
                )
              : args[0] === 'benchmark' && args.length === 2
                ? await benchmark(Number(args[1]))
                : runJim(live ? args.filter((v) => v !== '--live') : args);
    if (live && 'checks' in result && 'sources' in result) {
      const extra = await localChecks(process.cwd());
      result.checks.push(...extra);
      result.ready &&= extra.every((c) => c.status === 'pass');
      result.scope = 'local';
    }
    console.log(JSON.stringify(result, null, 2));
    if (
      ('valid' in result && !result.valid) ||
      ('ready' in result && !result.ready)
    )
      process.exitCode = 1;
  } catch (error) {
    console.error(
      (process.argv[2] === 'service' || process.argv[2] === 'module') &&
        !(error instanceof DevelopmentDenied) &&
        !(error instanceof ServiceAdvice)
        ? '服务操作失败，请检查声明、权限、锁、构建版本与目标探测。Service operation failed. Check declaration, permissions, lock, build and target.'
        : process.argv[2] === 'doctor' && !(error instanceof DevelopmentDenied)
          ? '诊断失败，请检查参数、JSON 和项目目录。'
          : (error as Error).message,
    );
    process.exitCode = 1;
  }
}
