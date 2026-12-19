// Vitest 公共报告接口。忽略未选中的测试，输出固定字段，不转发业务日志。
export default class LocalCounts {
  onTestRunEnd(modules) {
    const pattern = process.env.JIM_LOCAL_PATTERN ?? '';
    const match = new RegExp(pattern);
    const missing = new Set(pattern.split('|').filter(Boolean));
    let passed = 0,
      skipped = 0,
      failed = 0;
    for (const mod of modules)
      for (const test of mod.children.allTests()) {
        if (!match.test(test.fullName)) continue;
        for (const name of missing)
          if (test.fullName.includes(name)) missing.delete(name);
        const state = test.result().state;
        if (state === 'passed') passed++;
        else if (state === 'skipped') skipped++;
        else failed++;
      }
    process.stdout.write(
      '\nJIM_COUNTS ' +
        [passed, skipped, failed, missing.size].join(' ') +
        '\n',
    );
  }
}
