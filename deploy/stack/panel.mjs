// 仅为当前 Linux 主机输出路径编排。保留变量引用，不展开凭据，不启动服务。
import { execFileSync } from 'node:child_process';
import { statSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux' || process.argv.length !== 2)
  throw Error('请在目标 Linux 主机运行 node deploy/stack/panel.mjs');
const dir = fileURLToPath(new URL('.', import.meta.url));
// 此文件只含建号逻辑，由容器内 MySQL 用户读取。不要放宽 .env 或私钥权限。
if (!(statSync(new URL('./runtime-user.sh', import.meta.url)).mode & 0o004))
  throw Error(
    'MySQL 需要读取初始化脚本，请检查 deploy/stack/runtime-user.sh 的 0644 权限',
  );
const config = JSON.parse(
  execFileSync(
    'docker',
    [
      'compose',
      '--env-file',
      '/dev/null',
      '-f',
      'docker-compose.yml',
      'config',
      '--no-interpolate',
      '--format',
      'json',
    ],
    { cwd: dir, encoding: 'utf8' },
  ),
);
// 不能将生成时的项目名固定在卷和网络上，否则会误用其他部署的数据。
delete config.name;
for (const resource of [
  ...Object.values(config.volumes),
  ...Object.values(config.networks),
])
  delete resource.name;
for (const service of Object.values(config.services)) {
  if (service.build) {
    delete service.build;
    service.pull_policy = 'never';
  }
  for (const mount of service.volumes ?? []) {
    if (
      mount.type === 'bind' &&
      (!isAbsolute(mount.source) || !mount.read_only)
    )
      throw Error('挂载必须使用只读绝对路径');
  }
  for (const [key, value] of Object.entries(service.environment ?? {})) {
    if (
      /(PASSWORD|SECRET|KEY|AUTH)$/.test(key) &&
      !/^\$\{[A-Z_]+[:?}]/.test(value)
    )
      throw Error('配置变量已被展开，拒绝写入');
  }
}
writeFileSync(
  new URL('./docker-compose.panel.yml', import.meta.url),
  JSON.stringify(config, null, 2) + '\n',
  { flag: 'wx', mode: 0o600 },
);
console.log('已生成 docker-compose.panel.yml，按面板实际项目名校验后再启动');
