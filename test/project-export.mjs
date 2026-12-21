// 两个源仓必须已提交。只在自己创建的临时目录内导出，不连接数据库。
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runJim } from '../dist/scripts/jim.js';
import { registeredMigrations } from '../dist/scripts/project-doctor.js';

const parent = mkdtempSync(join(tmpdir(), 'jim-export-'));
try {
  /** @type {Array<[string, string[], string[], boolean]>} */
  const cases = [
    ['minimal', [], ['file'], false],
    ['member', ['--modules', 'member'], ['cms', 'file', 'member'], false],
    ['samples', ['--with-examples'], ['file'], true],
  ];
  for (const [name, args, modules, samples] of cases) {
    const root = join(parent, name);
    const command = ['init', root, ...args];
    const plan = runJim(command);
    assert(!existsSync(root));
    assert.deepEqual(plan.selected, modules);
    assert.equal(plan.withExamples, samples);
    const actual = runJim([...command, '--apply']);
    assert.deepEqual(actual.sources, plan.sources);
    const read = (path) => readFileSync(join(root, path), 'utf8');
    const manifest = JSON.parse(read('jim-project.json'));
    assert.deepEqual(manifest.selected, modules);
    assert.equal(manifest.withExamples, samples);
    for (const part of ['admin', 'server']) {
      for (const path of ['.env', '.git', 'node_modules', 'dist'])
        assert(!existsSync(join(root, part, path)), part + '/' + path);
    }
    const start = read('START.md');
    const spec = '.agents/skills/jim-crud/references/resource.json';
    assert(start.includes('plan ' + spec));
    assert.doesNotMatch(start, /receiving\.json|inspection\.json/);
    assert.equal(JSON.parse(read('server/' + spec)).tableName, 'catalog_entry');
    const boot = read('server/src/scripts/bootstrap-local.ts');
    const selected = read('server/src/examples.ts');
    const migrations = registeredMigrations(boot, selected);
    assert(migrations.length > 0);
    assert.equal(
      migrations.filter((n) => n.startsWith('Cms')).length,
      modules.includes('cms') ? 4 : 0,
    );
    assert.equal(
      migrations.some((n) => n.startsWith('Members')),
      modules.includes('member'),
    );
    assert(
      !migrations.some((n) =>
        /CreateOrderTest|CreatePurchasingSupplier/.test(n),
      ),
    );
    const examples = join(root, 'server/examples');
    assert.equal(existsSync(examples), samples);
    if (samples) {
      assert(existsSync(join(examples, 'delivery/check.mjs')));
      rmSync(examples, { recursive: true });
    }
    assert.equal(runJim(['plan', spec], join(root, 'server')).valid, true);
    console.log(name, '导出、模块选择与离线规划通过');
  }
} finally {
  rmSync(parent, { recursive: true, force: true });
}
