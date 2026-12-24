import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type OnModuleInit,
} from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import type { Request, Response } from 'express';
import { from, lastValueFrom, tap } from 'rxjs';
import { readBearer } from '../auth/http.js';
import { AppConfigService } from '../config/app-config.service.js';
import { resolveRequestId, type RequestWithId } from '../context/request-id.js';
import { InternalAction } from '../endpoint/internal-action.js';
import { BusinessException } from '../exceptions/business.exception.js';
import { ErrorCode } from '../exceptions/error-code.js';
import { FixedTarget, startupEntries } from '../services/fixed-target.js';
import { RequestContext } from '../tenant/request-context.js';
import { requestHost } from '../tenant/tenant-resolver.js';
import { WireBusy } from '../services/wire.js';
import { readModuleConfig, type ModuleEntry } from './config.js';
import {
  bindingOf,
  moduleDefinitionOf,
  type ModuleDefinition,
  type ModuleRoute,
} from './definition.js';
import { moduleRequests } from './internal.js';
import {
  callModule,
  describeModule,
  keyPattern,
  moduleInput,
  probeModule,
} from './protocol.js';

const unavailable = (message: string) =>
  new BusinessException(ErrorCode.ServiceUnavailable, message, 503);

class ModuleRouter {
  readonly target: FixedTarget;
  private calls = 0;
  private inFlight = 0;
  constructor(
    readonly def: ModuleDefinition,
    entry: ModuleEntry | undefined | null,
    private readonly context: RequestContext,
  ) {
    this.target = new FixedTarget(def.name, entry, (selected) =>
      probeModule(def, selected, selected.active),
    );
  }
  snapshot() {
    const { name, contract } = this.def;
    const { active, fallback } = this.target;
    return {
      name,
      contract,
      active: active?.active ?? 'local',
      version: active?.targets[active.active].version ?? this.def.version,
      mode: active ? ('remote' as const) : ('local' as const),
      fallback,
      writesBlocked: fallback,
      routes: describeModule(this.def).routes,
      calls: this.calls,
      inFlight: this.inFlight,
    };
  }
  // 默认单体直接保留 Nest Observable；订阅、取消和异常都计入在途统计。
  local(next: CallHandler) {
    return next.handle().pipe(
      tap({
        subscribe: () => {
          this.calls++;
          this.inFlight++;
        },
        finalize: () => {
          this.inFlight--;
        },
      }),
    );
  }
  async execute(
    route: ModuleRoute,
    req: Request,
    res: Response,
    next: CallHandler,
  ) {
    const local = () => lastValueFrom(next.handle(), { defaultValue: null });
    this.calls++;
    this.inFlight++;
    try {
      await this.target.ready();
      const selected = this.target.active;
      if (!selected) {
        if (!route.read && !this.target.local)
          throw unavailable('独立模块暂不可用，写操作未转发');
        return await local();
      }
      if (req.path !== route.path || req.method !== route.method)
        throw new BadRequestException('请使用模块声明的完整请求路径和方法');
      const key = req.header('idempotency-key');
      if ((!route.read || key !== undefined) && (!key || !keyPattern.test(key)))
        throw new BadRequestException('请提供有效的 Idempotency-Key');
      const query = req.originalUrl.includes('?')
        ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1)
        : '';
      if (
        (!route.read && query) ||
        (req.headers['content-type'] && req.is('application/json') === false)
      )
        throw new BadRequestException('模块写参数请放在 JSON 请求体内');
      const { tenantId, userId, orgId } = this.context.current();
      const token = readBearer(req);
      if (!token || !userId) throw new ForbiddenException();
      const parsed = moduleInput.safeParse({
        path: route.path,
        method: route.method,
        query,
        body: req.body,
        key,
        token,
        requestId: resolveRequestId(req as RequestWithId),
        host: requestHost(req),
        expected: { tenantId, userId, orgId },
      });
      if (!parsed.success) throw new BadRequestException('模块请求格式不正确');
      let response;
      try {
        response = await callModule(this.def, selected, parsed.data);
      } catch (error) {
        if (error instanceof WireBusy)
          throw unavailable(
            route.read
              ? '独立模块繁忙，请稍后再试'
              : '独立模块繁忙，请核对写入结果',
          );
        // 请求一旦发出，超时、断连或未签名响应都无法证明业务未提交。
        this.target.disconnect(selected);
        if (route.read) return await local();
        throw unavailable(
          '写入结果待确认，请使用相同 Idempotency-Key 查询或重试',
        );
      }
      const { status, body } = response;
      // 已认证的业务失败（包括 401/403/409）绝不换路径重放。
      if (status >= 400)
        throw new BusinessException(body.code, body.message, status, body.data);
      res.status(status);
      return body.data;
    } finally {
      this.inFlight--;
    }
  }
}

@Injectable()
export class JimModuleRegistry implements OnModuleInit, NestInterceptor {
  private readonly routers = new Map<string, ModuleRouter>();
  private readonly bindings = new Map<
    object,
    Map<object, { router: ModuleRouter; route: ModuleRoute }>
  >();
  private worker?: ModuleDefinition;
  private initialized = false;
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly config: AppConfigService,
    private readonly context: RequestContext,
    private readonly internal: InternalAction,
  ) {}
  asWorker(def: ModuleDefinition) {
    if (this.worker || this.initialized || this.routers.size)
      throw Error('独立模块必须在应用初始化前指定');
    this.worker = def;
  }
  async onModuleInit() {
    const wrappers = this.discovery.getControllers();
    const lookup = await startupEntries(
      this.worker ? undefined : this.config.jimModulesConfig,
      async (file) => (await readModuleConfig(file)).modules,
    );
    for (const type of new Set(wrappers.map((c) => c.host?.metatype))) {
      const def = moduleDefinitionOf(type);
      if (!def) continue;
      if (this.routers.has(def.name)) throw Error('独立模块重名 ' + def.name);
      const router = new ModuleRouter(def, lookup(def.name), this.context);
      this.routers.set(def.name, router);
      for (const route of def.routes) {
        const { controller, handler } = bindingOf(route);
        if (
          !wrappers.some(
            (w) => w.host?.metatype === type && w.metatype === controller,
          )
        )
          throw Error('后台控制器未登记');
        const handlers = this.bindings.get(controller) ?? new Map();
        if (handlers.has(handler))
          throw Error('后台控制器不得属于多个独立模块');
        handlers.set(handler, { router, route });
        this.bindings.set(controller, handlers);
      }
    }
    if (this.worker) {
      const actual = this.routers.get(this.worker.name)?.def;
      if (
        !actual ||
        actual.module !== this.worker.module ||
        actual.fingerprint !== this.worker.fingerprint ||
        actual.contract !== this.worker.contract ||
        actual.version !== this.worker.version
      )
        throw Error('工作进程实际模块与声明不一致');
    }
    this.initialized = true;
  }
  snapshot() {
    return Array.from(this.routers.values(), (r) => r.snapshot());
  }
  intercept(ctx: ExecutionContext, next: CallHandler) {
    if (!this.bindings.size || ctx.getType() !== 'http') return next.handle();
    const target = this.bindings.get(ctx.getClass())?.get(ctx.getHandler());
    if (!target && !this.worker) return next.handle();
    const req = ctx.switchToHttp().getRequest<Request>();
    if (this.worker) {
      const input = moduleRequests.get(req);
      if (
        !input ||
        !target ||
        target.router.def.module !== this.worker.module ||
        target.route.path !== input.path ||
        target.route.method !== input.method
      )
        throw new ForbiddenException();
      const current = this.context.current();
      if (
        current.endpoint !== 'admin' ||
        current.ignoreTenant ||
        current.tenantId !== input.expected.tenantId ||
        current.userId !== input.expected.userId ||
        current.orgId !== input.expected.orgId
      )
        throw new ForbiddenException();
      return next.handle();
    }
    if (!target || this.internal.principal(req)) return next.handle();
    if (target.router.target.local) return target.router.local(next);
    return from(
      target.router.execute(
        target.route,
        req,
        ctx.switchToHttp().getResponse<Response>(),
        next,
      ),
    );
  }
}
