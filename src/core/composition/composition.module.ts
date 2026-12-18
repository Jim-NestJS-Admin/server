import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CompositionRun } from './journal.js';
import { CompositionRunner } from './runner.js';
import { CompositionController, CompositionRegistry } from './monitor.js';
@Module({
  imports: [TypeOrmModule.forFeature([CompositionRun])],
  controllers: [CompositionController],
  providers: [CompositionRunner, CompositionRegistry],
  exports: [CompositionRunner, CompositionRegistry],
})
export class CompositionModule {}
