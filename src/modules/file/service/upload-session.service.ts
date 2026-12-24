import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { NodeEnv } from '../../../core/config/env.validation.js';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { UploadSpool } from './upload-spool.js';
import { UploadPolicyService } from './upload-policy.service.js';
import type { UploadStart, UploadPart } from '../dto/upload.dto.js';
import { FileService } from './file.service.js';

export const PART_BYTES = 4 * 1024 * 1024;
const partSize = (bytes: number) =>
  bytes > 10 * 1024 * 1024 ? PART_BYTES : 512 * 1024;
const ttl = 1800;
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const invalid = (message: string) =>
  new BusinessException(ErrorCode.BadRequest, message);
const stale = () =>
  new BusinessException(
    ErrorCode.Conflict,
    '上传已过期或进度有变化，请重新选择文件',
    409,
  );

// 每个租户、组织、用户只有一个临时上传。换文件替换旧任务，旧分片不能续写。
// Redis 只保留进度与摘要。同一偏移只准写相同摘要，超时重试不会覆盖不同数据。
const start = `
local k = KEYS[1]
if redis.call('HGET',k,'ext') == ARGV[5] and redis.call('HGET',k,'digest') == ARGV[1] and redis.call('HGET',k,'size') == ARGV[2] then
  return {redis.call('HGET',k,'id'), redis.call('HGET',k,'offset')}
end
if redis.call('HEXISTS',k,'merging') == 1 then return {} end
local old = redis.call('HGET',k,'id')
if old then
  redis.call('ZREM',KEYS[2],old)
  redis.call('ZREM',KEYS[3],old)
end
redis.call('DEL', k)
redis.call('HSET', k,'id',ARGV[3],'digest',ARGV[1],'size',ARGV[2],'offset',0,'ext',ARGV[5],'partSize',ARGV[6])
redis.call('EXPIRE', k,ARGV[4])
return {ARGV[3],0,old or ''}`;

const append = `
local k = KEYS[1]
if redis.call('HGET',k,'id') ~= ARGV[1] then return -1 end
if redis.call('HEXISTS',k,'partSize') == 0 then return -1 end
local offset = tonumber(ARGV[2])
local size = tonumber(redis.call('HGET',k,'size'))
local current = tonumber(redis.call('HGET',k,'offset'))
local part = 'p' .. ARGV[2]
local n = tonumber(ARGV[4])
if n ~= math.min(tonumber(redis.call('HGET',k,'partSize')), size - offset) then return -1 end
if current > offset and redis.call('HGET',k,part) == ARGV[3] then return current end
if current ~= offset or redis.call('HEXISTS',k,'merging')==1 then return -1 end
local previous=redis.call('HGET',k,part)
if previous and previous~=ARGV[3] then return -1 end
local now = tonumber(redis.call('TIME')[1])
for i=2,3 do
  redis.call('ZREMRANGEBYSCORE',KEYS[i],'-inf',now)
  if not redis.call('ZSCORE',KEYS[i],ARGV[1]) and redis.call('ZCARD',KEYS[i]) >= tonumber(ARGV[i+4]) then return -2 end
end
for i=2,3 do
  redis.call('ZADD',KEYS[i],now+tonumber(ARGV[5])+1,ARGV[1])
  redis.call('EXPIRE',KEYS[i],tonumber(ARGV[5])+2)
end
redis.call('HSET',k,part,ARGV[3])
redis.call('EXPIRE',k,ARGV[5])
return -3`;

const acknowledge = `
local k=KEYS[1]
if redis.call('HGET',k,'id')~=ARGV[1] or redis.call('HGET',k,'p'..ARGV[2])~=ARGV[3] then return -1 end
local current=tonumber(redis.call('HGET',k,'offset'))
if current==tonumber(ARGV[2]) then
  return redis.call('HINCRBY',k,'offset',ARGV[4])
end
return current`;

// 合并前原子认领。异常退出由任务 TTL 释放，普通失败立即释放。
// 完成后只保留短期摘要和编号，刷新重选可用同一幂等键取回已入库回执。
const claim = `
local k=KEYS[1]
if redis.call('HGET',k,'id') ~= ARGV[1] then return -1 end
if redis.call('HEXISTS',k,'partSize') == 0 or redis.call('HGET',k,'size') ~= redis.call('HGET',k,'offset') then return 0 end
if redis.call('HSETNX',k,'merging',ARGV[2]) == 0 then return 0 end
local expires=tonumber(redis.call('TIME')[1])+tonumber(ARGV[3])+1
for i=2,3 do
  redis.call('ZADD',KEYS[i],expires,ARGV[1])
  redis.call('EXPIRE',KEYS[i],tonumber(ARGV[3])+2)
end
redis.call('EXPIRE',k,ARGV[3])
return 1`;

const release = `
local k=KEYS[1]
if redis.call('HGET',k,'id') ~= ARGV[1] then return 0 end
if redis.call('HEXISTS',k,'done') == 1 then return -1 end
if ARGV[2]=='cancel' then
  if redis.call('HEXISTS',k,'merging') == 1 then return -1 end
elseif redis.call('HGET',k,'merging') ~= ARGV[3] then return -1 end
if ARGV[2]=='failed' then return redis.call('HDEL',k,'merging') end
local ext=redis.call('HGET',k,'ext') or ''
local digest=redis.call('HGET',k,'digest')
local size=redis.call('HGET',k,'size')
redis.call('DEL',k)
redis.call('ZREM',KEYS[2],ARGV[1])
redis.call('ZREM',KEYS[3],ARGV[1])
if ARGV[2]=='done' then
  redis.call('HSET',k,'id',ARGV[1],'digest',digest,'size',size,'offset',size,'done',1,'ext',ext)
  redis.call('EXPIRE',k,120)
end
return 1`;

@Injectable()
export class UploadSessionService implements OnModuleDestroy {
  private readonly spool: UploadSpool;
  private timer?: NodeJS.Timeout;
  private cleaning = false;
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async sweep() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      await this.spool.sweep();
    } finally {
      this.cleaning = false;
    }
  }
  constructor(
    private readonly redis: RedisService,
    private readonly context: RequestContext,
    private readonly files: FileService,
    private readonly policy: UploadPolicyService,
    config: AppConfigService,
  ) {
    this.spool = new UploadSpool(
      config.fileRoot ||
        (config.nodeEnv === NodeEnv.Test
          ? resolve(tmpdir(), 'jim-test-files', randomUUID())
          : resolve(process.cwd(), 'deploy/data/files')),
      config.volumeId,
    );
    if (!config.openApiExport && config.nodeEnv !== NodeEnv.Test)
      this.timer = setInterval(
        () => void this.sweep().catch(() => undefined),
        300000,
      ).unref();
  }
  private keys() {
    const { tenantId, userId, orgId } = this.context.current();
    if (!userId) throw invalid('需要登录');
    return [
      this.redis.tenantKey(tenantId, 'file-upload', orgId ?? '-', userId),
      this.redis.tenantKey(tenantId, 'file-slots'),
      'file-slots',
    ] as const;
  }
  async start(body: UploadStart) {
    await this.policy.validateStart(body.bytes, body.extension);
    const keys = this.keys();
    const [uploadId, offset, old] = (await this.redis.call((r) =>
      r.eval(
        start,
        3,
        ...keys,
        body.sha256,
        body.bytes,
        randomUUID(),
        ttl,
        body.extension ?? '',
        partSize(body.bytes),
      ),
    )) as [string, string | number, string?];
    if (old) await this.spool.discard(old).catch(() => undefined);
    if (!uploadId) throw stale();
    return { uploadId, offset: Number(offset), partSize: partSize(body.bytes) };
  }
  async append(body: UploadPart, data?: Buffer) {
    if (
      !data?.length ||
      data.length > PART_BYTES ||
      hash(data) !== body.checksum
    )
      throw invalid('文件分片校验失败');
    const keys = this.keys();
    let offset = Number(
      await this.redis.call((r) =>
        r.eval(
          append,
          3,
          ...keys,
          body.uploadId,
          body.offset,
          body.checksum,
          data.length,
          ttl,
          8,
          32,
        ),
      ),
    );
    if (offset === -2)
      throw new BusinessException(
        ErrorCode.ServiceUnavailable,
        '上传任务已满，请稍后重试',
        503,
      );
    if (offset === -3) {
      await this.spool.write(body.uploadId, body.offset, data);
      offset = Number(
        await this.redis.call((r) =>
          r.eval(
            acknowledge,
            1,
            keys[0],
            body.uploadId,
            body.offset,
            body.checksum,
            data.length,
          ),
        ),
      );
    }
    if (offset < 0) throw stale();
    const size = await this.redis.call((r) => r.hget(keys[0], 'partSize'));
    return {
      uploadId: body.uploadId,
      offset,
      partSize: Number(size) || PART_BYTES,
    };
  }
  async cancel(uploadId: string) {
    const keys = this.keys();
    const status = await this.redis.call((r) =>
      r.eval(release, 3, ...keys, uploadId, 'cancel'),
    );
    if (status === -1)
      throw new BusinessException(
        ErrorCode.Conflict,
        '文件已提交或正在保存，无法取消',
        409,
      );
    if (status === 1) await this.spool.discard(uploadId).catch(() => undefined);
    return { uploadId };
  }
  async finish(uploadId: string, idempotency?: string) {
    if (idempotency !== uploadId) throw invalid('请用上传编号作为幂等键');
    const keys = this.keys();
    const owner = randomUUID();
    const status = await this.redis.call((r) =>
      r.eval(claim, 3, ...keys, uploadId, owner, ttl),
    );
    if (status === -1)
      throw new BusinessException(
        ErrorCode.NotFound,
        '上传任务已过期，请重新选择文件',
        404,
      );
    if (status !== 1) throw stale();
    let saved = false;
    try {
      const result = await this.merge(keys[0], uploadId);
      saved = true;
      await this.spool.discard(uploadId).catch(() => undefined);
      return result;
    } finally {
      await this.redis
        .call((r) =>
          r.eval(
            release,
            3,
            ...keys,
            uploadId,
            saved ? 'done' : 'failed',
            owner,
          ),
        )
        .catch(() => undefined);
    }
  }
  private async merge(key: string, uploadId: string) {
    const [id, size, digest, extension] = await this.redis.call((r) =>
      r.hmget(key, 'id', 'size', 'digest', 'ext'),
    );
    if (id !== uploadId || !digest || !size) throw stale();
    const bytes = Number(size);
    const path = await this.spool.verify(uploadId, bytes, digest);
    if (!path) throw invalid('整文件校验失败');
    const type = await this.policy.inspect(path, bytes, extension || undefined);
    return this.files.uploadStream(path, bytes, type, digest);
  }
}
