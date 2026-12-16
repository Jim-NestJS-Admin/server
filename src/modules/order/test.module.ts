import { OrderService } from './service.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TestController } from './controller/admin/test.controller.js';
import { TestEntity } from './entity/test.entity.js';

@Module({
  providers: [OrderService],
  imports: [WorkflowModule, TypeOrmModule.forFeature([TestEntity])],
  controllers: [TestController],
})
export class TestModule {}
