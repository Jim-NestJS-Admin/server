import { Body, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  assertAdminOrigin,
  setRefreshCookie,
} from '../../../../core/auth/http.js';
import { TokenResult } from '../../../../core/auth/dto/auth.dto.js';
import { AppConfigService } from '../../../../core/config/app-config.service.js';
import {
  AdminController,
  Anonymous,
} from '../../../../core/endpoint/endpoint.decorators.js';
import {
  LoginOnly,
  Perms,
} from '../../../../core/permission/perms.decorator.js';
import { RateLimit } from '../../../../core/security/rate-limit.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import {
  SocialAppsResult,
  SocialBindingsResult,
  SocialConfigBody,
  SocialExchangeBody,
  SocialOptionsResult,
  SocialPlatformBody,
  SocialSavedResult,
  SocialStartBody,
  SocialStartResult,
} from '../../dto/social-login.dto.js';
import type { SocialPlatform } from '../../entity/social-login.entity.js';
import {
  SocialLoginService,
  type SocialFlow,
} from '../../service/social-login.service.js';

function name(platform: SocialPlatform, flow: SocialFlow) {
  return `jna_social_${platform}_${flow}`;
}
function startCookie(
  res: Response,
  platform: SocialPlatform,
  flow: SocialFlow,
  value: string,
) {
  res.cookie(name(platform, flow), value, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/admin/social',
    maxAge: 300000,
  });
}
function browserCookie(
  req: Request,
  platform: SocialPlatform,
  flow: SocialFlow,
) {
  const prefix = name(platform, flow) + '=';
  return req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

@Anonymous()
@AdminController('social/login')
export class SocialLoginController {
  constructor(
    private readonly social: SocialLoginService,
    private readonly config: AppConfigService,
  ) {}

  @Get('options')
  @RateLimit('social-options', 30, 60)
  @ApiOperation({
    operationId: 'socialLoginOptions',
    summary: '列出当前租户已启用的登录方式',
  })
  @ApiResult(SocialOptionsResult)
  options() {
    return this.social.options();
  }

  @Post('start')
  @HttpCode(200)
  @RateLimit('social-login-start', 20, 60)
  @ApiOperation({ operationId: 'socialLoginStart', summary: '发起平台登录' })
  @ApiResult(SocialStartResult)
  async start(
    @Body() body: SocialStartBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertAdminOrigin(req, this.config.auth.adminOrigins);
    const attempt = await this.social.start(body, 'login');
    startCookie(res, body.platform, 'login', attempt.browser);
    return { url: attempt.url };
  }

  @Post('exchange')
  @HttpCode(200)
  @RateLimit('social-login-exchange', 20, 60)
  @ApiOperation({ operationId: 'socialLoginExchange', summary: '完成平台登录' })
  @ApiResult(TokenResult)
  async exchange(
    @Body() body: SocialExchangeBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertAdminOrigin(req, this.config.auth.adminOrigins);
    const result = await this.social.login(
      body,
      browserCookie(req, body.platform, 'login'),
      req.ip ?? '',
      req.headers['user-agent'] ?? '',
    );
    setRefreshCookie(
      res,
      result.refreshToken,
      this.config.auth.refreshTtlSeconds,
    );
    return result.body;
  }
}

@AdminController('social/config')
export class SocialConfigController {
  constructor(private readonly social: SocialLoginService) {}

  @Get()
  @Perms('integration:app:page')
  @ApiOperation({
    operationId: 'socialConfigList',
    summary: '查看该租户的第三方登录配置',
  })
  @ApiResult(SocialAppsResult)
  list() {
    return this.social.list();
  }

  @Post('save')
  @HttpCode(200)
  @Perms('integration:app:update', { risk: 'high' })
  @ApiOperation({
    operationId: 'socialConfigSave',
    summary: '验证并保存第三方登录配置',
  })
  @ApiResult(SocialSavedResult)
  save(@Body() body: SocialConfigBody) {
    return this.social.save(body);
  }
}

@LoginOnly()
@AdminController('social/binding')
export class SocialBindingController {
  constructor(
    private readonly social: SocialLoginService,
    private readonly config: AppConfigService,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'socialBindingList',
    summary: '查看本人第三方账号绑定',
  })
  @ApiResult(SocialBindingsResult)
  list() {
    return this.social.bindings();
  }

  @Post('start')
  @HttpCode(200)
  @RateLimit('social-binding-start', 20, 60)
  @ApiOperation({
    operationId: 'socialBindingStart',
    summary: '发起本人第三方账号绑定',
  })
  @ApiResult(SocialStartResult)
  async start(
    @Body() body: SocialStartBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertAdminOrigin(req, this.config.auth.adminOrigins);
    const attempt = await this.social.start(body, 'bind');
    startCookie(res, body.platform, 'bind', attempt.browser);
    return { url: attempt.url };
  }

  @Post('exchange')
  @HttpCode(200)
  @RateLimit('social-binding-exchange', 20, 60)
  @ApiOperation({
    operationId: 'socialBindingExchange',
    summary: '确认本人第三方账号绑定',
  })
  @ApiResult(SocialSavedResult)
  exchange(@Body() body: SocialExchangeBody, @Req() req: Request) {
    assertAdminOrigin(req, this.config.auth.adminOrigins);
    return this.social.bind(body, browserCookie(req, body.platform, 'bind'));
  }

  @Post('unlink')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'socialBindingUnlink',
    summary: '解除本人第三方账号绑定',
  })
  @ApiResult(SocialSavedResult)
  unlink(@Body() body: SocialPlatformBody, @Req() req: Request) {
    assertAdminOrigin(req, this.config.auth.adminOrigins);
    return this.social.unlink(body.platform);
  }
}
