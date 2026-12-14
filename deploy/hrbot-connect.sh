#!/usr/bin/env bash
# One-time link from Mehnat HR to the Telegram HR bot. Run as root:
#   sudo bash deploy/hrbot-connect.sh
# Copies the bot token and company name from the bot's .env into .env.production
# (never printed) and restarts the app with the bot's data folder mounted.
# The bot itself, its files and its service are not changed.
set -euo pipefail
cd "$(dirname "$0")/.."
BOT=${HRBOT_HOST_DIR:-/opt/21asr_hr_bot}
ENVF=.env.production
[ -f "$BOT/.env" ] && [ -f "$BOT/data/candidates.db" ] || { echo "$BOT topilmadi"; exit 1; }

val() { grep -E "^$1=" "$BOT/.env" | tail -1 | cut -d= -f2- | sed -E 's/^["'\'']//; s/["'\'']$//'; }
TOKEN=$(val BOT_TOKEN); COMPANY=$(val COMPANY_NAME)
[ -n "$TOKEN" ] || { echo "Bot .env faylida BOT_TOKEN yo'q"; exit 1; }
GID=$(stat -c %g "$BOT/data")

tmp=$(mktemp); grep -vE '^(HRBOT_TOKEN|HRBOT_COMPANY|HRBOT_GID)=' "$ENVF" > "$tmp" || true
{
  cat "$tmp"
  printf '\n# Telegram HR bot (docs/DEPLOY.md section 12)\n'
  printf 'HRBOT_TOKEN=%s\n' "$TOKEN"
  [ -n "$COMPANY" ] && printf 'HRBOT_COMPANY=%s\n' "$COMPANY"
  printf 'HRBOT_GID=%s\n' "$GID"
} > "$ENVF.new"
rm -f "$tmp"; chmod 600 "$ENVF.new"; mv "$ENVF.new" "$ENVF"
unset TOKEN
echo "Bot tokeni .env.production ga yozildi."

bash deploy/up.sh
echo "Tayyor. Portalda: Nomzodlar."
