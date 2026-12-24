import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  parseLogoutTargets,
  EnvironmentVariables,
  NodeEnv,
} from './env.validation.js';
import { parseOrigins, type CorsOrigins } from '../security/http-security.js';

export interface AuthConfig {
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  /** 0 表示不启用 */
  idleSeconds: number;
  singleSession: boolean;
  lockMaxFails: number;
  lockIpMaxFails: number;
  lockSeconds: number;
  adminOrigins: string[];
  captchaMode: 'always' | 'after-failure';
}

/** 带类型的配置读取。业务代码不要直接读 process.env */
@Injectable()
export class AppConfigService {
  get role() {
    return this.config.get('APP_ROLE', { infer: true }) ?? 'all';
  }
  get volumeId() {
    return this.config.get('SHARED_VOLUME_ID', { infer: true });
  }
  get jimServicesConfig() {
    return this.config.get('JIM_SERVICES_CONFIG', { infer: true });
  }
  get jimModulesConfig() {
    return this.config.get('JIM_MODULES_CONFIG', { infer: true });
  }
  get jimPlugins() {
    return this.config.get('JIM_PLUGINS', { infer: true }) || undefined;
  }
  get fileRoot() {
    return this.config.get('SHARED_FILE_ROOT', { infer: true });
  }

  get logoutTargets() {
    return parseLogoutTargets(
      this.config.get('OAUTH_LOGOUT_TARGETS', { infer: true }),
    );
  }
  get totpKey() {
    return this.config.get('AUTH_TOTP_KEY', { infer: true });
  }
  get mcpOrigins() {
    return (this.config.get('MCP_ALLOWED_ORIGINS', { infer: true }) ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
  }
  get mcpEnabled() {
    return this.config.get('MCP_ENABLED', { infer: true }) ?? false;
  }
  get oauth() {
    return {
      enabled: this.config.get('OAUTH_ENABLED', { infer: true }) ?? false,
      issuer: this.config.get('OAUTH_ISSUER', { infer: true }) ?? '',
      jwks: this.config.get('OAUTH_JWKS', { infer: true }) ?? '',
      cookieKeys: (
        this.config.get('OAUTH_COOKIE_KEYS', { infer: true }) ?? ''
      ).split(','),
      masterKey: this.config.get('OAUTH_MASTER_KEY', { infer: true }),
      dcr: this.config.get('OAUTH_DCR_ENABLED', { infer: true }) ?? false,
      cimd: this.config.get('OAUTH_CIMD_ENABLED', { infer: true }) ?? false,
      cimdHosts: (this.config.get('OAUTH_CIMD_HOSTS', { infer: true }) ?? '')
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
      dcrTenantId: this.config.get('OAUTH_DCR_TENANT_ID', { infer: true }),
    };
  }
  get integration(): {
    masterKey?: string;
    corpId?: string;
    officialToken?: string;
    officialTenantId?: string;
    officialAccountId?: string;
  } {
    return {
      masterKey: this.config.get('INTEGRATION_MASTER_KEY', { infer: true }),
      corpId: this.config.get('WECOM_CORP_ID', { infer: true }),
      officialToken: this.config.get('WECHAT_MP_TOKEN', { infer: true }),
      officialTenantId: this.config.get('WECHAT_MP_TENANT_ID', { infer: true }),
      officialAccountId: this.config.get('WECHAT_MP_ACCOUNT_ID', {
        infer: true,
      }),
    };
  }
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  get nodeEnv(): NodeEnv {
    return this.config.get('NODE_ENV', { infer: true });
  }
  get isProduction(): boolean {
    return this.nodeEnv === NodeEnv.Production;
  }
  get port(): number {
    return this.config.get('PORT', { infer: true });
  }
  get logLevel(): string {
    return this.config.get('LOG_LEVEL', { infer: true });
  }
  get swaggerEnabled(): boolean {
    return (
      this.config.get('SWAGGER_ENABLED', { infer: true }) ?? !this.isProduction
    );
  }
  get db(): {
    host: string;
    port: number;
    name: string;
    user: string;
    password: string;
    synchronize: boolean;
    queryTimeoutMs: number;
  } {
    return {
      host: this.config.get('DB_HOST', { infer: true }),
      port: this.config.get('DB_PORT', { infer: true }),
      name: this.config.get('DB_NAME', { infer: true }),
      user: this.config.get('DB_USER', { infer: true }),
      password: this.config.get('DB_PASSWORD', { infer: true }),
      synchronize: this.config.get('DB_SYNCHRONIZE', { infer: true }) ?? false,
      queryTimeoutMs: this.config.get('DB_QUERY_TIMEOUT_MS', { infer: true }),
    };
  }

  get redis(): {
    host: string;
    port: number;
    password: string | undefined;
    db: number;
    keyPrefix: string;
  } {
    return {
      host: this.config.get('REDIS_HOST', { infer: true }),
      port: this.config.get('REDIS_PORT', { infer: true }),
      password: this.config.get('REDIS_PASSWORD', { infer: true }) || undefined,
      db: this.config.get('REDIS_DB', { infer: true }),
      keyPrefix: this.config.get('REDIS_KEY_PREFIX', { infer: true }),
    };
  }

  get security(): {
    trustProxy: number;
    ipPerMinute: number;
    hsts: boolean;
    cors: CorsOrigins;
  } {
    return {
      trustProxy: this.config.get('TRUST_PROXY', { infer: true }),
      ipPerMinute: this.config.get('RATE_LIMIT_IP_PER_MINUTE', { infer: true }),
      hsts:
        this.config.get('SECURITY_HSTS', { infer: true }) ?? this.isProduction,
      cors: {
        admin: parseOrigins(
          this.config.get('AUTH_ADMIN_ORIGINS', { infer: true }),
        ),
        web: parseOrigins(this.config.get('CORS_WEB_ORIGINS', { infer: true })),
        app: parseOrigins(this.config.get('CORS_APP_ORIGINS', { infer: true })),
      },
    };
  }

  get auth(): AuthConfig {
    const g = <K extends keyof EnvironmentVariables>(k: K) =>
      this.config.get(k, { infer: true }) as EnvironmentVariables[K];
    return {
      jwtSecret: g('AUTH_JWT_SECRET'),
      accessTtlSeconds: g('AUTH_ACCESS_TTL_MINUTES') * 60,
      refreshTtlSeconds: g('AUTH_REFRESH_TTL_DAYS') * 86400,
      idleSeconds: g('AUTH_IDLE_MINUTES') * 60,
      singleSession: g('AUTH_SINGLE_SESSION') ?? false,
      lockMaxFails: g('AUTH_LOCK_MAX_FAILS'),
      lockIpMaxFails: g('AUTH_LOCK_IP_MAX_FAILS'),
      lockSeconds: g('AUTH_LOCK_MINUTES') * 60,
      adminOrigins: (g('AUTH_ADMIN_ORIGINS') ?? '')
        .split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean),
      captchaMode: g('AUTH_CAPTCHA_MODE'),
    };
  }

  get codegen() {
    return {
      enabled:
        this.nodeEnv === NodeEnv.Development &&
        this.config.get('CODEGEN_ENABLED', { infer: true }) === true,
      serverRoot: this.config.get('CODEGEN_SERVER_ROOT', { infer: true }) ?? '',
      adminRoot: this.config.get('CODEGEN_ADMIN_ROOT', { infer: true }) ?? '',
      tenantId: this.config.get('CODEGEN_TENANT_ID', { infer: true }) ?? '1',
    };
  }

  /** 正在导出接口文档：不连数据库 */
  get openApiExport(): boolean {
    return this.config.get('OPENAPI_EXPORT', { infer: true }) ?? false;
  }
}
