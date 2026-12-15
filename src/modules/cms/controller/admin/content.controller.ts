import { Body, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiBody } from '@nestjs/swagger';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { CmsContentService } from '../../service/content.service.js';
import { CmsEditor } from '../../service/editor.service.js';
import {
  CmsContentQuery,
  CmsMenuQuery,
  CmsMenuSave,
  CmsMenuView,
  CmsPage,
  CmsLibrary,
  CmsResult,
  CmsSchema,
  CmsEditionQuery,
  CmsReference,
  CmsVersionQuery,
  CmsDetail,
  CmsDraftSave,
  CmsAction,
  CmsTypeSave,
  CmsMediaSave,
  CmsSiteQuery,
  CmsConfig,
  CmsDeliverySave,
} from '../../content.dto.js';
@AdminController('cms/content')
export class CmsContentController {
  constructor(
    private readonly content: CmsContentService,
    private readonly editor: CmsEditor,
  ) {}

  @Post('menu')
  @HttpCode(200)
  @Perms('cms:content:info')
  @ApiOperation({ operationId: 'cmsMenuRead', summary: '查看站点菜单' })
  @ApiBody({ type: CmsMenuQuery })
  @ApiResult(CmsMenuView)
  menu(@Body() body: CmsMenuQuery) {
    return this.content.menu(body);
  }

  @Post('save-menu')
  @HttpCode(200)
  @Perms('cms:content:edit')
  @ApiOperation({ operationId: 'cmsMenuSave', summary: '保存站点菜单草稿' })
  @ApiBody({ type: CmsMenuSave })
  @ApiResult(CmsResult)
  saveMenu(@Body() body: CmsMenuSave) {
    return this.content.saveMenu(body);
  }

  @Post('page')
  @HttpCode(200)
  @Perms('cms:content:page')
  @ApiOperation({ operationId: 'cmsContentPage', summary: '查询内容' })
  @ApiBody({ type: CmsContentQuery })
  @ApiResult(CmsPage)
  page(@Body() body: CmsContentQuery) {
    return this.content.page(body);
  }

  @Post('library')
  @HttpCode(200)
  @Perms('cms:content:page')
  @ApiOperation({ operationId: 'cmsContentLibrary', summary: '媒体与内容类型' })
  @ApiBody({ type: CmsContentQuery })
  @ApiResult(CmsLibrary)
  library(@Body() body: CmsContentQuery) {
    return this.editor.library(body);
  }

  @Post('reference')
  @HttpCode(200)
  @Perms('cms:content:info')
  @ApiOperation({
    operationId: 'cmsContentReference',
    summary: '查看关联的内容版本',
  })
  @ApiBody({ type: CmsVersionQuery })
  @ApiResult(CmsReference)
  reference(@Body() body: CmsVersionQuery) {
    return this.content.reference(body.versionId);
  }

  @Post('schema')
  @HttpCode(200)
  @Perms('cms:content:info')
  @ApiOperation({ operationId: 'cmsContentSchema', summary: '内容字段定义' })
  @ApiBody({ type: CmsResult })
  @ApiResult(CmsSchema)
  schema(@Body() body: CmsResult) {
    return this.editor.schema(body.id);
  }

  @Post('detail')
  @HttpCode(200)
  @Perms('cms:content:info')
  @ApiOperation({ operationId: 'cmsContentDetail', summary: '内容版本详情' })
  @ApiBody({ type: CmsEditionQuery })
  @ApiResult(CmsDetail)
  detail(@Body() body: CmsEditionQuery) {
    return this.content.detail(body);
  }

  @Post('save')
  @HttpCode(200)
  @Perms('cms:content:edit')
  @ApiOperation({ operationId: 'cmsContentSave', summary: '保存内容版本' })
  @ApiBody({ type: CmsDraftSave })
  @ApiResult(CmsResult)
  save(@Body() body: CmsDraftSave) {
    return this.content.save(body);
  }

  @Post('action')
  @HttpCode(200)
  @Perms('cms:content:publish', { risk: 'high' })
  @ApiOperation({
    operationId: 'cmsContentAction',
    summary: '发布、下线与还原',
  })
  @ApiBody({ type: CmsAction })
  @ApiResult(CmsResult)
  action(@Body() body: CmsAction) {
    return this.content.action(body);
  }

  @Post('type')
  @HttpCode(200)
  @Perms('cms:content:model')
  @ApiOperation({ operationId: 'cmsContentType', summary: '配置内容类型' })
  @ApiBody({ type: CmsTypeSave })
  @ApiResult(CmsResult)
  type(@Body() body: CmsTypeSave) {
    return this.editor.saveType(body);
  }

  @Post('media')
  @HttpCode(200)
  @Perms('cms:content:media')
  @ApiOperation({ operationId: 'cmsContentMedia', summary: '管理站点媒体' })
  @ApiBody({ type: CmsMediaSave })
  @ApiResult(CmsResult)
  media(@Body() body: CmsMediaSave) {
    return this.editor.saveMedia(body);
  }

  @Post('config')
  @HttpCode(200)
  @Perms('cms:content:settings')
  @ApiOperation({ operationId: 'cmsContentConfig', summary: '站点分发设置' })
  @ApiBody({ type: CmsSiteQuery })
  @ApiResult(CmsConfig)
  config(@Body() body: CmsSiteQuery) {
    return this.editor.config(body.siteId);
  }

  @Post('configure')
  @HttpCode(200)
  @Perms('cms:content:configure', { risk: 'high' })
  @ApiOperation({
    operationId: 'cmsContentConfigure',
    summary: '更新站点分发设置',
  })
  @ApiBody({ type: CmsDeliverySave })
  @ApiResult(CmsResult)
  configure(@Body() body: CmsDeliverySave) {
    return this.editor.saveConfig(body);
  }
}
