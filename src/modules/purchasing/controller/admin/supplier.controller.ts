import { Body, HttpCode, Post } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { SupplierService } from '../../service.js';
import {
  OrderReviewBody,
  OrderReviewPlan,
  OrderReviewReceipt,
} from '../../../workflow/dto/document-review.dto.js';
// 由代码生成器生成（purchasing.supplier）
import { BaseController, CrudController } from '../../../../core/crud/index.js';
import { SupplierEntity } from '../../entity/supplier.entity.js';

@CrudController({
  prefix: 'purchasing/supplier',
  label: '供应商',
  entity: SupplierEntity,
  service: SupplierService,
  importFields: ['name', 'enabled'],
  api: [
    'page',
    'info',
    'add',
    'update',
    'delete',
    'recycle',
    'restore',
    'purge',
  ],
  delete: 'soft',
  dataScope: true,
  pageQuery: {
    keyWords: ['name'],
    fieldEq: ['enabled'],
  },
})
export class SupplierController extends BaseController<SupplierEntity> {
  constructor(private readonly suppliers: SupplierService) {
    super();
  }
  @Post('review-plan')
  @HttpCode(200)
  @Perms('purchasing:supplier:submit', { risk: 'high' })
  @ApiOperation({
    operationId: 'purchasingSupplierReviewPlan',
    summary: '查询当前租户生效的供应商审批流程',
  })
  @ApiResult(OrderReviewPlan)
  plan() {
    return this.suppliers.plan();
  }
  @Post('submit')
  @HttpCode(200)
  @Perms('purchasing:supplier:submit', { risk: 'high' })
  @ApiOperation({
    operationId: 'purchasingSupplierSubmit',
    summary: '按当前供应商和流程版本提交审批',
  })
  @ApiResult(OrderReviewReceipt)
  submit(@Body() body: OrderReviewBody) {
    return this.suppliers.submit(body);
  }
}
