import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Request } from 'express';
import { defer } from 'rxjs';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { compareRelease } from '../../../core/plugins/format.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import {
  PluginDataService,
  pluginPermissions,
} from '../../../core/plugin-data/plugin-data.service.js';
import type {
  PluginManifest,
  VerifiedPlugin,
} from '../../../core/plugins/format.js';
import { PluginProcess } from '../../../core/plugins/runtime.js';
import {
  PluginStore,
  emptyState,
  type PluginState,
} from '../../../core/plugins/store.js';
import { IdempotencyRunner } from '../../../core/security/idempotency.interceptor.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import type { PluginInventory } from '../controller/admin/plugins.controller.js';

type Action =
  'install' | 'enable' | 'disable' | 'upgrade' | 'rollback' | 'uninstall';
type Target = { id: string; version: string; digest: string };
const conflict = (message = '插件状态已变化，请刷新后重试'): never => {
  throw new BusinessException(ErrorCode.Conflict, message, 409);
};
const unavailable = () =>
  new BusinessException(
    ErrorCode.ServiceUnavailable,
    '插件不可用，请检查版本、依赖和运行状态',
    503,
  );
const denied = () =>
  new BusinessException(ErrorCode.Forbidden, '插件未授权', 403);
const active = (s: PluginState) =>
  s.packages.find((p) => p.manifest.version === s.current)?.manifest;
export function planPlugin(
  state: PluginState,
  action: Action,
  target: Target,
  running: boolean,
): PluginState {
  const { id, version, digest } = target;
  if (
    !state.packages.some(
      (p) =>
        p.manifest.id === id &&
        p.manifest.version === version &&
        p.digest === digest,
    )
  )
    return conflict('请重新核对插件包摘要');
  switch (action) {
    case 'install':
      if (state.current) return conflict();
      return { ...state, current: version };
    case 'enable':
      if (state.current !== version || running) return conflict();
      return { ...state, enabled: true };
    case 'disable':
      if (state.current !== version || !state.enabled) return conflict();
      return { ...state, enabled: false };
    case 'upgrade':
    case 'rollback':
      if (
        !running ||
        (action === 'upgrade'
          ? compareRelease(version, state.current) <= 0
          : state.previous !== version)
      )
        return conflict();
      return { ...state, previous: state.current, current: version };
    case 'uninstall':
      if (state.enabled || state.current !== version)
        return conflict('请先停用插件');
      return emptyState(state.publisher);
  }
}

@Injectable()
export class PluginManager implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(PluginManager.name);
  private store?: PluginStore;
  private states = new Map<string, PluginState>();
  private readonly workers = new Map<string, PluginProcess>();
  private readonly calls = new Map<string, Set<Promise<unknown>>>();
  private readonly gates = new Map<string, Promise<void>>();
  private pending?: Promise<PluginInventory>;
  private stopping = false;
  constructor(
    private readonly config: AppConfigService,
    private readonly data: PluginDataService,
    private readonly context: RequestContext,
    private readonly permissions: PermissionService,
    private readonly idem: IdempotencyRunner,
  ) {}
  async onApplicationBootstrap() {
    const file = this.config.jimPlugins;
    if (!file || this.config.openApiExport || this.config.role === 'worker')
      return;
    this.store = new PluginStore(file);
    try {
      this.states = await this.store.initialize();
      for (const [id, s] of this.states) {
        const m = active(s);
        if (!m) continue;
        try {
          await this.apply(id, s, false);
        } catch {
          this.log.error('插件恢复失败，已阻断请求 ' + id);
          if (!s.enabled) throw unavailable();
        }
      }
    } catch {
      await this.onModuleDestroy();
      throw Error(
        '插件初始化失败，请检查信任清单、独占锁、插件状态和数据库权限',
      );
    }
  }
  async onModuleDestroy() {
    this.stopping = true;
    await this.pending?.catch(() => undefined);
    for (const calls of this.calls.values()) await Promise.allSettled(calls);
    await Promise.allSettled([...this.workers.values()].map((w) => w.close()));
    this.workers.clear();
    await this.store?.close();
  }
  list(): PluginInventory {
    const items: PluginInventory['items'] = [];
    for (const [id, s] of this.states) {
      if (!s.packages.length) continue;
      const packages = s.packages
        .map(({ manifest, digest }) => ({
          version: manifest.version,
          digest,
          manifest,
        }))
        .sort((a, b) => compareRelease(b.version, a.version));
      items.push({
        id,
        title: active(s)?.title ?? packages[0].manifest.title,
        version: s.current,
        previous: s.previous,
        state: !s.current
          ? 'absent'
          : !s.enabled
            ? 'installed'
            : this.workers.get(id)?.alive()
              ? 'running'
              : 'fault',
        packages,
      });
    }
    return { configured: !!this.store, items };
  }
  private async manage(
    id: string,
    action: string,
    version: string,
    run: () => Promise<void>,
  ) {
    if (!this.store || this.stopping) throw denied();
    if (this.pending) return conflict('另一次插件操作正在进行');
    const actor = this.context.current().userId;
    const work = Promise.resolve()
      .then(run)
      .then(() => this.list());
    this.pending = work;
    try {
      const result = await work;
      this.log.log({ id, action, version, actor }, '插件操作完成');
      return result;
    } catch (e) {
      this.log.warn({ id, action, version, actor }, '插件操作被拒绝或失败');
      if (e instanceof BusinessException) throw e;
      throw unavailable();
    } finally {
      this.pending = undefined;
    }
  }
  async upload(content: string) {
    if (!this.store) throw denied();
    let p: VerifiedPlugin;
    try {
      p = this.store.verify(content);
    } catch {
      throw new BusinessException(
        ErrorCode.BadRequest,
        '请核对插件签名、发布者、资源声明和大小',
      );
    }
    const { id, version } = p.manifest;
    return this.manage(id, 'upload', version, async () => {
      const before = this.states.get(id) ?? emptyState(p.publisher);
      if (before.publisher !== p.publisher) throw denied();
      if (!before.packages.length && this.list().items.length >= 16)
        return conflict('已达到插件数量上限');
      const old = before.packages.find((a) => a.manifest.version === version);
      if (old) {
        if (old.digest !== p.digest) return conflict('同版本插件不可覆盖');
        return;
      }
      if (before.packages.length >= 8) return conflict('版本数量已达上限');
      const next = { ...before, packages: [...before.packages, p] };
      await this.store!.save(id, next);
      this.states.set(id, next);
    });
  }
  change(action: Action, target: Target) {
    const { id, version } = target;
    return this.manage(id, action, version, async () => {
      const state = this.states.get(id);
      if (!state) throw denied();
      const next = planPlugin(
        state,
        action,
        target,
        !!this.workers.get(id)?.alive(),
      );
      await this.apply(id, next, true);
    });
  }
  // 候选进程启动和兼容迁移期间保留原服务。切换数据映射时只暂停该插件的新请求。
  private async apply(id: string, next: PluginState, persist: boolean) {
    const before = this.states.get(id)!;
    const last = active(before),
      m = active(next);
    const old = this.workers.get(id);
    let worker: PluginProcess | undefined;
    try {
      if (m && next.enabled) worker = await PluginProcess.launch(m);
      if (m && (!persist || next.enabled || !last)) await this.data.install(m);
      let resume!: () => void;
      this.gates.set(
        id,
        new Promise<void>((resolve) => {
          resume = resolve;
        }),
      );
      try {
        const inFlight = this.calls.get(id);
        if (inFlight) await Promise.allSettled(inFlight);
        if (this.stopping || (worker && !worker.alive())) throw unavailable();
        if (m)
          await this.data.setEnabled(m, next.enabled, () => !!worker?.alive());
        else if (last) await this.data.uninstall(last);
        if (persist) await this.store!.save(id, next);
        this.states.set(id, next);
        if (worker) this.workers.set(id, worker);
        else this.workers.delete(id);
      } catch (error) {
        try {
          if (last) {
            await this.data.install(last);
            await this.data.setEnabled(
              last,
              before.enabled,
              () => !!old?.alive(),
            );
          } else if (m) await this.data.uninstall(m);
        } catch {
          await old?.close();
        }
        throw error;
      } finally {
        this.gates.delete(id);
        resume();
      }
    } catch (error) {
      await worker?.close();
      throw error;
    }
    await old?.close();
  }
  async execute(
    id: string,
    key: string,
    action: string,
    body: Record<string, unknown>,
    req: Request,
  ) {
    while (this.gates.has(id)) await this.gates.get(id);
    const s = this.states.get(id);
    const m = s?.enabled && active(s);
    const worker = this.workers.get(id);
    if (!m || !worker?.alive() || this.stopping) throw unavailable();
    const calls = this.calls.get(id) ?? new Set<Promise<unknown>>();
    if (calls.size >= 64) throw unavailable();
    this.calls.set(id, calls);
    const call = this.route(m, worker, key, action, body, req);
    calls.add(call);
    try {
      return await call;
    } finally {
      calls.delete(call);
    }
  }
  private async route(
    m: PluginManifest,
    worker: PluginProcess,
    key: string,
    action: string,
    body: Record<string, unknown>,
    req: Request,
  ) {
    const r = m.resources.find((v) => v.key === key);
    const codes = pluginPermissions(m.id, key);
    const op = action === 'schema' ? 'page' : action;
    if (!r || !Object.hasOwn(codes, op))
      throw new BusinessException(ErrorCode.NotFound, undefined, 404);
    const code = codes[op as keyof typeof codes];
    await this.permissions.authorize(code);
    const menus = await this.permissions.menusFor(
      this.context.current().tenantId,
    );
    const page = menus.find(
      (v) =>
        v.type === 'page' &&
        v.component === 'plugin/resource' &&
        v.permission === codes.page &&
        v.path === '/plugin/' + m.id + '/' + key,
    );
    if (
      !page ||
      (op !== 'page' &&
        !menus.some(
          (v) =>
            v.type === 'button' &&
            v.parentId === page.id &&
            v.permission === code,
        ))
    )
      throw denied();
    if (action === 'schema') {
      return {
        key,
        title: r.title,
        fields: r.fields,
        search: r.search,
        page: r.page,
      };
    }
    if (
      !body ||
      Array.isArray(body) ||
      typeof body !== 'object' ||
      Buffer.byteLength(JSON.stringify(body)) > 65536
    )
      throw new BusinessException(ErrorCode.BadRequest);
    const perform = async () => {
      if (!worker.alive()) throw unavailable();
      if ((action === 'add' || action === 'update') && r.validate) {
        let ok = false;
        try {
          ok = await worker.check(key, body.data ?? null);
        } catch {
          throw unavailable();
        }
        if (!ok)
          throw new BusinessException(
            ErrorCode.BadRequest,
            '未通过插件业务校验',
          );
      }
      return this.data.execute(m, key, action, body);
    };
    if (action === 'page' || action === 'info') return perform();
    return this.idem.run(
      req.header('Idempotency-Key') ?? '',
      code,
      this.idem.digest(req, false),
      { handle: () => defer(perform) },
    );
  }
}
