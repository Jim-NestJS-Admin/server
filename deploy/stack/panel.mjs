// 仅为当前 Linux 主机输出路径编排。保留变量引用，不展开凭据，不启动服务。
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual, parseEnv } from 'node:util';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const action = process.argv[2] ?? '--generate';
if (
  process.platform !== 'linux' ||
  process.argv.length > 3 ||
  !['--generate', '--check', '--status'].includes(action)
)
  throw Error(
    '请在目标 Linux 主机运行 node deploy/stack/panel.mjs [--check | --status]',
  );
const dir = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const env = parseEnv(readFileSync(join(dir, '.env'), 'utf8'));
const project = env.JIM_PANEL_PROJECT;
if (
  !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project ?? '') ||
  [env.COMPOSE_PROJECT_NAME, process.env.COMPOSE_PROJECT_NAME].some(
    (v) => v !== undefined && v !== project,
  )
)
  throw Error(
    'PANEL_PROJECT 请在 .env 指定唯一的 JIM_PANEL_PROJECT，避免与 Compose 项目名冲突',
  );
const mode = env.JIM_MODE ?? 'upgrade';
if (!['init', 'upgrade'].includes(mode)) throw Error('MODE');
const file = join(dir, 'docker-compose.panel.yml');
const docker = (...args) =>
  execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 15000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
// 此文件只含建号逻辑，由容器内 MySQL 用户读取。不要放宽 .env 或私钥权限。
if (!(statSync(new URL('./runtime-user.sh', import.meta.url)).mode & 0o004))
  throw Error(
    'MySQL 需要读取初始化脚本，请检查 deploy/stack/runtime-user.sh 的 0644 权限',
  );
function parseConfig(content) {
  try {
    return JSON.parse(content);
  } catch {
    // JSON 解析错误可能含有用户编辑后的配置原文。
    throw Error('PANEL_CONFIG 路径编排必须是生成器写出的 JSON');
  }
}
const config = parseConfig(
  docker(
    'compose',
    '--env-file',
    '/dev/null',
    '-f',
    'docker-compose.yml',
    'config',
    '--no-interpolate',
    '--format',
    'json',
  ),
);
// 面板可能以父目录名代替界面输入。项目名、卷名与所属目录必须同时匹配。
config.name = project;
const owner = 'org.jim.stack-dir';
const names = docker('volume', 'ls', '--format', '{{.Name}}').split('\n');
const containers = docker(
  'ps',
  '-aq',
  '--filter',
  'label=com.docker.compose.project=' + project,
)
  .split('\n')
  .filter(Boolean);
const states = new Map();
for (const id of containers) {
  const [workdir, service, status, exit, health, image, idUsed, mounts] =
    JSON.parse(
      docker(
        'inspect',
        '--format',
        '[{{json (index .Config.Labels "com.docker.compose.project.working_dir")}},{{json (index .Config.Labels "com.docker.compose.service")}},{{json .State.Status}},{{.State.ExitCode}},{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},{{json .Config.Image}},{{json .Image}},{{json .Mounts}}]',
        id,
      ),
    );
  if (
    workdir !== dir ||
    !Object.hasOwn(config.services, service) ||
    states.has(service)
  )
    throw Error('PANEL_PROJECT_CONFLICT 编排目录或服务不一致');
  for (const spec of config.services[service].volumes ?? []) {
    const actual = mounts.find((m) => m.Destination === spec.target);
    if (
      !actual ||
      actual.Type !== spec.type ||
      (spec.type === 'volume'
        ? actual.Name !== project + '_' + spec.source
        : actual.Source !== spec.source || actual.RW)
    )
      throw Error('PANEL_MOUNT 运行容器挂载与项目不一致');
  }
  states.set(service, { status, exit, health, image, idUsed });
}
const fresh = mode === 'init' && action !== '--status';
if (fresh && states.size)
  throw Error('PANEL_PROJECT_CONFLICT 初始化不能复用已有项目');
for (const [key, volume] of Object.entries(config.volumes)) {
  const name = project + '_' + key;
  volume.name = name;
  volume.labels = { [owner]: dir };
  if (names.includes(name)) {
    if (fresh) throw Error('PANEL_VOLUME_CONFLICT 初始化不能使用已有卷');
    const labels = JSON.parse(
      docker('volume', 'inspect', '--format', '{{json .Labels}}', name),
    );
    if (
      labels?.['com.docker.compose.project'] !== project ||
      labels?.['com.docker.compose.volume'] !== key ||
      labels?.[owner] !== dir
    )
      throw Error('PANEL_VOLUME_OWNER 卷归属不明，停止并人工核对');
    const attached = docker('ps', '-aq', '--filter', 'volume=' + name)
      .split('\n')
      .filter(Boolean);
    if (attached.some((id) => !containers.includes(id)))
      throw Error('PANEL_VOLUME_BUSY 卷已被其他项目挂载');
  } else if (!fresh) throw Error('PANEL_VOLUME_MISSING 不能以空卷升级');
}
for (const resource of Object.values(config.networks)) delete resource.name;
const binds = new Map([
  ['/etc/nginx/tls', 'tls'],
  ['/etc/nginx/conf.d/default.conf', 'gateway.conf'],
  ['/docker-entrypoint-initdb.d/20-jim-runtime.sh', 'runtime-user.sh'],
]);
for (const service of Object.values(config.services)) {
  if (service.build) {
    delete service.build;
    service.pull_policy = 'never';
  }
  for (const mount of service.volumes ?? []) {
    if (mount.type !== 'bind') continue;
    const expected = binds.get(mount.target);
    if (
      !expected ||
      mount.source !== resolve(dir, expected) ||
      realpathSync(mount.source) !== mount.source ||
      !mount.read_only
    )
      throw Error('PANEL_BIND 挂载必须是项目内的只读绝对路径');
    mount.bind = { ...mount.bind, create_host_path: false };
    binds.delete(mount.target);
  }
  for (const [key, value] of Object.entries(service.environment ?? {})) {
    if (
      /(PASSWORD|SECRET|KEY|AUTH)$/.test(key) &&
      !/^\$\{[A-Z_]+[:?}]/.test(value)
    )
      throw Error('配置变量已被展开，拒绝写入');
  }
}
if (binds.size) throw Error('PANEL_BIND 缺少挂载');
if (action === '--generate') {
  writeFileSync(file, JSON.stringify(config, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  console.log('已生成路径编排，启动前执行 --check');
} else {
  if (!isDeepStrictEqual(config, parseConfig(readFileSync(file, 'utf8'))))
    throw Error('PANEL_CONFIG 编排已变动，请先备份并核对差异');
  if (action === '--status') {
    const migration = states.get('migrate');
    if (migration?.status !== 'exited' || migration.exit !== 0)
      throw Error('PANEL_MIGRATION 迁移未成功退出，停止切流');
    for (const key of ['mysql', 'redis', 'api', 'web']) {
      const item = states.get(key);
      if (item?.status !== 'running' || item.health !== 'healthy')
        throw Error('PANEL_NOT_READY 常驻服务尚未全部健康');
    }
    // 同一标签可能已被新构建覆盖。逐一核对迁移、API 和前端实际启动的镜像。
    const images = new Map();
    for (const key of ['api', 'migrate', 'web']) {
      const expected = key === 'web' ? 'jim-admin' : 'jim-server';
      const tag = expected + ':' + env.JIM_VERSION;
      const item = states.get(key);
      if (item.image !== tag) throw Error('PANEL_VERSION 容器版本与配置不一致');
      if (!images.has(tag)) {
        try {
          images.set(
            tag,
            docker('image', 'inspect', '--format', '{{.Id}}', tag),
          );
        } catch {
          throw Error('PANEL_IMAGE 无法核验本地镜像，请检查发布记录');
        }
      }
      if (!item.idUsed || item.idUsed !== images.get(tag))
        throw Error('PANEL_IMAGE 容器镜像与本地标签不一致，停止切流');
    }
    console.log('迁移退出 0，4/4 常驻服务健康，版本、镜像 ID 与挂载一致');
    for (const [tag, id] of images) console.log(tag, id);
  } else console.log('编排与卷归属预检通过，尚未验证运行状态');
}
