import { Injectable } from '@nestjs/common';
import { S3Client } from '@aws-sdk/client-s3';
import OSS from 'ali-oss';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { IntegrationCrypto } from '../../../core/security/integration-crypto.js';
import { FileStorage } from '../entity/file-storage.entity.js';
import type { StorageSaveBody, StorageInfo } from '../dto/file-storage.dto.js';
import { BlobStore } from '../storage/blob-store.js';
import { S3BlobStore, OssBlobStore } from '../storage/cloud.store.js';

type Location = Pick<
  FileStorage,
  'provider' | 'region' | 'bucket' | 'revision'
>;
function validate({ provider, region, bucket }: Location) {
  if (provider === 'local') return;
  const valid =
    provider === 'oss'
      ? /^oss-[a-z]+(?:-[a-z0-9]+)+$/
      : provider === 'cos'
        ? /^[a-z]{2}-[a-z]+(?:-[a-z0-9]+)*$/
        : /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
  if (!valid.test(region)) throw crudErrors.badRequest('请检查存储地域代码');
  if (
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
    (provider === 'cos' && !/-\d+$/.test(bucket))
  )
    throw crudErrors.badRequest('请检查存储桶名称，COS 需包含 APPID 后缀');
}
const unavailable = () =>
  new BusinessException(
    ErrorCode.ServiceUnavailable,
    '文件存储暂不可用，请检查配置和存储桶权限',
    503,
  );

@Injectable()
export class FileStorageService {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly ctx: RequestContext,
    private readonly crypto: IntegrationCrypto,
    private readonly config: AppConfigService,
    private readonly ledger: IdempotencyLedger,
    private readonly local: BlobStore,
  ) {}
  private publicInfo(row: Location | null): StorageInfo {
    return {
      provider: row?.provider ?? 'local',
      revision: row?.revision ?? 0,
      region: row?.region ?? '',
      bucket: row?.bucket ?? '',
      encryptionReady: !!this.config.integration.masterKey,
    };
  }
  private purpose(row: Location) {
    return [
      'file-storage',
      this.ctx.current().tenantId,
      row.revision,
      row.provider,
      row.region,
      row.bucket,
    ].join(':');
  }
  async info() {
    return this.publicInfo(
      await this.repos
        .for(FileStorage)
        .query('s')
        .orderBy('s.revision', 'DESC')
        .take(1)
        .getOne(),
    );
  }
  async save(body: StorageSaveBody) {
    const cloud = body.provider !== 'local';
    const row: Location = {
      provider: body.provider,
      region: cloud ? (body.region?.trim() ?? '') : '',
      bucket: cloud ? (body.bucket?.trim() ?? '') : '',
      revision: body.revision + 1,
    };
    validate(row);
    if (cloud && (!body.secretId?.trim() || !body.secretKey?.trim()))
      throw crudErrors.badRequest('请输入云存储密钥');
    const secretCipher = cloud
      ? this.crypto.encrypt(
          JSON.stringify([body.secretId, body.secretKey]),
          this.purpose(row),
        )
      : null;
    try {
      return await this.ledger.transaction(async (manager) => {
        const repo = this.repos.for(FileStorage);
        const current = await repo
          .query('s', manager)
          .orderBy('s.revision', 'DESC')
          .take(1)
          .getOne();
        if ((current?.revision ?? 0) !== body.revision)
          throw crudErrors.versionConflict();
        await repo.insert({ ...row, secretCipher }, manager);
        return this.publicInfo(row);
      });
    } catch (error) {
      if (
        (error as { driverError?: { code?: string } })?.driverError?.code ===
        'ER_DUP_ENTRY'
      )
        throw crudErrors.versionConflict();
      throw error;
    }
  }
  /** 新上传使用当前版本，下载严格按对象记录的版本。云端异常不能降级到本地。 */
  async open(id?: string, streaming = false) {
    const query = this.repos
      .for(FileStorage)
      .query('s')
      .addSelect('s.secretCipher');
    const row = await (
      id
        ? query.andWhere('s.id=:id', { id })
        : query.orderBy('s.revision', 'DESC').take(1)
    ).getOne();
    if (!row || row.provider === 'local') {
      if (id) throw unavailable();
      return { store: this.local, prefix: '', close: () => {} };
    }
    try {
      validate(row);
      const [accessKeyId, accessKeySecret] = JSON.parse(
        this.crypto.decrypt(row.secretCipher!, this.purpose(row)),
      ) as [string, string];
      const prefix = 'storage-' + row.id + '/';
      if (row.provider === 'oss') {
        const client = new OSS({
          region: row.region,
          bucket: row.bucket,
          accessKeyId,
          accessKeySecret,
          secure: true,
          timeout: 15000,
        });
        return { store: new OssBlobStore(client), prefix, close: () => {} };
      }
      const client = new S3Client({
        region: row.region,
        credentials: { accessKeyId, secretAccessKey: accessKeySecret },
        maxAttempts: 2,
        requestHandler: {
          connectionTimeout: 5000,
          requestTimeout: streaming ? 900000 : 15000,
        },
        ...(streaming
          ? { requestChecksumCalculation: 'WHEN_REQUIRED' as const }
          : {}),
        ...(row.provider === 'cos'
          ? {
              endpoint: 'https://cos.' + row.region + '.myqcloud.com',
              requestChecksumCalculation: 'WHEN_REQUIRED',
              responseChecksumValidation: 'WHEN_REQUIRED',
            }
          : {}),
      });
      return {
        store: new S3BlobStore(client, row.bucket),
        prefix,
        close: () => client.destroy(),
      };
    } catch {
      throw unavailable();
    }
  }
  async read(id: string, key: string, limit: number) {
    const handle = await this.open(id);
    try {
      return await handle.store.get(key, limit);
    } catch {
      throw unavailable();
    } finally {
      handle.close();
    }
  }
}
