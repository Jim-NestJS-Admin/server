import {
  Body,
  Get,
  Header,
  HttpCode,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { RawResponse } from '../../../../core/decorators/raw-response.decorator.js';
import { crudErrors } from '../../../../core/crud/crud.errors.js';
import { PlatformOnlyGuard } from '../../../tenant/platform-only.guard.js';
import {
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProperty,
  ApiResponse,
} from '@nestjs/swagger';
import { BaseController } from '../../../../core/crud/base.controller.js';
import { CrudController } from '../../../../core/crud/crud-controller.decorator.js';
import { AdminController } from '../../../../core/endpoint/endpoint.decorators.js';
import {
  LoginOnly,
  Perms,
} from '../../../../core/permission/perms.decorator.js';
import { PermissionRegistry } from '../../../../core/permission/permission-registry.js';
import { RequestContext } from '../../../../core/tenant/request-context.js';
import { ApiErrors, ApiResult } from '../../../../core/swagger/api-result.js';
import {
  SystemUser,
  SystemRole,
  SystemOrg,
  SystemMenu,
  SystemUserRole,
  SystemUserSupervisor,
} from '../../entity/system.entity.js';
import {
  SystemUserService,
  SystemRoleService,
  SystemOrgService,
  SystemMenuService,
  SystemUserRoleService,
  SystemSupervisorService,
} from '../../service/system-management.service.js';
import {
  CreateSystemUser,
  ChangeSystemAvatar,
  MAX_AVATAR_BYTES,
  UpdateSystemProfile,
  UploadSystemAvatar,
  ChangeSystemPassword,
  ResetSystemPassword,
  SystemMutationResult,
  SystemSelfAccount,
} from '../../dto/system.dto.js';

/** 权限与组织配置的增改同样声明高风险，不只依赖通用删除的默认值。 */
function sensitiveWrites(prefix: string): ClassDecorator {
  return (target) => {
    for (const method of ['add', 'update', 'delete']) {
      const descriptor = Object.getOwnPropertyDescriptor(
        target.prototype,
        method,
      );
      if (descriptor)
        Perms(`${prefix}:${method}`, { risk: 'high' })(
          target.prototype,
          method,
          descriptor,
        );
    }
  };
}

@sensitiveWrites('system:user')
@CrudController({
  prefix: 'system/user',
  label: '用户',
  entity: SystemUser,
  service: SystemUserService,
  api: ['export', 'page', 'info', 'update', 'delete'],
  pageQuery: {
    keyWords: ['username', 'nickname'],
    fieldEq: ['enabled', 'defaultOrgId'],
  },
})
export class SystemUserController extends BaseController<SystemUser> {
  @Get('me')
  @LoginOnly()
  @ApiResult(SystemSelfAccount)
  @ApiOperation({
    operationId: 'systemUserMe',
    summary: '本人账号与当前版本，不依赖用户管理权限',
  })
  selfAccount() {
    return this.users.selfAccount();
  }
  constructor(
    private readonly users: SystemUserService,
    private readonly context: RequestContext,
  ) {
    super();
  }
  @Post('create')
  @HttpCode(200)
  @Perms('system:user:add', { risk: 'high' })
  @ApiOperation({
    operationId: 'systemUserCreate',
    summary: '创建用户并设置初始密码',
  })
  @ApiBody({ type: CreateSystemUser })
  @ApiResult(SystemMutationResult)
  @ApiErrors(400, 403)
  create(@Body() body: CreateSystemUser) {
    return this.users.create(body);
  }

  @Post('reset-password')
  @HttpCode(200)
  @Perms('system:user:reset-password', { risk: 'high' })
  @ApiOperation({
    operationId: 'systemUserResetPassword',
    summary: '管理员重置密码并吊销用户会话',
  })
  @ApiBody({ type: ResetSystemPassword })
  @ApiResult(SystemMutationResult)
  @ApiErrors(400, 403, 404, 409)
  resetPassword(@Body() body: ResetSystemPassword) {
    return this.users.setPassword(body.id, body.version, body.password);
  }

  @Post('change-avatar')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'systemUserChangeAvatar',
    summary: '通过 HTTPS 图片地址更新本人头像',
  })
  @ApiBody({ type: ChangeSystemAvatar })
  @ApiResult(SystemSelfAccount)
  @ApiErrors(400, 401, 404, 409)
  changeAvatar(@Body() body: ChangeSystemAvatar) {
    return this.users.changeAvatar(body.version, body.avatar);
  }

  @Get('avatar')
  @LoginOnly()
  @RawResponse()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    operationId: 'systemUserAvatar',
    summary: '读取本人上传的头像',
  })
  @ApiResponse({
    status: 200,
    content: {
      'application/octet-stream': {
        schema: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiErrors(401, 404)
  async avatar() {
    const { data, mime } = await this.users.selfAvatar();
    return new StreamableFile(data, { type: mime, length: data.length });
  }

  @Post('upload-avatar')
  @HttpCode(200)
  @LoginOnly()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        files: 1,
        fields: 1,
        parts: 3,
        fieldSize: 20,
        fileSize: MAX_AVATAR_BYTES,
      },
    }),
  )
  @ApiOperation({
    operationId: 'systemUserUploadAvatar',
    summary: '上传本人头像',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['version', 'file'],
      properties: {
        version: { type: 'integer', minimum: 1 },
        file: { type: 'string', format: 'binary' },
      },
      additionalProperties: false,
    },
  })
  @ApiResult(SystemSelfAccount)
  @ApiResponse({ status: 413, description: '头像文件超过大小限制' })
  @ApiErrors(400, 401, 404, 409)
  uploadAvatar(
    @Body() { version }: UploadSystemAvatar,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file?.buffer) throw crudErrors.badRequest('请选择头像图片');
    return this.users.uploadAvatar(version, file.buffer);
  }

  @Post('update-profile')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'systemUserUpdateProfile',
    summary: '更新本人个人资料',
  })
  @ApiBody({ type: UpdateSystemProfile })
  @ApiResult(SystemSelfAccount)
  @ApiErrors(400, 401, 404, 409)
  updateProfile(@Body() body: UpdateSystemProfile) {
    return this.users.updateProfile(body);
  }

  @Post('change-password')
  @HttpCode(200)
  @LoginOnly()
  @ApiOperation({
    operationId: 'systemUserChangePassword',
    summary: '修改本人密码，核对原密码并吊销旧会话',
  })
  @ApiBody({ type: ChangeSystemPassword })
  @ApiResult(SystemMutationResult)
  @ApiErrors(400, 401, 409)
  changePassword(@Body() body: ChangeSystemPassword) {
    return this.users.setPassword(
      this.context.current().userId!,
      body.version,
      body.password,
      body.oldPassword,
    );
  }
}

@sensitiveWrites('system:role')
@CrudController({
  prefix: 'system/role',
  label: '角色',
  entity: SystemRole,
  service: SystemRoleService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete'],
  pageQuery: { keyWords: ['code', 'name'], fieldEq: ['enabled'] },
})
export class SystemRoleController extends BaseController<SystemRole> {}

@sensitiveWrites('system:org')
@CrudController({
  prefix: 'system/org',
  label: '组织',
  entity: SystemOrg,
  service: SystemOrgService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete', 'tree'],
  tree: { parentField: 'parentId', nameField: 'name', sortField: 'rank' },
  pageQuery: {
    keyWords: ['name'],
    fieldEq: ['parentId', 'enabled'],
    defaultSort: [{ field: 'rank', order: 'asc' }],
  },
})
export class SystemOrgController extends BaseController<SystemOrg> {}

@sensitiveWrites('system:menu')
@UseGuards(PlatformOnlyGuard)
@CrudController({
  prefix: 'system/menu',
  label: '菜单',
  defaultTableMode: 'virtual',
  entity: SystemMenu,
  service: SystemMenuService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete', 'tree'],
  tree: { parentField: 'parentId', nameField: 'title', sortField: 'rank' },
  pageQuery: {
    keyWords: ['title', 'path'],
    fieldEq: ['parentId', 'type'],
    defaultSort: [{ field: 'rank', order: 'asc' }],
  },
})
export class SystemMenuController extends BaseController<SystemMenu> {}

@sensitiveWrites('system:user-role')
@CrudController({
  prefix: 'system/user-role',
  label: '用户组织角色分配',
  entity: SystemUserRole,
  service: SystemUserRoleService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete'],
  pageQuery: { fieldEq: ['userId', 'roleId', 'scopeOrgId'] },
})
export class SystemUserRoleController extends BaseController<SystemUserRole> {}

@sensitiveWrites('system:user-supervisor')
@CrudController({
  prefix: 'system/user-supervisor',
  label: '用户多上级',
  entity: SystemUserSupervisor,
  service: SystemSupervisorService,
  api: ['export', 'page', 'info', 'add', 'update', 'delete'],
  pageQuery: { fieldEq: ['userId', 'supervisorId'] },
})
export class SystemSupervisorController extends BaseController<SystemUserSupervisor> {}

class PermissionItem {
  @ApiProperty() code: string;
  @ApiProperty({ enum: ['normal', 'high'] }) risk: 'normal' | 'high';
}
class PermissionList {
  @ApiProperty({ type: [PermissionItem] }) list: PermissionItem[];
}
class GrantablePermissionItem {
  @ApiProperty() code: string;
  @ApiProperty() label: string;
  @ApiProperty({ type: [String] }) groups: string[];
}
class GrantablePermissionList {
  @ApiProperty({ type: [GrantablePermissionItem] })
  list: GrantablePermissionItem[];
}
@AdminController('system/permission')
export class SystemPermissionController {
  constructor(
    private readonly registry: PermissionRegistry,
    private readonly roles: SystemRoleService,
  ) {}
  @Get('list')
  @Perms('system:role:info')
  @ApiResult(PermissionList)
  @ApiOperation({
    operationId: 'systemPermissionList',
    summary: '后端已声明权限码及风险级别',
  })
  list() {
    return { list: this.registry.all() };
  }

  @Get('grantable')
  @Perms('system:role:page')
  @ApiResult(GrantablePermissionList)
  @ApiOperation({
    operationId: 'systemRoleGrantablePermissions',
    summary: '当前组织下可授予角色的权限及菜单分组',
  })
  async grantable() {
    return { list: await this.roles.grantablePermissions() };
  }
}
