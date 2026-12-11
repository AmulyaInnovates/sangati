#!/bin/bash
# Screenshots of the walkthrough pages: the connect box on two tabs, the tool list,
# and the real session. One image pixel per CSS pixel, so the pages lay out at the
# width a laptop shows.
#
# The session pages are as tall as their own content: the height is measured from a
# first tall capture, then the shot is taken at that height, so nothing is cut off and
# there is no empty strip at the bottom.
set -u
cd "$(dirname "$0")/../.."
OUT=demo/walkthrough/shots
mkdir -p "$OUT"
PROFILE=$(mktemp -d)
trap 'rm -rf "$PROFILE"' EXIT

chrome() {
  google-chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=1 --user-data-dir="$PROFILE" "$@" >/dev/null 2>&1
}

shot() {
  local name="$1" url="$2" size="$3"
  chrome --window-size="$size" --screenshot="$OUT/$name.png" "$url"
  echo "$name  ${size}  $(stat -c%s "$OUT/$name.png" 2>/dev/null || echo 0) bytes"
}

# The page's own height, measured off a tall capture, then shot at that height.
shot_auto() {
  local name="$1" url="$2"
  local probe
  probe=$(mktemp --suffix=.png)
  chrome --window-size=1280,12000 --screenshot="$probe" "$url"
  local h
  h=$(python3 - "$probe" <<'PY'
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, height = im.size
bg = im.getpixel((5, height - 5))
px = im.load()
last = height - 1
for y in range(height - 1, -1, -1):
    if any(abs(c[0] - bg[0]) + abs(c[1] - bg[1]) + abs(c[2] - bg[2]) > 12 for c in (px[x, y] for x in range(0, w, 7))):
        last = y
        break
print(last + 40)
PY
)
  rm -f "$probe"
  shot "$name" "$url" "1280,$h"
}

BASE="file://$PWD/demo/walkthrough"
shot 01-connect-chatgpt "$BASE/connect-chatgpt.html" 1280,1900
shot 02-connect-claude "$BASE/connect-claude.html" 1280,1600
shot 03-connect-cursor "$BASE/connect-cursor.html" 1280,1600
shot 04-connect-vscode "$BASE/connect-vscode.html" 1280,1600
shot 05-tools-list "$BASE/tools.html" 1280,2400
shot_auto 06-session-business-1 "$BASE/session-business-a.html"
shot_auto 07-session-business-2 "$BASE/session-business-b.html"
shot_auto 08-session-health "$BASE/session-health.html"
