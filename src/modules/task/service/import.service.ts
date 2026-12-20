import { Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { CrudRuntime } from '../../../core/crud/crud.runtime.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantSource } from '../../../core/tenant/tenant-source.js';
import { AuthUserStore } from '../../../core/auth/auth-user.store.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { ImportJob } from '../entity/import-job.js';
import type {
  ImportFile,
  ImportSubmit,
  ImportReference,
} from '../dto/import.dto.js';
import {
  book,
  readSheet,
  hash,
  validateRow,
  type Problem,
} from './import-sheet.js';

const report = (issues: Problem[]) =>
  book([
    ['Row', 'Field', 'Error'],
    ...issues.map((p) => [p.line, p.field, p.reason]),
  ]);
const duplicate = (e: unknown) =>
  e instanceof QueryFailedError && e.driverError.code === 'ER_DUP_ENTRY';
const receipt = (j: ImportJob) => ({
  id: j.id,
  state: j.state,
  total: j.total,
  processed: j.cursor,
  failed: j.issues.length,
  issues: j.issues.slice(0, 10),
});

@Injectable()
export class ImportService {
  constructor(
    private crud: CrudRuntime,
    private context: RequestContext,
    private permissions: PermissionService,
    private tenants: TenantSource,
    private users: AuthUserStore,
    private cls: ClsService,
    private db: DataSource,
    private repos: TenantRepositoryFactory,
  ) {}
  private get jobs() {
    return this.repos.for(ImportJob);
  }
  private async access(resource: string) {
    const { userId, tenantId, endpoint } = this.context.current();
    const target = this.crud.importers.get(resource),
      meta = this.crud.get(resource);
    if (
      endpoint !== 'admin' ||
      !userId ||
      !target ||
      !meta ||
      !(await this.tenants.byId(tenantId))?.enabled ||
      !(await this.users.findProfile(tenantId, userId))?.enabled
    )
      throw crudErrors.notFound();
    await this.permissions.authorize(meta.permPrefix + ':add');
    const fields = target.fields();
    if (
      !fields.length ||
      meta.fields.some(
        (f) =>
          f.form &&
          f.form.required &&
          meta.addable.includes(f.property) &&
          !fields.includes(f),
      )
    )
      throw crudErrors.notFound();
    return { target, fields };
  }
  private mine(resource: string, manager?: EntityManager) {
    const { userId, orgId } = this.context.current();
    return this.jobs
      .query('j', manager)
      .andWhere(
        'j.resource = :resource AND j.createdBy = :userId AND j.orgId <=> :orgId',
        { resource, userId, orgId },
      );
  }
  async template(resource: string) {
    const { fields } = await this.access(resource);
    return { workbookBase64: await book([fields.map((f) => f.property)]) };
  }
  private async parse(body: ImportFile) {
    const { fields, target } = await this.access(body.resource);
    const sheet = await readSheet(
      body.workbookBase64,
      fields,
      target.body,
      target.child,
    );
    const { tenantId, orgId, userId } = this.context.current();
    const digest = hash([
      tenantId,
      orgId,
      userId,
      body.resource,
      sheet.headers,
      sheet.rows.map((r) => (r.details ? [r.data, r.details] : r.data)),
    ]);
    return { ...sheet, digest };
  }
  async preview(body: ImportFile) {
    const { rows, errors, headers, digest, sample, sourceRows } =
      await this.parse(body);
    return {
      // 出错时按原表非空数据行定位，校验通过后按实际将新增的主记录计数。
      total: errors.length ? sourceRows : rows.length,
      invalid: errors.length,
      headers,
      digest,
      issues: errors.slice(0, 10),
      sample,
      report: errors.length ? await report(errors) : undefined,
    };
  }
  async submit(body: ImportSubmit) {
    const { rows, errors, digest } = await this.parse(body);
    if (errors.length || digest !== body.digest)
      throw crudErrors.badRequest('请先修正文件并重新预览');
    const { resource } = body;
    const existing = () =>
      this.mine(resource).andWhere('j.digest = :digest', { digest }).getOne();
    let row = await existing();
    if (!row) {
      try {
        await this.jobs.insert({
          resource,
          digest,
          payload: rows,
          total: rows.length,
          state: 'queued',
          issues: [],
        });
      } catch (e) {
        if (!duplicate(e)) throw e;
      }
      row = await existing();
    }
    if (!row) throw crudErrors.notFound();
    return receipt(row);
  }
  async history(resource: string) {
    await this.access(resource);
    return {
      list: (
        await this.mine(resource).orderBy('j.id', 'DESC').take(20).getMany()
      ).map(receipt),
    };
  }
  async detail(body: ImportReference, download = false) {
    await this.access(body.resource);
    const j = await this.mine(body.resource)
      .andWhere('j.id = :id', { id: body.id })
      .getOne();
    if (!j || (download && !j.issues.length)) throw crudErrors.notFound();
    return j;
  }
  async download(body: ImportReference) {
    return {
      workbookBase64: await report((await this.detail(body, true)).issues),
    };
  }
  async status(body: ImportReference) {
    return receipt(await this.detail(body));
  }
  async retry(body: ImportReference) {
    await this.access(body.resource);
    return this.db.transaction(async (m) => {
      const j = await this.mine(body.resource, m)
        .andWhere('j.id = :id', { id: body.id })
        .addSelect('j.payload')
        .setLock('pessimistic_write')
        .getOne();
      if (
        !j ||
        !j.payload ||
        j.state !== 'failed' ||
        Date.now() - j.createdAt.getTime() > 86400000
      )
        throw crudErrors.notFound();
      await this.jobs.update([j.id], { state: 'queued' }, m);
      j.state = 'queued';
      return receipt(j);
    });
  }
  async purgeExpired() {
    await this.db.transaction(async (m) => {
      const expired = await this.jobs
        .query('j', m)
        .select(['j.id'])
        .andWhere(
          "j.state = 'failed' AND j.payload IS NOT NULL AND j.createdAt < :before",
          { before: new Date(Date.now() - 86400000) },
        )
        .setLock('pessimistic_write')
        .take(50)
        .getMany();
      if (expired.length)
        await this.jobs.update(
          expired.map((j) => j.id),
          { payload: null },
          m,
        );
    });
  }
  async pending() {
    const due = await this.jobs
      .query('j')
      .select(['j.id'])
      .andWhere("j.state IN ('queued','running')")
      .orderBy('j.id', 'ASC')
      .take(8)
      .getMany();
    return due.map((j) => j.id);
  }
  private locked(id: string, m: EntityManager) {
    return this.jobs
      .query('j', m)
      .andWhere("j.id = :id AND j.state IN ('queued','running')", { id })
      .setLock('pessimistic_write')
      .getOne();
  }
  // 队列只携带租户和任务编号。以入库时的用户和组织恢复后台权限，不能使用 system 上下文写业务数据。
  async execute(tenantId: string, id: string, lastAttempt = false) {
    await this.context.runFresh({ tenantId }, async () => {
      const job = await this.jobs
        .query('j')
        .addSelect('j.payload')
        .andWhere("j.id = :id AND j.state IN ('queued','running')", { id })
        .getOne();
      if (!job?.payload || !job.createdBy) return;
      const rows = job.payload;
      const stop = () =>
        this.db.transaction(async (m) => {
          if (await this.locked(id, m))
            await this.jobs.update([id], { state: 'failed' }, m);
        });
      try {
        for (let step = 0; step < 50; step++) {
          const finished = await this.cls.runWith({}, async () => {
            this.context.establish('admin', {
              tenantId,
              orgId: job.orgId,
              userId: job.createdBy,
            });
            const { target, fields } = await this.access(job.resource);
            let index = -1;
            let writing = false;
            const advance = async (
              m: EntityManager,
              j: ImportJob,
              issue?: Problem,
            ) => {
              const cursor = j.cursor + 1,
                done = cursor === j.total;
              await this.jobs.update(
                [id],
                {
                  cursor,
                  state: done ? 'done' : 'running',
                  ...(done ? { payload: null } : {}),
                  ...(issue ? { issues: [...j.issues, issue] } : {}),
                },
                m,
              );
              return done;
            };
            try {
              return await this.db.transaction(async (m) => {
                const j = await this.locked(id, m);
                if (!j) return true;
                index = j.cursor;
                const row = rows[index];
                if (
                  !row ||
                  Object.keys(row.data).some(
                    (k) => !fields.some((f) => f.property === k),
                  )
                )
                  throw crudErrors.notFound();
                writing = true;
                const data = await validateRow(target.body, row);
                await target.add(data, m, row.details);
                writing = false;
                return advance(m, j);
              });
            } catch (e) {
              // 业务校验失败先回滚整行，另开事务记录行号，不输出原始值或数据库报错。
              if (
                !writing ||
                !(
                  duplicate(e) ||
                  (e instanceof BusinessException && e.getStatus() === 400)
                )
              )
                throw e;
              return this.db.transaction(async (m) => {
                const j = await this.locked(id, m);
                if (!j || j.cursor !== index) return true;
                return advance(m, j, {
                  line: rows[index].line,
                  field: '',
                  reason: duplicate(e) ? 'duplicate' : 'rejected',
                });
              });
            }
          });
          if (finished) return;
        }
      } catch (e) {
        if (e instanceof BusinessException) {
          await stop();
          return;
        }
        if (lastAttempt) await stop();
        throw Error('批量新增任务异常');
      }
    });
  }
}
