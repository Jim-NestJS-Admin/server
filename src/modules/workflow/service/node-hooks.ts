import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { SystemOperationRecorder } from '../../system-log/service/system-audit.service.js';
import type { WorkflowHookInfo } from '../dto/workflow.dto.js';

export interface Decision {
  instanceId: string;
  businessType: string;
  businessId: string;
  nodeId: string;
  round: number;
  taskId: string;
  applicantId: string;
  actorId: string;
  action: 'approve' | 'reject';
  comment: string;
}
type Hook = WorkflowHookInfo & {
  run: (context: Readonly<Decision>, manager: EntityManager) => Promise<void>;
};

export const NO_SELF_REVIEW = 'no-self-review.v1';

export function checkReviewer(applicantId: string, actorId: string) {
  if (actorId === applicantId)
    throw crudErrors.badRequest('申请人不能审批自己的申请，请更换审批人');
}

/** 只接受代码注册的处理器。与办理共用事务；外部通知必须由业务模块写发件箱。 */
@Injectable()
export class WorkflowNodeHooks {
  private readonly entries = new Map<string, Hook>();
  constructor(audit: SystemOperationRecorder) {
    this.register({
      key: NO_SELF_REVIEW,
      phase: 'beforeApprove',
      title: '禁止申请人自审',
      titleEn: 'Prevent self-approval',
      run: async ({ applicantId, actorId }) =>
        checkReviewer(applicantId, actorId),
    });
    this.register({
      key: 'require-comment.v1',
      phase: 'beforeApprove',
      title: '同意时必须填写意见',
      titleEn: 'Require a comment on approval',
      run: async ({ comment }) => {
        if (!comment.trim())
          throw crudErrors.badRequest('该节点同意时必须填写审批意见');
      },
    });
    this.register({
      key: 'audit-decision.v1',
      phase: 'afterDecision',
      title: '记录同意或驳回到操作日志',
      titleEn: 'Log approvals and rejections',
      run: async (
        { instanceId, nodeId, round, taskId, action, actorId },
        manager,
      ) => {
        await audit.configuration(
          manager,
          'workflow.node.' + action,
          'workflow/task',
          null,
          { instanceId, nodeId, round, taskId, actorId },
        );
      },
    });
  }
  register(hook: Hook) {
    if (!/^[a-z][a-z0-9.-]{1,63}$/.test(hook.key) || this.entries.has(hook.key))
      throw new Error('审批钩子编号无效或重复');
    const { key, phase, title, titleEn } = hook;
    this.entries.set(
      key,
      Object.freeze({ key, phase, title, titleEn, run: hook.run.bind(hook) }),
    );
  }
  catalog(): WorkflowHookInfo[] {
    return [...this.entries.values()].map(({ key, phase, title, titleEn }) => ({
      key,
      phase,
      title,
      titleEn,
    }));
  }
  require(key: string) {
    const hook = this.entries.get(key);
    if (!hook)
      throw crudErrors.badRequest('节点钩子未注册，请检查流程版本和已启用模块');
    return hook;
  }
  async run(
    keys: readonly string[],
    phase: Hook['phase'],
    context: Decision,
    manager: EntityManager,
  ) {
    for (const key of keys) {
      const hook = this.require(key);
      if (hook.phase === phase)
        await hook.run(Object.freeze({ ...context }), manager);
    }
  }
}
