import { Body, Get, Post, HttpCode } from '@nestjs/common';
import { ApiBody, ApiOperation } from '@nestjs/swagger';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { StorageInfo, StorageSaveBody } from '../../dto/file-storage.dto.js';
import { FileStorageService } from '../../service/file-storage.service.js';
@AdminController('file/storage')
export class FileStorageController {
  constructor(private readonly settings: FileStorageService) {}
  @Get()
  @Perms('file:storage:info')
  @ApiOperation({
    operationId: 'fileStorageInfo',
    summary: '查询当前租户上传存储设置（无密钥）',
  })
  @ApiResult(StorageInfo)
  info() {
    return this.settings.info();
  }
  @Post('save')
  @HttpCode(200)
  @Perms('file:storage:update', { risk: 'high' })
  @ApiOperation({
    operationId: 'fileStorageSave',
    summary: '切换当前租户新文件的存储位置',
  })
  @ApiBody({ type: StorageSaveBody })
  @ApiResult(StorageInfo)
  save(@Body() body: StorageSaveBody) {
    return this.settings.save(body);
  }
}
