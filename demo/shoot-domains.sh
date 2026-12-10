#!/bin/bash
# Screenshots of the five domain pages, taken from the running billing tool.
# Runs on the database the demo left behind, so every page has real rows in it.
set -u
cd "$(dirname "$0")/.."
PORT=${PORT:-7792}
OUT=${OUT:-demo/shots}
mkdir -p "$OUT"
PROFILE=$(mktemp -d)

# A statement imported and a bill recorded, so the finance page has something to
# show and the forecast has a basis.
node --disable-warning=ExperimentalWarning -e "
process.env.SANGATI_DB = process.env.SANGATI_DB || './data/demo-run.db';
const { ensureSeeded } = await import('./src/shared/db.mjs');
await ensureSeeded();
const store = await import('./src/verticals/finance/store.mjs');
const out = store.importStatement({ filePath: 'demo/data/statement-sample.csv', accountLabel: 'current account' });
console.log('statement:', out.imported, 'imported,', out.skipped, 'already there');
if (!store.bills({ status: 'all' }).some((b) => b.vendor === 'BSES Electricity')) {
  store.addBill({ vendor: 'BSES Electricity', description: 'November bill', amountPaise: 187000, dueOn: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) });
}
" 2>&1 | sed 's/^/   /'

# A medicine schedule with its reminders and two lab reports with the numbers
# written out, so the health page shows both.
node --disable-warning=ExperimentalWarning demo/seed-health-demo.mjs 2>&1 | sed 's/^/   /'

SANGATI_WEB_PASSWORD=${SANGATI_WEB_PASSWORD:-sharma-demo} \
  node --disable-warning=ExperimentalWarning bin/sangati.mjs web --port "$PORT" --login-link > /tmp/sangati-web-domains.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -rf "$PROFILE"' EXIT
sleep 3

LINK=$(grep -o "http://127.0.0.1:$PORT/login/link?token=[A-Za-z0-9._-]*" /tmp/sangati-web-domains.log | head -1)
if [ -z "$LINK" ]; then echo "no login link; see /tmp/sangati-web-domains.log"; exit 1; fi

shot() {
  local name="$1" url="$2" size="$3"
  # One image pixel per CSS pixel, so the capture is laid out at exactly the width
  # asked for here and the page reads the way a laptop shows it.
  google-chrome --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=1 --user-data-dir="$PROFILE" \
    --window-size="$size" --screenshot="$OUT/$name.png" "$url" >/dev/null 2>&1
  local bytes
  bytes=$(stat -c%s "$OUT/$name.png" 2>/dev/null || echo 0)
  echo "$name  ${size}  ${bytes} bytes"
}

# Sign the profile in first: the link sets the cookie, then every page below is
# the signed-in view.
shot "19-dashboard" "$LINK" 1280,900

for page in finance everyday people time health; do
  size="1280,1500"
  case "$page" in
    finance) size="1280,2200" ;;
    everyday) size="1280,1800" ;;
    time) size="1280,1700" ;;
    health) size="1280,2500" ;;
    people) size="1280,1800" ;;
  esac
  shot "20-$page" "http://127.0.0.1:$PORT/$page" "$size"
done
