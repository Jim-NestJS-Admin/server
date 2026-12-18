import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { AppConfigService } from '../config/app-config.service.js';
import { crudErrors } from '../crud/crud.errors.js';

// 文件存储与第三方集成共用同一凭据格式，保留原有主密钥和上下文绑定。
@Injectable()
export class IntegrationCrypto {
  constructor(private readonly config: AppConfigService) {}
  private key() {
    const key = this.config.integration.masterKey;
    if (!key) throw crudErrors.badRequest('尚未配置集成主密钥');
    return Buffer.from(key, 'hex');
  }
  encrypt(value: string, context: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data]
      .map((b) => b.toString('base64'))
      .join('.');
  }
  decrypt(value: string, context: string) {
    const [iv, tag, data] = value
      .split('.')
      .map((v) => Buffer.from(v, 'base64'));
    const cipher = createDecipheriv('aes-256-gcm', this.key(), iv);
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(data), cipher.final()]).toString(
      'utf8',
    );
  }
}
