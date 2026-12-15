import { Injectable, ServiceUnavailableException } from '@nestjs/common';
export interface SmsChannel {
  sid: string;
  token: string;
  sender: string;
}
@Injectable()
export class MemberSms {
  async send(channel: SmsChannel, phone: string, code: string, locale: string) {
    const { sid, token, sender } = channel;
    // 固定服务商地址，拒绝重定向，网络异常不重发，不记录凭证或响应正文。
    const response = await fetch(
      'https://api.twilio.com/2010-04-01/Accounts/' + sid + '/Messages.json',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization:
            'Basic ' + Buffer.from(sid + ':' + token).toString('base64'),
        },
        body: new URLSearchParams({
          From: sender,
          To: phone,
          Body: locale.startsWith('zh')
            ? '您的登录验证码为 ' + code + '，5 分钟内有效，请勿泄露。'
            : 'Your sign-in code is ' +
              code +
              '. Expires in 5 minutes. Do not share it.',
        }),
      },
    ).catch(() => null);
    await response?.body?.cancel();
    if (!response?.ok)
      throw new ServiceUnavailableException('短信通道暂时不可用');
  }
}
