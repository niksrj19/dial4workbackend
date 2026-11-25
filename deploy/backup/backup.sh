#!/bin/sh
# Nightly database backup: pg_dump (custom format, compressed) → /backups (kept BACKUP_KEEP_LOCAL_DAYS)
# → copied to a private Cloudflare R2 bucket (kept BACKUP_KEEP_REMOTE_DAYS), so a lost VPS loses nothing.
set -eu
ts=$(date -u +%Y%m%d-%H%M%S)
file="/backups/marketplace-${ts}.dump"

echo "backup: dumping database → ${file}"
pg_dump --format=custom --compress=6 --no-owner --file="${file}.part"
mv "${file}.part" "${file}"
echo "backup: done ($(du -h "${file}" | cut -f1))"

find /backups -name 'marketplace-*.dump' -mtime +"${BACKUP_KEEP_LOCAL_DAYS}" -delete

if [ -n "${BACKUP_R2_ACCESS_KEY_ID:-}" ] && [ -n "${BACKUP_R2_BUCKET:-}" ]; then
  export RCLONE_CONFIG_R2_TYPE=s3
  export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${BACKUP_R2_ACCESS_KEY_ID}"
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${BACKUP_R2_SECRET_ACCESS_KEY}"
  export RCLONE_CONFIG_R2_ENDPOINT="https://${BACKUP_R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
  export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  rclone copyto "${file}" "r2:${BACKUP_R2_BUCKET}/db/$(basename "${file}")"
  rclone delete "r2:${BACKUP_R2_BUCKET}/db" --min-age "${BACKUP_KEEP_REMOTE_DAYS}d"
  echo "backup: uploaded to R2 bucket ${BACKUP_R2_BUCKET}"
else
  echo "backup: WARNING — R2 not configured, backup kept on this server only" >&2
fi

if [ -n "${BACKUP_PING_URL:-}" ]; then
  wget -q -O /dev/null "${BACKUP_PING_URL}" || true
fi
