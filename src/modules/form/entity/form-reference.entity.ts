import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/index.js';

@Entity('form_reference')
@Index('uk_form_reference', ['tenantId', 'handle', 'activeGuard'], {
  unique: true,
})
export class FormReference extends BaseEntity {
  @Column({ type: 'char', length: 36 }) handle!: string;
  @Column({ type: 'varchar', length: 96 }) source!: string;
  @Column({ name: 'record_id', type: 'bigint', unsigned: true })
  recordId!: string;
  @Column({ type: 'int', unsigned: true }) revision!: number;
  @Column({ type: 'json' }) snapshot!: Record<string, string>;
}
