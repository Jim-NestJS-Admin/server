import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { createChallenge, verifySolution, type Payload } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import { randomInt, randomUUID } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { MemberAccess } from './access.js';
import { ClientVault } from './admin.js';
import { MemberSms } from '../../notify/service/member-sms.js';
import type { PhoneInput, SmsInput, VerifyInput } from '../member.dto.js';

@Injectable()
export class MemberVerification {
  constructor(
    private readonly access: MemberAccess,
    private readonly vault: ClientVault,
    private readonly sms: MemberSms,
  ) {}
  private secrets() {
    return {
      deriveKey,
      hmacSignatureSecret: this.access.hash('captcha', 'sign'),
      hmacKeySignatureSecret: this.access.hash('captcha', 'key'),
    };
  }
  private async subject(input: PhoneInput) {
    const phone = parsePhoneNumberFromString(input.phone);
    if (!phone?.isValid() || phone.number !== input.phone)
      throw new BadRequestException('请填写带国际区号的手机号');
    const c = await this.access.client();
    if (
      input.binding &&
      !(await this.access.redis.call((r) =>
        r.exists(
          this.access.key(c.id, String(c.version), 'bind', input.binding!),
        ),
      ))
    )
      throw new UnauthorizedException('绑定已过期，请重新授权');
    const number = this.access.hash('number', input.phone);
    const subject = this.access.hash(
      'sms',
      JSON.stringify([c.id, c.version, number, input.binding ?? 'login']),
    );
    const attempts = this.access.key('failures', number);
    const fails = Number(await this.access.redis.call((r) => r.get(attempts)));
    if (fails >= 5) throw new HttpException('请稍后重试', 429);
    return { c, number, subject, attempts, level: fails >= 3 ? '1' : '0' };
  }
  async challenge(input: PhoneInput) {
    const { subject, level } = await this.subject(input);
    return createChallenge({
      ...this.secrets(),
      algorithm: 'PBKDF2/SHA-256',
      cost: 5000,
      counter: level === '1' ? randomInt(200, 400) : randomInt(50, 150),
      expiresAt: Math.floor(Date.now() / 1000) + 120,
      data: { subject, level, id: randomUUID() },
    });
  }
  async send(input: SmsInput) {
    const { c, subject, level, number } = await this.subject(input);
    const { sid, token, sender } = this.vault.open(c);
    if (!sid || !token || !sender)
      throw new BadRequestException('短信通道未配置');
    let id: string;
    try {
      const payload = JSON.parse(
        Buffer.from(input.proof, 'base64').toString('utf8'),
      ) as Payload;
      const data = payload.challenge.parameters.data;
      if (
        !data ||
        data.subject !== subject ||
        data.level !== level ||
        typeof data.id !== 'string'
      )
        throw new Error();
      const check = await verifySolution({
        ...this.secrets(),
        challenge: payload.challenge,
        solution: payload.solution,
      });
      if (!check.verified || check.expired) throw new Error();
      id = data.id;
    } catch {
      throw new BadRequestException('人机验证无效，请重试');
    }
    const code = String(randomInt(100000, 1000000));
    const key = this.access.key('otp', number);
    const hash = this.access.hash(subject, code);
    const result = await this.access.redis.call((r) =>
      r.eval(
        `
 if not redis.call('SET',KEYS[1],'1','NX','EX',130) then return 0 end
 if not redis.call('SET',KEYS[2],'1','NX','EX',60) then return 0 end
 for i=3,5 do
 local n=redis.call('INCR',KEYS[i])
 if n==1 then redis.call('EXPIRE',KEYS[i],86400) end
 if n>tonumber(ARGV[i-2]) then return 0 end
 end
 redis.call('DEL',KEYS[6])
 return 1`,
        6,
        this.access.key('challenge', id),
        this.access.key('cooldown', number),
        this.access.key('day', number),
        this.access.key('client-day', c.id),
        this.access.key('day'),
        key,
        10,
        200,
        500,
      ),
    );
    if (!result) throw new HttpException('请稍后重新获取验证码', 429);
    await this.sms.send(
      { sid, token, sender },
      input.phone,
      code,
      input.locale ?? 'en',
    );
    await this.access.redis.call((r) => r.set(key, hash, 'EX', 300));
    return { retryAfter: 60, expiresIn: 300 };
  }
  async verify(input: VerifyInput) {
    const { subject, number, attempts, c } = await this.subject(input);
    const ok = await this.access.redis.call((r) =>
      r.eval(
        `
 local v=redis.call('GET',KEYS[1])
 if not v or tonumber(redis.call('GET',KEYS[2]) or '0')>=5 then return 0 end
 if v==ARGV[1] then redis.call('DEL',KEYS[1],KEYS[2]) return 1 end
 local n=redis.call('INCR',KEYS[2])
 if n==1 then redis.call('EXPIRE',KEYS[2],900) end
 if n>=5 then redis.call('DEL',KEYS[1]) end
 return 0`,
        2,
        this.access.key('otp', number),
        attempts,
        this.access.hash(subject, input.code),
      ),
    );
    if (!ok) throw new UnauthorizedException('验证码无效或已过期');
    return c;
  }
}
