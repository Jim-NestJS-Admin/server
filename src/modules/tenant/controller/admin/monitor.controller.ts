import { Get, Header, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiProperty } from '@nestjs/swagger';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { HealthService } from '../../../../core/health/health.service.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { PlatformOnlyGuard } from '../../platform-only.guard.js';

export class RuntimeSnapshot {
  @ApiProperty() sampledAt!: string;
  @ApiProperty() uptimeSeconds!: number;
  @ApiProperty() rssBytes!: number;
  @ApiProperty() heapUsedBytes!: number;
  @ApiProperty() heapTotalBytes!: number;
  @ApiProperty() database!: boolean;
  @ApiProperty() redis!: boolean;
  @ApiProperty() elapsedMs!: number;
}

@UseGuards(PlatformOnlyGuard)
@AdminController('platform/monitor')
export class RuntimeMonitorController {
  constructor(private readonly health: HealthService) {}
  private pending?: Promise<RuntimeSnapshot>;

  @Get('info')
  @Header('Cache-Control', 'no-store')
  @Perms('platform:monitor:info')
  @ApiOperation({
    operationId: 'platformMonitorInfo',
    summary: '查看当前服务进程与依赖健康状态',
  })
  @ApiResult(RuntimeSnapshot)
  info(): Promise<RuntimeSnapshot> {
    // 仅复用同一进程正在执行的探测，无后台轮询、无跨请求身份信息。
    return (this.pending ??= this.sample().finally(() => {
      this.pending = undefined;
    }));
  }
  private async sample(): Promise<RuntimeSnapshot> {
    const start = performance.now();
    const { checks } = await this.health.run();
    const { rss, heapUsed, heapTotal } = process.memoryUsage();
    return {
      sampledAt: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      rssBytes: rss,
      heapUsedBytes: heapUsed,
      heapTotalBytes: heapTotal,
      database: checks.database === 'ok',
      redis: checks.redis === 'ok',
      elapsedMs: Math.round(performance.now() - start),
    };
  }
}
