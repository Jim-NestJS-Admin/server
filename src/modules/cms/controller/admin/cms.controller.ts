import { Body, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiOperation } from '@nestjs/swagger';
import { BaseController, CrudController } from '../../../../core/crud/index.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { timeZoneCatalog } from '../../../../core/time/time-zones.js';
import { CodeTimeZoneResult } from '../../../../core/time/time-zone.dto.js';
import { CmsChannel, CmsLocale, CmsSite } from '../../entity/cms.entity.js';
import {
  CmsChannelService,
  CmsLocaleService,
  CmsSiteService,
} from '../../service/cms.service.js';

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

@CrudController({
  prefix: 'cms/channel',
  label: '栏目管理',
  entity: CmsChannel,
  service: CmsChannelService,
  api: ['page', 'info', 'add', 'update', 'delete', 'tree'],
  defaultTableMode: 'virtual',
  tree: { parentField: 'parentId', nameField: 'name', sortField: 'sort' },
  pageQuery: {
    keyWords: ['name', 'slug'],
    fieldEq: ['siteId', 'type'],
    defaultSort: [{ field: 'sort', order: 'asc' }],
  },
})
export class CmsChannelController extends BaseController<CmsChannel> {
  declare protected service: CmsChannelService;

  @ApiBody({
    schema: {
      type: 'object',
      required: ['siteId'],
      properties: { siteId: { type: 'string' } },
    },
  })
  override tree(@Body('siteId') siteId?: string) {
    return this.service.tree(siteId);
  }
}
