import {
  specToConfig,
  validateSpec,
  type ModuleSpec,
} from '../modules/codegen/module-spec.js';
import { serviceName } from '../modules/codegen/codegen.types.js';
import {
  renderServer,
  reviewLineConfig,
} from '../modules/codegen/render-server.js';
import {
  adminComponentKey,
  manualSteps,
} from '../modules/codegen/render-admin.js';

/** CLI 和开发 MCP 只核对规格，不接收工作簿或触发任务。 */
export function importPlan(input: unknown) {
  const plan = modulePlan(input);
  return plan.valid ? { valid: true, ...plan.spreadsheet } : plan;
}

/** 离线规划只用现有模板与规格校验，不访问源码树、数据库或生成器写入口。 */
export function modulePlan(input: unknown, approval = false) {
  const errors = validateSpec(input);
  if (errors.length) return { valid: false as const, errors };
  const spec = input as ModuleSpec;
  const c = specToConfig(spec);
  approval ||= !!c.options?.reviewFields;
  const files = renderServer(c, 0);
  const menu = JSON.parse(
    files.find((f) => f.path.endsWith('.menu.json'))!.content,
  ) as { page: { permission: string }; buttons: { permission: string }[] };
  const component = adminComponentKey(c);
  const service = serviceName(c);
  const privateFields = c.fields
    .filter((f) => ['masked', 'hidden'].includes(f.fieldPerm?.default ?? ''))
    .map((f) => f.name);
  return {
    valid: true as const,
    component,
    ...(c.options?.moduleEnabled
      ? {
          module: {
            name: service,
            source: c.module + '/' + c.business,
            command:
              'pnpm jim module init ' +
              service +
              ' ' +
              c.module +
              '/' +
              c.business,
            shared: ['mysql', 'redis'],
            active: 'local',
            manualConfirmation: true,
            runtimeVerified: false,
          },
        }
      : {}),
    ...(c.options?.serviceEnabled
      ? {
          service: {
            name: service,
            source: c.module + '/' + service,
            command:
              'pnpm jim service init ' +
              service +
              ' ' +
              c.module +
              '/' +
              service,
            permission: c.permPrefix + ':calculate',
            active: 'local',
            manualConfirmation: true,
            runtimeVerified: false,
          },
        }
      : {}),
    rowActions: {
      component: c.options?.reviewFields ? 'ReviewCrudPage' : 'CrudPage',
      replace: 'rowActions',
      extend: 'extraRowActions',
      inline: 2,
      compact: 1,
      danger: 'more',
    },
    spreadsheet: {
      enabled: !!c.options?.importFields,
      fields: c.options?.importFields ?? [],
      permission: c.permPrefix + ':add',
      details: c.options?.importDetails ?? [],
      detailCandidates:
        c.template === 'master-detail' && c.children?.length === 1
          ? c.children[0].fields
              .filter(
                (f) =>
                  !f.fieldPerm &&
                  ['string', 'text', 'boolean', 'int'].includes(f.type),
              )
              .map((f) => f.name)
          : [],
      candidates:
        c.template === 'single' ||
        (c.template === 'master-detail' && c.children?.length === 1)
          ? c.fields
              .filter(
                (f) =>
                  !f.fieldPerm &&
                  ['string', 'text', 'boolean', 'int'].includes(f.type),
              )
              .map((f) => f.name)
          : [],
      groupColumn: c.options?.importDetails ? '_group' : undefined,
      maxRows: 10000,
      maxKB: 2048,
      steps: ['template', 'preview', 'submit', 'status', 'download'],
      previewCounts: {
        invalidTotal: 'non_empty_data_rows',
        validTotal: 'records_to_create',
        invalid: 'validation_errors',
      },
      recovery: { steps: ['history', 'retry', 'status'], retryState: 'failed' },
      confirmationRequired: true,
    },
    installation: {
      version: 1,
      mode: 'preview',
      registry: {
        tool: 'preview_module_sync',
        command: 'jim sync',
        declaration: 'src/modules/' + c.module + '/' + c.business + '.jim.json',
        legacyTool: 'preview_install',
        files: [
          'server/src/installed.json',
          'server/src/installed.ts',
          'admin/src/platform/installed.ts',
        ],
        databaseChanged: false,
      },
      steps: [
        {
          id: 'register',
          target: 'server/src/app.module.ts',
          source: 'src/modules/' + c.module + '/' + c.business + '.module.ts',
        },
        {
          id: 'migrations',
          target: 'server/src/scripts/bootstrap-local.ts',
          tables: [c.table, ...(c.children ?? []).map((child) => child.table)],
          requiresConfirmation: true,
        },
        {
          id: 'contract',
          beforeClient:
            '导出后先核对契约并在后端建立真实 Git 提交。新项目仅 git init 无法提供来源版本。',
          commands: [
            'server: pnpm openapi:export',
            'admin: pnpm gen:api',
            'admin: pnpm gen:crud-schema:check',
          ],
        },
        {
          id: 'navigation',
          target: 'admin/src/platform/navigation.ts',
          component,
          view: '@/views/' + c.module + '/' + c.business + '/index.vue',
        },
        {
          id: 'translations',
          targets: ['admin/locales/zh-CN.yaml', 'admin/locales/en.yaml'],
          documentKey: approval
            ? 'documents.' + component.replaceAll('/', '.')
            : null,
        },
        {
          id: 'menu',
          target:
            'server/src/modules/' + c.module + '/' + c.business + '.menu.json',
          requiresConfirmation: true,
        },
        ...(approval
          ? [
              {
                id: 'workflow',
                source: component,
                generated: !!c.options?.reviewFields,
                requiresConfirmation: true,
              },
            ]
          : []),
        {
          id: 'verify',
          checks: ['audit_module', 'project_doctor', 'run_checks', 'browser'],
        },
      ],
    },
    table: c.table,
    files: [
      'server/src/modules/' + c.module + '/' + c.business + '.jim.json',
      ...files.map(
        (f) =>
          'server/' +
          f.path.replace(
            /migrations\/(\d+)-/,
            (_match, offset: string) =>
              'migrations/<stamp' + (offset === '0' ? '' : '+' + offset) + '>-',
          ),
      ),
      ...(c.options?.reviewFields
        ? [
            'admin/src/views/' +
              c.module +
              '/' +
              c.business +
              '/review.document.json',
          ]
        : []),
      'admin/src/views/' + c.module + '/' + c.business + '/index.vue',
    ],
    permissions: [
      menu.page.permission,
      ...menu.buttons.map((b) => b.permission),
    ],
    dataScope: !!c.options?.dataScope,
    privateFields,
    document: {
      reference: c.fields
        .filter((f) => f.type === 'reference' || f.type === 'file')
        .map((f) => f.name),
      money: c.fields.filter((f) => f.type === 'money').map((f) => f.name),
      sections: (c.children ?? []).map((child) => ({
        table: child.table,
        columns: child.fields.map((f) => ({
          field: f.name,
          type: f.type,
          restricted: !!f.fieldPerm,
        })),
      })),
      component: 'BusinessDocument',
      ...(c.options?.reviewLines
        ? {
            lines: reviewLineConfig(c),
            ...(c.options.reviewLines.quantity
              ? {
                  total: 'reviewTotal',
                  pricing: {
                    scale: 2,
                    maxLines: 200,
                    maxTotal: '99999999999999.99',
                    source: 'submitted-unit-price',
                    serverRecomputed: true,
                    verify: [
                      'reference-scope',
                      'price-source',
                      'snapshot',
                      'authorization-on-retry',
                      'business-uniqueness',
                      'rollback',
                    ],
                  },
                }
              : {}),
            preventSelfReview: true,
          }
        : {}),
      ...(approval
        ? {
            submissionHistory: 'workflowInstanceSubmissionHistory',
            displayFields: ['orgId', 'applicantId'],
            localeKeys: [
              'title',
              ...c.fields.map((f) => f.name),
              ...(c.options?.reviewLines
                ? [
                    'lines.title',
                    ...c.options.reviewLines.fields.map((f) => 'lines.' + f),
                  ]
                : []),
            ].map(
              (field) =>
                'documents.' + component.replaceAll('/', '.') + '.' + field,
            ),
            sharedLabels: 'businessDoc.fields',
          }
        : {}),
      checks: [
        'desktop',
        '390px',
        'en',
        'masked',
        'history',
        ...(approval
          ? [
              'resubmission',
              'self-review',
              'concurrent-decision',
              'rollback',
              'participant-scope',
              'organization-label',
              'menu-and-audit-columns',
            ]
          : []),
        'empty',
        ...(c.options?.reviewLines?.quantity ? ['totals'] : []),
      ],
    },
    review: approval
      ? {
          submitPermission: c.permPrefix + ':submit',
          requiredPermissions: [
            c.permPrefix + ':info',
            'workflow:instance:add',
          ],
          generated: !!c.options?.reviewFields,
          adapter: 'DocumentReviewService',
          example: 'src/modules/purchasing/service.ts',
          steps: [
            '显式登记单据类型、送审动作和版本列，快照字段逐项授权。',
            '绑定审批状态和实例编号，验证并发提交、驳回、越权、回写回滚。',
            '在前端配置送审入口、快照、流程选择和中英文文案。',
          ],
        }
      : null,
    warnings: [
      ...(!c.options?.dataScope ? ['尚未启用组织数据范围'] : []),
      ...(c.options?.deleteMode === 'hard' ? ['删除不可恢复'] : []),
      ...(c.options?.export ? ['核对导出权限与脱敏'] : []),
      ...(approval && !c.options?.reviewFields
        ? ['审批需开发者接入，普通 CRUD 模板不自动生成审批代码']
        : []),
    ],
    manualSteps: manualSteps(c),
    checks: [
      'server: lint,typecheck,test,test:e2e,build,format:check',
      'admin: gen:api,gen:crud-schema:check,lint,typecheck,test,build',
    ],
    optionalChecks: [
      {
        project: 'doc',
        requires: '../doc/package.json',
        commands: ['sync:api', 'build'],
      },
    ],
  };
}
