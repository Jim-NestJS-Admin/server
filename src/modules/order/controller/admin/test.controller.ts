import { Body, HttpCode, Post } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { OrderService } from '../../service.js';
import {
  OrderReviewBody,
  OrderReviewPlan,
  OrderReviewReceipt,
} from '../../approval.dto.js';
import { BaseController, CrudController } from '../../../../core/crud/index.js';
import { TestEntity } from '../../entity/test.entity.js';

@CrudController({
  prefix: 'order/test',
  label: '订单测试',
  entity: TestEntity,
  service: OrderService,
  dataScope: true,
  api: ['page', 'info', 'add', 'update', 'delete', 'export'],
  delete: 'hard',
  pageQuery: {
    keyWords: ['orderNo'],
    fieldEq: ['unitPrice', 'qty', 'state'],
  },
})
export class TestController extends BaseController<TestEntity> {
  constructor(private readonly orders: OrderService) {
    super();
  }
  @Post('review-plan')
  @HttpCode(200)
  @Perms('order:test:submit', { risk: 'high' })
  @ApiOperation({
    operationId: 'orderTestReviewPlan',
    summary: '查询当前租户生效的订单审批流程',
  })
  @ApiResult(OrderReviewPlan)
  plan() {
    return this.orders.plan();
  }
  @Post('submit')
  @HttpCode(200)
  @Perms('order:test:submit', { risk: 'high' })
  @ApiOperation({
    operationId: 'orderTestSubmit',
    summary: '按当前订单和流程版本提交审批',
  })
  @ApiResult(OrderReviewReceipt)
  submit(@Body() body: OrderReviewBody) {
    return this.orders.submit(body);
  }
}
