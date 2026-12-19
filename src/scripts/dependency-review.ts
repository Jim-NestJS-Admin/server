import type ts from 'typescript';
type Compiler = typeof ts;
export type LinkKind = 'type' | 'lazy' | 'value';

// 没有显式类型标记的引用保守归为值引用，不推断编译器是否最终擦除它。
export function sourceLinks(compiler: Compiler, path: string, script: string) {
  const kinds = new Map<number, LinkKind>();
  const source = compiler.createSourceFile(
    path,
    script,
    compiler.ScriptTarget.Latest,
    false,
    path.endsWith('.tsx') ? compiler.ScriptKind.TSX : compiler.ScriptKind.TS,
  );
  function visit(node: ts.Node) {
    if (compiler.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      if (
        clause?.isTypeOnly ||
        (!clause?.name &&
          bindings &&
          compiler.isNamedImports(bindings) &&
          bindings.elements.length &&
          bindings.elements.every((e) => e.isTypeOnly))
      )
        kinds.set(node.moduleSpecifier.getStart(source), 'type');
    } else if (compiler.isExportDeclaration(node) && node.moduleSpecifier) {
      const list = node.exportClause;
      if (
        node.isTypeOnly ||
        (list &&
          compiler.isNamedExports(list) &&
          list.elements.length &&
          list.elements.every((e) => e.isTypeOnly))
      )
        kinds.set(node.moduleSpecifier.getStart(source), 'type');
    } else if (compiler.isImportTypeNode(node)) {
      kinds.set(node.argument.getStart(source), 'type');
    } else if (
      compiler.isCallExpression(node) &&
      node.expression.kind === compiler.SyntaxKind.ImportKeyword &&
      node.arguments.length
    ) {
      kinds.set(node.arguments[0].getStart(source), 'lazy');
    }
    compiler.forEachChild(node, visit);
  }
  visit(source);
  return compiler
    .preProcessFile(script, true, true)
    .importedFiles.map((ref) => ({
      name: ref.fileName,
      kind: kinds.get(ref.pos) ?? ('value' as const),
    }));
}

type Graph = Map<string, Set<string>>;
// 留下一条可复查的闭合文件路径，目录双向依赖本身不能证明文件或注入环。
export function fileCycles(graph: Graph) {
  const active = new Map<string, number>(),
    seen = new Set<string>(),
    stack: string[] = [],
    paths: string[][] = [];
  function visit(file: string) {
    const start = active.get(file);
    if (start !== undefined) {
      paths.push([...stack.slice(start), file]);
      return;
    }
    if (seen.has(file)) return;
    seen.add(file);
    active.set(file, stack.length);
    stack.push(file);
    for (const next of graph.get(file) ?? []) visit(next);
    stack.pop();
    active.delete(file);
  }
  for (const file of graph.keys()) visit(file);
  return paths;
}

interface ReviewInput {
  violations: string[];
  missing: string[];
  paths: string[][];
  valueCycles: string[];
  duplicates: string[][];
  largest: { file: string; lines: number }[];
  affected: string[];
}
export function reviewDependencies(input: ReviewInput) {
  const findings: {
    rule: string;
    severity: 'error' | 'review';
    files: string[];
    fix: string;
  }[] = [];
  const include = (file: string) =>
    !input.affected.length || input.affected.includes(file);
  const report = (
    rule: string,
    files: string[],
    fix: string,
    severity: 'error' | 'review' = 'review',
  ) => {
    if (files.length)
      findings.push({ rule, files: files.slice(0, 20), severity, fix });
  };
  report(
    'unknown-path',
    input.missing,
    '使用 server/src 或 admin/src 下实际存在的源文件，排除声明和测试文件。',
    'error',
  );
  report(
    'core-import',
    input.violations.map((p) => 'server/src/' + p),
    '把依赖改为 core 声明的接口，由业务模块提供实现并在装配处注入。',
    'error',
  );
  for (const path of input.paths.filter((p) => p.some(include)).slice(0, 10)) {
    report(
      'value-cycle',
      path,
      '按路径核对每条引用。仅用作类型时改为 import type，保留装饰器和依赖注入使用的值。其余提取共享契约。',
    );
  }
  report(
    'module-cycle',
    input.valueCycles.filter(
      (area) =>
        !input.affected.length ||
        input.affected.some((p) => p.startsWith(area + '/')),
    ),
    '按文件核对模块的入口和导出。目录互引不代表 NestJS 注入环，不要直接加 forwardRef。',
  );
  for (const group of input.duplicates
    .filter((g) => g.some(include))
    .slice(0, 5))
    report(
      'duplicate',
      group,
      '先比较职责和权限边界，语义相同再提取共享实现。',
    );
  report(
    'large-file',
    input.largest
      .filter((x) => x.lines >= 1000 && include(x.file))
      .map((x) => x.file),
    '优先提取独立的视图状态或领域服务，保留事务、权限和取消请求的边界。',
  );
  return { findings, automaticChanges: false, runtimeVerified: false };
}
