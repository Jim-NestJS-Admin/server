import { migrationClass } from '../core/plugin-contract.js';
/** 只接管独立行、无别名的静态登记。条件导入、注释和其他引用保留给开发者核对。 */
export function adoptLegacy(
  app: string,
  nav: string,
  boot: string,
  spec: { id: string; source: string; name: string; migrations: string[] },
) {
  const remove = (s: string, pattern: string) => {
    const line = new RegExp('^[ \\t]*' + pattern + '[ \\t]*\\r?\\n', 'gm');
    if (s.match(line)?.length !== 1)
      throw Error('旧登记无法唯一定位，请核对静态导入和独立登记行');
    return s.replace(line, '');
  };
  const take = (s: string, cls: string, file: string) => {
    const path = file.replaceAll('.', '\\.');
    const imported = remove(
      s,
      'import\\s*\\{\\s*' +
        cls +
        '\\s*\\}\\s*from\\s*["\\x27]' +
        path +
        '["\\x27];?',
    );
    const out = remove(imported, cls + ',');
    if (out.includes(cls) || out.includes(file))
      throw Error('旧模块存在其他引用');
    return out;
  };
  app = take(app, spec.name, './modules/' + spec.source + '.module.js');
  nav = remove(
    nav,
    '\\[\\s*["\\x27]' +
      spec.id +
      '["\\x27],\\s*\\(\\)\\s*=>\\s*import\\(["\\x27]@/views/' +
      spec.source +
      '/index\\.vue["\\x27]\\)\\s*\\],',
  );
  if (nav.includes(spec.id) || nav.includes('/views/' + spec.source + '/'))
    throw Error('存在其他页面引用');
  for (const migration of spec.migrations) {
    boot = take(
      boot,
      migrationClass(migration),
      '../database/migrations/' + migration + '.js',
    );
  }
  return [app, nav, boot];
}
