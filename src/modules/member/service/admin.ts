import { Injectable } from '@nestjs/common';
import { BaseService, crudErrors } from '../../../core/crud/index.js';
import {
  MemberAccount,
  MemberClient,
  MemberIdentity,
} from '../entity/member.entity.js';
import { MemberAccess } from './access.js';
import type {
  AccountRef,
  ClientInput,
  MemberState,
  RevokeDevice,
} from '../member.dto.js';
import { CmsCatalog, CmsSiteService } from '../../cms/service/cms.service.js';
import { IntegrationCrypto } from '../../integration/service/integration-crypto.js';
import type { SmsChannel } from '../../notify/service/member-sms.js';
export type ChannelSecrets = Partial<SmsChannel> & { appSecret?: string };
@Injectable()
export class ClientVault {
  constructor(
    private readonly crypto: IntegrationCrypto,
    private readonly access: MemberAccess,
  ) {}
  private context(code: string) {
    return JSON.stringify(['member', this.access.ctx.current().tenantId, code]);
  }
  open(c: MemberClient): ChannelSecrets {
    return c.ciphertext
      ? (JSON.parse(
          this.crypto.decrypt(c.ciphertext, this.context(c.code)),
        ) as ChannelSecrets)
      : {};
  }
  seal(code: string, data: ChannelSecrets) {
    return Object.values(data).some(Boolean)
      ? this.crypto.encrypt(JSON.stringify(data), this.context(code))
      : '';
  }
}
@Injectable()
export class MemberClientService extends BaseService<MemberClient> {
  constructor(
    private readonly access: MemberAccess,
    private readonly vault: ClientVault,
    private readonly sites: CmsSiteService,
    private readonly catalog: CmsCatalog,
  ) {
    super();
  }
  configure(d: ClientInput) {
    return this.transaction(async (tx) => {
      const prev = d.id
        ? await this.select(tx.manager, 'update')
            .andWhere('e.id=:id', { id: d.id })
            .setLock('pessimistic_write')
            .getOne()
        : null;
      if (d.id && !prev) throw crudErrors.notFound();
      if (
        prev &&
        (prev.version !== d.version ||
          prev.code !== d.code ||
          prev.channel !== d.channel ||
          prev.siteId !== (d.siteId ?? null))
      )
        throw crudErrors.badRequest('入口已更新或归属变化，请刷新');
      if (d.channel === 'web' && !d.siteId)
        throw crudErrors.badRequest('请选择站点');
      if (d.siteId) {
        await this.sites.assertVisible(d.siteId, tx);
        const site = await this.catalog.memberSite(d.siteId);
        if (
          !site ||
          (d.channel === 'web' &&
            !site.domains.some((domain) => d.origin === 'https://' + domain))
        )
          throw crudErrors.badRequest('请填写站点已绑定的 HTTPS 来源');
      }
      if (d.channel !== 'web' && d.origin)
        throw crudErrors.badRequest('移动端无需网站来源');
      const old = prev ? this.vault.open(prev) : {};
      if ((d.sid || d.sender || d.token) && !(d.sid && d.sender && d.token))
        throw crudErrors.badRequest('请完整填写短信凭证');
      const secrets: ChannelSecrets = {
        sid: d.sid || old.sid,
        sender: d.sender || old.sender,
        token: d.token || old.token,
        appSecret: d.appId
          ? d.appSecret || (prev?.appId === d.appId ? old.appSecret : undefined)
          : undefined,
      };
      if (d.appId && !secrets.appSecret)
        throw crudErrors.badRequest('请填写微信应用密钥');
      if (d.enabled && !secrets.sid)
        throw crudErrors.badRequest('启用登录前请配置短信通道');
      const values = {
        name: d.name.trim(),
        code: d.code,
        siteId: d.siteId ?? null,
        origin: d.origin,
        channel: d.channel,
        signup: d.signup,
        enabled: d.enabled,
        appId: d.appId,
        ciphertext: this.vault.seal(d.code, secrets),
      };
      const repo = this.access.repos.for(MemberClient);
      if (prev) {
        await repo.update([prev.id], values, tx.manager);
        return { id: prev.id };
      }
      return { id: await repo.insert(values, tx.manager) };
    });
  }
}
@Injectable()
export class MemberAccountService extends BaseService<MemberAccount> {
  constructor(private readonly access: MemberAccess) {
    super();
  }
  private async visible(id: string) {
    const row = await this.select(this.crud.dataSource.manager, 'info')
      .andWhere('e.id=:id', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
  }
  async overview(d: AccountRef) {
    await this.visible(d.id);
    const identities = await this.access.repos
      .for(MemberIdentity)
      .query()
      .select(['e.issuer'])
      .andWhere('e.accountId=:id', { id: d.id })
      .getMany();
    return {
      bindings: identities.map((i) => i.issuer),
      devices: await this.access.devices(d.id),
    };
  }
  async revoke(d: RevokeDevice) {
    await this.transaction(async (tx) => {
      const account = await this.select(tx.manager, 'update')
        .andWhere('e.id=:id', { id: d.id })
        .getOne();
      if (!account) throw crudErrors.notFound();
      await this.access.revoke(d.id, d.sessionId);
      return { id: d.id };
    });
    return { id: d.id };
  }
  async state(d: MemberState) {
    await this.transaction(async (tx) => {
      const account = await this.select(tx.manager, 'update')
        .andWhere('e.id=:id', { id: d.id })
        .setLock('pessimistic_write')
        .getOne();
      if (!account) throw crudErrors.notFound();
      if (account.version !== d.version)
        throw crudErrors.badRequest('会员已更新，请刷新');
      await this.access.repos
        .for(MemberAccount)
        .update(
          [d.id],
          { enabled: d.enabled, epoch: account.epoch + 1 },
          tx.manager,
        );
      await this.access.revoke(d.id);
      return { id: d.id };
    });
    return { id: d.id };
  }
}
