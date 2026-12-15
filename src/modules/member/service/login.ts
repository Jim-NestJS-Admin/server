import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { randomUUID, createHmac } from 'node:crypto';
import type { Response } from 'express';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { IntegrationCrypto } from '../../integration/service/integration-crypto.js';
import { MemberAccess } from './access.js';
import { ClientVault } from './admin.js';
import { MemberVerification } from './verification.js';
import {
  MemberAccount,
  MemberClient,
  MemberIdentity,
} from '../entity/member.entity.js';
import type { MemberProfile, VerifyInput, WxInput } from '../member.dto.js';

@Injectable()
export class WechatExchange {
  async exchange(c: MemberClient, secret: string, code: string) {
    const mini = c.channel === 'mini';
    const url = new URL(
      mini
        ? 'https://api.weixin.qq.com/sns/jscode2session'
        : 'https://api.weixin.qq.com/sns/oauth2/access_token',
    );
    url.search = new URLSearchParams({
      appid: c.appId,
      secret,
      [mini ? 'js_code' : 'code']: code,
      grant_type: 'authorization_code',
    }).toString();
    const data = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    })
      .then(async (r) =>
        r.ok
          ? ((await r.json()) as { openid?: string; errcode?: number })
          : null,
      )
      .catch(() => null);
    if (
      !data?.openid ||
      data.errcode ||
      !/^[-_a-zA-Z0-9]{5,128}$/.test(data.openid)
    )
      throw new UnauthorizedException('微信授权失败');
    return data.openid;
  }
}
@Injectable()
export class MemberLogin {
  constructor(
    private readonly access: MemberAccess,
    private readonly db: DataSource,
    private readonly config: AppConfigService,
    private readonly crypto: IntegrationCrypto,
    private readonly vault: ClientVault,
    private readonly verify: MemberVerification,
    private readonly wx: WechatExchange,
  ) {}
  private get accounts() {
    return this.access.repos.for(MemberAccount);
  }
  private get identities() {
    return this.access.repos.for(MemberIdentity);
  }
  private identity(issuer: string, subject: string) {
    const key = this.config.integration.masterKey;
    if (!key) throw new BadRequestException('尚未配置集成主密钥');
    const aad = JSON.stringify([
      'identity',
      this.access.ctx.current().tenantId,
      issuer,
    ]);
    return {
      issuer,
      digest: createHmac('sha256', key)
        .update(JSON.stringify([aad, subject]))
        .digest('hex'),
      encrypted: this.crypto.encrypt(subject, aad),
    };
  }
  private lookup(
    identity: Pick<MemberIdentity, 'issuer' | 'digest'>,
    tx: EntityManager,
  ) {
    return this.identities
      .query('e', tx)
      .andWhere('e.issuer=:issuer AND e.digest=:digest', {
        issuer: identity.issuer,
        digest: identity.digest,
      })
      .getOne();
  }
  private async loginExisting(id: string, tx: EntityManager) {
    const a = await this.accounts
      .query('e', tx)
      .andWhere('e.id=:id', { id })
      .setLock('pessimistic_write')
      .getOne();
    if (!a?.enabled) throw new UnauthorizedException();
    await this.accounts.update([id], { lastLogin: new Date() }, tx);
    return a;
  }
  private key(c: MemberClient, ...parts: string[]) {
    return this.access.key(c.id, String(c.version), ...parts);
  }
  async options() {
    const c = await this.access.client();
    return { name: c.name, signup: c.signup, sms: true, wechat: !!c.appId };
  }
  async start(bind = false) {
    const c = await this.access.client();
    if (!c.appId) throw new BadRequestException('未开启微信登录');
    const state = randomUUID();
    await this.access.redis.call((r) =>
      r.set(
        this.key(c, 'state', state),
        bind ? this.access.current.accountId! : 'login',
        'EX',
        300,
      ),
    );
    const params = new URLSearchParams({
      appid: c.appId,
      redirect_uri: c.origin + '/member/wechat/callback',
      response_type: 'code',
      scope: 'snsapi_login',
      state,
    });
    return {
      state,
      ...(c.channel === 'web'
        ? {
            url:
              'https://open.weixin.qq.com/connect/qrconnect?' +
              params.toString() +
              '#wechat_redirect',
          }
        : {}),
    };
  }
  private async attach(
    id: string,
    identity: Pick<MemberIdentity, 'issuer' | 'digest' | 'encrypted'>,
    tx: EntityManager,
  ) {
    const registered = await this.lookup(identity, tx);
    if (registered?.accountId === id) return;
    if (
      registered ||
      (await this.identities
        .query('e', tx)
        .andWhere('e.accountId=:id AND e.issuer=:issuer', {
          id,
          issuer: identity.issuer,
        })
        .getOne())
    )
      throw new ConflictException('微信已绑定，请先核对账号');
    await this.identities.insert({ ...identity, accountId: id }, tx);
    await this.accounts.update([id], { wechat: true }, tx);
  }
  async exchange(input: WxInput, res?: Response) {
    const c = await this.access.client();
    const owner = await this.access.redis.call((r) =>
      r.getdel(this.key(c, 'state', input.state)),
    );
    if (!owner || owner !== (res ? 'login' : this.access.current.accountId))
      throw new UnauthorizedException();
    const { appSecret } = this.vault.open(c);
    if (!appSecret || !c.appId) throw new UnauthorizedException();
    const identity = this.identity(
      'wechat:' + c.appId,
      await this.wx.exchange(c, appSecret, input.code),
    );
    if (!res) {
      await this.db.transaction(async (tx) => {
        const a = await this.accounts
          .query('e', tx)
          .andWhere('e.id=:id', { id: owner })
          .setLock('pessimistic_write')
          .getOne();
        if (!a?.enabled) throw new UnauthorizedException();
        await this.attach(owner, identity, tx);
      });
      return { bound: true };
    }
    const member = await this.db.transaction(async (tx) => {
      const match = await this.lookup(identity, tx);
      return match ? this.loginExisting(match.accountId, tx) : null;
    });
    if (member) return this.access.issue(c, member.id, member.epoch, res);
    const binding = randomUUID();
    await this.access.redis.call((r) =>
      r.set(this.key(c, 'bind', binding), JSON.stringify(identity), 'EX', 600),
    );
    return { binding, requiresPhone: true };
  }
  async login(input: VerifyInput, res: Response) {
    const c = await this.verify.verify(input);
    const bound = input.binding
      ? await this.access.redis.call((r) =>
          r.getdel(this.key(c, 'bind', input.binding!)),
        )
      : null;
    if (input.binding && (!bound || !input.consent))
      throw new UnauthorizedException();
    const phone = this.identity('phone', input.phone);
    const result = await this.db.transaction(async (tx) => {
      const link = await this.lookup(phone, tx);
      let member: Pick<MemberAccount, 'id' | 'epoch'>;
      if (link) member = await this.loginExisting(link.accountId, tx);
      else {
        if (!c.signup || !input.consent)
          throw new UnauthorizedException('请确认注册协议或联系站点管理员');
        const id = await this.accounts.insert(
          {
            nickname: 'Member ' + input.phone.slice(-4),
            phoneMask:
              input.phone.slice(0, 3) + ' **** ' + input.phone.slice(-4),
            source: c.code,
            locale: input.locale ?? 'en',
            lastLogin: new Date(),
          },
          tx,
        );
        await this.identities.insert({ ...phone, accountId: id }, tx);
        member = { id, epoch: 1 };
      }
      if (bound)
        await this.attach(member.id, JSON.parse(bound) as MemberIdentity, tx);
      return member;
    });
    return this.access.issue(c, result.id, result.epoch, res);
  }
  async me() {
    const a = await this.accounts
      .query()
      .andWhere('e.id=:id', { id: this.access.current.accountId })
      .getOne();
    if (!a?.enabled) throw new UnauthorizedException();
    return {
      id: a.id,
      nickname: a.nickname,
      locale: a.locale,
      phone: a.phoneMask,
      wechat: a.wechat,
    };
  }
  async update(input: MemberProfile) {
    await this.accounts.update([this.access.current.accountId!], {
      nickname: input.nickname.trim(),
      locale: input.locale,
    });
    return this.me();
  }
}
