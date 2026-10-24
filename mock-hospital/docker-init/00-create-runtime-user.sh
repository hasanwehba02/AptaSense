#!/bin/sh
set -eu

if [ -z "${MOCK_HOSPITAL_RUNTIME_PASSWORD:-}" ]; then
	echo "MOCK_HOSPITAL_RUNTIME_PASSWORD is required" >&2
	exit 1
fi

psql \
	--username "$POSTGRES_USER" \
	--dbname "$POSTGRES_DB" \
	--set=ON_ERROR_STOP=1 \
	--set=runtime_password="$MOCK_HOSPITAL_RUNTIME_PASSWORD" <<'SQL'
create role mock_hospital_runtime nologin nosuperuser nocreatedb nocreaterole noinherit;
create role mock_hospital_app login nosuperuser nocreatedb nocreaterole inherit
  password :'runtime_password'
  in role mock_hospital_runtime;
SQL
