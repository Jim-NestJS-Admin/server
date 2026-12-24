import {
  Body,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiOkResponse,
} from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import {
  LoginOnly,
  Perms,
} from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { PlatformOnlyGuard } from '../../platform-only.guard.js';
import { PluginManager } from '../../service/plugin-manager.js';

class PluginField {
  @ApiProperty() key!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: ['string', 'integer', 'boolean'] }) type!:
    'string' | 'integer' | 'boolean';
  @ApiProperty() required!: boolean;
}
class PluginResource {
  @ApiProperty() key!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: [PluginField] }) fields!: PluginField[];
  @ApiProperty({ type: [String] }) search!: string[];
  @ApiPropertyOptional() page?: string;
  @ApiPropertyOptional() validate?: string;
}
class PluginManifest {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() version!: string;
  @ApiProperty({ type: [PluginResource] }) resources!: PluginResource[];
}
class PluginArtifact {
  @ApiProperty() version!: string;
  @ApiProperty() digest!: string;
  @ApiProperty({ type: PluginManifest }) manifest!: PluginManifest;
}
class InstalledPlugin {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() version!: string;
  @ApiProperty() previous!: string;
  @ApiProperty({ enum: ['absent', 'installed', 'running', 'fault'] }) state!:
    'absent' | 'installed' | 'running' | 'fault';
  @ApiProperty({ type: [PluginArtifact] }) packages!: PluginArtifact[];
}
export class PluginInventory {
  @ApiProperty() configured!: boolean;
  @ApiProperty({ type: [InstalledPlugin] }) items!: InstalledPlugin[];
}
class PluginUpload {
  @ApiProperty({ maxLength: 716800 })
  @IsString()
  @MaxLength(716800)
  content!: string;
}
class PluginTarget {
  @ApiProperty() @IsString() @Matches(/^[a-z][a-z0-9]{1,19}$/) id!: string;
  @ApiProperty()
  @IsString()
  @Matches(/^\d{1,8}\.\d{1,8}\.\d{1,8}$/)
  version!: string;
  @ApiProperty() @IsString() @Matches(/^[a-f0-9]{64}$/) digest!: string;
}

@UseGuards(PlatformOnlyGuard)
@AdminController('platform/plugins')
export class PlatformPluginsController {
  constructor(private readonly manager: PluginManager) {}
  @Get('list')
  @Header('Cache-Control', 'no-store')
  @Perms('platform:plugins:list')
  @ApiOperation({
    operationId: 'platformPluginsList',
    summary: '查看签名插件和安装状态',
  })
  @ApiResult(PluginInventory)
  list(): PluginInventory {
    return this.manager.list();
  }
  @Post('upload')
  @HttpCode(200)
  @Perms('platform:plugins:upload', { risk: 'high' })
  @ApiOperation({
    operationId: 'platformPluginsUpload',
    summary: '验签并暂存插件包',
  })
  @ApiBody({ type: PluginUpload })
  @ApiResult(PluginInventory)
  upload(@Body() body: PluginUpload): Promise<PluginInventory> {
    return this.manager.upload(body.content);
  }
  @Post('install')
  @HttpCode(200)
  @Perms('platform:plugins:install', { risk: 'high' })
  @ApiOperation({ operationId: 'platformPluginsInstall', summary: '安装插件' })
  @ApiBody({ type: PluginTarget })
  @ApiResult(PluginInventory)
  install(@Body() body: PluginTarget): Promise<PluginInventory> {
    return this.manager.change('install', body);
  }

  @Post('enable')
  @HttpCode(200)
  @Perms('platform:plugins:enable', { risk: 'high' })
  @ApiOperation({ operationId: 'platformPluginsEnable', summary: '启用插件' })
  @ApiBody({ type: PluginTarget })
  @ApiResult(PluginInventory)
  enable(@Body() body: PluginTarget): Promise<PluginInventory> {
    return this.manager.change('enable', body);
  }

  @Post('disable')
  @HttpCode(200)
  @Perms('platform:plugins:disable', { risk: 'high' })
  @ApiOperation({ operationId: 'platformPluginsDisable', summary: '停用插件' })
  @ApiBody({ type: PluginTarget })
  @ApiResult(PluginInventory)
  disable(@Body() body: PluginTarget): Promise<PluginInventory> {
    return this.manager.change('disable', body);
  }

  @Post('upgrade')
  @HttpCode(200)
  @Perms('platform:plugins:upgrade', { risk: 'high' })
  @ApiOperation({
    operationId: 'platformPluginsUpgrade',
    summary: '在线升级插件',
  })
  @ApiBody({ type: PluginTarget })
  @ApiResult(PluginInventory)
  upgrade(@Body() body: PluginTarget): Promise<PluginInventory> {
    return this.manager.change('upgrade', body);
  }

  @Post('rollback')
  @HttpCode(200)
  @Perms('platform:plugins:rollback', { risk: 'high' })
  @ApiOperation({ operationId: 'platformPluginsRollback', summary: '回滚插件' })
  @ApiBody({ type: PluginTarget })
  @ApiResult(PluginInventory)
  rollback(@Body() body: PluginTarget): Promise<PluginInventory> {
    return this.manager.change('rollback', body);
  }

  @Post('uninstall')
  @HttpCode(200)
  @Perms('platform:plugins:uninstall', { risk: 'high' })
  @ApiOperation({
    operationId: 'platformPluginsUninstall',
    summary: '卸载插件',
  })
  @ApiBody({ type: PluginTarget })
  @ApiResult(PluginInventory)
  uninstall(@Body() body: PluginTarget): Promise<PluginInventory> {
    return this.manager.change('uninstall', body);
  }
}
@AdminController('plugin')
export class PluginResourceController {
  constructor(private readonly manager: PluginManager) {}
  @Post(':id/:resource/:action')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @LoginOnly()
  @ApiOperation({
    operationId: 'pluginResourceExecute',
    summary: '按当前插件资源权限调用已启用的业务接口',
  })
  @ApiBody({ schema: { type: 'object', additionalProperties: true } })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['code', 'data', 'message'],
      properties: {
        code: { type: 'integer', enum: [1000] },
        data: { type: 'object', additionalProperties: true },
        message: { type: 'string' },
      },
    },
  })
  execute(
    @Param('id') id: string,
    @Param('resource') resource: string,
    @Param('action') action: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    return this.manager.execute(id, resource, action, body, req);
  }
}
