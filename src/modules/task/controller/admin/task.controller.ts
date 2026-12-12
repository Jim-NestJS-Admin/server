import { Body, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiBody } from '@nestjs/swagger';
import { CrudController, BaseController } from '../../../../core/crud/index.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { TaskPlan, TaskRun } from '../../entity/task.entity.js';
import { RunList, PlanList, TaskService } from '../../service/task.service.js';
import { schedule } from '../../service/schedule.js';
import {
  PlanInput,
  PlanDetail,
  PlanResult,
  PlanRef,
  ScheduleRule,
  SchedulePreview,
  JobOptions,
  QueueStats,
} from '../../dto/schedule.dto.js';

@CrudController({
  prefix: 'task/plan',
  label: '定时任务',
  entity: TaskPlan,
  service: PlanList,
  api: ['page'],
  pageQuery: {
    keyWords: ['name', 'summary'],
    fieldEq: ['kind', 'enabled'],
    defaultSort: [{ field: 'createdAt', order: 'desc' }],
  },
})
export class TaskController extends BaseController<TaskPlan> {
  constructor(private tasks: TaskService) {
    super();
  }
  @Get('options')
  @Perms('task:plan:page')
  @ApiOperation({ operationId: 'taskPlanOptions', summary: '可选任务' })
  @ApiResult(JobOptions)
  options() {
    return this.tasks.catalog.options();
  }
  @Post('preview')
  @HttpCode(200)
  @Perms('task:plan:page')
  @ApiOperation({
    operationId: 'taskPlanPreview',
    summary: '预览未来五次执行时间',
  })
  @ApiBody({ type: ScheduleRule })
  @ApiResult(SchedulePreview)
  preview(@Body() body: ScheduleRule) {
    return schedule(body).preview();
  }
  @Post('detail')
  @HttpCode(200)
  @Perms('task:plan:page')
  @ApiOperation({ operationId: 'taskPlanDetail', summary: '读取计划配置' })
  @ApiBody({ type: PlanRef })
  @ApiResult(PlanDetail)
  detail(@Body() body: PlanRef) {
    return this.tasks.detail(body);
  }
  @Post('save')
  @HttpCode(200)
  @Perms('task:plan:save', { risk: 'high' })
  @ApiOperation({ operationId: 'taskPlanSave', summary: '保存定时任务' })
  @ApiBody({ type: PlanInput })
  @ApiResult(PlanResult)
  save(@Body() body: PlanInput) {
    return this.tasks.save(body);
  }
  @Post('toggle')
  @HttpCode(200)
  @Perms('task:plan:save', { risk: 'high' })
  @ApiOperation({
    operationId: 'taskPlanToggle',
    summary: '暂停或恢复定时任务',
  })
  @ApiBody({ type: PlanRef })
  @ApiResult(PlanResult)
  toggle(@Body() body: PlanRef) {
    return this.tasks.toggle(body);
  }
  @Post('run')
  @HttpCode(200)
  @Perms('task:plan:run', { risk: 'high' })
  @ApiOperation({ operationId: 'taskPlanRun', summary: '立即执行一次' })
  @ApiBody({ type: PlanRef })
  @ApiResult(PlanResult)
  run(@Body() body: PlanRef) {
    return this.tasks.manual(body);
  }
}
@CrudController({
  prefix: 'task/run',
  label: '执行记录',
  entity: TaskRun,
  service: RunList,
  api: ['page'],
  pageQuery: {
    keyWords: ['name', 'detail'],
    fieldEq: ['status', 'planId'],
    defaultSort: [{ field: 'createdAt', order: 'desc' }],
  },
})
export class TaskRunController extends BaseController<TaskRun> {
  constructor(private tasks: TaskService) {
    super();
  }
  @Get('stats')
  @Perms('task:queue:info')
  @ApiOperation({ operationId: 'taskRunStats', summary: '当前租户的队列状态' })
  @ApiResult(QueueStats)
  stats() {
    return this.tasks.stats();
  }
}
