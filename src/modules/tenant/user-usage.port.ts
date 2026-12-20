import type { EntityManager } from 'typeorm';

/** 在调用方持有租户配额锁的事务中计数。 */
export abstract class TenantUserUsage {
  abstract userCount(manager?: EntityManager): Promise<number>;
}
