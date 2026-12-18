import { Body, Post, HttpCode } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { LoginOnly } from '../../../../core/permission/perms.decorator.js';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { ImportService } from '../../service/import.service.js';
import {
  ImportResource,
  ImportFile,
  ImportSubmit,
  ImportReference,
  ImportDownload,
  ImportPreview,
  ImportReceipt,
  ImportHistory,
} from '../../dto/import.dto.js';
@AdminController('task/import')
export class ImportController {
  constructor(private imports: ImportService) {}

  @Post('template')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({ operationId: 'crudImportTemplate', summary: '下载新增模板' })
  @ApiResult(ImportDownload)
  template(@Body() body: ImportResource) {
    return this.imports.template(body.resource);
  }

  @Post('preview')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({ operationId: 'crudImportPreview', summary: '预览导入' })
  @ApiResult(ImportPreview)
  preview(@Body() body: ImportFile) {
    return this.imports.preview(body);
  }

  @Post('submit')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({ operationId: 'crudImportSubmit', summary: '确认导入' })
  @ApiResult(ImportReceipt)
  submit(@Body() body: ImportSubmit) {
    return this.imports.submit(body);
  }

  @Post('history')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'crudImportHistory',
    summary: '查询本人导入任务',
  })
  @ApiResult(ImportHistory)
  history(@Body() body: ImportResource) {
    return this.imports.history(body.resource);
  }

  @Post('status')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({ operationId: 'crudImportStatus', summary: '查看进度' })
  @ApiResult(ImportReceipt)
  status(@Body() body: ImportReference) {
    return this.imports.status(body);
  }

  @Post('retry')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({ operationId: 'crudImportRetry', summary: '继续失败任务' })
  @ApiResult(ImportReceipt)
  retry(@Body() body: ImportReference) {
    return this.imports.retry(body);
  }

  @Post('download')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({ operationId: 'crudImportDownload', summary: '下载错误报告' })
  @ApiResult(ImportDownload)
  download(@Body() body: ImportReference) {
    return this.imports.download(body);
  }
}
