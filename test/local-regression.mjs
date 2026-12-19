// 仅报告固定的用例名和结果。凭据由调用进程提供，子进程不写配置或原始日志。
import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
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
function run(group, name, args, extra = {}, cwd = server) {
  const reason = !selected.has(group)
    ? 'not_selected'
    : group !== 'browser' && !local
      ? 'isolated_db_required'
      : group === 'inspection' && !generated
        ? 'built_inspection_export_required'
        : failed
          ? 'previous_failure'
          : null;
  if (reason) {
    results.push({ group, name, status: 'skipped', reason });
    if (selected.has(group)) failed = true;
    return;
  }
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: { ...env, ...extra },
    stdio: 'ignore',
  });
  failed = result.status !== 0;
  results.push({ group, name, status: failed ? 'failed' : 'passed' });
}
const e2e = [
  'node_modules/vitest/vitest.mjs',
  'run',
  '--config',
  'vitest.config.e2e.ts',
];
run('regular', 'e2e', e2e);
for (const [test, flag] of [
  ['T198', 'BENCH'],
  ['T229', 'WINDOWS'],
  ['T236', 'BOUNDARY'],
]) {
  run('business', test, [...e2e, 'test/stage6-smoke.e2e-spec.ts', '-t', test], {
    ['JIM_BUSINESS_' + flag]: '1',
  });
}
run('inspection', 'T218+T226+UI', ['test/inspection-suite.mjs'], {
  JIM_INSPECTION_BROWSER: '1',
  JIM_INSPECTION_UI: '1',
});
for (const step of ['race', 'delivery', 'repeat']) {
  run('inspection', step, ['test/inspection-recovery.mjs', step], {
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
  run('browser', script, ['test/' + script], {}, admin);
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
