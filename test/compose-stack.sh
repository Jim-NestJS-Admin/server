#!/usr/bin/env bash
# Run only in a disposable checkout with admin next to server.
set -euo pipefail
umask 077
[[ "${JIM_STACK_TEST:-}" == 1 && -f deploy/stack/docker-compose.yml && -d ../admin ]]
[[ ! -e deploy/stack/.env && ! -e deploy/stack/tls ]]
[[ -z "${DOCKER_HOST:-}" && "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix://* ]]
[[ -z "${COMPOSE_PROJECT_NAME:-}" && -z "${COMPOSE_FILE:-}" ]]
for var in DB_PASSWORD MYSQL_ROOT_PASSWORD REDIS_PASSWORD AUTH_JWT_SECRET PLATFORM_PASSWORD BOOTSTRAP_PASSWORD AUTH_TOTP_KEY INTEGRATION_MASTER_KEY; do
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
    docker image rm "jim-server:$JIM_VERSION" "jim-admin:$JIM_VERSION" "jim-server:$JIM_VERSION-base" 2>/dev/null || true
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
stack build api web
# Compare the last accepted server to this candidate using the same build recipe.
mkdir "$work/base"
git archive 34fcde0a1bca826953981c0947ec831f1e62aae1 src package.json pnpm-lock.yaml nest-cli.json tsconfig.json tsconfig.build.json | tar -C "$work/base" -xf -
cp Dockerfile .dockerignore "$work/base/"
docker build -t "jim-server:$JIM_VERSION-base" "$work/base"
stack up --no-build -d --wait --wait-timeout 240
stack exec -T api sh -ec 'test "$(id -u)" != 0 && test -w /app/private && test ! -e .env && test -z "$BOOTSTRAP_PASSWORD"'
smoke() { node test/stack-smoke.mjs "$1"; }
# Reuse the same data and session for all three application revisions.
old_api() {
  JIM_VERSION="$JIM_VERSION-base" stack up --no-deps --no-build --wait --wait-timeout 100 -d api
  sleep 6
}
old_api
smoke write
stack stop web api
# Capture a consistent cold copy of all three isolated volumes, including Redis AOF.
stack stop redis mysql
for vol in database queue private; do
  docker run --rm --network none --user 0 -v "${COMPOSE_PROJECT_NAME}_$vol:/data:ro" \
    "jim-server:$JIM_VERSION" tar -C /data -cf - . > "$work/$vol.tar"
done
export JIM_MODE=upgrade
sed -i -e '/^PLATFORM_PASSWORD=/d' -e '/^BOOTSTRAP_PASSWORD=/d' -e 's/^JIM_MODE=.*/JIM_MODE=upgrade/' deploy/stack/.env
stack up --no-build --wait --wait-timeout 180 -d
smoke read
old_api
smoke read
stack stop web api
export JIM_ROLE=api
split() { stack --profile split "$@"; }
split up --no-build -d --wait --wait-timeout 180 --scale worker=2 --scale api=2
for role in worker api; do
  mapfile -t ids < <(split ps -q "$role")
  [[ "${#ids[@]}" == 2 ]]
  docker stop -t 90 "${ids[0]}"
  sleep 6
  smoke read
  docker start "${ids[0]}"
done
split up --no-build -d --wait --wait-timeout 150 --scale worker=2 --scale api=2
smoke read
split images
split stop web api worker
split stop redis mysql
# Restore to a second Compose namespace. The first copy stays untouched.
export JIM_ROLE=all
restore() { COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}9" stack "$@"; }
restore create --no-build mysql redis migrate
for vol in database queue private; do
  docker run --rm -i --network none --user 0 -v "${COMPOSE_PROJECT_NAME}9_$vol:/data" \
    "jim-server:$JIM_VERSION" tar -C /data -xf - < "$work/$vol.tar"
done
restore up --no-build --wait --wait-timeout 240 -d
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME}9" smoke logout
