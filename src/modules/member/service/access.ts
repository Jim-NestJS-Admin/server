import {
  Injectable,
  Logger,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { createHmac, randomUUID, randomBytes } from 'node:crypto';
import { CompactEncrypt, SignJWT, compactDecrypt, jwtVerify } from 'jose';
import type { Request, Response } from 'express';
import { MemberAuth } from '../../../core/endpoint/member-auth.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantSource } from '../../../core/tenant/tenant-source.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { CmsCatalog } from '../../cms/service/cms.service.js';
import { MemberClient, MemberAccount } from '../entity/member.entity.js';
import type { MemberDevice, RefreshInput } from '../member.dto.js';

const ttl = 7 * 86400;
const issuer = 'jna-member';
const cookie = 'jna_member_rt';
interface Session extends MemberDevice {
  account: string;
  epoch: number;
  version: number;
  clientId: string;
  hash: string;
}
@Injectable()
export class MemberAccess extends MemberAuth {
  constructor(
    readonly ctx: RequestContext,
    readonly repos: TenantRepositoryFactory,
    readonly redis: RedisService,
    private readonly config: AppConfigService,
    private readonly tenants: TenantSource,
    private readonly sites: CmsCatalog,
  ) {
    super();
  }
  private readonly logger = new Logger('MemberAccess');
  private event(event: string, account: string, clientId?: string) {
    this.logger.log({
      event,
      tenantId: this.ctx.current().tenantId,
      memberId: account,
      clientId,
    });
  }
  get current() {
    return this.ctx.current().member!;
  }
  key(...parts: string[]) {
    return this.redis.tenantKey(
      this.ctx.current().tenantId,
      'member',
      ...parts,
    );
  }
  hash(purpose: string, value: string) {
    return createHmac('sha256', this.config.auth.jwtSecret)
      .update(
        JSON.stringify([issuer, this.ctx.current().tenantId, purpose, value]),
      )
      .digest('hex');
  }
  private get signingKey() {
    return Buffer.from(this.hash('jwt', 'v1'), 'hex');
  }
  async resolve(req: Request, endpoint: 'app' | 'web', anonymous: boolean) {
    const code = req.get('X-Member-Client') ?? '';
    const tenant = req.get('X-Member-Tenant') ?? '';
    if (
      !/^[a-z][a-z0-9_-]{1,39}$/.test(code) ||
      !/^[-_a-zA-Z0-9]{1,64}$/.test(tenant)
    )
      throw new UnauthorizedException();
    const t = await this.tenants.byCode(tenant);
    if (!t?.enabled) throw new UnauthorizedException();
    return this.ctx.run({ tenantId: t.id }, async () => {
      const c = await this.repos
        .for(MemberClient)
        .query()
        .select([
          'e.id',
          'e.version',
          'e.enabled',
          'e.channel',
          'e.origin',
          'e.siteId',
        ])
        .andWhere('e.code=:code', { code })
        .getOne();
      if (
        !c?.enabled ||
        c.channel !==
          (endpoint === 'web' ? 'web' : req.get('X-Member-Channel')) ||
        (endpoint === 'app' && c.channel === 'web')
      )
        throw new UnauthorizedException();
      if (c.siteId) {
        const site = await this.sites.memberSite(c.siteId);
        if (
          !site ||
          (endpoint === 'web' &&
            !site.domains.includes(new URL(c.origin).hostname))
        )
          throw new ForbiddenException();
      }
      if (endpoint === 'web' && (!c.siteId || req.get('origin') !== c.origin))
        throw new ForbiddenException();
      const base = { tenantId: t.id, userId: null, orgId: null };
      if (anonymous) return { ...base, member: { clientId: c.id } };
      const token = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '')?.[1];
      if (!token) throw new UnauthorizedException();
      const claims = await jwtVerify(token, this.signingKey, {
        issuer,
        audience: this.audience(c),
        algorithms: ['HS256'],
        requiredClaims: ['exp', 'sub'],
      }).catch(() => null);
      const p = claims?.payload;
      if (!p || typeof p.sid !== 'string' || p.tid !== t.id)
        throw new UnauthorizedException();
      const session = await this.read(c, p.sid);
      if (session.account !== p.sub) throw new UnauthorizedException();
      return {
        ...base,
        member: {
          clientId: c.id,
          accountId: session.account,
          sessionId: p.sid,
        },
      };
    });
  }
  private audience(c: MemberClient) {
    return issuer + '-' + c.channel + '-' + c.id;
  }
  async client() {
    const c = await this.repos
      .for(MemberClient)
      .query()
      .andWhere('e.id=:id', { id: this.current.clientId })
      .getOne();
    if (!c?.enabled) throw new UnauthorizedException();
    return c;
  }
  private async read(c: MemberClient, sid: string) {
    const raw = await this.redis.call((r) => r.get(this.key('session', sid)));
    if (!raw) throw new UnauthorizedException();
    const s = JSON.parse(raw) as Session;
    if (s.clientId !== c.id || s.version !== c.version)
      throw new UnauthorizedException();
    const member = await this.repos
      .for(MemberAccount)
      .query()
      .select(['e.id', 'e.enabled', 'e.epoch'])
      .andWhere('e.id=:id', { id: s.account })
      .getOne();
    if (!member?.enabled || member.epoch !== s.epoch)
      throw new UnauthorizedException();
    return s;
  }
  async issue(c: MemberClient, account: string, epoch: number, res: Response) {
    const sid = randomUUID();
    const s: Session = {
      sessionId: sid,
      client: c.code,
      channel: c.channel,
      since: new Date().toISOString(),
      account,
      epoch,
      clientId: c.id,
      version: c.version,
      hash: '',
    };
    const secret = randomBytes(32).toString('hex');
    s.hash = this.hash('refresh', secret);
    const index = this.key('devices', account);
    await this.redis.call((r) =>
      r.eval(
        `
 local prefix=string.sub(KEYS[1],1,-37)
 local ids=redis.call('ZRANGE',KEYS[2],0,-20)
 for _,id in ipairs(ids) do redis.call('DEL',prefix..id) redis.call('ZREM',KEYS[2],id) end
 redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[2])
 redis.call('ZADD',KEYS[2],ARGV[3],ARGV[4])
 return redis.call('EXPIRE',KEYS[2],ARGV[2])`,
        2,
        this.key('session', sid),
        index,
        JSON.stringify(s),
        ttl,
        Date.now(),
        sid,
      ),
    );
    this.event('member.login', account, c.id);
    return this.tokens(c, s, secret, res);
  }
  // 网站刷新 Cookie 使用独立密钥，按租户、入口和配置版本隔离。
  private cookieKey(c: MemberClient) {
    const scope = JSON.stringify([c.id, c.version, c.origin]);
    return Buffer.from(this.hash('web-refresh-cookie-v1', scope), 'hex');
  }
  private async readCookie(req: Request, c: MemberClient) {
    const value = req.headers.cookie
      ?.split(/;\s*/)
      .find((v) => v.startsWith(cookie + '='))
      ?.slice(cookie.length + 1);
    if (!value || value.length > 512) throw new UnauthorizedException();
    try {
      const { plaintext } = await compactDecrypt(value, this.cookieKey(c), {
        keyManagementAlgorithms: ['dir'],
        contentEncryptionAlgorithms: ['A256GCM'],
      });
      return Buffer.from(plaintext).toString('utf8');
    } catch {
      throw new UnauthorizedException();
    }
  }
  private async tokens(
    c: MemberClient,
    s: Session,
    secret: string,
    res: Response,
  ) {
    const accessToken = await new SignJWT({
      tid: this.ctx.current().tenantId,
      sid: s.sessionId,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(s.account)
      .setIssuer(issuer)
      .setAudience(this.audience(c))
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(this.signingKey);
    const refreshToken = s.sessionId + '.' + secret;
    if (c.channel === 'web') {
      const encrypted = await new CompactEncrypt(Buffer.from(refreshToken))
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
        .encrypt(this.cookieKey(c));
      res.cookie(cookie, encrypted, {
        path: '/web/member/auth',
        secure: true,
        httpOnly: true,
        sameSite: 'strict',
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return {
      accessToken,
      expiresIn: 900,
      ...(c.channel === 'web' ? {} : { refreshToken }),
    };
  }
  async refresh(req: Request, res: Response, dto: RefreshInput) {
    const c = await this.client();
    const value =
      c.channel === 'web' ? await this.readCookie(req, c) : dto.refreshToken;
    const pair = /^([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(value ?? '');
    if (!pair) throw new UnauthorizedException();
    const s = await this.read(c, pair[1]);
    const fresh = randomBytes(32).toString('hex');
    const old = this.hash('refresh', pair[2]);
    s.hash = this.hash('refresh', fresh);
    const ok = await this.redis.call((r) =>
      r.eval(
        `
 local raw=redis.call('GET',KEYS[1])
 if not raw then return 0 end
 if cjson.decode(raw).hash~=ARGV[1] then redis.call('DEL',KEYS[1]) return 0 end
 redis.call('SET',KEYS[1],ARGV[2],'KEEPTTL')
 return 1`,
        1,
        this.key('session', s.sessionId),
        old,
        JSON.stringify(s),
      ),
    );
    if (!ok) {
      this.event('member.refresh-rejected', s.account, c.id);
      throw new UnauthorizedException();
    }
    return this.tokens(c, s, fresh, res);
  }
  private async sessions(account: string) {
    const ids = await this.redis.call((r) =>
      r.zrange(this.key('devices', account), '0', '-1'),
    );
    if (!ids.length) return [];
    const raw = await this.redis.call((r) =>
      r.mget(...ids.map((id) => this.key('session', id))),
    );
    return raw.flatMap((v) => {
      if (!v) return [];
      const s = JSON.parse(v) as Session;
      return s.account === account ? [s] : [];
    });
  }
  async devices(account: string): Promise<MemberDevice[]> {
    const sessions = await this.sessions(account);
    if (!sessions.length) return [];
    const clients = await this.repos
      .for(MemberClient)
      .query()
      .select(['e.id', 'e.version'])
      .andWhere('e.enabled = true AND e.id IN (:...ids)', {
        ids: [...new Set(sessions.map((s) => s.clientId))],
      })
      .getMany();
    const versions = new Map(clients.map((c) => [c.id, c.version]));
    return sessions
      .filter((s) => versions.get(s.clientId) === s.version)
      .map(({ sessionId, client, channel, since }) => ({
        sessionId,
        client,
        channel,
        since,
      }));
  }
  async revoke(account: string, sid?: string) {
    const ids = (await this.sessions(account))
      .map((s) => s.sessionId)
      .filter((id) => !sid || id === sid);
    if (ids.length)
      await this.redis.call((r) =>
        r.del(...ids.map((id) => this.key('session', id))),
      );
    if (ids.length) this.event('member.revoke', account);
    return { revoked: ids.length };
  }
}
