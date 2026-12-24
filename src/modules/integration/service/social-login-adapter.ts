import { Injectable } from '@nestjs/common';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type { SocialLoginApp } from '../entity/social-login.entity.js';

type Reply = Record<string, unknown>;

function object(value: unknown): Reply {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('平台响应格式无效');
  return value as Reply;
}

function string(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new Error('平台响应缺少身份');
  return value;
}

async function request(
  url: URL | string,
  body?: object,
  headers: Record<string, string> = {},
) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  if (!response.ok || !response.body) throw new Error('平台请求失败');
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128 * 1024) throw new Error('平台响应过大');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

function success(reply: Reply, code: string) {
  if (reply[code] !== 0) throw new Error('平台拒绝授权');
  return reply;
}

// 只映射受支持的错误码。上游 errmsg、请求地址和网络异常可能含有凭据或成员信息。
class WeComFailure extends Error {}

async function wecomRequest(url: URL) {
  let reply: Reply;
  try {
    reply = await request(url);
  } catch {
    throw new WeComFailure(
      '企业微信接口请求失败，请检查后端到 qyapi.weixin.qq.com 的网络连接后重试',
    );
  }
  switch (reply.errcode) {
    case 0:
      return reply;
    case 60020:
      throw new WeComFailure(
        '企业微信拒绝访问（60020），请核对该应用的企业可信 IP 是否包含后端公网出口 IP',
      );
    case 40029:
      throw new WeComFailure(
        '企业微信授权码无效（40029），请重新发起授权并扫描新二维码',
      );
    case 48002:
      throw new WeComFailure(
        '企业微信接口权限不足（48002），请检查自建应用的权限和可见范围',
      );
    default:
      if (
        Number.isSafeInteger(reply.errcode) &&
        Math.abs(Number(reply.errcode)) < 1000000
      )
        throw new WeComFailure(
          '企业微信接口拒绝请求，错误码 ' + String(reply.errcode),
        );
      throw new WeComFailure('企业微信接口响应格式异常，请稍后重试');
  }
}

@Injectable()
export class SocialLoginAdapter {
  authorize(
    app: SocialLoginApp,
    redirect: string,
    state: string,
    embedded: boolean,
    challenge: string,
  ) {
    if (app.platform === 'wecom') {
      const url = new URL(
        embedded
          ? 'https://open.weixin.qq.com/connect/oauth2/authorize'
          : 'https://open.work.weixin.qq.com/wwopen/sso/qrConnect',
      );
      url.search = new URLSearchParams({
        appid: app.companyId,
        agentid: app.clientId,
        redirect_uri: redirect,
        state,
        ...(embedded ? { response_type: 'code', scope: 'snsapi_base' } : {}),
      }).toString();
      if (embedded) url.hash = 'wechat_redirect';
      return url.href;
    }
    const url = new URL(
      app.platform === 'dingtalk'
        ? 'https://login.dingtalk.com/oauth2/auth'
        : 'https://accounts.feishu.cn/open-apis/authen/v1/authorize',
    );
    url.search = new URLSearchParams({
      client_id: app.clientId,
      redirect_uri: redirect,
      response_type: 'code',
      state,
      ...(app.platform === 'dingtalk'
        ? { scope: 'openid', prompt: 'consent', corpId: app.companyId }
        : { code_challenge: challenge, code_challenge_method: 'S256' }),
    }).toString();
    return url.href;
  }

  private async appToken(app: SocialLoginApp, secret: string) {
    if (app.platform === 'wecom') {
      const url = new URL('https://qyapi.weixin.qq.com/cgi-bin/gettoken');
      url.search = new URLSearchParams({
        corpid: app.companyId,
        corpsecret: secret,
      }).toString();
      return string((await wecomRequest(url)).access_token);
    }
    if (app.platform === 'dingtalk') {
      const reply = await request(
        'https://api.dingtalk.com/v1.0/oauth2/accessToken',
        {
          appKey: app.clientId,
          appSecret: secret,
        },
      );
      return string(reply.accessToken);
    }
    const reply = await request(
      'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
      {
        app_id: app.clientId,
        app_secret: secret,
      },
    );
    return string(success(reply, 'code').tenant_access_token);
  }

  async verify(app: SocialLoginApp, secret: string) {
    try {
      await this.appToken(app, secret);
    } catch (error) {
      if (error instanceof WeComFailure)
        throw crudErrors.badRequest(error.message);
      throw crudErrors.badRequest('平台无法验证应用凭据');
    }
  }

  async identity(
    app: SocialLoginApp,
    secret: string,
    code: string,
    redirect: string,
    verifier: string,
    flow: 'login' | 'bind' = 'login',
  ) {
    try {
      if (app.platform === 'wecom') {
        const accessToken = await this.appToken(app, secret);
        const url = new URL(
          'https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo',
        );
        url.search = new URLSearchParams({
          access_token: accessToken,
          code,
        }).toString();
        const reply = await wecomRequest(url);
        if (typeof reply.userid !== 'string' || !reply.userid.trim())
          throw new WeComFailure(
            '企业微信没有返回企业成员身份，请使用应用所属企业的成员账号重新授权',
          );
        return reply.userid;
      }
      if (app.platform === 'dingtalk') {
        const token = await request(
          'https://api.dingtalk.com/v1.0/oauth2/userAccessToken',
          {
            clientId: app.clientId,
            clientSecret: secret,
            code,
            grantType: 'authorization_code',
          },
        );
        const identity = await request(
          'https://api.dingtalk.com/v1.0/contact/users/me',
          undefined,
          {
            'x-acs-dingtalk-access-token': string(token.accessToken),
          },
        );
        const accessToken = await this.appToken(app, secret);
        const lookup = new URL(
          'https://oapi.dingtalk.com/topapi/user/getbyunionid',
        );
        lookup.searchParams.set('access_token', accessToken);
        const membership = success(
          await request(lookup, { unionid: string(identity.unionId) }),
          'errcode',
        );
        return string(object(membership.result).userid);
      }
      const token = success(
        await request(
          'https://open.feishu.cn/open-apis/authen/v2/oauth/token',
          {
            grant_type: 'authorization_code',
            client_id: app.clientId,
            client_secret: secret,
            code,
            redirect_uri: redirect,
            code_verifier: verifier,
          },
        ),
        'code',
      );
      const result = success(
        await request(
          'https://open.feishu.cn/open-apis/authen/v1/user_info',
          undefined,
          {
            Authorization: 'Bearer ' + string(token.access_token),
          },
        ),
        'code',
      );
      const identity = object(result.data);
      if (identity.tenant_key !== app.companyId)
        throw new Error('飞书租户不一致');
      return string(identity.open_id);
    } catch (error) {
      if (flow === 'bind' && error instanceof WeComFailure)
        throw crudErrors.badRequest(error.message);
      throw crudErrors.badRequest('无法验证该平台的企业成员身份');
    }
  }
}
