import {
  checkPasswordPolicy,
  normalizeUsername,
} from '../core/auth/password.js';

/** 只用于创建开发账号。迁移与菜单同步无需提供账号凭据。 */
export function bootstrapCredentials(env: Record<string, string | undefined>) {
  const username = normalizeUsername(env.BOOTSTRAP_USERNAME ?? 'admin');
  const password = env.BOOTSTRAP_PASSWORD ?? '';
  if (
    !/^[a-z][a-z0-9_.-]{2,63}$/.test(username) ||
    checkPasswordPolicy(password, username).length
  )
    throw new Error(
      '请在本机设置 BOOTSTRAP_USERNAME / BOOTSTRAP_PASSWORD，密码至少 8 位且不超过 72 字节，须含字母和数字并与账号不同',
    );
  return { username, password };
}
