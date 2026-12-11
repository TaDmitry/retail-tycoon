#!/usr/bin/env bash
set -euo pipefail

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<'SQL'
\getenv runtime_password RETAIL_RUNTIME_PASSWORD
create role retail_runtime login password :'runtime_password';
revoke connect, temporary on database retail_tycoon from public;
grant connect on database retail_tycoon to retail_runtime;
SQL
