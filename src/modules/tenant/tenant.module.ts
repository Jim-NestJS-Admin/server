import { PluginManager } from './service/plugin-manager.js';
import {
  PlatformPluginsController,
  PluginResourceController,
} from './controller/admin/plugins.controller.js';
import {
  PluginDataService,
  PLUGIN_MENU_ENTITY,
} from '../../core/plugin-data/plugin-data.service.js';
import { SystemMenu } from '../system/entity/system.entity.js';
import { RuntimeMonitorController } from './controller/admin/monitor.controller.js';
import { Module } from '@nestjs/common';
import { TenantDirectoryModule } from './tenant-directory.module.js';
import { TenantQuotaModule } from './tenant-quota.module.js';
import { SystemTenantModule } from '../system/system-tenant.module.js';
import { FileUsageModule } from '../file/file-usage.module.js';
import {
  TenantManagementService,
  TenantPackageService,
} from './service/tenant-management.service.js';
import {
  PlatformTenantController,
  PlatformPackageController,
} from './controller/admin/tenant.controller.js';
import { PlatformOnlyGuard } from './platform-only.guard.js';
import { TenantSeedService } from './service/tenant-seed.service.js';
@Module({
  imports: [
    TenantDirectoryModule,
    TenantQuotaModule,
    SystemTenantModule,
    FileUsageModule,
  ],
  providers: [
    TenantManagementService,
    TenantPackageService,
    PlatformOnlyGuard,
    PluginManager,
    PluginDataService,
    { provide: PLUGIN_MENU_ENTITY, useValue: SystemMenu },
    TenantSeedService,
  ],
  controllers: [
    RuntimeMonitorController,
    PlatformPluginsController,
    PluginResourceController,
    PlatformTenantController,
    PlatformPackageController,
  ],
  exports: [TenantSeedService],
})
export class TenantModule {}
