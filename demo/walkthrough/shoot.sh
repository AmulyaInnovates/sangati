#!/bin/bash
# Screenshots of the walkthrough pages: the connect box on two tabs, the tool list,
# and the real session. One image pixel per CSS pixel, so the pages lay out at the
# width a laptop shows.
set -u
cd "$(dirname "$0")/../.."
OUT=demo/walkthrough/shots
mkdir -p "$OUT"
PROFILE=$(mktemp -d)
trap 'rm -rf "$PROFILE"' EXIT

shot() {
  local name="$1" url="$2" size="$3"
  google-chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=1 --user-data-dir="$PROFILE" \
    --window-size="$size" --screenshot="$OUT/$name.png" "$url" >/dev/null 2>&1
  echo "$name  ${size}  $(stat -c%s "$OUT/$name.png" 2>/dev/null || echo 0) bytes"
}

BASE="file://$PWD/demo/walkthrough"
shot 01-connect-chatgpt "$BASE/connect-chatgpt.html" 1280,1900
shot 02-connect-claude "$BASE/connect-claude.html" 1280,1600
shot 03-connect-cursor "$BASE/connect-cursor.html" 1280,1600
shot 04-connect-vscode "$BASE/connect-vscode.html" 1280,1600
shot 05-tools-list "$BASE/tools.html" 1280,2400
shot 06-session-business "$BASE/session-business.html" 1280,2500
shot 07-session-health "$BASE/session-health.html" 1280,2900
