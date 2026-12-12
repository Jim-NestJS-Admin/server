import { HttpCode, Post } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { BaseController, CrudController } from '../../../../core/crud/index.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { timeZoneCatalog } from '../../../../core/time/time-zones.js';
import { CodeTimeZoneResult } from '../../../../core/time/time-zone.dto.js';
import { CmsLocale, CmsSite } from '../../entity/cms.entity.js';
import { CmsLocaleService, CmsSiteService } from '../../service/cms.service.js';

@CrudController({
  prefix: 'cms/locale',
  label: '语言管理',
  entity: CmsLocale,
  service: CmsLocaleService,
  api: ['page', 'info', 'add', 'update', 'delete'],
  pageQuery: { keyWords: ['code', 'name', 'fallback'] },
})
export class CmsLocaleController extends BaseController<CmsLocale> {}

@CrudController({
  prefix: 'cms/site',
  label: '站点管理',
  entity: CmsSite,
  service: CmsSiteService,
  api: ['page', 'info', 'add', 'update', 'delete'],
  pageQuery: { keyWords: ['code', 'name', 'timezone', 'defaultLocale'] },
})
export class CmsSiteController extends BaseController<CmsSite> {
  @Post('timezones')
  @HttpCode(200)
  @Perms('cms:site:page')
  @ApiOperation({
    operationId: 'cmsSiteTimeZones',
    summary: '站点可选时区目录',
  })
  @ApiResult(CodeTimeZoneResult)
  timeZones() {
    return { list: timeZoneCatalog() };
  }
}
