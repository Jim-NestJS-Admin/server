import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parseEnv } from 'node:util';
import { validateEnv, NodeEnv } from '../core/config/env.validation.js';

import {
  reviewDependencies,
  sourceLinks,
  fileCycles,
  type LinkKind,
} from './dependency-review.js';
import { contract, projectDoctor } from './project-doctor.js';

// 仅开发命令加载编译器，生产进程无需安装 TypeScript。
export function boundaries(server: string, changes: string[] = []) {
  const ts = createRequire(import.meta.url)(
    'typescript',
  ) as typeof import('typescript');
  const counts = { server: 0, admin: 0 };
  const violations: string[] = [];
  type Link = { ref: string; kind: LinkKind };
  const imports = new Map<string, Link[]>(),
    copies = new Map<string, string[]>();
  const area = (file: string) =>
    file.match(/^(?:server\/src\/modules|admin\/src\/views)\/[^/]+/)?.[0];
  const largest: { file: string; lines: number }[] = [];
  for (const repo of ['server', 'admin'] as const) {
    const root = join(server, '..', repo, 'src');
    if (
      !existsSync(root) ||
      lstatSync(join(root, '..')).isSymbolicLink() ||
      lstatSync(root).isSymbolicLink()
    )
      continue;
    function visit(dir: string) {
      for (const entry of readdirSync(join(root, dir), {
        withFileTypes: true,
      })) {
        const path = posix.join(dir, entry.name);
        if (entry.isDirectory()) {
          visit(path);
          continue;
        }
        if (
          !entry.isFile() ||
          !/(?<!\.d)(?<!\.spec)\.(ts|vue|mjs|js|tsx)$/.test(path)
        )
          continue;
        counts[repo]++;
        const text = readFileSync(join(root, path), 'utf8');
        if (repo !== 'admin' || !path.startsWith('api/'))
          largest.push({
            file: repo + '/src/' + path,
            lines: text.split('\n').length,
          });
        const file = repo + '/src/' + path;
        const links: Link[] = [];
        imports.set(file, links);
        if (text.length >= 512) {
          const key = createHash('sha256')
            .update(text.replaceAll('\r\n', '\n').trim())
            .digest('hex');
          copies.set(key, [...(copies.get(key) ?? []), file]);
        }
        if (!path.startsWith('api/')) {
          // 仅提取本地 Vue 源码中的脚本做静态分析，结束标签可带空白或多余属性。
          const script = path.endsWith('.vue')
            ? [
                ...text.matchAll(
                  /<script\b[^>]*>([\s\S]*?)<\/script(?:[\s/][^>]*)?>/gi,
                ),
              ]
                .map((m) => m[1])
                .join('\n')
            : text;
          for (const { name, kind } of sourceLinks(ts, path, script)) {
            const resolved = name.startsWith('.')
              ? posix.join(posix.dirname(path), name)
              : name.replace(/^(?:@|src)\//, '');
            if (
              repo === 'server' &&
              path.startsWith('core/') &&
              resolved.startsWith('modules/')
            )
              violations.push(path);
            if (/^(?:\.|@\/|src\/)/.test(name))
              links.push({
                ref: repo + '/src/' + resolved.split('?')[0],
                kind,
              });
          }
        }
      }
    }
    visit('');
  }
  const reverse = new Map<string, Set<string>>(),
    edges = new Map<string, Set<string>>();
  const values = new Map<string, Set<string>>(),
    files = new Map<string, Set<string>>();
  const references = { type: 0, lazy: 0, value: 0 };
  const connect = (map: Map<string, Set<string>>, from: string, to: string) => {
    const links = map.get(from) ?? new Set<string>();
    links.add(to);
    map.set(from, links);
  };
  for (const [file, links] of imports) {
    for (const { ref, kind } of links) {
      const target = [
        ref,
        ref.replace(/\.js$/, '.ts'),
        ...[
          '.ts',
          '.tsx',
          '.vue',
          '.js',
          '.mjs',
          '/index.ts',
          '/index.vue',
        ].map((ext) => ref + ext),
      ].find((k) => imports.has(k));
      if (!target) continue;
      references[kind]++;
      connect(reverse, target, file);
      if (kind === 'value') connect(files, file, target);
      const a = area(file),
        b = area(target);
      if (a && b && a !== b) {
        connect(edges, a, b);
        if (kind === 'value') connect(values, a, b);
      }
    }
  }
  const incoming = (keys: string[], map: Map<string, Set<string>>) => {
    const found = new Set(keys);
    for (const key of found)
      for (const next of map.get(key) ?? []) found.add(next);
    return found;
  };
  const cyclicAreas = (graph: Map<string, Set<string>>) =>
    [...graph]
      .filter(([key, links]) => incoming([...links], graph).has(key))
      .map(([k]) => k)
      .sort();
  const cyclic = cyclicAreas(edges),
    valueCycles = cyclicAreas(values),
    paths = fileCycles(files);
  // 两个目录都参与循环并不代表它们之间的每条边都在环上，必须存在返回路径。
  const back = new Map(
    valueCycles.map((module) => [module, incoming([module], values)]),
  );
  const cycleEdges: { from: string; to: string }[] = [];
  for (const [from, targets] of files) {
    const a = area(from);
    if (!a || !back.has(a)) continue;
    for (const to of targets) {
      const b = area(to);
      if (b && a !== b && back.get(b)?.has(a)) cycleEdges.push({ from, to });
    }
  }
  cycleEdges.sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
  const missing = changes.filter((k) => !imports.has(k));
  const affected = [
    ...incoming(
      changes.filter((k) => imports.has(k)),
      reverse,
    ),
  ].sort();
  const duplicates = [...copies.values()].filter((v) => v.length > 1);
  return {
    counts,
    cyclic,
    references,
    review: reviewDependencies({
      missing,
      violations: [...new Set(violations)],
      paths,
      valueCycles,
      duplicates,
      largest,
      affected,
    }),
    valueCycles,
    cycleEdges: cycleEdges.slice(0, 50),
    cycleEdgesTruncated: cycleEdges.length > 50,
    fileCycles: paths.slice(0, 20),
    fileCyclesTruncated: paths.length > 20,
    duplicateGroups: duplicates.length,
    duplicates: duplicates.slice(0, 10),
    coupling: [...edges]
      .map(([module, links]) => ({ module, outgoing: links.size }))
      .sort((a, b) => b.outgoing - a.outgoing)
      .slice(0, 10),
    impact: {
      missing,
      files: affected.slice(0, 50),
      total: affected.length,
      modules: [...new Set(affected.map(area).filter(Boolean))],
      runtimeVerified: false,
    },
    violations: [...new Set(violations)].sort(),
    largest: largest
      .sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file))
      .slice(0, 5),
  };
}
export function readiness(server: string) {
  const doctor = projectDoctor(server);
  const { assembly } = doctor;
  const architecture = boundaries(server);
  const blockers = doctor.checks
    .filter((c) => c.status !== 'pass' && c.name !== 'module.sync')
    .map((c) => ({ name: c.name, fix: c.hint }));
  if (assembly.state !== 'aligned')
    blockers.unshift({
      name: 'modules.' + assembly.state,
      fix:
        assembly.state === 'drift'
          ? '执行 jim sync 查看注册表差异，人工核对后再应用'
          : '执行 jim sync 核对模块声明、依赖图和目录',
    });
  if (!architecture.counts.server || !architecture.counts.admin)
    blockers.unshift({
      name: 'sources',
      fix: '核对 server/src 和 admin/src 目录',
    });
  if (architecture.violations.length)
    blockers.unshift({
      name: 'core.dependencies',
      fix: '通过注入接口隔离业务模块',
    });
  return {
    scope: 'offline',
    ready: !blockers.length,
    runtimeVerified: false,
    architecture,
    assembly,
    blockers,
    next:
      blockers[0]?.fix ??
      'inspect_module → preview_spec → review → audit_module → run_checks → browser',
  };
}

// 在打包区验收候选配置，既不加载进进程，也不输出环境值或解析异常。
export function releaseCheck(
  server: string,
  file: string,
  samples?: { baseline: string; current: string },
) {
  const admin = join(server, '..', 'admin');
  const blockers: string[] = [];
  let performanceCheck: ReturnType<typeof compareBenchmark> | undefined;
  if (samples) {
    try {
      const sample = (path: string) =>
        JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
      performanceCheck = compareBenchmark(
        sample(samples.current),
        sample(samples.baseline),
      );
      if (!performanceCheck.valid) blockers.push('benchmark.regression');
    } catch {
      blockers.push('benchmark.invalid');
    }
  }
  try {
    const env = validateEnv(parseEnv(readFileSync(file, 'utf8')));
    if (
      env.NODE_ENV !== NodeEnv.Production ||
      env.OPENAPI_EXPORT ||
      env.CODEGEN_ENABLED ||
      env.SWAGGER_ENABLED ||
      env.DB_SYNCHRONIZE
    )
      blockers.push('production.mode');
    if (
      [env.DB_PASSWORD, env.REDIS_PASSWORD, env.AUTH_JWT_SECRET].some(
        (s) => !s || s.startsWith('change-me'),
      )
    )
      blockers.push('production.credentials');
    if (env.AUTH_TOTP_KEY && env.AUTH_TOTP_KEY === env.AUTH_JWT_SECRET)
      blockers.push('production.keys');
  } catch {
    blockers.push('production.config');
  }
  try {
    if (!contract(server, admin)) blockers.push('api.contract');
  } catch {
    blockers.push('api.contract');
  }
  if (!existsSync(join(server, 'dist/main.js'))) blockers.push('server.build');
  if (!existsSync(join(admin, 'dist/index.html'))) blockers.push('admin.build');
  return {
    scope: 'artifacts',
    ...(performanceCheck ? { performanceCheck } : {}),
    ready: !blockers.length,
    blockers,
    runtimeVerified: false,
    deployed: false,
  };
}
export function compareBenchmark(current: unknown, baseline: unknown) {
  const p95 = (value: unknown) => {
    const v = value as Record<string, unknown>;
    if (
      !v ||
      v.scope !== 'loopback-health' ||
      v.requests !== 200 ||
      v.concurrency !== 8 ||
      v.failures !== 0 ||
      v.valid !== true ||
      typeof v.p95Ms !== 'number' ||
      !Number.isFinite(v.p95Ms) ||
      v.p95Ms <= 0
    )
      throw Error('需要同口径且无失败的本机健康检查样本');
    return v.p95Ms;
  };
  const now = p95(current),
    before = p95(baseline);
  const limit = Math.max(before * 1.25, before + 5);
  return {
    baselineMs: before,
    currentMs: now,
    limitMs: limit,
    deltaPercent: Number(((now / before - 1) * 100).toFixed(2)),
    valid: now <= limit,
  };
}
export async function benchmark(port: number) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('请指定本机隔离服务端口');
  const durations: number[] = [];
  let failures = 0;
  const probe = async () => {
    const start = performance.now();
    try {
      const result = await fetch('http://127.0.0.1:' + port + '/health', {
        redirect: 'error',
        signal: AbortSignal.timeout(2500),
      });
      if (
        result.status !== 200 ||
        ((await result.json()) as { status?: string }).status !== 'ok'
      )
        throw Error();
      durations.push(performance.now() - start);
    } catch {
      failures++;
    }
  };
  await probe();
  if (failures) throw Error('健康检查失败，已停止');
  durations.length = 0;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let i = 0; i < 25; i++) await probe();
    }),
  );
  const elapsedMs = Math.round(performance.now() - start);
  durations.sort((a, b) => a - b);
  const pct = (p: number) =>
    durations.length
      ? Number(durations[Math.ceil(p * durations.length) - 1].toFixed(2))
      : null;
  return {
    scope: 'loopback-health',
    concurrency: 8,
    requests: 200,
    failures,
    elapsedMs,
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
    p99Ms: pct(0.99),
    valid: !failures,
  };
}
