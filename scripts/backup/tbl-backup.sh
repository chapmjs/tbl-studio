#!/usr/bin/env bash
# =====================================================================
# TBL Studio weekly backup: dumps each Supabase database to a dated file.
#
# Runs pg_dump inside the official Postgres Docker image, so nothing needs
# installing beyond Docker. One file per project per run, in Postgres
# "custom" format (compressed, restorable with pg_restore).
#
# Setup: see scripts/backup/README.md
# Usage: tbl-backup.sh [path/to/config]   (default: ~/.config/tbl-backup.env)
# =====================================================================
set -euo pipefail

CONFIG="${1:-$HOME/.config/tbl-backup.env}"
if [[ ! -f "$CONFIG" ]]; then
  echo "Config not found: $CONFIG" >&2; exit 1
fi
# Refuse a config other people can read: it holds database passwords.
if [[ "$(stat -c '%a' "$CONFIG")" != "600" ]]; then
  echo "Run: chmod 600 $CONFIG   (it contains database passwords)" >&2; exit 1
fi
# shellcheck source=/dev/null
source "$CONFIG"

: "${BACKUP_DIR:?Set BACKUP_DIR in $CONFIG}"
KEEP_WEEKS="${KEEP_WEEKS:-26}"
PG_IMAGE="${PG_IMAGE:-postgres:17}"
STAMP="$(date +%F)"
STATUS=0

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# PROJECTS is a list of NAME=CONNECTION_URL pairs, one per line, set in the config.
while IFS= read -r line; do
  [[ -z "${line// }" || "$line" =~ ^# ]] && continue
  name="${line%%=*}"; url="${line#*=}"
  out_dir="$BACKUP_DIR/$name"; mkdir -p "$out_dir"
  out="$out_dir/$name-$STAMP.dump"
  echo "[$(date '+%F %T')] Backing up $name → $out"
  if docker run --rm -e PGCONNECT_TIMEOUT=30 "$PG_IMAGE" \
       pg_dump "$url" --schema=public --format=custom --no-owner --no-privileges \
       > "$out.partial"; then
    mv "$out.partial" "$out"
    chmod 600 "$out"
    echo "  ok ($(du -h "$out" | cut -f1))"
  else
    rm -f "$out.partial"
    echo "  FAILED for $name" >&2
    STATUS=1
  fi
  # Keep the newest KEEP_WEEKS files for this project.
  ls -1t "$out_dir"/"$name"-*.dump 2>/dev/null | tail -n +"$((KEEP_WEEKS + 1))" | xargs -r rm -f || true
done <<< "$PROJECTS"

exit $STATUS
