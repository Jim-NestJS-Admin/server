/** 可选的全局后台二次验证。实现方负责限时、按租户和用户校验并原子消费一次性凭据。 */
export abstract class LoginFactor {
  readonly enabled: boolean = true;
  abstract verify(
    tenantId: string,
    userId: string,
    code: string,
  ): Promise<boolean>;
}
export class DisabledLoginFactor extends LoginFactor {
  override readonly enabled = false;
  verify(): Promise<boolean> {
    return Promise.resolve(false);
  }
}
