#!/usr/bin/env bash
# Backup of the database (pg_dump, custom format) and uploaded files.
#   bash backup.sh            -> full backup now (database + files)
#   bash backup.sh --db-only  -> database only (used before each deploy)
#   bash backup.sh --daemon   -> every day at BACKUP_HOUR (default 02:00): the database;
#                                the files when the newest files backup is
#                                BACKUP_FILES_EVERY_DAYS (default 10) days old or more
# Kept: database dumps BACKUP_KEEP_DAYS days (default 30, ~1 MB each); files archives:
# the newest BACKUP_FILES_KEEP (default 3, ~150 MB each).
# Output: /backups/mehnat_hr_YYYY-MM-DD_HHMM.dump.gpg and uploads_YYYY-MM-DD_HHMM.tar.gz.gpg,
# encrypted (GPG, AES-256) with BACKUP_PASSPHRASE; without it no backup is written.
# Decrypt: gpg -d --batch --pinentry-mode loopback --passphrase-file <file> NAME.gpg > NAME
# /backups/latest/ always holds the newest of each (hard links): the Windows computer
# on the office network copies that folder (see docs/DEPLOY.md, section 4).
set -euo pipefail

BACKUP_DIR=${BACKUP_DIR:-/backups}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-30}
FILES_EVERY=${BACKUP_FILES_EVERY_DAYS:-10}
FILES_KEEP=${BACKUP_FILES_KEEP:-3}
UPLOADS=${UPLOAD_DIR:-/data/uploads}
export GNUPGHOME=${GNUPGHOME:-/tmp/gnupg}
mkdir -p "$GNUPGHOME" && chmod 700 "$GNUPGHOME"

# seal TARGET COMMAND...: the command's output, encrypted, into TARGET. Written to .part
# and renamed only when the command and gpg both succeed, so a failed run leaves no file.
seal() {
  local out=$1; shift
  if "$@" | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
      --symmetric --cipher-algo AES256 --compress-algo none --output "$out.part" 3<<<"$BACKUP_PASSPHRASE"; then
    mv "$out.part" "$out"
  else
    rm -f "$out.part"
    return 1
  fi
}

newest() { ls -1t "$BACKUP_DIR"/$1 2>/dev/null | head -1 || true; }

# True when the newest files archive is missing or FILES_EVERY days old or more.
files_due() {
  local last
  last=$(newest 'uploads_*.tar.gz.gpg')
  [ -z "$last" ] && return 0
  [ $(( ($(date +%s) - $(stat -c %Y "$last")) / 86400 )) -ge "$FILES_EVERY" ]
}

refresh_latest() {
  mkdir -p "$BACKUP_DIR/latest"
  chmod 755 "$BACKUP_DIR/latest"
  rm -f "$BACKUP_DIR/latest/"*
  local f
  for pattern in 'mehnat_hr_*.dump.gpg' 'uploads_*.tar.gz.gpg'; do
    f=$(newest "$pattern")
    [ -n "$f" ] && ln -f "$f" "$BACKUP_DIR/latest/"
  done
  return 0
}

prune() {
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mehnat_hr_*.dump.gpg' -mtime +"$KEEP_DAYS" -delete
  ls -1t "$BACKUP_DIR"/uploads_*.tar.gz.gpg 2>/dev/null | tail -n +"$((FILES_KEEP + 1))" | xargs -r rm -f || true
  find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.part' -mmin +600 -delete
}

run_backup() {
  local with_files=$1 stamp
  if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
    echo "[$(date '+%F %T')] XATO: BACKUP_PASSPHRASE berilmagan, shifrlanmagan nusxa yozilmaydi." >&2
    return 1
  fi
  stamp=$(date +%F_%H%M)
  mkdir -p "$BACKUP_DIR"
  echo "[$(date '+%F %T')] Backup boshlandi: $stamp"
  seal "$BACKUP_DIR/mehnat_hr_$stamp.dump.gpg" pg_dump --format=custom --compress=9
  if [ "$with_files" = yes ] && [ -d "$UPLOADS" ]; then
    seal "$BACKUP_DIR/uploads_$stamp.tar.gz.gpg" tar -czf - -C "$UPLOADS" .
    echo "[$(date '+%F %T')] Fayllar nusxasi: $(du -sh "$BACKUP_DIR/uploads_$stamp.tar.gz.gpg" | cut -f1)"
  fi
  prune
  refresh_latest
  echo "[$(date '+%F %T')] Backup tayyor: baza $(du -sh "$BACKUP_DIR/mehnat_hr_$stamp.dump.gpg" | cut -f1), jami $(du -sh "$BACKUP_DIR" | cut -f1)"
}

case "${1:-}" in
  --db-only) run_backup no; exit $? ;;
  --daemon) ;;
  # Encrypts backups made before encryption was turned on, and removes the plain copies.
  --encrypt-old)
    for f in "$BACKUP_DIR"/mehnat_hr_*.dump "$BACKUP_DIR"/uploads_*.tar.gz; do
      [ -f "$f" ] || continue
      [ -z "${BACKUP_PASSPHRASE:-}" ] && { echo "XATO: BACKUP_PASSPHRASE berilmagan." >&2; exit 1; }
      seal "$f.gpg" cat "$f"
      touch -r "$f" "$f.gpg"
      rm -f "$f"
    done
    rm -rf "$BACKUP_DIR/latest"; prune; refresh_latest
    echo "Eski nusxalar shifrlandi."; exit 0 ;;
  *) run_backup yes; exit $? ;;
esac

HOUR=${BACKUP_HOUR:-2}
echo "Kunlik backup rejimi: baza har kuni soat $HOUR:00 da ($KEEP_DAYS kun saqlanadi), fayllar har $FILES_EVERY kunda (oxirgi $FILES_KEEP tasi)."
while true; do
  now=$(date +%s)
  next=$(date -d "today $HOUR:00" +%s)
  [ "$next" -le "$now" ] && next=$(date -d "tomorrow $HOUR:00" +%s)
  sleep $((next - now))
  if files_due; then w=yes; else w=no; fi
  run_backup "$w" || echo "[$(date '+%F %T')] XATO: backup bajarilmadi" >&2
done
