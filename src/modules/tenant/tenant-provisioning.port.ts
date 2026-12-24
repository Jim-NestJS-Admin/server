import type { EntityManager } from 'typeorm';
import type { PackageMenuItem } from './dto/tenant.dto.js';

export abstract class TenantMenus {
  abstract platformMenus(
    manager?: EntityManager,
    retained?: readonly string[],
  ): Promise<
    Array<
      Omit<PackageMenuItem, 'children'> & { path: string | null; scope: string }
    >
  >;
}

export abstract class TenantProvisioning {
  abstract initialize(
    manager: EntityManager,
    name: string,
    username: string,
    passwordHash: string,
    roleCode?: string,
  ): Promise<{ userId: string; roleId: string; orgId: string }>;
  abstract validateAdmin(username: string, password: string): string;
  abstract passwordHash(password: string): Promise<string>;
}
