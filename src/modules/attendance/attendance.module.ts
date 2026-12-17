import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotifyModule } from '../notify/notify.module.js';
import { AttendanceLeave } from './entity/leave.entity.js';
import { AttendanceResult } from './service/attendance-result.js';
@Module({
  imports: [NotifyModule, TypeOrmModule.forFeature([AttendanceLeave])],
  providers: [AttendanceResult],
})
export class AttendanceModule {}
