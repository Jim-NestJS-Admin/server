import { ApiBearerAuth, ApiHeaders } from '@nestjs/swagger';
import {
  Anonymous,
  WebController,
} from '../../../../core/endpoint/endpoint.decorators.js';
import { LoginOnly } from '../../../../core/permission/perms.decorator.js';
import { LoginRoutes, ProfileRoutes } from '../base.js';
@ApiHeaders([
  { name: 'X-Member-Tenant', required: true },
  { name: 'X-Member-Client', required: true },
])
@WebController('member/auth')
@Anonymous()
export class WebMemberLogin extends LoginRoutes {}
@ApiBearerAuth()
@ApiHeaders([
  { name: 'X-Member-Tenant', required: true },
  { name: 'X-Member-Client', required: true },
])
@WebController('member/me')
@LoginOnly()
export class WebMemberProfile extends ProfileRoutes {}
