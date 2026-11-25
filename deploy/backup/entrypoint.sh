#!/bin/sh
# Backup container: installs rclone (for Cloudflare R2), schedules backup.sh with cron, runs cron in the foreground.
set -eu
apk add --no-cache rclone >/dev/null
echo "${BACKUP_CRON} /bin/sh /backup/backup.sh > /proc/1/fd/1 2>&1" > /etc/crontabs/root
echo "backup: scheduled '${BACKUP_CRON}' (UTC). Run now with: docker compose exec backup sh /backup/backup.sh"
exec crond -f -l 8
