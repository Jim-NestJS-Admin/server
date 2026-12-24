import {
  Body,
  Req,
  HttpCode,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
  ApiHeader,
} from '@nestjs/swagger';
import type {} from 'multer';
import type { Request } from 'express';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { BusinessException } from '../../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../../core/exceptions/error-code.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { FileReceipt } from '../../dto/file.dto.js';
import {
  UploadStart,
  UploadProgress,
  UploadSession,
  UploadPart,
} from '../../dto/upload.dto.js';
import { FileGuard, FileOperation } from '../../file.guard.js';
import {
  UploadSessionService,
  PART_BYTES,
} from '../../service/upload-session.service.js';

// 临时进度必须实时读取，仅完成上传时复用业务幂等账本。
function transient(key?: string) {
  if (key)
    throw new BusinessException(ErrorCode.BadRequest, '仅合并时使用幂等键');
}

@ApiTags('文件')
@ApiBearerAuth()
@AdminController('file/asset')
@UseGuards(FileGuard)
@FileOperation('upload')
export class UploadSessionController {
  constructor(private readonly uploads: UploadSessionService) {}

  @Post('upload-start')
  @HttpCode(200)
  @Perms('file:asset:upload')
  @ApiOperation({
    operationId: 'fileUploadStart',
    summary: '开始或恢复同一文件的上传',
  })
  @ApiBody({ type: UploadStart })
  @ApiResult(UploadProgress)
  start(@Body() body: UploadStart, @Req() req: Request) {
    transient(req.header('Idempotency-Key'));
    return this.uploads.start(body);
  }

  @Post('upload-part')
  @HttpCode(200)
  @Perms('file:asset:upload')
  @ApiOperation({
    operationId: 'fileUploadPart',
    summary: '校验并追加文件分片',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
      additionalProperties: false,
    },
  })
  @ApiResult(UploadProgress)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: PART_BYTES + 1, files: 1, fields: 0, parts: 1 },
    }),
  )
  append(
    @Query() query: UploadPart,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.uploads.append(query, file?.buffer);
  }

  @Post('upload-cancel')
  @HttpCode(200)
  @Perms('file:asset:upload')
  @ApiOperation({
    operationId: 'fileUploadCancel',
    summary: '清理尚未提交的上传分片',
  })
  @ApiBody({ type: UploadSession })
  @ApiResult(UploadSession)
  cancel(@Body() body: UploadSession, @Req() req: Request) {
    transient(req.header('Idempotency-Key'));
    return this.uploads.cancel(body.uploadId);
  }

  @Post('upload-finish')
  @HttpCode(200)
  @Perms('file:asset:upload')
  @ApiOperation({
    operationId: 'fileUploadFinish',
    summary: '校验合并分片并保存私有文件',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: '与 uploadId 一致',
  })
  @ApiBody({ type: UploadSession })
  @ApiResult(FileReceipt)
  finish(@Body() body: UploadSession, @Req() req: Request) {
    return this.uploads.finish(body.uploadId, req.header('Idempotency-Key'));
  }
}
