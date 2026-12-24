import { resolve } from 'node:path';
import { z } from 'zod';
import {
  readPrivateText,
  validateServiceConfig,
  type ServiceEntry,
} from '../services/config.js';

export type ModuleEntry = ServiceEntry;
export type ModuleTarget = ModuleEntry['targets'][string];
export type ModuleConfig = { modules: Record<string, ModuleEntry> };

// 清单独立保存，密钥和路由结构复用独立服务的严格校验。
export function validateModuleConfig(raw: unknown): ModuleConfig {
  try {
    const data = z
      .strictObject({ modules: z.record(z.string(), z.unknown()) })
      .parse(raw);
    return {
      modules: validateServiceConfig({ services: data.modules }).services,
    };
  } catch {
    throw Error('独立模块清单格式错误');
  }
}

export async function readModuleConfig(path: string): Promise<ModuleConfig> {
  const file = path === '.env.modules.json' ? resolve(path) : path;
  const text = await readPrivateText(file);
  try {
    return validateModuleConfig(JSON.parse(text));
  } catch {
    throw Error('独立模块清单格式错误');
  }
}
