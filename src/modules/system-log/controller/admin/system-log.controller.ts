import { Body, Post, HttpCode, Header } from '@nestjs/common';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import {
  LoginSeries,
  OperationSeries,
  DashboardSeries,
  DashboardRange,
} from '../../service/dashboard.js';
import { BaseController } from '../../../../core/crud/base.controller.js';
import { Get, Query } from '@nestjs/common';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { LoginOnly } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { CrudController } from '../../../../core/crud/crud-controller.decorator.js';
import {
  SystemDictType,
  SystemDictItem,
  SystemParameter,
  SystemLoginLog,
  SystemOperationLog,
} from '../../entity/system-log.entity.js';
import {
  SystemDictTypeService,
  SystemDictItemService,
  SystemParameterService,
} from '../../service/system-settings.service.js';

class DictionaryQuery {
  @ApiProperty() @Matches(/^[a-z][a-z0-9_.-]{1,63}$/) code: string;
}
class DictionaryOption {
  @ApiPropertyOptional({
    enum: ['primary', 'success', 'info', 'warning', 'danger'],
  })
  tagType?: 'primary' | 'success' | 'info' | 'warning' | 'danger';
  @ApiProperty() value: string;
  @ApiProperty() label: string;
}
class DictionaryOptions {
  @ApiProperty({ type: [DictionaryOption] }) items: DictionaryOption[];
}

@CrudController({
  prefix: 'system/dict-type',
  label: '字典类型',
  entity: SystemDictType,
  service: SystemDictTypeService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete'],
  pageQuery: {
    keyWords: ['code', 'name'],
    fieldEq: ['enabled', 'builtin'],
    defaultSort: [{ field: 'rank', order: 'asc' }],
  },
})
export class SystemDictTypeController extends BaseController<SystemDictType> {
  constructor(private readonly dictionaries: SystemDictTypeService) {
    super();
  }
  @Get('data')
  @LoginOnly()
  @ApiResult(DictionaryOptions)
  @ApiOperation({
    operationId: 'systemDictionaryOptions',
    summary: '当前租户启用字典的下拉选项',
  })
  options(@Query() query: DictionaryQuery) {
    return this.dictionaries.items(query.code);
  }
}
@CrudController({
  prefix: 'system/dict-item',
  label: '字典项',
  entity: SystemDictItem,
  service: SystemDictItemService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete'],
  pageQuery: {
    keyWords: ['label', 'value'],
    fieldEq: ['typeId', 'enabled'],
    defaultSort: [{ field: 'rank', order: 'asc' }],
  },
})
export class SystemDictItemController extends BaseController<SystemDictItem> {}
@CrudController({
  prefix: 'system/parameter',
  label: '系统参数',
  entity: SystemParameter,
  service: SystemParameterService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete'],
  pageQuery: { keyWords: ['key'] },
})
export class SystemParameterController extends BaseController<SystemParameter> {}
@CrudController({
  prefix: 'system/login-log',
  label: '登录日志',
  entity: SystemLoginLog,
  service: LoginSeries,
  api: ['export', 'page', 'info'],
  pageQuery: { keyWords: ['username'], fieldEq: ['event', 'success'] },
  systemColumns: { createdAt: '时间' },
})
export class SystemLoginLogController extends BaseController<SystemLoginLog> {
  constructor(private readonly series: LoginSeries) {
    super();
  }
  @Post('dashboard')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Perms('system:login-log:page', { effect: 'read' })
  @ApiResult(DashboardSeries)
  @ApiOperation({
    operationId: 'systemLoginDashboard',
    summary: '工作台按日汇总登录人数',
  })
  dashboard(@Body() body: DashboardRange) {
    return this.series.summary(body);
  }
}
@CrudController({
  prefix: 'system/operation-log',
  label: '操作日志',
  entity: SystemOperationLog,
  service: OperationSeries,
  api: ['export', 'page', 'info'],
  pageQuery: { keyWords: ['action', 'resource'], fieldEq: ['success'] },
  systemColumns: { createdBy: '操作人', createdAt: '操作时间' },
})
export class SystemOperationLogController extends BaseController<SystemOperationLog> {
  constructor(private readonly series: OperationSeries) {
    super();
  }
  @Post('dashboard')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Perms('system:operation-log:page', { effect: 'read' })
  @ApiResult(DashboardSeries)
  @ApiOperation({
    operationId: 'systemOperationDashboard',
    summary: '工作台按日汇总操作与资源排行',
  })
  dashboard(@Body() body: DashboardRange) {
    return this.series.summary(body);
  }
}
