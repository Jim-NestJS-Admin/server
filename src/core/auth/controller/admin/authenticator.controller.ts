import { Body, Get, Header, HttpCode, Post, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsString, Matches, Length } from 'class-validator';
import { AppConfigService } from '../../../config/app-config.service.js';
import { AdminController } from '../../../endpoint/endpoint.decorators.js';
import { LoginOnly } from '../../../permission/perms.decorator.js';
import { ApiResult } from '../../../swagger/api-result.js';
import { AuthenticatorService } from '../../authenticator.js';
import {
  assertAdminOrigin,
  unauthorized,
  type AuthedRequest,
} from '../../http.js';

class AuthenticatorPassword {
  @ApiProperty({ format: 'password' })
  @IsString()
  @Length(1, 72)
  password!: string;
}
class AuthenticatorProof extends AuthenticatorPassword {
  @ApiProperty({ format: 'password' })
  @Matches(/^\d{6}$/)
  oneTimePassword!: string;
}
class AuthenticatorStatus {
  @ApiProperty() available!: boolean;
  @ApiProperty() bound!: boolean;
  @ApiProperty() canReplace!: boolean;
  @ApiProperty() supportsRecovery!: boolean;
}
class RecoveryBatch {
  @ApiProperty({ type: [String] }) recoveryCodes!: string[];
}
class AuthenticatorSetup {
  @ApiProperty() uri!: string;
}
@ApiTags('auth 登录认证')
@ApiBearerAuth()
@LoginOnly()
@AdminController('session/authenticator')
export class AuthenticatorController {
  constructor(
    private readonly service: AuthenticatorService,
    private readonly config: AppConfigService,
  ) {}
  private session(req: AuthedRequest) {
    assertAdminOrigin(req, this.config.auth.adminOrigins);
    const id = req.jnaSession?.sessionId;
    if (!id) throw unauthorized();
    return id;
  }
  @Get('status')
  @ApiOperation({
    operationId: 'sessionAuthenticatorStatus',
    summary: '查询本人动态码绑定状态',
  })
  @ApiResult(AuthenticatorStatus)
  status(@Req() req: AuthedRequest) {
    if (!req.jnaSession?.sessionId) throw unauthorized();
    return this.service.status(req.jnaSession.sessionId);
  }
  @Post('recovery-codes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'sessionAuthenticatorRecoveryCodes',
    summary: '验证密码和动态码，替换整批一次性恢复码',
  })
  @ApiResult(RecoveryBatch)
  issue(@Body() dto: AuthenticatorProof, @Req() req: AuthedRequest) {
    return this.service.issue(
      this.session(req),
      dto.password,
      dto.oneTimePassword,
    );
  }
  @Post('begin')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'sessionAuthenticatorBegin',
    summary: '生成五分钟有效的绑定二维码',
  })
  @ApiResult(AuthenticatorSetup)
  begin(@Body() dto: AuthenticatorPassword, @Req() req: AuthedRequest) {
    return this.service.begin(this.session(req), dto.password);
  }
  @Post('confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'sessionAuthenticatorConfirm',
    summary: '验证并绑定认证器',
  })
  @ApiResult(AuthenticatorStatus)
  confirm(@Body() dto: AuthenticatorProof, @Req() req: AuthedRequest) {
    return this.service.change(
      this.session(req),
      dto.password,
      dto.oneTimePassword,
      false,
    );
  }
  @Post('disable')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'sessionAuthenticatorDisable',
    summary: '解除认证器绑定',
  })
  @ApiResult(AuthenticatorStatus)
  disable(@Body() dto: AuthenticatorProof, @Req() req: AuthedRequest) {
    return this.service.change(
      this.session(req),
      dto.password,
      dto.oneTimePassword,
      true,
    );
  }
}
