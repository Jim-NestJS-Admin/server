import type { Request } from 'express';
import type { Principal } from '../tenant/request-context.js';
export abstract class MemberAuth {
  abstract resolve(
    req: Request,
    endpoint: 'web' | 'app',
    anonymous: boolean,
  ): Promise<Principal>;
}
