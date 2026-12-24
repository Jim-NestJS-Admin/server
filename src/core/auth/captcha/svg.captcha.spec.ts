import type { RedisService } from '../../redis/redis.service.js';
import { SvgCaptcha } from './svg.captcha.js';

const binding = { purpose: 'login', tenantId: '1', subject: 'demo' } as const;

function setup() {
  const records = new Map<string, string>();
  const client = {
    set(key: string, value: string) {
      records.set(key, value);
    },
    getdel(key: string) {
      const value = records.get(key);
      records.delete(key);
      return value;
    },
  };
  const captcha = new SvgCaptcha({
    tenantKey: (...parts: string[]) => parts.join(':'),
    call: (fn: (redis: typeof client) => unknown) => fn(client),
  } as unknown as RedisService);
  return { captcha, records };
}

describe('图形验证码', () => {
  it.each([0, 1, 2])('风险级别 %i 固定 4 位并保留原有干扰线', async (level) => {
    const { captcha, records } = setup();
    const { image, captchaId } = await captcha.create(binding, level);
    const raw = records.get('1:auth:captcha:' + captchaId)!;
    const { answer } = JSON.parse(raw) as { answer: string };
    expect(answer).toMatch(/^[a-z2-9]{4}$/);
    expect(answer).not.toMatch(/[ilo]/);
    const svg = Buffer.from(image.split(',')[1], 'base64').toString();
    expect(svg.match(/<path fill="#/g)).toHaveLength(4);
    expect(svg.match(/stroke="#/g)).toHaveLength(level + 2);
    expect(svg).toContain('width="120" height="40"');
    expect(svg).not.toContain('<rect');
    expect(svg).not.toContain('<text');
    await expect(
      captcha.verify(captchaId, answer.toUpperCase(), binding, level),
    ).resolves.toEqual({ ok: true });
    await expect(
      captcha.verify(captchaId, answer, binding, level),
    ).resolves.toEqual({ ok: false, reason: 'expired_or_used' });
  });

  it('风险升级仍作废旧题', async () => {
    const { captcha } = setup();
    const { captchaId } = await captcha.create(binding, 0);
    await expect(
      captcha.verify(captchaId, '1234', binding, 1),
    ).resolves.toEqual({ ok: false, reason: 'stale_level' });
  });
});
