import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/base.entity.js';
import type { RealtimeConfig } from '../dto/realtime.dto.js';
@Entity('sys_realtime')
@Index('uk_realtime_setting', ['tenantId', 'key', 'activeGuard'], {
  unique: true,
})
export class RealtimeSetting extends BaseEntity {
  @Column({ length: 24 }) key!: string;
  @Column({ type: 'json' }) config!: RealtimeConfig;
}
