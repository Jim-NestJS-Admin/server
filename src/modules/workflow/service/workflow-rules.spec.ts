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
