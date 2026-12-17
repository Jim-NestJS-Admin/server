import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
// 由代码生成器生成（purchasing.supplier），可以继续手改；再次生成时手改过的文件默认不覆盖
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { Column, Entity } from 'typeorm';
import { BaseEntity, CrudField } from '../../../core/crud/index.js';
import { FieldPerm } from '../../../core/field-perm/field-perm.decorator.js';

@Entity('purchasing_supplier')
export class SupplierEntity extends BaseEntity {
  @CrudField({
    label: '供应商名称',
    list: { sortable: true },
    form: { component: 'input', required: true },
  })
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  @Column({ name: 'name', type: 'varchar', length: 100 })
  name: string;

  @CrudField({
    label: '联系电话',
    form: { component: 'input', required: false },
    nullable: true,
  })
  @ApiProperty({ type: String, nullable: true })
  @FieldPerm({ label: '联系电话', default: 'masked', mask: 'phone' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Column({
    name: 'contact_phone',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  contactPhone: string | null;

  @CrudField({
    label: '启用',
    list: { sortable: true },
    form: { component: 'switch', required: false },
  })
  @IsOptional()
  @IsBoolean()
  @Column({ name: 'enabled', type: 'boolean', default: true })
  enabled: boolean;

  @CrudField({ label: '审批状态', edit: 'none', form: false })
  @Column({
    name: 'approval_status',
    type: 'varchar',
    length: 16,
    default: 'draft',
  })
  approvalStatus!: 'draft' | 'running' | 'returned' | 'withdrawn' | 'approved';

  @CrudField({
    label: '最近审批',
    edit: 'none',
    list: false,
    form: false,
    nullable: true,
  })
  @ApiProperty({ type: String, nullable: true })
  @Column({
    name: 'approval_id',
    type: 'bigint',
    unsigned: true,
    nullable: true,
  })
  approvalId!: string | null;
}
