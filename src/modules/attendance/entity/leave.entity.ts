import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/base.entity.js';
@Entity('attendance_leave')
@Index('uk_attendance_leave_flow', ['tenantId', 'instanceId', 'activeGuard'], {
  unique: true,
})
@Index('idx_attendance_leave_day', ['tenantId', 'applicantId', 'date'])
export class AttendanceLeave extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) instanceId!: string;
  @Column({ type: 'bigint', unsigned: true }) submissionId!: string;
  @Column({ type: 'bigint', unsigned: true }) applicantId!: string;
  @Column({ type: 'date' }) date!: string;
  @Column({ type: 'date', nullable: true }) endDate!: string | null;
  @Column({ type: 'varchar', length: 120 }) eventKey!: string;
}
