import 'reflect-metadata';
import { NodeEnv, validateEnv } from '../core/config/env.validation.js';

// 独立的一次性部署命令。不给 HTTP 和 Worker 容器传入初始化密码。
const mode = process.argv[2];
const env = validateEnv(process.env);
if (
  process.argv.length !== 3 ||
  (mode !== 'init' && mode !== 'upgrade') ||
  env.NODE_ENV !== NodeEnv.Production ||
  env.APP_ROLE !== 'api' ||
  env.DB_NAME !== 'jim_admin' ||
  env.DB_USER !== 'jim_app' ||
  env.OPENAPI_EXPORT ||
  env.SWAGGER_ENABLED ||
  env.CODEGEN_ENABLED ||
  !env.REDIS_PASSWORD ||
  !env.AUTH_TOTP_KEY ||
  env.AUTH_TOTP_KEY === env.AUTH_JWT_SECRET
)
  throw new Error(
    '部署仅接受 init 或 upgrade，需生产配置、独立凭据和 jim_app@jim_admin',
  );
const { prepareDatabase } = await import('./bootstrap-local.js');
await prepareDatabase(env, mode);
