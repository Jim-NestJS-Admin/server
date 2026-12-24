import { Injectable } from '@nestjs/common';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import type {
  UploadPolicyInfo,
  UploadPolicySaveBody,
} from '../dto/upload-policy.dto.js';
import { UploadPolicyEntity } from '../entity/upload-policy.entity.js';
import { SUPPORTED } from '../upload-formats.js';
import { inspectUpload } from '../inspect-upload.js';
import { OFFICE } from '../office.js';

function describe(row: UploadPolicySaveBody): UploadPolicyInfo {
  const { maxMiB, extensions } = row;
  if (
    !Number.isInteger(maxMiB) ||
    maxMiB < 1 ||
    maxMiB > 1024 ||
    !Array.isArray(extensions) ||
    !extensions.length ||
    extensions.length > SUPPORTED.length ||
    new Set(extensions).size !== extensions.length ||
    !extensions.every((ext) => SUPPORTED.includes(ext))
  )
    throw crudErrors.badRequest('上传策略仅允许 1–1024 MiB 和受支持的文件格式');
  return { maxMiB, extensions: [...extensions], supported: [...SUPPORTED] };
}
function check(policy: UploadPolicyInfo, bytes: number, extension?: string) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0)
    throw crudErrors.badRequest('文件大小无效');
  if (extension !== undefined && !policy.extensions.includes(extension))
    throw crudErrors.badRequest('当前上传策略不允许此格式');
  const max =
    extension && Object.hasOwn(OFFICE, extension)
      ? Math.min(10, policy.maxMiB)
      : policy.maxMiB;
  if (bytes > max * 1024 * 1024)
    throw new BusinessException(
      ErrorCode.PayloadTooLarge,
      `单文件不能超过 ${max} MiB`,
      413,
    );
}
@Injectable()
export class UploadPolicyService {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly ledger: IdempotencyLedger,
  ) {}
  async info(): Promise<UploadPolicyInfo> {
    const row = await this.repos.for(UploadPolicyEntity).query().getOne();
    return describe(row ?? { maxMiB: 500, extensions: [...SUPPORTED] });
  }
  async save(body: UploadPolicySaveBody) {
    const info = describe(body);
    const values = { maxMiB: info.maxMiB, extensions: info.extensions };
    try {
      return await this.ledger.transaction(async (manager) => {
        const repo = this.repos.for(UploadPolicyEntity);
        const current = await repo
          .query('e', manager)
          .setLock('pessimistic_write')
          .getOne();
        if (current) await repo.update([current.id], values, manager);
        else await repo.insert(values, manager);
        return info;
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
  async validateStart(bytes: number, extension?: string) {
    check(await this.info(), bytes, extension);
  }
  async inspect(path: string, bytes: number, extension?: string) {
    const type = await inspectUpload(path, bytes, extension);
    // 开始与合并之间可能修改策略。最终按实测类型及最新配置校验，包括不传扩展名的旧客户端。
    await this.validateStart(bytes, type.ext);
    return type;
  }
}
