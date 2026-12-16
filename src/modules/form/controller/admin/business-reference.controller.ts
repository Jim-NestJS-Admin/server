import { Body, HttpCode, Post } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { LoginOnly } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import {
  ReferenceSearch,
  ReferenceRead,
  ReferenceSources,
  ReferenceResult,
  ReferenceRow,
} from '../../dto/business-reference.dto.js';
import { BusinessReferences } from '../../service/business-references.js';

@AdminController('form/reference')
export class BusinessReferenceController {
  constructor(private readonly references: BusinessReferences) {}
  @Post('sources')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'formReferenceSources',
    summary: '列出有列表权限的业务引用来源与字段',
  })
  @ApiResult(ReferenceSources)
  sources() {
    return this.references.sources();
  }

  @Post('search')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'formReferenceSearch',
    summary: '按来源权限分页选择业务数据',
  })
  @ApiResult(ReferenceResult)
  search(@Body() body: ReferenceSearch) {
    return this.references.search(body);
  }

  @Post('read')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'formReferenceRead',
    summary: '按当前权限读取业务引用快照和实时字段',
  })
  @ApiResult(ReferenceRow)
  read(@Body() body: ReferenceRead) {
    return this.references.read(body);
  }
}
