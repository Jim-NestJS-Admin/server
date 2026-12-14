import type { Request } from 'express';
import type { Principal } from '../tenant/request-context.js';
/** 开放端凭据与后台会话分开校验。 */
export abstract class OpenAuth {
  abstract authenticate(req: Request): Promise<Principal>;
}
