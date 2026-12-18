import { Injectable } from '@nestjs/common';
import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';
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
          this.redis.tenantKey(
            tid,
            'totp',
            uid,
            this.digest(tid, uid, cipher),
            step,
          ),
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
  private digest(tid: string, uid: string, code: string) {
    return createHash('sha256')
      .update(['jna-recovery-v1', tid, uid, code].join(':'))
      .digest('hex');
  }
  async issue(sid: string, password: string, code: string) {
    const { tenantId, userId, user } = await this.check(sid, password);
    const cipher = user.totpCipher;
    if (!cipher || !(await this.verify(tenantId, userId, cipher, code)))
      throw invalid();
    const codes = Array.from({ length: 8 }, () =>
      randomBytes(16).toString('hex'),
    );
    if (
      !(await this.users.updateRecovery?.(userId, cipher, user.passwordHash, {
        issue: codes.map((c) => this.digest(tenantId, userId, c)),
      }))
    )
      throw invalid();
    return { recoveryCodes: codes };
  }
  async recover(
    tid: string,
    uid: string,
    cipher: string,
    hash: string,
    code: string,
  ) {
    if (
      !this.config.totpKey ||
      this.factor.enabled ||
      !/^[a-f0-9]{32}$/i.test(code)
    )
      return false;
    if (
      !(await this.users.updateRecovery?.(uid, cipher, hash, {
        consume: this.digest(tid, uid, code.toLowerCase()),
      }))
    )
      return false;
    await this.sessions.revokeUser(tid, uid);
    return true;
  }
  private ticket(tid: string, uid: string, sid: string) {
    return this.redis.tenantKey(tid, 'rebind', uid, sid);
  }
  async allowReplacement(
    tid: string,
    uid: string,
    sid: string,
    cipher: string,
  ) {
    await this.redis.call((r) =>
      r.set(
        this.ticket(tid, uid, sid),
        this.digest(tid, uid, cipher),
        'EX',
        600,
      ),
    );
  }
  private async replacing(
    tid: string,
    uid: string,
    sid: string,
    cipher?: string | null,
  ) {
    return (
      !!cipher &&
      (await this.redis.call((r) => r.get(this.ticket(tid, uid, sid)))) ===
        this.digest(tid, uid, cipher)
    );
  }
  async status(sid: string) {
    const { user, tenantId, userId } = await this.actor();
    return {
      available:
        !!this.config.totpKey &&
        !this.factor.enabled &&
        !!this.users.swapAuthenticator,
      supportsRecovery: !!this.users.updateRecovery,
      bound: user.totpCipher != null,
      canReplace: await this.replacing(tenantId, userId, sid, user.totpCipher),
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
    if (
      user.totpCipher &&
      !(await this.replacing(tenantId, userId, sid, user.totpCipher))
    )
      throw invalid();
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
    if (
      !disable &&
      user.totpCipher &&
      !(await this.replacing(tenantId, userId, sid, user.totpCipher))
    )
      throw invalid();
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
    await this.redis.call((r) =>
      r.del(pending, this.ticket(tenantId, userId, sid)),
    );
    return {
      bound: !disable,
      available: true,
      canReplace: false,
      supportsRecovery: !!this.users.updateRecovery,
    };
  }
}
