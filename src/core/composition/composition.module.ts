import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CompositionRun, CompositionEvent } from './journal.js';
import { CompositionRunner } from './runner.js';
import { CompositionController, CompositionRegistry } from './monitor.js';
@Module({
  imports: [TypeOrmModule.forFeature([CompositionRun, CompositionEvent])],
  controllers: [CompositionController],
  providers: [CompositionRunner, CompositionRegistry],
  exports: [CompositionRunner, CompositionRegistry],
})
export class CompositionModule {}
