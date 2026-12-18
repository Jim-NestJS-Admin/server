import { projectDoctor } from './project-doctor.js';
import { discoverPlugins } from './plugin-discovery.js';
import { syncModules } from './module-install.js';

function deliveryPreview(server: string) {
  const checks = projectDoctor(server).checks;
  const modules = (() => {
    try {
      return discoverPlugins(server);
    } catch {
      return null;
    }
  })();
  const preview = (() => {
    try {
      return syncModules(server);
    } catch {
      return null;
    }
  })();
  const problems =
    modules?.flatMap((m) => {
      const result: string[] = [];
      if (!m.source && m.state !== 'archived')
        result.push(m.id + ' / undeclared');
      if (
        m.state === 'degraded' ||
        m.state === 'incomplete' ||
        m.state === 'stale'
      )
        result.push(m.id + ' / ' + m.state + ' ' + m.missing.join(', '));
      return result;
    }) ?? [];
  if (!modules || !preview)
    checks.push({
      name: 'module.manifest',
      status: 'fail',
      hint: '在 server 运行 pnpm jim sync，检查声明、依赖缺失和循环',
    });

  return {
    checks,
    problems,
    applied: false,
    valid:
      !!preview &&
      !!modules &&
      !modules.some((m) => m.state === 'incomplete' || m.state === 'stale') &&
      checks.every((c) => c.status === 'pass'),
    digest: preview && modules ? preview.digest : '',
    files: preview?.files ?? [],
    changes:
      preview?.events
        .filter((e) => e.event !== 'unchanged')
        .map(({ id, event }) => id + ' / ' + event) ?? [],
    affected: preview?.affected ?? [],
    blocked: preview?.blockedPermissions ?? [],
    databaseChanged: false,
    runtimeVerified: false,
    nextSteps: [
      'pnpm menus:local',
      'pnpm openapi:export',
      'pnpm gen:api',
      'pnpm gen:crud-schema',
    ],
  };
}
export function delivery(server: string, digest?: string) {
  const report = deliveryPreview(server);
  if (digest === undefined) return report;
  if (!digest || report.digest !== digest)
    throw Error('声明无效或预览已变化，请重新预检');
  syncModules(server, digest);
  return { ...deliveryPreview(server), applied: true };
}
