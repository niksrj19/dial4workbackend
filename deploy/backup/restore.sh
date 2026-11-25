#!/bin/sh
# Restores a backup into the database. DESTRUCTIVE: replaces current data.
#
#   docker compose stop api web
#   docker compose exec backup sh /backup/restore.sh                         # list available backups
#   docker compose exec backup sh /backup/restore.sh marketplace-20261201-203000.dump
#   docker compose start api web
#
# The file is taken from /backups, or downloaded from R2 if it isn't there.
set -eu
name="${1:-}"
if [ -z "${name}" ]; then
  echo "Local backups:"; find /backups -name "marketplace-*.dump" 2>/dev/null | sed "s|.*/||" | sort -r | head -20
  if [ -n "${BACKUP_R2_ACCESS_KEY_ID:-}" ]; then
    export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
    export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${BACKUP_R2_ACCESS_KEY_ID}" RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${BACKUP_R2_SECRET_ACCESS_KEY}"
    export RCLONE_CONFIG_R2_ENDPOINT="https://${BACKUP_R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
    echo "R2 backups:"; rclone lsf "r2:${BACKUP_R2_BUCKET}/db" | sort -r | head -20
  fi
  exit 0
fi

file="/backups/${name}"
if [ ! -f "${file}" ]; then
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${BACKUP_R2_ACCESS_KEY_ID}" RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${BACKUP_R2_SECRET_ACCESS_KEY}"
  export RCLONE_CONFIG_R2_ENDPOINT="https://${BACKUP_R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
  echo "restore: downloading ${name} from R2"
  rclone copyto "r2:${BACKUP_R2_BUCKET}/db/${name}" "${file}"
fi

echo "restore: replacing database ${PGDATABASE} with ${file}"
# Recreate the database empty, then restore into it. (pg_restore --clean on top of existing
# data trips over partitioned tables; a fresh database restores with zero errors.)
psql --dbname=postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${PGDATABASE}\" WITH (FORCE)" -c "CREATE DATABASE \"${PGDATABASE}\""
pg_restore --no-owner --exit-on-error --dbname="${PGDATABASE}" "${file}"
echo "restore: done. Start the app again: docker compose start api web"
