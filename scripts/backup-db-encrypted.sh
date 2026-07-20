#!/usr/bin/env bash
# Encrypted PostgreSQL backup → local staging → Yandex Disk (rclone).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/beriohapky/backup}"
ENV_FILE="${BACKUP_ENV_FILE:-${BACKUP_ROOT}/backup.env}"
APP_ENV="${APP_ENV_FILE:-${APP_DIR}/backend/.env}"
LOG_FILE="${BACKUP_LOG_FILE:-/var/log/beriohapky-db-backup.log}"
STAGING_DIR="${BACKUP_ROOT}/staging"

umask 077

log() {
  local msg="[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] $*"
  echo "$msg" | tee -a "$LOG_FILE"
}

die() {
  log "ERROR: $*"
  exit 1
}

[[ -f "$ENV_FILE" ]] || die "missing ${ENV_FILE}"
[[ -f "$APP_ENV" ]] || die "missing ${APP_ENV}"

# shellcheck disable=SC1090
set -a
# Load backup config
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

# Read DB_* from app .env without sourcing the whole file (may contain special chars)
get_env() {
  local key="$1"
  local line
  line="$(grep -E "^${key}=" "$APP_ENV" | tail -n1 || true)"
  [[ -n "$line" ]] || return 1
  printf '%s\n' "${line#*=}"
}

DB_USER="$(get_env DB_USER || true)"
DB_NAME="$(get_env DB_NAME || true)"
DB_PASSWORD="$(get_env DB_PASSWORD || true)"
DB_USER="${DB_USER:-beriohabky}"
DB_NAME="${DB_NAME:-beriohabky_db}"

GPG_RECIPIENT="${GPG_RECIPIENT:?GPG_RECIPIENT not set in backup.env}"
RCLONE_REMOTE="${RCLONE_REMOTE:-yandex:TouchBot_Backups/Бери охапку}"
KEEP_LOCAL="${KEEP_LOCAL:-3}"
KEEP_REMOTE="${KEEP_REMOTE:-${KEEP_LOCAL}}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-chvetyk_postgres}"

mkdir -p "$STAGING_DIR"
touch "$LOG_FILE"
chmod 600 "$LOG_FILE" 2>/dev/null || true

command -v gpg >/dev/null || die "gpg not found"
command -v gzip >/dev/null || die "gzip not found"
command -v rclone >/dev/null || die "rclone not found"
command -v docker >/dev/null || die "docker not found"

docker inspect -f '{{.State.Running}}' "$POSTGRES_CONTAINER" 2>/dev/null | grep -qx true \
  || die "container ${POSTGRES_CONTAINER} is not running"

TS="$(date +'%Y%m%d_%H%M%S')"
OUT_NAME="beriohapky_db_${TS}.sql.gz.gpg"
OUT_PATH="${STAGING_DIR}/${OUT_NAME}"
TMP_PATH="${OUT_PATH}.partial"

cleanup_partial() {
  rm -f "$TMP_PATH"
}
trap cleanup_partial EXIT

log "Starting backup: db=${DB_NAME} container=${POSTGRES_CONTAINER} → ${OUT_NAME}"

# Stream: pg_dump (plain SQL) → gzip → gpg encrypt. No plaintext dump left on disk.
set +e
docker exec -e PGPASSWORD="$DB_PASSWORD" "$POSTGRES_CONTAINER" \
  pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-acl \
  | gzip -c \
  | gpg --batch --yes --trust-model always \
      --encrypt --recipient "$GPG_RECIPIENT" \
      --output "$TMP_PATH"
pipe_status=("${PIPESTATUS[@]}")
set -e

[[ "${pipe_status[0]}" -eq 0 ]] || die "pg_dump failed (exit ${pipe_status[0]})"
[[ "${pipe_status[1]}" -eq 0 ]] || die "gzip failed (exit ${pipe_status[1]})"
[[ "${pipe_status[2]}" -eq 0 ]] || die "gpg encrypt failed (exit ${pipe_status[2]})"
[[ -s "$TMP_PATH" ]] || die "encrypted backup is empty"

mv -f "$TMP_PATH" "$OUT_PATH"
trap - EXIT

SIZE="$(wc -c < "$OUT_PATH" | tr -d ' ')"
log "Encrypted backup ready: ${OUT_PATH} (${SIZE} bytes)"

log "Uploading to ${RCLONE_REMOTE}/"
rclone copy "$OUT_PATH" "${RCLONE_REMOTE}/" --retries 3 --low-level-retries 10 \
  || die "rclone upload failed"

log "Remote retention: keep last ${KEEP_REMOTE} files"
mapfile -t REMOTE_FILES < <(
  rclone lsf "${RCLONE_REMOTE}/" --include "beriohapky_db_*.sql.gz.gpg" 2>/dev/null | sort -r
)
if ((${#REMOTE_FILES[@]} > KEEP_REMOTE)); then
  for old in "${REMOTE_FILES[@]:KEEP_REMOTE}"; do
    [[ -n "$old" ]] || continue
    rclone deletefile "${RCLONE_REMOTE}/${old}" 2>/dev/null \
      || rclone delete "${RCLONE_REMOTE}/" --include "${old}" 2>/dev/null \
      || true
    log "Removed remote: ${old}"
  done
fi

log "Local retention: keep last ${KEEP_LOCAL} files"
mapfile -t LOCAL_FILES < <(ls -1t "${STAGING_DIR}"/beriohapky_db_*.sql.gz.gpg 2>/dev/null || true)
if ((${#LOCAL_FILES[@]} > KEEP_LOCAL)); then
  for old in "${LOCAL_FILES[@]:KEEP_LOCAL}"; do
    rm -f "$old"
    log "Removed local: ${old}"
  done
fi

log "Backup finished OK: ${OUT_NAME}"
