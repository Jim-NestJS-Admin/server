import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
  DiscoveryModule,
} from '@nestjs/core';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule } from 'nestjs-pino';
import { AppConfigService } from './config/app-config.service.js';
import { validateEnv } from './config/env.validation.js';
import { resolveRequestId, type RequestWithId } from './context/request-id.js';
import { AllExceptionsFilter } from './filters/all-exceptions.filter.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { HttpDrain } from './health/drain.js';
import { JimServiceRegistry } from './services/index.js';
import { JimModuleRegistry } from './module-runtime/index.js';
import { ResponseInterceptor } from './interceptors/response.interceptor.js';
import { buildLoggerOptions } from './logger/logger.options.js';
import { CrudModule } from './crud/crud.module.js';
import { DatabaseModule } from './database/database.module.js';
import { RedisModule } from './redis/redis.module.js';
import { EndpointCheck } from './endpoint/endpoint-check.js';
import { EndpointGuard } from './endpoint/endpoint.guard.js';
import { InternalAction } from './endpoint/internal-action.js';
import { ActionRegistry } from './endpoint/action-registry.js';
import { RateLimitGuard } from './security/rate-limit.js';
import { IdempotencyInterceptor } from './security/idempotency.interceptor.js';
import { UserRateLimitInterceptor } from './security/user-rate-limit.js';
import { RequestContext } from './tenant/request-context.js';
import { TenantGuardSubscriber } from './tenant/tenant-guard.subscriber.js';
import { TenantRepositoryFactory } from './tenant/tenant-repository.js';

/** core 框架层：配置、日志、请求上下文与租户、多端认证守卫（后台认证的实现在 AuthModule）、Redis、统一响应、异常处理、健康检查、数据库、通用 CRUD。业务模块不写在这里 */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        generateId: true,
        idGenerator: (req) => resolveRequestId(req as RequestWithId),
      },
    }),
    LoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) =>
        buildLoggerOptions({
          level: config.logLevel,
          pretty: config.nodeEnv === 'development',
        }),
    }),
    DiscoveryModule,
    DatabaseModule,
    RedisModule,
    CrudModule,
  ],
  controllers: [HealthController],
  providers: [
    JimServiceRegistry,
    JimModuleRegistry,
    AppConfigService,
    HealthService,
    HttpDrain,
    RequestContext,
    TenantRepositoryFactory,
    TenantGuardSubscriber,
    EndpointCheck,
    InternalAction,
    ActionRegistry,
    // 限流排在认证前面：没登录的请求也计数
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: EndpointGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    // 守卫核验身份与权限后再分流。用户限流和事务幂等只在实际执行业务的一侧运行。
    { provide: APP_INTERCEPTOR, useExisting: JimModuleRegistry },
    // 排在统一响应里面：保存和重放的是业务数据，外面再包统一结构
    { provide: APP_INTERCEPTOR, useClass: UserRateLimitInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
  exports: [
    JimServiceRegistry,
    JimModuleRegistry,
    AppConfigService,
    HealthService,
    HttpDrain,
    RequestContext,
    TenantRepositoryFactory,
    InternalAction,
    ActionRegistry,
  ],
})
export class CoreModule {}
