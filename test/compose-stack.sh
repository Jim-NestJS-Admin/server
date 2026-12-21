#!/usr/bin/env bash
# Run only in a disposable checkout with admin next to server.
set -euo pipefail
umask 077
[[ "${NODE_ENV:-test}" == test || "$NODE_ENV" == development ]]
[[ "${JIM_STACK_TEST:-}" == 1 && -f deploy/stack/docker-compose.yml && -d ../admin ]]
[[ ! -e deploy/stack/.env && ! -e deploy/stack/tls ]]
[[ -z "${DOCKER_HOST:-}" && "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix://* ]]
[[ -z "${COMPOSE_PROJECT_NAME:-}" && -z "${COMPOSE_FILE:-}" ]]
for var in DB_PASSWORD RUNTIME_DB_PASSWORD MYSQL_ROOT_PASSWORD REDIS_PASSWORD AUTH_JWT_SECRET PLATFORM_PASSWORD BOOTSTRAP_PASSWORD AUTH_TOTP_KEY INTEGRATION_MASTER_KEY; do
  [[ ! -v "$var" ]] || { echo "Run with a clean environment"; exit 1; }
done
export COMPOSE_PROJECT_NAME="jimtest$(date +%s)$$"
export JIM_PORT=18443 JIM_BIND=127.0.0.1 JIM_ROLE=all JIM_MODE=init
export JIM_VERSION="$COMPOSE_PROJECT_NAME"
export NODE_EXTRA_CA_CERTS="$PWD/deploy/stack/tls/fullchain.pem"
work=$(mktemp -d)
export JIM_TEST_STATE="$work/session"
stack() { docker compose --env-file deploy/stack/.env -f deploy/stack/docker-compose.yml "$@"; }
cleanup() {
  if [[ "$COMPOSE_PROJECT_NAME" =~ ^jimtest[0-9]+$ && -f deploy/stack/.env ]]; then
    COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}9" stack --profile split down -v --remove-orphans
    stack --profile split down -v --remove-orphans
    docker image rm "jim-server:$JIM_VERSION" "jim-admin:$JIM_VERSION" "jim-server:$JIM_VERSION-base" "jim-admin:$JIM_VERSION-base" "jim-server:$JIM_VERSION-legacy" 2>/dev/null || true
  fi
  rm -f deploy/stack/.env deploy/stack/tls/{privkey,fullchain}.pem
  rmdir deploy/stack/tls || true
  rm -rf -- "$work"
}
trap cleanup EXIT
node deploy/stack/configure.mjs https://localhost:18443 "$JIM_VERSION"
mkdir deploy/stack/tls
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost -keyout deploy/stack/tls/privkey.pem -out "$NODE_EXTRA_CA_CERTS" 2>/dev/null
stack config --quiet
# 用同一隔离项目证明面板路径编排能预检且不会误接其他目录的卷。
panel_dir="$work/panel/stack"
mkdir -p "$panel_dir"
cp -r deploy/stack/{.env,panel.mjs,docker-compose.yml,runtime-user.sh,gateway.conf,tls} "$panel_dir/"
chmod 0644 "$panel_dir/runtime-user.sh"
echo "JIM_PANEL_PROJECT=$COMPOSE_PROJECT_NAME" >> "$panel_dir/.env"
node "$panel_dir/panel.mjs"
node "$panel_dir/panel.mjs" --check
if node "$panel_dir/panel.mjs" --status >"$work/missing" 2>&1; then exit 1; fi
grep -q PANEL_VOLUME_MISSING "$work/missing"
stack build api web
# 不连接任何数据服务，误配必须因环境约束失败，不能把连接失败算作通过。
for option in NODE_ENV= NODE_ENV=development NODE_ENV=test SWAGGER_ENABLED=true CODEGEN_ENABLED=true OPENAPI_EXPORT=true DB_SYNCHRONIZE=true; do
  if docker run --rm --network none -e "$option" -e DB_NAME=mock -e DB_USER=mock \
    -e DB_PASSWORD="$(openssl rand -hex 20)" -e AUTH_JWT_SECRET="$(openssl rand -hex 32)" \
    -e AUTH_ADMIN_ORIGINS=https://jim.test "jim-server:$JIM_VERSION" >"$work/blocked" 2>&1; then exit 1; fi
  grep -q "${option%=*}" "$work/blocked"
done
# 先用上版后端实际初始化空库。前端复用本次静态资源，数据读写由旧 API 执行。
build_previous() {
  local revision="$1" tag="$2"
  # 构建目录与升级前保存的会话文件分开，legacy 同时也是旧镜像的标签。
  local build_dir="$work/build-$tag"
  mkdir "$build_dir"
  git archive "$revision" src package.json pnpm-lock.yaml nest-cli.json tsconfig.json tsconfig.build.json | tar -C "$build_dir" -xf -
  cp Dockerfile .dockerignore "$build_dir/"
  docker build -t "jim-server:$JIM_VERSION-$tag" "$build_dir"
}
build_previous 479e1188b12437d0ca653d46e25fbbef6472ded2 base
build_previous 3c6c31379a757fc63879c0631e507dc60abb12ff legacy
docker tag "jim-admin:$JIM_VERSION" "jim-admin:$JIM_VERSION-base"
JIM_VERSION="$JIM_VERSION-base" stack up --no-build -d --wait --wait-timeout 240
if node "$panel_dir/panel.mjs" --check >"$work/conflict" 2>&1; then exit 1; fi
grep -q PANEL_PROJECT_CONFLICT "$work/conflict"
stack exec -T api sh -ec 'test "$(id -u)" != 0 && test -w /app/private && test ! -e .env && test -z "$BOOTSTRAP_PASSWORD"'
stack exec -T api sh -ec 'test "$DB_USER" = jim_runtime && test ! -f dist/scripts/jim.js && test ! -f dist/scripts/codegen-mcp.js'
stack exec -T mysql sh -ec 'MYSQL_PWD="$RUNTIME_DB_PASSWORD" mysql -ujim_runtime jim_admin -e "SELECT 1"'
if stack exec -T mysql sh -ec 'MYSQL_PWD="$RUNTIME_DB_PASSWORD" mysql -ujim_runtime jim_admin -e "CREATE TABLE deny_probe(id int)"' 2>"$work/denied"; then exit 1; fi
grep -q 'ERROR 1142' "$work/denied"
smoke() { node test/stack-smoke.mjs "$1"; }
for path in docs docs-json docs-yaml; do
  [[ "$(curl --cacert "$NODE_EXTRA_CA_CERTS" -sS -o /dev/null -w '%{http_code}' "https://localhost:18443/$path")" == 404 ]]
done
for path in order/test/page codegen/module/page; do
  [[ "$(curl --cacert "$NODE_EXTRA_CA_CERTS" -X POST -sS -o /dev/null -w '%{http_code}' "https://localhost:18443/admin/$path")" == 404 ]]
done
# Reuse the same data and session for all three application revisions.
old_api() {
  JIM_VERSION="$JIM_VERSION-${1:-base}" stack up --no-deps --no-build --wait --wait-timeout 100 -d api
  sleep 6
}
# 旧版仅提供 API，保留一条尚未消费的任务进入备份和升级流程。
JIM_ROLE=api old_api
smoke write
cp "$JIM_TEST_STATE" "$work/legacy"
JIM_TEST_STATE="$work/legacy" smoke queue
stack stop web api
# Capture a consistent cold copy of all three isolated volumes, including Redis AOF.
stack stop redis mysql
for vol in database queue private; do
  docker run --rm --network none --user 0 -v "${COMPOSE_PROJECT_NAME}_$vol:/data:ro" \
    "jim-server:$JIM_VERSION" tar -C /data -cf - . > "$work/$vol.tar"
done
(cd "$work" && sha256sum database.tar queue.tar private.tar > SHA256SUMS)
export JIM_MODE=upgrade
sed -i -e '/^PLATFORM_PASSWORD=/d' -e '/^BOOTSTRAP_PASSWORD=/d' -e 's/^JIM_MODE=.*/JIM_MODE=upgrade/' deploy/stack/.env
stack up --no-build --wait --wait-timeout 180 -d
# 第二次升级必须保持迁移历史完全一致，不能重复建表或写入历史。
history_names() {
  stack exec -T mysql sh -ec 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N jim_admin -e "SELECT id,timestamp,name FROM migrations ORDER BY id"'
}
history_names > "$work/upgraded"
test -s "$work/upgraded"
stack run --no-deps --rm migrate
history_names > "$work/repeated"
cmp "$work/upgraded" "$work/repeated"
JIM_TEST_STATE="$work/legacy" smoke consume
JIM_TEST_STATE="$work/legacy" smoke replay
old_api
smoke read
# 在升级后的库上继续验证更早的 API，沿用同一会话和附件。
old_api legacy
smoke read
stack stop web api
export JIM_ROLE=api
split() { stack --profile split "$@"; }
split up --no-build -d --wait --wait-timeout 180 --scale worker=2 --scale api=2
# 在没有消费者时提交并重复请求。只恢复一个消费者并核对最终业务记录。
mapfile -t workers < <(split ps -q worker)
[[ "${#workers[@]}" == 2 ]]
split stop worker
smoke queue
docker start "${workers[0]}"
smoke consume
docker start "${workers[1]}"
smoke replay
# 用临时 Worker 在认领提交后暂停，强制退出。接替者用未修改的生产镜像。
split stop worker
cp "$JIM_TEST_STATE" "$work/inflight"
export JIM_TEST_STATE="$work/inflight"
smoke queue
claimant=$(split run -d --no-deps -e "JIM_TEST_PROJECT=$COMPOSE_PROJECT_NAME" -v "$PWD/test/stack-hold.mjs:/app/hold.mjs:ro" worker node --import /app/hold.mjs dist/main.js)
for attempt in {1..60}; do
  if docker logs "$claimant" 2>&1 | grep -F 'JIM_TEST_CLAIMED' >/dev/null; then break; fi
  [[ "$(docker inspect --format '{{.State.Running}}' "$claimant")" == true ]]
  sleep 1
done
docker logs "$claimant" 2>&1 | grep -F 'JIM_TEST_CLAIMED' >/dev/null
docker kill "$claimant"
# 回收已终止的一次性实例，避免后续 Compose 将它同时作为 Worker 和孤立容器处理。
docker rm "$claimant"
docker start "${workers[0]}"
smoke consume
smoke replay
docker start "${workers[1]}"
for role in worker api; do
  mapfile -t ids < <(split ps -q "$role")
  [[ "${#ids[@]}" == 2 ]]
  docker update --restart=no "${ids[0]}"
  docker kill "${ids[0]}"
  sleep 6
  smoke read
  [[ "$(docker inspect --format '{{.State.Running}}' "${ids[0]}")" == false ]]
  docker update --restart=unless-stopped "${ids[0]}"
  docker start "${ids[0]}"
done
split up --no-build -d --wait --wait-timeout 150 --scale worker=2 --scale api=2
smoke read
smoke replay
split images
split stop web api worker
split stop redis mysql
# Restore to a second Compose namespace. The first copy stays untouched.
export JIM_ROLE=all
restore() { COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}9" stack "$@"; }
(cd "$work" && sha256sum -c SHA256SUMS)
restore create --no-build mysql redis migrate
for vol in database queue private; do
  docker run --rm -i --network none --user 0 -v "${COMPOSE_PROJECT_NAME}9_$vol:/data" \
    "jim-server:$JIM_VERSION" tar -C /data -xf - < "$work/$vol.tar"
done
restore up --no-build --wait --wait-timeout 240 -d
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}9" JIM_TEST_STATE="$work/legacy" smoke consume
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}9" JIM_TEST_STATE="$work/legacy" smoke replay
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}9" smoke logout
