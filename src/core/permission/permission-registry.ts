import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { PERMS_KEY, type PermMeta } from './perms.decorator.js';

/**
 * 后端声明过的全部权限码（@Perms 和通用 CRUD 自动生成的）。超级管理员的权限码列表、
 * 以后的 seed 生成按钮菜单、MCP 按风险级别判断确认，都从这里取。
 */
@Injectable()
export class PermissionRegistry implements OnApplicationBootstrap {
  private readonly codes = new Map<string, PermMeta>();
  private readonly pluginCodes = new Map<
    string,
    { codes: Map<string, PermMeta>; alive: () => boolean }
  >();

  constructor(private readonly discovery: DiscoveryService) {}

  onApplicationBootstrap(): void {
    for (const wrapper of this.discovery.getControllers()) {
      const cls = wrapper.metatype as Function | null;
      if (!cls) continue;
      for (
        let proto = cls.prototype as object | null;
        proto && proto !== Object.prototype;
        proto = Object.getPrototypeOf(proto) as object | null
      )
        for (const key of Object.getOwnPropertyNames(proto)) {
          const fn = (proto as Record<string, unknown>)[key];
          if (typeof fn !== 'function') continue;
          const meta = Reflect.getMetadata(PERMS_KEY, fn) as
            PermMeta | undefined;
          if (!meta) continue;
          if (
            this.pluginCodes.get(meta.code.split(':')[0])?.codes.has(meta.code)
          )
            throw Error('插件权限与静态权限冲突');
          const prev = this.codes.get(meta.code);
          if (prev && prev.risk !== meta.risk)
            throw new Error(
              `权限码 ${meta.code} 在不同接口上声明了不同的风险级别（${prev.risk} / ${meta.risk}）`,
            );
          this.codes.set(meta.code, meta);
        }
    }
  }

  all(): PermMeta[] {
    const entries = [...this.codes.values()];
    for (const plugin of this.pluginCodes.values())
      if (plugin.alive()) entries.push(...plugin.codes.values());
    return entries.sort((a, b) => a.code.localeCompare(b.code));
  }

  get(code: string): PermMeta | undefined {
    const declared = this.codes.get(code);
    if (declared || !code.startsWith('plugin-')) return declared;
    const plugin = this.pluginCodes.get(code.split(':')[0]);
    return plugin?.alive() ? plugin.codes.get(code) : undefined;
  }

  /** 动态插件只能登记自身命名空间的资源动作，不能覆盖静态权限或指定低风险删除。 */
  setPluginPermissions(
    id: string,
    keys: readonly string[],
    alive: () => boolean = () => true,
  ) {
    if (!/^[a-z][a-z0-9]{1,19}$/.test(id)) throw Error('插件标识无效');
    const prefix = 'plugin-' + id;
    const codes = new Map<string, PermMeta>();
    for (const code of keys) {
      if (
        !code.startsWith(prefix + ':') ||
        !/^[a-z][a-z0-9]{1,19}:(page|info|add|update|delete)$/.test(
          code.slice(prefix.length + 1),
        ) ||
        this.codes.has(code) ||
        codes.has(code)
      )
        throw Error('插件权限无效或重复');
      codes.set(code, {
        code,
        risk: code.endsWith(':delete') ? 'high' : 'normal',
      });
    }
    if (codes.size) this.pluginCodes.set(prefix, { codes, alive });
    else this.pluginCodes.delete(prefix);
  }
}
