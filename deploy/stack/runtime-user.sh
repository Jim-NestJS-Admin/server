#!/usr/bin/env bash
# 首次空库由 MySQL 入口执行。旧卷仅在升级前手动执行一次，遇到同名账号拒绝覆盖。
(
  set -eu
  [[ "${MYSQL_DATABASE:-}" == jim_admin && "${MYSQL_USER:-}" == jim_app ]]
  [[ "${RUNTIME_DB_PASSWORD:-}" =~ ^[a-zA-Z0-9_-]{32,72}$ ]]
  [[ "$RUNTIME_DB_PASSWORD" != "$MYSQL_PASSWORD" && "$RUNTIME_DB_PASSWORD" != "$MYSQL_ROOT_PASSWORD" ]]
  MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --protocol=socket -uroot <<SQL
CREATE USER 'jim_runtime'@'%' IDENTIFIED BY '$RUNTIME_DB_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE ON jim_admin.* TO 'jim_runtime'@'%';
SQL
)
