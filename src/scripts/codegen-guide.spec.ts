import { readGuide } from './local-guide.js';
import { runJim } from './jim.js';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { validateSpec } from '../modules/codegen/module-spec.js';
import { LocalCodegenTools } from '../modules/codegen/local-tools.js';
import { createCodegenMcp, callCodegenTool } from './codegen-mcp.js';
import { importPlan, modulePlan } from './module-plan.js';
import { supplier } from './codegen-guide.js';
import { existsSync } from 'node:fs';
import { onTestFinished, vi } from 'vitest';

const hasAdminRegistry = existsSync('../admin/src/platform/installed.ts');
async function connectGuide(offline = false) {
  const tools = Object.create(LocalCodegenTools.prototype) as LocalCodegenTools;
  const call = vi
    .spyOn(tools, 'call')
    .mockRejectedValue(new Error('不允许访问业务库'));
  const server = createCodegenMcp(offline ? undefined : tools);
  const [a, b] = InMemoryTransport.createLinkedPair();
  onTestFinished(async () => {
    await server.close();
    await b.close();
  });
  await server.connect(a);
  await b.start();
  let id = 0;
  const request = async (
    method: string,
    params: Record<string, unknown> = {},
  ) => {
    const reply = new Promise<string>((resolve, reject) => {
      b.onmessage = (m) => {
        if ('result' in m) resolve(JSON.stringify(m.result));
        if ('error' in m) reject(new Error(JSON.stringify(m.error)));
      };
    });
    await b.send({ jsonrpc: '2.0', id: ++id, method, params });
    return reply;
  };
  await request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  });
  await b.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return { request, call, tools };
}

it('离线部署检查与 CLI 一致，不能把配置通过当成运行或恢复成功', async () => {
  const { request, call } = await connectGuide(true);
  const result = JSON.parse(
    await request('tools/call', { name: 'inspect_deployment', arguments: {} }),
  );
  expect(result.structuredContent).toEqual(runJim(['deployment']));
  const snapshot = {
    complete: true,
    scope: 'lab',
    files: [],
    objects: [],
    usedBytes: 0,
    tasks: [],
    markers: ['a'],
    migrations: ['m1'],
  };
  const comparison = JSON.parse(
    await request('tools/call', {
      name: 'compare_recovery',
      arguments: { expected: snapshot, actual: snapshot },
    }),
  );
  expect(comparison.structuredContent).toMatchObject({
    valid: true,
    status: 'match',
    runtimeVerified: false,
  });
  expect(result.structuredContent).toMatchObject({
    runtimeVerified: false,
    imageIdentityVerified: false,
    recoveryReconciled: false,
    rollbackVerified: false,
  });
  expect(call).not.toHaveBeenCalled();
});

it('启动分工诊断与 CLI 一致，错误值和本机路径不回显', async () => {
  const { request, call } = await connectGuide();
  vi.stubEnv('APP_ROLE', 'worker');
  vi.stubEnv('SHARED_FILE_ROOT', 'invalid-private-path');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const data = JSON.parse(
    await request('tools/call', { name: 'inspect_runtime', arguments: {} }),
  ).structuredContent;
  expect(data).toEqual(runJim(['runtime']));
  expect(data).toMatchObject({
    valid: false,
    role: 'worker',
    http: false,
    background: true,
    runtimeVerified: false,
  });
  expect(JSON.stringify(data)).not.toContain('invalid-private-path');
  expect(call).not.toHaveBeenCalled();
});

it('离线模式显式拒绝读取心跳', async () => {
  const { request } = await connectGuide(true);
  const result = JSON.parse(
    await request('tools/call', {
      name: 'inspect_runtime',
      arguments: { live: true },
    }),
  );
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
});

it('显式实时诊断拒绝远程地址，并保持脱敏', async () => {
  const { request } = await connectGuide();
  vi.stubEnv('REDIS_HOST', 'remote.invalid');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const response = await request('tools/call', {
    name: 'inspect_runtime',
    arguments: { live: true },
  });
  expect(JSON.parse(response).structuredContent.worker).toEqual({
    state: 'unknown',
  });
  expect(response).not.toContain('remote.invalid');
});

// 两次独立的全仓扫描各自计时，避免冷启动时与其他协议断言共享单测时限。
it('MCP 离线就绪检查核对双仓登记', async () => {
  const { request, call } = await connectGuide();
  const preflight = JSON.parse(
    await request('tools/call', { name: 'inspect_readiness', arguments: {} }),
  );
  // CI 单独检出 server。缺少前端登记表时，预检与同步预览都必须阻断。
  expect(preflight.structuredContent).toMatchObject({
    scope: 'offline',
    runtimeVerified: false,
    architecture: { violations: [] },
    assembly: hasAdminRegistry
      ? { state: 'aligned', changedFiles: 0 }
      : { state: 'invalid' },
  });
  if (!hasAdminRegistry) {
    expect(preflight.structuredContent.ready).toBe(false);
    expect(preflight.structuredContent.blockers).toContainEqual(
      expect.objectContaining({ name: 'modules.invalid' }),
    );
  }
  expect(JSON.stringify(preflight)).not.toContain(process.cwd());
  expect(call).not.toHaveBeenCalled();
}, 30000);

it('MCP 影响检查能发现实际依赖方', async () => {
  const { request, call } = await connectGuide();
  const impact = JSON.parse(
    await request('tools/call', {
      name: 'inspect_impact',
      arguments: { files: ['server/src/core/crud/base.service.ts'] },
    }),
  );
  expect(impact.structuredContent.review).toMatchObject({
    automaticChanges: false,
    runtimeVerified: false,
    findings: expect.any(Array),
  });
  expect(impact.structuredContent.impact.missing).toEqual([]);
  expect(impact.structuredContent.impact.total).toBeGreaterThan(1);
  expect(call).not.toHaveBeenCalled();
}, 30000);

it('MCP 资源、提示词和兼容工具共用可校验的供应商示例，不发起写入', async () => {
  expect(validateSpec(supplier)).toEqual([]);
  const preview = modulePlan(supplier);
  if (!preview.valid) throw Error('规格无效');
  expect(preview.files).toContain(
    'server/src/modules/purchasing/supplier.jim.json',
  );
  expect(preview.installation.registry.tool).toBe('preview_module_sync');
  const { request, call, tools } = await connectGuide();
  const sample = {
    requests: 10,
    p50Ms: 2,
    p95Ms: 3,
    maxQueries: 5,
    slowQueries: 0,
  };
  const baseline = {
    scope: 'isolated-business-v1',
    login: sample,
    crudOne: sample,
    crudPage: sample,
    workflow: sample,
    mcp: sample,
  };
  const compared = JSON.parse(
    await request('tools/call', {
      name: 'compare_business',
      arguments: { current: baseline, baseline },
    }),
  );
  expect(compared.structuredContent.valid).toBe(true);
  const importSpec = structuredClone(supplier);
  importSpec.options ??= {};
  importSpec.options.importFields = ['name', 'enabled'];
  const imported = JSON.parse(
    await request('tools/call', {
      name: 'inspect_import',
      arguments: { spec: importSpec },
    }),
  );
  expect(imported.structuredContent).toEqual(importPlan(importSpec));
  expect(imported.structuredContent).toMatchObject({
    valid: true,
    previewCounts: {
      invalidTotal: 'non_empty_data_rows',
      validTotal: 'records_to_create',
      invalid: 'validation_errors',
    },
    recovery: { steps: ['history', 'retry', 'status'], retryState: 'failed' },
    enabled: true,
    fields: ['name', 'enabled'],
    candidates: ['name', 'enabled'],
    confirmationRequired: true,
  });
  importSpec.options.importFields = ['contactPhone'];
  const refused = JSON.parse(
    await request('tools/call', {
      name: 'inspect_import',
      arguments: { spec: importSpec },
    }),
  );
  expect(refused.isError).toBe(true);
  expect(refused.structuredContent).toEqual(importPlan(importSpec));
  expect(refused.structuredContent.valid).toBe(false);
  expect(await request('resources/list')).toContain('jim://codegen/guide');
  const json = await request('resources/read', {
    uri: 'jim://codegen/examples/supplier',
  });
  expect(JSON.parse(JSON.parse(json).contents[0].text)).toEqual(supplier);
  expect(
    await request('prompts/get', {
      name: 'plan_module',
      arguments: { requirement: '采购管理' },
    }),
  ).toContain('采购管理');
  const basic = await request('tools/call', {
    name: 'get_development_guide',
    arguments: {},
  });
  expect(basic).toContain('catalog_entry');
  expect(basic).not.toMatch(/purchasing_supplier|采购|领用单|库存/);
  const resource = await request('resources/read', {
    uri: 'jim://codegen/examples/resource',
  });
  expect(
    validateSpec(JSON.parse(JSON.parse(resource).contents[0].text)),
  ).toEqual([]);
  expect(
    await request('tools/call', {
      name: 'plan_pipeline',
      arguments: {
        plan: {
          steps: [
            {
              name: 'asset',
              resource: 'file.asset',
              id: '1',
              fields: ['id'],
            },
          ],
        },
      },
    }),
  ).toContain('automaticConfirmation');
  const supply = await request('resources/read', {
    uri: 'jim://codegen/examples/supply',
  });
  expect(validateSpec(JSON.parse(JSON.parse(supply).contents[0].text))).toEqual(
    [],
  );
  for (const lang of ['zh', 'en'] as const)
    expect(readGuide('approval', lang).text).toContain(
      'jim://codegen/examples/inspection',
    );
  const receiving = await request('resources/read', {
    uri: 'jim://codegen/examples/receiving',
  });
  const inspection = await request('resources/read', {
    uri: 'jim://codegen/examples/inspection',
  });
  for (const [resource, priced] of [
    [inspection, false],
    [supply, true],
    [receiving, true],
  ] as const) {
    const spec = JSON.parse(JSON.parse(resource).contents[0].text);
    const plan = modulePlan(spec, true);
    if (!plan.valid) throw Error('随附审批规格不合法');
    expect(plan.document.checks.includes('totals')).toBe(priced);
    expect(plan.document.preventSelfReview).toBe(true);
    expect(!!plan.document.pricing).toBe(priced);
    if (priced) {
      expect(plan.document.pricing).toMatchObject({ scale: 2 });
      expect(plan.document.pricing).not.toHaveProperty('stockPosting');
    }
    expect(plan.checks.some((command) => command.startsWith('doc:'))).toBe(
      false,
    );
    expect(plan.optionalChecks).toEqual([
      {
        project: 'doc',
        requires: '../doc/package.json',
        commands: ['sync:api', 'build'],
      },
    ]);
  }
  const diagnosis = JSON.parse(
    await request('tools/call', { name: 'diagnose_delivery', arguments: {} }),
  );
  expect(diagnosis.structuredContent).toMatchObject({
    applied: false,
    databaseChanged: false,
    runtimeVerified: false,
    checks: expect.arrayContaining([
      expect.objectContaining({ name: 'api.contract' }),
    ]),
  });
  expect(JSON.stringify(diagnosis)).not.toMatch(/DB_PASSWORD|AUTH_JWT_SECRET/);
  const report = JSON.parse(
    await request('tools/call', {
      name: 'project_doctor',
      arguments: { spec: supplier },
    }),
  );
  expect(JSON.parse(report.content[0].text)).toMatchObject({
    scope: 'offline',
    ready: false,
    checks: expect.arrayContaining([
      expect.objectContaining({ name: 'module.runtime', status: 'fail' }),
    ]),
  });
  const inspect = JSON.parse(
    await request('tools/call', {
      name: 'inspect_module',
      arguments: { spec: supplier, approval: true },
    }),
  );
  expect(JSON.parse(inspect.content[0].text)).toMatchObject({
    component: 'purchasing/supplier',
    dataScope: true,
    document: {
      submissionHistory: 'workflowInstanceSubmissionHistory',
      sharedLabels: 'businessDoc.fields',
      localeKeys: expect.arrayContaining([
        'documents.purchasing.supplier.title',
      ]),
    },
    privateFields: ['contactPhone'],
    review: { submitPermission: 'purchasing:supplier:submit' },
  });
  const audit = JSON.parse(
    await request('tools/call', {
      name: 'audit_module',
      arguments: { spec: supplier, approval: true, grants: [] },
    }),
  );
  expect(audit.isError).toBe(true);
  expect(audit.structuredContent).toEqual(JSON.parse(audit.content[0].text));
  expect(JSON.parse(audit.content[0].text)).toMatchObject({
    scope: 'static',
    ready: false,
    checks: { package: false },
    missingGrants: expect.arrayContaining(['purchasing:supplier:submit']),
  });
  const docs = JSON.parse(
    await request('tools/call', {
      name: 'search_guide',
      arguments: { query: 'approval', language: 'en' },
    }),
  );
  expect(docs.structuredContent.results[0].id).toBe('approval');
  const sync = JSON.parse(
    await request('tools/call', {
      name: 'preview_module_sync',
      arguments: {},
    }),
  );
  if (!hasAdminRegistry) expect(sync.isError).toBe(true);
  else
    expect(sync.structuredContent).toMatchObject({
      applied: false,
      databaseChanged: false,
    });
  const prof = JSON.parse(
    await request('tools/call', {
      name: 'preview_profile',
      arguments: { modules: ['member'] },
    }),
  );
  expect(prof.structuredContent).toMatchObject({
    order: ['cms', 'member'],
    applied: false,
  });
  const comp = JSON.parse(
    await request('tools/call', {
      name: 'plan_composition',
      arguments: {
        plan: {
          name: 'demo',
          module: 'lab',
          mode: 'atomic',
          steps: [{ action: 'lab.check' }],
        },
        policy: { scope: 'lab', required: ['lab.check'] },
      },
    }),
  );
  expect(comp.structuredContent).toMatchObject({
    modules: ['lab'],
    conditional: [],
    readOnly: true,
    mode: 'atomic',
  });
  const discovery = JSON.parse(
    await request('tools/call', { name: 'discover_modules', arguments: {} }),
  );
  expect(discovery.structuredContent).toMatchObject({
    readOnly: true,
    modules: expect.any(Array),
  });
  const deps = JSON.parse(
    await request('tools/call', {
      name: 'module_dependencies',
      arguments: { modules: ['member'] },
    }),
  );
  const checked = JSON.parse(
    await request('tools/call', {
      name: 'check_workflow',
      arguments: {
        designer: {
          schemaVersion: 1,
          nodes: [
            {
              id: 'pool',
              name: '认领',
              type: 'approve',
              actor: { type: 'users', ids: ['1'] },
              claimPool: true,
              notification: 'inbox',
              mode: 'any',
              skipRepeated: false,
              empty: 'stop',
              rejectTo: 'applicant',
            },
          ],
        },
      },
    }),
  );
  expect(checked.structuredContent).toMatchObject({
    valid: true,
    queues: ['pool'],
    inboxOnly: ['pool'],
  });
  const upgrade = JSON.parse(
    await request('tools/call', {
      name: 'plan_upgrade',
      arguments: { before: supplier, after: supplier },
    }),
  );
  expect(upgrade.structuredContent).toMatchObject({
    valid: true,
    scope: 'spec',
    converged: false,
  });
  expect(deps.structuredContent.order).toEqual(['cms', 'member']);
  expect(inspect.structuredContent.installation.mode).toBe('preview');
  expect(call).not.toHaveBeenCalled();
  call.mockResolvedValue([
    {
      command: 'pnpm lint',
      project: 'server',
      startedAt: '2026-12-17',
      status: 'failed',
      ok: false,
      output: 'failed',
      durationMs: 12,
      reason: 'exit',
      exitCode: 1,
      hint: '本地复跑',
    },
  ]);
  expect((await callCodegenTool(tools, 'run_checks', {})).isError).toBe(true);
});
