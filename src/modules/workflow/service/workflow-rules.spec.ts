import { compileWorkflow, parseWorkflow } from './workflow-rules.js';
import type { WorkflowDesignerDto } from '../dto/workflow.dto.js';

it('流程v2摘要不受数据库JSON对象键顺序影响，数组语义不变', () => {
  const a = {
    schemaVersion: 1,
    nodes: [
      {
        id: 'one',
        name: '审批',
        type: 'approve',
        actor: { type: 'applicant' },
        mode: 'all',
        empty: 'stop',
        skipRepeated: false,
        rejectTo: 'applicant',
      },
    ],
  } as WorkflowDesignerDto;
  const reordered = JSON.parse(JSON.stringify(a), (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).reverse())
      : value,
  ) as WorkflowDesignerDto;
  expect(compileWorkflow(a, 'wf_test_v1')).toEqual(
    compileWorkflow(reordered, 'wf_test_v1'),
  );
  expect(compileWorkflow(a, 'wf_test_v1', 1).digest).not.toBe(
    compileWorkflow(reordered, 'wf_test_v1', 1).digest,
  );
  const changed = structuredClone(a);
  changed.nodes[0]!.name = '另一审批';
  expect(compileWorkflow(a, 'wf_test_v1').digest).not.toBe(
    compileWorkflow(changed, 'wf_test_v1').digest,
  );
});

const mainField = { field: 'note', visible: true } as Parameters<
  typeof parseWorkflow
>[1][number];
const step = {
  id: 'finance',
  name: '财务',
  type: 'approve',
  actor: { type: 'users', ids: ['1'] },
  mode: 'all',
  empty: 'stop',
  skipRepeated: false,
  rejectTo: 'applicant',
  taskFormId: '12',
};
const parse = (...nodes: unknown[]) =>
  parseWorkflow({ schemaVersion: 1, nodes }, [mainField], 'editable').designer;

it('办理表单版本及复核可见性纳入流程摘要，不能把绑定偷偷换成新版本', () => {
  const compile = (changes: object) =>
    compileWorkflow(parse({ ...step, ...changes }), 'wf_test_v1').digest;
  expect(compile({ taskFormId: '13' })).not.toBe(compile({}));
  expect(compile({ reviewForms: true })).not.toBe(compile({}));
});

it('并行节点可各填一表，不能同时改同一主单字段。汇合后允许修改', () => {
  const second = {
    ...step,
    id: 'warehouse',
    name: '仓库',
    actor: { type: 'users', ids: ['2'] },
  };
  const write = { fieldPermissions: { note: 'editable' } };
  const parallel = (other: object) => ({
    type: 'parallel',
    id: 'join',
    name: '会审',
    branches: [
      { id: 'left', name: '财务', nodes: [{ ...step, ...write }] },
      { id: 'right', name: '仓库', nodes: [{ ...second, ...other }] },
    ],
  });
  expect(() => parse(parallel(write))).toThrow();
  expect(() =>
    parse(parallel({}), { ...step, id: 'review', ...write }),
  ).not.toThrow();
});

it('多人会签各交独立答复，角色、上级和管理员兜底均需防止主单并发覆盖', () => {
  for (const config of [
    { actor: { type: 'users', ids: ['1', '2'] } },
    { actor: { type: 'roles', ids: ['1'] } },
    { actor: { type: 'supervisor', level: 1 } },
    { actor: { type: 'self_select' } },
    { empty: 'administrator' },
  ]) {
    const node = { ...step, ...config };
    expect(() => parse(node)).not.toThrow();
    expect(() =>
      parse({ ...node, fieldPermissions: { note: 'editable' } }),
    ).toThrow();
  }
});

const { taskFormId: _taskFormId, ...mainStep } = step;
const requiredNode = {
  ...mainStep,
  fieldPermissions: { note: 'editable' },
  requiredFields: ['note'],
};
it('节点必填只接受可编辑且不超出委派上限的主单字段，随发布版本保存', () => {
  const parsed = parse(requiredNode);
  expect(parsed.nodes[0]?.requiredFields).toEqual(['note']);
  expect(compileWorkflow(parsed, 'wf_test_v1').digest).not.toBe(
    compileWorkflow(
      parse({ ...mainStep, fieldPermissions: requiredNode.fieldPermissions }),
      'wf_test_v1',
    ).digest,
  );
  for (const change of [
    { requiredFields: 'note' },
    { requiredFields: ['other'] },
    { requiredFields: ['note', 'note'] },
    { fieldPermissions: {} },
    { fieldPermissions: { note: 'masked' } },
    { fieldPermissions: { note: 'hidden' } },
    { fieldPermissions: { note: 'readonly' } },
    { empty: 'pass' },
    { skipRepeated: true },
  ])
    expect(() => parse({ ...requiredNode, ...change })).toThrow();
  expect(() => parseWorkflow(parsed, [mainField], 'readonly')).toThrow();
  expect(() =>
    parseWorkflow(
      parsed,
      [Object.assign({}, mainField, { generated: true })],
      'editable',
    ),
  ).toThrow();
  expect(() =>
    parse(
      {
        type: 'copy',
        id: 'cc',
        actor: step.actor,
        name: '抄送',
        requiredFields: ['note'],
      },
      requiredNode,
    ),
  ).toThrow();
});
it('未绑定办理表单时，启用主单必填同样禁止并行分支修改同一字段', () => {
  expect(() =>
    parse({
      type: 'parallel',
      id: 'fork',
      name: '并行',
      branches: [
        { id: 'left', name: '左', nodes: [requiredNode] },
        { id: 'right', name: '右', nodes: [{ ...requiredNode, id: 'other' }] },
      ],
    }),
  ).toThrow();
});

it('T88 操作开关仅接受审批节点上的布尔值', () => {
  for (const key of ['allowTransfer', 'requireRejectComment']) {
    expect(() => parse({ ...step, [key]: false })).not.toThrow();
    expect(() => parse({ ...step, [key]: 'false' })).toThrow();
    expect(() =>
      parse({
        id: 'copy',
        name: '抄送',
        type: 'copy',
        actor: step.actor,
        [key]: true,
      }),
    ).toThrow();
  }
});

it('T89 提前量和重复次数受限，转上级不能反复转交', () => {
  const timeout = {
    minutes: 60,
    advanceMinutes: 15,
    repeatMinutes: 10,
    repeatCount: 3,
    action: 'remind',
  };
  expect(() => parse({ ...step, timeout })).not.toThrow();
  for (const change of [
    { advanceMinutes: 60 },
    { advanceMinutes: 0 },
    { repeatMinutes: 0 },
    { repeatCount: 6 },
    { action: 'supervisor' },
  ])
    expect(() =>
      parse({ ...step, timeout: { ...timeout, ...change } }),
    ).toThrow();
});

it('T91 自选范围须声明来源和非空的候选池', () => {
  for (const candidateType of ['users', 'roles']) {
    const actor = { type: 'self_select', candidateType, ids: ['12'] };
    expect(parse({ ...step, actor }).nodes[0]?.actor).toEqual(actor);
    for (const ids of [[], ['1', '1'], ['0']])
      expect(() => parse({ ...step, actor: { ...actor, ids } })).toThrow();
    expect(() =>
      parse({ ...step, actor: { ...actor, type: 'roles' } }),
    ).toThrow();
  }
});
it('T92 会签人数不能超过指定人数，或被跳过', () => {
  const node = {
    ...step,
    actor: { type: 'users', ids: ['1', '2', '3'] },
    minApprovals: 2,
  };
  expect(parse(node).nodes[0]?.minApprovals).toBe(2);
  for (const patch of [
    { mode: 'any' },
    { skipRepeated: true },
    { minApprovals: 1 },
    { minApprovals: 4 },
    { minApprovals: 2.5 },
    { type: 'copy' },
  ])
    expect(() => parse({ ...node, ...patch })).toThrow();
});

it('T93 返回驳回节点只适用无办理表单的单人直线流程', () => {
  const { taskFormId: _taskFormId, ...simple } = step;
  const resume = (changes: object) =>
    parseWorkflow(
      {
        schemaVersion: 1,
        resumeRejected: true,
        nodes: [{ ...simple, ...changes }],
      },
      [mainField],
      'editable',
    );
  expect(resume({}).designer.resumeRejected).toBe(true);
  for (const patch of [
    { taskFormId: '5' },
    { actor: { type: 'users', ids: ['1', '2'] } },
    { skipRepeated: true },
    { empty: 'pass' },
  ])
    expect(() => resume(patch)).toThrow();
});

it('考勤区间必须绑定两个不同的可读必填日期，旧单日流程无需结束字段', () => {
  const fields = ['start', 'end', 'other'].map(
    (field) =>
      ({
        field,
        visible: true,
        type: 'date',
        required: true,
      }) as typeof mainField,
  );
  const checked = (
    start?: string,
    end?: string,
    limits: Record<string, 'hidden'> = {},
  ) =>
    parseWorkflow(
      {
        schemaVersion: 1,
        nodes: [step],
        ...(start ? { attendanceDateField: start } : {}),
        ...(end ? { attendanceEndDateField: end } : {}),
      },
      fields,
      'editable',
      limits,
    ).designer;
  expect(checked('start').attendanceEndDateField).toBeUndefined();
  expect(checked('start', 'end').attendanceEndDateField).toBe('end');
  expect(() => checked(undefined, 'end')).toThrow();
  expect(() => checked('start', 'start')).toThrow();
  expect(() => checked('start', 'missing')).toThrow();
  expect(() => checked('start', 'end', { end: 'hidden' })).toThrow();
  expect(compileWorkflow(checked('start', 'end'), 'wf_leave').digest).not.toBe(
    compileWorkflow(checked('start', 'other'), 'wf_leave').digest,
  );
  fields[1]!.required = false;
  expect(() => checked('start', 'end')).toThrow();
});

it('T144 按字段重审不会与并行、转交、办理表单或原来的重提模式混用', () => {
  const { taskFormId, ...node } = step;
  const smart = (change: object, extra: object = {}) =>
    parseWorkflow(
      {
        schemaVersion: 1,
        smartReview: true,
        nodes: [{ ...node, ...change }],
        ...extra,
      },
      [mainField],
      'editable',
    );
  expect(smart({}).designer.smartReview).toBe(true);
  for (const change of [
    { taskFormId },
    { allowTransfer: true },
    { skipRepeated: true },
    { actor: { type: 'roles', ids: ['2'] } },
    { actor: { type: 'users', ids: ['1', '2'] } },
    { type: 'parallel' },
  ])
    expect(() => smart(change)).toThrow();
  expect(() => smart({}, { resumeRejected: true })).toThrow();
});
