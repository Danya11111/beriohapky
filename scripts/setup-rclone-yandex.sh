#!/usr/bin/env bash
# Configure rclone remote "yandex" for Yandex Disk (interactive OAuth once).
set -euo pipefail

CONF="${RCLONE_CONFIG:-/root/.config/rclone/rclone.conf}"
mkdir -p "$(dirname "$CONF")"

if [[ -f "$CONF" ]] && grep -q '^\[yandex\]' "$CONF" 2>/dev/null; then
  echo "Remote [yandex] already exists in ${CONF}"
  rclone lsd yandex: | head -20
  exit 0
fi

echo "Starting OAuth. Open the printed URL (use SSH tunnel if headless):"
echo "  ssh -L 53682:127.0.0.1:53682 root@$(hostname -I | awk '{print $1}')"
echo "Then open the http://127.0.0.1:53682/auth?... link in your local browser."
echo

TOKEN_JSON="$(rclone authorize yandex --auth-no-open-browser)"
# authorize prints notice lines then a JSON blob — extract last {...}
TOKEN_JSON="$(printf '%s\n' "$TOKEN_JSON" | sed -n '/^{/,$p')"
[[ -n "$TOKEN_JSON" ]] || { echo "Failed to obtain token"; exit 1; }

rclone config create yandex yandex token "$TOKEN_JSON" --non-interactive
chmod 600 "$CONF"

echo "Listing Disk roots:"
rclone lsd yandex:
echo
echo "Ensuring folder exists: TouchBot_Backups/Бери охапку"
rclone mkdir "yandex:TouchBot_Backups/Бери охапку"
rclone lsd "yandex:TouchBot_Backups/Бери охапку" || rclone ls "yandex:TouchBot_Backups/Бери охапку"
echo "Done."
