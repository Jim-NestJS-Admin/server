import { ApiBearerAuth, ApiHeaders } from '@nestjs/swagger';
import {
  Anonymous,
  AppController,
} from '../../../../core/endpoint/endpoint.decorators.js';
import { LoginOnly } from '../../../../core/permission/perms.decorator.js';
import { LoginRoutes, ProfileRoutes } from '../base.js';
@ApiHeaders([
  { name: 'X-Member-Tenant', required: true },
  { name: 'X-Member-Client', required: true },
  { name: 'X-Member-Channel', required: true, enum: ['app', 'mini'] },
])
@AppController('member/auth')
@Anonymous()
export class AppMemberLogin extends LoginRoutes {}
@ApiBearerAuth()
@ApiHeaders([
  { name: 'X-Member-Tenant', required: true },
  { name: 'X-Member-Client', required: true },
  { name: 'X-Member-Channel', required: true, enum: ['app', 'mini'] },
])
@AppController('member/me')
@LoginOnly()
export class AppMemberProfile extends ProfileRoutes {}
