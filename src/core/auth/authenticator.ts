import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { AppConfigService } from '../config/app-config.service.js';
import { crudErrors } from '../crud/crud.errors.js';
import { RequestContext } from '../tenant/request-context.js';
import { RedisService } from '../redis/redis.service.js';
import { AuthUserStore } from './auth-user.store.js';
import { LoginFactor } from './login-factor.js';
import { PasswordHasher } from './password.js';
import { SessionService } from './session.service.js';
import { unauthorized } from './http.js';

const invalid = () =>
  crudErrors.badRequest('密码或动态码无效，请检查时间或重新绑定');
@Injectable()
export class AuthenticatorService {
  constructor(
    private readonly config: AppConfigService,
    private readonly users: AuthUserStore,
    private readonly redis: RedisService,
    private readonly context: RequestContext,
    private readonly sessions: SessionService,
    private readonly factor: LoginFactor,
  ) {}
  private get key() {
    const hex = this.config.totpKey;
    if (!hex || this.factor.enabled) throw invalid();
    return Buffer.from(hex, 'hex');
  }
  private encrypt(owner: string, secret: string) {
    const iv = randomBytes(12);
    const aes = createCipheriv('aes-256-gcm', this.key, iv);
    aes.setAAD(Buffer.from(owner));
    const data = Buffer.concat([aes.update(secret, 'ascii'), aes.final()]);
    return Buffer.concat([iv, aes.getAuthTag(), data]).toString('base64url');
  }
  async verify(tid: string, uid: string, cipher: string, code: string) {
    if (!/^\d{6}$/.test(code)) return false;
    const now = Date.now();
    let delta: number | null;
    try {
      const data = Buffer.from(cipher, 'base64url');
      const aes = createDecipheriv(
        'aes-256-gcm',
        this.key,
        data.subarray(0, 12),
      );
      aes.setAAD(Buffer.from(tid + ':' + uid));
      aes.setAuthTag(data.subarray(12, 28));
      const secret = Buffer.concat([
        aes.update(data.subarray(28)),
        aes.final(),
      ]).toString('ascii');
      delta = new TOTP({ secret }).validate({
        token: code,
        timestamp: now,
        window: 1,
      });
    } catch {
      return false;
    }
    if (delta === null) return false;
    const step = String(Math.floor(now / 30000) + delta);
    return (
      (await this.redis.call((r) =>
        r.set(
          this.redis.tenantKey(tid, 'totp', uid, step),
          '1',
          'EX',
          120,
          'NX',
        ),
      )) === 'OK'
    );
  }
  private async actor() {
    const { tenantId, userId } = this.context.current();
    if (!userId) throw unauthorized();
    const profile = await this.users.findProfile(tenantId, userId);
    if (!profile?.enabled) throw unauthorized();
    const user = await this.users.findForLogin(tenantId, profile.username);
    if (!user?.enabled || user.id !== userId) throw unauthorized();
    return { tenantId, userId, user, username: profile.username };
  }
  async status() {
    const { user } = await this.actor();
    return {
      available:
        !!this.config.totpKey &&
        !this.factor.enabled &&
        !!this.users.swapAuthenticator,
      bound: user.totpCipher != null,
    };
  }
  private async check(session: string, password: string) {
    const a = await this.actor();
    const key = this.redis.tenantKey(a.tenantId, 'authenticator', a.userId);
    const count = await this.redis.call((r) =>
      r.eval(
        "local n=redis.call('incr',KEYS[1]);if n==1 then redis.call('expire',KEYS[1],300) end;return n",
        1,
        key,
      ),
    );
    if (
      Number(count) > 10 ||
      !this.config.totpKey ||
      this.factor.enabled ||
      !this.users.swapAuthenticator ||
      !(await PasswordHasher.verify(password, a.user.passwordHash))
    )
      throw invalid();
    return { ...a, pending: key + ':' + session };
  }
  async begin(sid: string, password: string) {
    const { user, tenantId, userId, username, pending } = await this.check(
      sid,
      password,
    );
    if (user.totpCipher != null) throw invalid();
    const secret = new Secret({ size: 20 });
    const cipher = this.encrypt(tenantId + ':' + userId, secret.base32);
    await this.redis.call((r) => r.set(pending, cipher, 'EX', 300));
    return {
      uri: new TOTP({
        issuer: 'Jim Admin',
        label: tenantId + '-' + username,
        secret,
      }).toString(),
    };
  }
  async change(sid: string, password: string, code: string, disable: boolean) {
    const { tenantId, userId, user, pending } = await this.check(sid, password);
    if ((user.totpCipher != null) !== disable) throw invalid();
    const cipher = disable
      ? user.totpCipher
      : await this.redis.call((r) => r.get(pending));
    if (!cipher || !(await this.verify(tenantId, userId, cipher, code)))
      throw invalid();
    if (
      !(await this.users.swapAuthenticator?.(
        userId,
        user.totpCipher ?? null,
        disable ? null : cipher,
        user.passwordHash,
      ))
    )
      throw invalid();
    await this.sessions.revokeUser(tenantId, userId);
    await this.redis.call((r) => r.del(pending));
    return { bound: !disable, available: true };
  }
}
