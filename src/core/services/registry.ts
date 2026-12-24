import { Injectable, type OnModuleInit } from '@nestjs/common';
import { FixedTarget, startupEntries } from './fixed-target.js';
import { DiscoveryService } from '@nestjs/core';
import { AppConfigService } from '../config/app-config.service.js';
import { RequestContext } from '../tenant/request-context.js';
import { readServiceConfig, type ServiceEntry } from './config.js';
import { definitionOf, runPure, type ServiceDefinition } from './definition.js';
import { WireBusy } from './wire.js';
import { callService, probeService } from './worker.js';

class ServiceRoute {
  private readonly target: FixedTarget;
  private calls = 0;
  private inFlight = 0;
  constructor(
    private readonly def: ServiceDefinition,
    entry: ServiceEntry | undefined | null,
    private readonly context: RequestContext,
  ) {
    this.target = new FixedTarget(def.name, entry, (selected) =>
      probeService(def, selected, selected.active),
    );
  }

  snapshot() {
    const { name, contract } = this.def;
    const { active, fallback } = this.target;
    return {
      name,
      contract,
      active: active?.active ?? 'local',
      version: active?.targets[active.active].version ?? this.def.version,
      mode: active ? ('remote' as const) : ('local' as const),
      fallback,
      methods: [...this.def.methods.keys()].sort(),
      calls: this.calls,
      inFlight: this.inFlight,
    };
  }
  async invoke(method: string, value: unknown) {
    const op = this.def.methods.get(method)!;
    const input = op.input.parse(value);
    const tenantId = this.context.current().tenantId;
    this.calls++;
    this.inFlight++;
    try {
      if (!this.target.local) await this.target.ready();
      const route = this.target.active;
      if (route) {
        try {
          return await callService(this.def, route, method, tenantId, input);
        } catch (error) {
          // 临时满载只让本次纯计算回到本机，不摘除健康实例。
          if (!(error instanceof WireBusy)) this.target.disconnect(route);
        }
      }
      return await runPure(op, input, tenantId);
    } finally {
      this.inFlight--;
    }
  }
}

@Injectable()
export class JimServiceRegistry implements OnModuleInit {
  private readonly services = new Map<string, ServiceRoute>();
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly config: AppConfigService,
    private readonly context: RequestContext,
  ) {}
  async onModuleInit() {
    const lookup = await startupEntries(
      this.config.jimServicesConfig,
      async (file) => (await readServiceConfig(file)).services,
    );
    for (const provider of this.discovery.getProviders()) {
      if (provider.isAlias || !provider.metatype) continue;
      const def = definitionOf(provider.metatype);
      if (!def) continue;
      if (this.services.has(def.name)) throw Error('服务名重复 ' + def.name);
      const route = new ServiceRoute(def, lookup(def.name), this.context);
      this.services.set(def.name, route);
      for (const method of def.methods.keys()) {
        Object.defineProperty(provider.instance, method, {
          value: (value: unknown) => route.invoke(method, value),
        });
      }
    }
  }
  snapshot() {
    return Array.from(this.services.values(), (route) => route.snapshot());
  }
}
