import { Body, Get, Global, HttpCode, Module, Post, Req } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Request } from 'express';
import { ApiBody, ApiOperation } from '@nestjs/swagger';
import { AdminController } from '../../core/endpoint/endpoint.decorators.js';
import { readBearer } from '../../core/auth/http.js';
import { Perms, LoginOnly } from '../../core/permission/perms.decorator.js';
import { ApiResult } from '../../core/swagger/api-result.js';
import {
  RealtimeConfig,
  SocketTicket,
  RealtimeStatus,
  TestPush,
  PushAccepted,
} from './dto/realtime.dto.js';
import { RealtimeSetting } from './entity/realtime.entity.js';
import { RealtimeService } from './service/realtime.service.js';

@AdminController('platform/realtime')
class PlatformRealtimeController {
  constructor(private service: RealtimeService) {}
  @Get('info')
  @Perms('platform:realtime:info')
  @ApiOperation({
    operationId: 'platformRealtimeInfo',
    summary: '读取实时通信设置',
  })
  @ApiResult(RealtimeConfig)
  info() {
    return this.service.info();
  }
  @Get('status')
  @Perms('platform:realtime:info')
  @ApiOperation({
    operationId: 'platformRealtimeStatus',
    summary: '查看当前实例实时通信状态',
  })
  @ApiResult(RealtimeStatus)
  status() {
    return this.service.status();
  }

  @Post('test')
  @HttpCode(200)
  @Perms('platform:realtime:info')
  @ApiOperation({
    operationId: 'platformRealtimeTest',
    summary: '向本人的当前连接发送测试信号',
  })
  @ApiBody({ type: TestPush })
  @ApiResult(PushAccepted)
  test(@Body() body: TestPush) {
    return this.service.testPush(body);
  }

  @Post('save')
  @HttpCode(200)
  @Perms('platform:realtime:save', { risk: 'high' })
  @ApiBody({ type: RealtimeConfig })
  @ApiOperation({
    operationId: 'platformRealtimeSave',
    summary: '调整实时通信设置',
  })
  @ApiResult(RealtimeConfig)
  save(@Body() body: RealtimeConfig) {
    return this.service.save(body);
  }
}
@AdminController('realtime')
class TicketController {
  constructor(private service: RealtimeService) {}
  @Post('ticket')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'realtimeTicket',
    summary: '申请一次性实时通信票据',
  })
  @ApiResult(SocketTicket)
  ticket(@Req() req: Request) {
    return this.service.issue(readBearer(req) ?? '');
  }
}
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([RealtimeSetting])],
  controllers: [PlatformRealtimeController, TicketController],
  providers: [RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
