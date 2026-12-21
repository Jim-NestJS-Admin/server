import {
  ForbiddenException,
  Injectable,
  type INestApplication,
} from '@nestjs/common';
import { McpHttpService, type McpContext } from '@nestjs/mcp';
import { createHash } from 'node:crypto';
import { RedisService } from '../../../core/redis/redis.service.js';
import type {
  Request as HttpRequest,
  Response as HttpResponse,
  NextFunction,
} from 'express';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { InternalAction } from '../../../core/endpoint/internal-action.js';
import {
  OAuthRuntimeService,
  type OAuthDelegation,
} from '../../oauth/service/oauth-runtime.service.js';
import { OAuthScopesService } from '../../oauth/service/oauth-scopes.service.js';
import { APP_VERSION } from '../../../app.version.js';
import { buildOpenApiDocument } from '../../../core/swagger/swagger.js';
import { expose } from './mcp-visibility.js';
import { McpService } from './mcp.service.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';

@Injectable()
export class McpRuntimeService {
  private readonly requests = new WeakMap<HttpRequest, OAuthDelegation>();

  constructor(
    private readonly config: AppConfigService,
    private readonly oauth: OAuthRuntimeService,
    private readonly scopes: OAuthScopesService,
    private readonly mcp: McpService,
    private readonly redis: RedisService,
    private readonly http: McpHttpService,
    private readonly internal: InternalAction,
  ) {}

  private get audience() {
    return `${this.config.oauth.issuer.replace(/\/oauth$/, '')}/mcp`;
  }

  delegation(ctx: McpContext<HttpRequest>): OAuthDelegation {
    const identity = ctx.request && this.requests.get(ctx.request);
    if (!identity) throw new ForbiddenException();
    return identity;
  }

  mount(app: INestApplication) {
    this.mcp.registry.document = () => buildOpenApiDocument(app, APP_VERSION);
    const instance = app.getHttpAdapter().getInstance() as {
      get(
        path: string,
        fn: (req: HttpRequest, res: HttpResponse) => void,
      ): void;
      use(
        path: string,
        fn: (req: HttpRequest, res: HttpResponse, next: NextFunction) => void,
      ): void;
    };
    const metadataPath = '/.well-known/oauth-protected-resource/mcp';
    for (const path of [metadataPath, '/.well-known/oauth-protected-resource'])
      instance.get(path, (_req, res) => {
        if (!this.config.mcpEnabled) {
          res.status(404).end();
          return;
        }
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.json({
          resource: this.audience,
          authorization_servers: [this.config.oauth.issuer],
          bearer_methods_supported: ['header'],
          scopes_supported: this.scopes.list().list.map((item) => item.code),
        });
      });
    instance.use('/mcp', (req, res) => {
      void (async () => {
        if (!this.config.mcpEnabled || !this.config.oauth.enabled) {
          res.status(404).end();
          return;
        }
        if (req.path !== '/' && req.path !== '') {
          res.status(404).end();
          return;
        }
        const origin = req.get('origin');
        if (
          origin &&
          ![
            ...this.config.auth.adminOrigins,
            ...this.config.mcpOrigins,
            new URL(this.audience).origin,
          ].includes(origin)
        ) {
          res.status(403).end();
          return;
        }
        if (origin) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
        }
        res.setHeader(
          'Access-Control-Expose-Headers',
          'WWW-Authenticate,MCP-Protocol-Version',
        );
        if (req.method === 'OPTIONS') {
          res.setHeader(
            'Access-Control-Allow-Methods',
            'POST,GET,DELETE,OPTIONS',
          );
          res.setHeader(
            'Access-Control-Allow-Headers',
            'Authorization,Content-Type,Accept,MCP-Protocol-Version,Mcp-Method,Mcp-Name',
          );
          res.status(204).end();
          return;
        }
        const challenge = `Bearer resource_metadata="${this.audience.replace(/\/mcp$/, '')}${metadataPath}"`;
        const ip = createHash('sha256')
          .update(req.ip ?? 'unknown')
          .digest('hex');
        const count = await this.redis.call((r) =>
          r.eval(
            "local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],60)end;return n",
            1,
            this.redis.tenantKey('0', 'mcp', 'ip', ip),
          ),
        );
        if (Number(count) > this.config.security.ipPerMinute) {
          res.setHeader('Retry-After', '60');
          res.status(429).json({ error: 'rate_limit_exceeded' });
          return;
        }
        const match = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') ?? '');
        if (!match) {
          res.setHeader('WWW-Authenticate', challenge);
          res.status(401).json({ error: 'invalid_token' });
          return;
        }
        let authenticated = false;
        try {
          await this.oauth.withDelegation(
            match[1]!,
            this.audience,
            async (identity) => {
              authenticated = true;
              const actions = await this.mcp.visible(identity);
              await this.mcp.rate(identity);
              // 官方模块处理协议和传输。请求身份只由本入口在 OAuth 校验和限流后绑定。
              this.internal.bind(req, identity);
              const release = expose(req, actions);
              this.requests.set(req, identity);
              try {
                await this.http.serve(req, res);
              } finally {
                release();
                this.requests.delete(req);
              }
            },
          );
        } catch (error) {
          if (res.headersSent) {
            res.end();
            return;
          }
          const status =
            error instanceof BusinessException
              ? error.getStatus()
              : !authenticated
                ? 401
                : 403;
          if (status === 401) res.setHeader('WWW-Authenticate', challenge);
          res.status(status).json({
            error:
              status === 401
                ? 'invalid_token'
                : status === 429
                  ? 'rate_limit_exceeded'
                  : 'access_denied',
          });
        }
      })().catch(() => {
        if (!res.headersSent)
          res.status(503).json({ error: 'temporarily_unavailable' });
        else res.end();
      });
    });
  }
}
