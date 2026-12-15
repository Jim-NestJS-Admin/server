import {
  HttpStatus,
  Injectable,
  Logger,
  Optional,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { BusinessException } from '../exceptions/business.exception.js';
import { ErrorCode } from '../exceptions/error-code.js';
import {
  RequestContext,
  type EndpointKind,
} from '../tenant/request-context.js';
import { PLATFORM_TENANT_ID } from '../tenant/tenant.constants.js';
import {
  LoggerPlatformAuditSink,
  PlatformAuditSink,
} from '../tenant/platform-context.js';
import { AdminAuth, AdminAuthorizer } from './endpoint-auth.js';
import { MemberAuth } from './member-auth.js';
import { OpenAuth } from './open-auth.js';
import { InternalAction } from './internal-action.js';
import { LOGIN_ONLY_KEY, PERMS_KEY } from '../permission/perms.decorator.js';
import {
  ANONYMOUS_KEY,
  ENDPOINT_KEY,
  IGNORE_TENANT_KEY,
  PUBLIC_KEY,
} from './endpoint.decorators.js';

/**
 * 全局守卫：按控制器所属的端调用对应的认证，把可信身份写进请求上下文（租户、用户、组织）。
 * 守卫在拦截器（含文件上传解析）之前执行，没通过认证的请求到不了业务代码。
 * 网站和移动端使用独立会员认证，未接入相应认证的端一律拒绝。
 */
@Injectable()
export class EndpointGuard implements CanActivate {
  private readonly logger = new Logger('EndpointGuard');

  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
    private readonly adminAuth: AdminAuth,
    private readonly authorizer: AdminAuthorizer,
    // 没装租户模块（单独测试）时只写日志
    @Optional() audit?: PlatformAuditSink,
    @Optional() private readonly internal?: InternalAction,
    @Optional() private readonly open?: OpenAuth,
    @Optional() private readonly members?: MemberAuth,
  ) {
    this.audit = audit ?? new LoggerPlatformAuditSink();
  }
  private readonly audit: PlatformAuditSink;

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const type = ctx.getType<'http' | 'mcp'>();
    if (type === 'mcp') {
      // MCP 请求只有通过 OAuth 和入口权限校验后才会绑定到内部请求对象。
      const request = ctx.getArgByIndex<{ request?: object }>(1)?.request;
      return !!(request && this.internal?.principal(request));
    }
    if (type !== 'http') return false;
    // 只认控制器上的 @Public：方法上的标记不生效（启动检查也会直接拒绝），避免后台控制器里藏一个免登录的方法
    if (this.reflector.get<boolean>(PUBLIC_KEY, ctx.getClass())) return true;
    const endpoint = this.reflector.get<EndpointKind | undefined>(
      ENDPOINT_KEY,
      ctx.getClass(),
    );
    const req = ctx.switchToHttp().getRequest<Request>();
    if (
      endpoint === 'open' &&
      this.open &&
      req.method === 'GET' &&
      this.reflector.get(LOGIN_ONLY_KEY, ctx.getHandler())
    ) {
      this.context.establish('open', await this.open.authenticate(req));
      return true;
    }
    if ((endpoint === 'web' || endpoint === 'app') && this.members) {
      const anonymous = !!this.reflector.get(ANONYMOUS_KEY, ctx.getClass());
      const login = !!this.reflector.getAllAndOverride(LOGIN_ONLY_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ]);
      if (
        login === anonymous ||
        this.reflector.get(PERMS_KEY, ctx.getHandler()) ||
        this.reflector.get(IGNORE_TENANT_KEY, ctx.getHandler())
      )
        return false;
      const principal = await this.members.resolve(req, endpoint, anonymous);
      if (!principal.member || (!anonymous && !principal.member.accountId))
        return false;
      this.context.establish(endpoint, principal);
      return true;
    }
    if (endpoint !== 'admin')
      throw new BusinessException(
        ErrorCode.NotFound,
        '接口不存在',
        HttpStatus.NOT_FOUND,
      );

    // 同样只认控制器上的 @Anonymous
    const anonymous = this.reflector.get<boolean>(
      ANONYMOUS_KEY,
      ctx.getClass(),
    );
    // 免登录接口上出现权限声明是矛盾的（启动检查会拦，这里第二道）：拒绝，不按免登录放行
    if (
      anonymous &&
      (this.reflector.get(PERMS_KEY, ctx.getHandler()) ||
        this.reflector.getAllAndOverride(LOGIN_ONLY_KEY, [
          ctx.getHandler(),
          ctx.getClass(),
        ]) ||
        this.reflector.get(PERMS_KEY, ctx.getClass()))
    )
      throw new BusinessException(
        ErrorCode.Forbidden,
        '没有权限',
        HttpStatus.FORBIDDEN,
      );
    const principal = anonymous
      ? {
          tenantId: await this.adminAuth.resolveTenant(req),
          userId: null,
          orgId: null,
        }
      : (this.internal?.principal(req) ??
        (await this.adminAuth.authenticate(req)));
    this.context.establish(endpoint, principal);
    // 权限码和本次有效角色（T06）。免登录的接口没有用户，不核对
    if (!anonymous) await this.authorizer.authorize(ctx);

    if (this.reflector.get<boolean>(IGNORE_TENANT_KEY, ctx.getHandler())) {
      if (principal.tenantId !== PLATFORM_TENANT_ID)
        throw new BusinessException(
          ErrorCode.Forbidden,
          '没有权限',
          HttpStatus.FORBIDDEN,
        );
      // 平台只读查看租户数据，每次都留审计；审计写不进去就不查（契约 tenant.md 第 6 节）
      try {
        await this.audit.record({
          action: 'cross-tenant-read',
          userId: principal.userId,
          targetTenantId: null,
          detail: `${req.method} ${req.path}（${ctx.getClass().name}.${ctx.getHandler().name}）`,
        });
      } catch (e) {
        this.logger.error({
          event: 'tenant.cross-tenant.audit-failed',
          err: e,
        });
        throw new BusinessException(
          ErrorCode.ServiceUnavailable,
          '审计日志写入失败，请稍后重试',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      this.context.allowCrossTenant();
    }
    return true;
  }
}
