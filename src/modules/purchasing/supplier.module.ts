import { SupplierService } from './service.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
// 由代码生成器生成（purchasing.supplier）。在 AppModule 的 imports 里加上 SupplierModule
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SupplierController } from './controller/admin/supplier.controller.js';
import { SupplierEntity } from './entity/supplier.entity.js';

@Module({
  providers: [SupplierService],
  imports: [WorkflowModule, TypeOrmModule.forFeature([SupplierEntity])],
  controllers: [SupplierController],
})
export class SupplierModule {}
