import { Body, Post, HttpCode } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { Perms } from '../../../../core/permission/perms.decorator.js';
import { ApiResult } from '../../../../core/swagger/api-result.js';
import { CrudController, BaseController } from '../../../../core/crud/index.js';
import { MemberClient, MemberAccount } from '../../entity/member.entity.js';
import {
  MemberClientService,
  MemberAccountService,
} from '../../service/admin.js';
import {
  ClientInput,
  MemberState,
  AccountRef,
  MemberOverview,
  RevokeDevice,
} from '../../member.dto.js';
@CrudController({
  prefix: 'member/client',
  label: '登录设置',
  entity: MemberClient,
  service: MemberClientService,
  api: ['page', 'info'],
  pageQuery: { keyWords: ['code', 'name'], fieldEq: ['enabled', 'channel'] },
})
export class MemberClientController extends BaseController<MemberClient> {
  declare protected service: MemberClientService;
  @Post('configure')
  @HttpCode(200)
  @Perms('member:client:configure', { risk: 'high' })
  @ApiOperation({ operationId: 'memberConfigure', summary: '保存会员登录入口' })
  @ApiResult(AccountRef)
  configure(@Body() input: ClientInput) {
    return this.service.configure(input);
  }
}
@CrudController({
  prefix: 'member/account',
  label: '会员列表',
  entity: MemberAccount,
  service: MemberAccountService,
  api: ['page', 'info'],
  pageQuery: {
    keyWords: ['nickname', 'source'],
    fieldEq: ['enabled', 'source', 'wechat'],
    defaultSort: [{ field: 'createdAt', order: 'desc' }],
  },
})
export class MemberAccountController extends BaseController<MemberAccount> {
  declare protected service: MemberAccountService;
  @Post('overview')
  @HttpCode(200)
  @Perms('member:account:info')
  @ApiOperation({ operationId: 'memberOverview', summary: '会员绑定与会话' })
  @ApiResult(MemberOverview)
  overview(@Body() input: AccountRef) {
    return this.service.overview(input);
  }
  @Post('revoke')
  @HttpCode(200)
  @Perms('member:account:revoke', { risk: 'high' })
  @ApiOperation({ operationId: 'memberRevoke', summary: '终止会员会话' })
  @ApiResult(AccountRef)
  revoke(@Body() input: RevokeDevice) {
    return this.service.revoke(input);
  }
  @Post('state')
  @HttpCode(200)
  @Perms('member:account:state', { risk: 'high' })
  @ApiOperation({ operationId: 'memberState', summary: '启停会员' })
  @ApiResult(AccountRef)
  state(@Body() input: MemberState) {
    return this.service.state(input);
  }
}
