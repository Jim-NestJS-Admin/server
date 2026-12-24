import { cpus, totalmem, freemem } from 'node:os';
import { statfs } from 'node:fs/promises';
import { Get, Header, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiProperty } from '@nestjs/swagger';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import { JimModuleRegistry } from '../../../../core/module-runtime/index.js';
import { JimServiceRegistry } from '../../../../core/services/index.js';
import { HealthService } from '../../../../core/health/health.service.js';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { PlatformOnlyGuard } from '../../platform-only.guard.js';

export class ServiceSnapshot {
  @ApiProperty({ enum: ['service', 'module'] }) kind!: string;
  @ApiProperty() writesBlocked!: boolean;
  @ApiProperty() name!: string;
  @ApiProperty() version!: string;
  @ApiProperty() contract!: string;
  @ApiProperty() active!: string;
  @ApiProperty({ enum: ['local', 'remote'] }) mode!: string;
  @ApiProperty() fallback!: boolean;
  @ApiProperty() calls!: number;
  @ApiProperty() inFlight!: number;
}

export class RuntimeSnapshot {
  @ApiProperty({ type: Number, nullable: true }) cpuPercent!: number | null;
  @ApiProperty({ type: Number, nullable: true }) diskPercent!: number | null;
  @ApiProperty() memoryPercent!: number;
  @ApiProperty({ type: [ServiceSnapshot] }) services!: ServiceSnapshot[];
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
  constructor(
    private readonly health: HealthService,
    private readonly registry: JimServiceRegistry,
    private readonly modules: JimModuleRegistry,
  ) {}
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

    const ticks = () =>
      cpus().reduce(
        (sum, { times }) => ({
          idle: sum.idle + times.idle,
          total: sum.total + Object.values(times).reduce((a, b) => a + b, 0),
        }),
        { idle: 0, total: 0 },
      );
    const before = ticks();
    const [{ checks }, disk] = await Promise.all([
      this.health.run(),
      statfs('.').catch(() => null),
      new Promise((resolve) => setTimeout(resolve, 120)),
    ]);
    const after = ticks(),
      elapsed = after.total - before.total;

    const { rss, heapUsed, heapTotal } = process.memoryUsage();
    return {
      // 仅公开宿主内存中的运行状态。管理接口不得返回配置、凭据或业务入参。
      services: [
        ...this.registry
          .snapshot()
          .map((item) => ({ ...item, kind: 'service', writesBlocked: false })),
        ...this.modules.snapshot().map((item) => ({ ...item, kind: 'module' })),
      ].map(
        ({
          kind,
          writesBlocked,
          name,
          version,
          contract,
          active,
          mode,
          fallback,
          calls,
          inFlight,
        }) => ({
          kind,
          writesBlocked,
          name,
          version,
          contract,
          active,
          mode,
          fallback,
          calls,
          inFlight,
        }),
      ),
      cpuPercent:
        elapsed > 0
          ? Math.round(100 * (1 - (after.idle - before.idle) / elapsed))
          : null,
      diskPercent: disk?.blocks
        ? Math.round(100 * (1 - disk.bfree / disk.blocks))
        : null,
      memoryPercent: Math.round(100 * (1 - freemem() / totalmem())),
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
