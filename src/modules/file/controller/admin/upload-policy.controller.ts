import { Body, Get, Post, HttpCode } from '@nestjs/common';
import { ApiBody, ApiOperation } from '@nestjs/swagger';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import {
  UploadPolicyInfo,
  UploadPolicySaveBody,
} from '../../dto/upload-policy.dto.js';
import { UploadPolicyService } from '../../service/upload-policy.service.js';

@AdminController('file/asset')
export class UploadPolicyController {
  constructor(private readonly policy: UploadPolicyService) {}
  @Get('upload-policy')
  @Perms('file:asset:upload', { effect: 'read' })
  @ApiOperation({
    operationId: 'fileUploadPolicy',
    summary: '查询当前租户允许上传的文件类型和大小',
  })
  @ApiResult(UploadPolicyInfo)
  info() {
    return this.policy.info();
  }
}

@AdminController('file/storage')
export class StoragePolicyController {
  constructor(private readonly policy: UploadPolicyService) {}
  @Get('upload-policy')
  @Perms('file:storage:info')
  @ApiOperation({
    operationId: 'fileStoragePolicy',
    summary: '读取当前租户上传策略',
  })
  @ApiResult(UploadPolicyInfo)
  info() {
    return this.policy.info();
  }

  @Post('upload-policy')
  @HttpCode(200)
  @Perms('file:storage:update', { risk: 'high' })
  @ApiOperation({
    operationId: 'fileUploadPolicySave',
    summary: '更新当前租户上传策略',
  })
  @ApiBody({ type: UploadPolicySaveBody })
  @ApiResult(UploadPolicyInfo)
  save(@Body() body: UploadPolicySaveBody) {
    return this.policy.save(body);
  }
}
