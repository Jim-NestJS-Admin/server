// 仅报告固定的用例名和结果。凭据由调用进程提供，子进程不写配置或原始日志。
import { existsSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('../', import.meta.url));
const admin = resolve(server, '../admin');
const groups = ['regular', 'business', 'inspection', 'browser'];
const selected = new Set(process.argv.slice(2));
if ([...selected].some((x) => !groups.includes(x))) {
  console.error(
    'Usage: pnpm test:local [regular] [business] [inspection] [browser]',
  );
  process.exit(2);
}
const env = { ...process.env };
for (const key of Object.keys(env))
  if (/^JIM_(INSPECTION|BUSINESS)_/.test(key)) delete env[key];
const local =
  env.DB_HOST === '127.0.0.1' &&
  env.REDIS_HOST === '127.0.0.1' &&
  [env.DB_PORT, env.REDIS_PORT].every(
    (p) => /^[1-9]\d{0,4}$/.test(p ?? '') && Number(p) <= 65535,
  ) &&
  /^\w+_test$/.test(env.DB_TEST_NAME ?? '') &&
  !!env.DB_NAME &&
  env.DB_NAME !== env.DB_TEST_NAME;
const generated =
  existsSync(resolve(server, '../jim-project.json')) &&
  existsSync(resolve(server, 'src/modules/equipment/inspection.jim.json')) &&
  existsSync(resolve(server, 'dist/modules/equipment')) &&
  /^inspection\w*_test$/.test(env.DB_TEST_NAME ?? '');
let failed = false;
const results = [];
let active,
  interrupted = false;
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, () => {
    interrupted = true;
    active?.kill();
  });
const limit = Number(env.JIM_LOCAL_TIMEOUT_MS ?? 600000);
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 3600000)
  throw Error('invalid timeout');
async function run(group, name, args, extra = {}, cwd = server) {
  const reason = !selected.has(group)
    ? 'not_selected'
    : group !== 'browser' && !local
      ? 'isolated_db_required'
      : group === 'inspection' && !generated
        ? 'built_inspection_export_required'
        : failed || interrupted
          ? 'previous_failure'
          : null;
  if (reason) {
    results.push({
      group,
      name,
      status: 'skipped',
      reason,
      elapsedMs: 0,
      passed: 0,
    });
    if (selected.has(group)) failed = true;
    return;
  }
  const vitest = args[0].endsWith('vitest.mjs');
  const start = performance.now();
  const pattern = args.includes('-t') ? args[args.indexOf('-t') + 1] : '';
  const child = (active = spawn(
    process.execPath,
    vitest ? [...args, '--reporter=./test/local-counts.mjs'] : args,
    {
      cwd,
      env: { ...env, ...extra, JIM_LOCAL_PATTERN: pattern },
      stdio: ['ignore', vitest ? 'pipe' : 'ignore', 'ignore'],
    },
  ));
  let timeout = false,
    tail = '',
    spawnFailed = false;
  child.stdout?.setEncoding('utf8').on('data', (chunk) => {
    tail = (tail + chunk).slice(-8192);
  });
  const timer = setTimeout(() => {
    timeout = true;
    child.kill();
  }, limit);
  const code = await new Promise((resolve) => {
    child.once('error', () => {
      spawnFailed = true;
    });
    child.once('close', resolve);
  });
  clearTimeout(timer);
  active = undefined;
  const counts = /^JIM_COUNTS (\d+) (\d+) (\d+) (\d+)\r?$/m.exec(tail);
  const passed = vitest ? Number(counts?.[1] ?? 0) : Number(code === 0);
  const skipped = Number(counts?.[2] ?? 0);
  const errors = Number(counts?.[3] ?? 0);
  const unmatched = Number(counts?.[4] ?? 0);
  function reasonForFailure() {
    if (interrupted) return 'interrupted';
    if (timeout) return 'timeout';
    if (spawnFailed) return 'spawn_failed';
    if (errors) return 'assertion_failed';
    if (vitest && !counts) return 'missing_report';
    if (code !== 0) return 'nonzero_exit';
    if (unmatched || (vitest && !passed && !skipped)) return 'no_match';
    if (!passed || (pattern && skipped)) return 'selected_skipped';
    return null;
  }
  const failure = reasonForFailure();
  failed = !!failure;
  const status = !failure
    ? 'passed'
    : timeout
      ? 'timeout'
      : failure === 'no_match'
        ? 'unmatched'
        : failure === 'selected_skipped'
          ? 'skipped'
          : 'failed';
  results.push({
    group,
    name,
    status,
    reason: failure,
    elapsedMs: Math.round(performance.now() - start),
    unit: vitest ? 'test' : 'script',
    unmatched,
    passed,
    skipped,
    errors,
  });
}
const e2e = [
  'node_modules/vitest/vitest.mjs',
  'run',
  '--config',
  'vitest.config.e2e.ts',
];
await run('regular', 'e2e', e2e);
for (const [test, flag] of [
  ['T198', 'BENCH'],
  ['T229', 'WINDOWS'],
  ['T236', 'BOUNDARY'],
]) {
  await run(
    'business',
    test,
    [...e2e, 'test/stage6-smoke.e2e-spec.ts', '-t', test],
    {
      ['JIM_BUSINESS_' + flag]: '1',
    },
  );
}
await run(
  'inspection',
  'T218+T226+UI',
  [...e2e, 'test/stage6-smoke.e2e-spec.ts', '-t', 'T218|T226'],
  {
    JIM_INSPECTION_E2E: '1',
    JIM_INSPECTION_BROWSER: '1',
    JIM_INSPECTION_UI: '1',
  },
);
for (const step of ['race', 'delivery', 'repeat']) {
  await run('inspection', step, ['test/inspection-recovery.mjs', step], {
    JIM_INSPECTION_RECOVERY: '1',
  });
}
const scripts = existsSync(resolve(admin, 'test'))
  ? readdirSync(resolve(admin, 'test'))
      .filter((f) => /^[a-z0-9-]+\.browser\.mjs$/.test(f))
      .sort()
  : [];
if (!scripts.length) {
  results.push({ group: 'browser', status: 'skipped', reason: 'no_scripts' });
  if (selected.has('browser')) failed = true;
}
for (const script of scripts)
  await run('browser', script, ['test/' + script], {}, admin);
console.log(
  JSON.stringify(
    {
      results,
      passed: results.filter((r) => r.status === 'passed').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
    },
    null,
    2,
  ),
);
process.exitCode = failed ? 1 : 0;
