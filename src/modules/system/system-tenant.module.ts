import {
  TenantProvisioning,
  TenantMenus,
} from '../tenant/tenant-provisioning.port.js';
import { TenantUserUsage } from '../tenant/user-usage.port.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SYSTEM_ENTITIES } from './entity/system.entity.js';
import { SystemTenantService } from './service/system-tenant.service.js';
@Module({
  imports: [TypeOrmModule.forFeature(SYSTEM_ENTITIES)],
  providers: [
    SystemTenantService,
    { provide: TenantUserUsage, useExisting: SystemTenantService },
    { provide: TenantProvisioning, useExisting: SystemTenantService },
    { provide: TenantMenus, useExisting: SystemTenantService },
  ],
  exports: [
    SystemTenantService,
    TenantUserUsage,
    TenantMenus,
    TenantProvisioning,
  ],
})
export class SystemTenantModule {}
