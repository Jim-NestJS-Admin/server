import { Post, HttpCode, Body, Req, Res, Inject } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';
import { ApiResult } from '../../../core/swagger/api-result.js';
import {
  LoginOptions,
  SmsChallenge,
  SmsReceipt,
  MemberTokens,
  WechatStart,
  PendingBinding,
  BoundResult,
  MyProfile,
  SignOut,
} from '../member.responses.js';
import { RateLimit } from '../../../core/security/rate-limit.js';
import { MemberAccess } from '../service/access.js';
import { MemberVerification } from '../service/verification.js';
import { MemberLogin } from '../service/login.js';
import {
  PhoneInput,
  SmsInput,
  VerifyInput,
  WxInput,
  RefreshInput,
  MemberProfile,
} from '../member.dto.js';

export abstract class LoginRoutes {
  @Inject(MemberAccess) private readonly auth!: MemberAccess;
  @Inject(MemberVerification)
  private readonly verification!: MemberVerification;
  @Inject(MemberLogin) private readonly service!: MemberLogin;
  @ApiResult(LoginOptions)
  @Post('options')
  @HttpCode(200)
  options() {
    return this.service.options();
  }
  @ApiResult(SmsChallenge)
  @Post('challenge')
  @HttpCode(200)
  @RateLimit('member-captcha', 20, 60)
  challenge(@Body() dto: PhoneInput) {
    return this.verification.challenge(dto);
  }
  @ApiResult(SmsReceipt)
  @Post('sms')
  @HttpCode(200)
  @RateLimit('member-sms', 5, 60)
  send(@Body() dto: SmsInput) {
    return this.verification.send(dto);
  }
  @ApiResult(MemberTokens)
  @Post('login')
  @HttpCode(200)
  @RateLimit('member-login', 15, 60)
  login(@Body() dto: VerifyInput, @Res({ passthrough: true }) res: Response) {
    return this.service.login(dto, res);
  }
  @ApiResult(WechatStart)
  @Post('wechat/start')
  @HttpCode(200)
  @RateLimit('member-wx', 15, 60)
  start() {
    return this.service.start();
  }
  @ApiExtraModels(MemberTokens, PendingBinding)
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['code', 'message', 'data'],
      properties: {
        code: { type: 'number', enum: [1000] },
        message: { type: 'string' },
        data: {
          oneOf: [
            { $ref: getSchemaPath(MemberTokens) },
            { $ref: getSchemaPath(PendingBinding) },
          ],
        },
      },
    },
  })
  @Post('wechat')
  @HttpCode(200)
  @RateLimit('member-exchange', 15, 60)
  wechat(@Body() dto: WxInput, @Res({ passthrough: true }) res: Response) {
    return this.service.exchange(dto, res);
  }
  @ApiResult(MemberTokens)
  @Post('refresh')
  @HttpCode(200)
  @RateLimit('member-refresh', 30, 60)
  refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: RefreshInput,
  ) {
    return this.auth.refresh(req, res, dto);
  }
}
export abstract class ProfileRoutes {
  @Inject(MemberAccess) private readonly auth!: MemberAccess;
  @Inject(MemberLogin) private readonly service!: MemberLogin;
  @ApiResult(MyProfile)
  @Post('info')
  @HttpCode(200)
  info() {
    return this.service.me();
  }
  @ApiResult(MyProfile)
  @Post('update')
  @HttpCode(200)
  update(@Body() dto: MemberProfile) {
    return this.service.update(dto);
  }
  @ApiResult(WechatStart)
  @Post('wechat/start')
  @HttpCode(200)
  @RateLimit('member-wx', 15, 60)
  start() {
    return this.service.start(true);
  }
  @ApiResult(BoundResult)
  @Post('wechat')
  @HttpCode(200)
  @RateLimit('member-exchange', 15, 60)
  bind(@Body() dto: WxInput) {
    return this.service.exchange(dto);
  }
  @ApiResult(SignOut)
  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    if (this.auth.ctx.current().endpoint === 'web')
      res.clearCookie('jna_member_rt', {
        path: '/web/member/auth',
        httpOnly: true,
        secure: true,
        sameSite: 'strict',
      });
    return this.auth.revoke(
      this.auth.current.accountId!,
      this.auth.current.sessionId,
    );
  }
}
