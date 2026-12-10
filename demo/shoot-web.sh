#!/bin/bash
# Screenshots of the real billing tool, taken from the running server.
# Starts the server on a spare port, signs in with a short-lived link, captures
# each page with headless Chrome, and stops the server.
set -u
cd "$(dirname "$0")/.."
PORT=${PORT:-7791}
OUT=${OUT:-demo/shots}
mkdir -p "$OUT"
PROFILE=$(mktemp -d)

# The runner first: one dry tick and one live tick at 08:00, so the automation
# page shows a rule that fired on its own, with nothing calling it.
echo "== the runner, once at 08:00 (dry run), then once for real"
if [ -n "${SANGATI_SKIP_RUNNER:-}" ]; then echo "   (skipped: this capture runs on a database the demo already drove)"; fi
# Clear earlier demo runs so the page shows exactly this capture's two ticks.
if [ -z "${SANGATI_SKIP_RUNNER:-}" ]; then
node --disable-warning=ExperimentalWarning -e "
const { run } = await import('./src/shared/db.mjs');
run('DELETE FROM runner_log'); run('DELETE FROM rule_runs');
" 2>/dev/null
fi
if [ -z "${SANGATI_SKIP_RUNNER:-}" ]; then
  node --disable-warning=ExperimentalWarning bin/sangati.mjs runner --once --at 08:00 2>&1 | sed 's/^/   /'
  node --disable-warning=ExperimentalWarning bin/sangati.mjs runner --once --at 08:00 --live 2>&1 | sed 's/^/   /'
fi

SANGATI_WEB_PASSWORD=${SANGATI_WEB_PASSWORD:-sharma-demo} \
  node --disable-warning=ExperimentalWarning bin/sangati.mjs web --port "$PORT" --login-link > /tmp/sangati-web.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -rf "$PROFILE"' EXIT
sleep 3

LINK=$(grep -o "http://127.0.0.1:$PORT/login/link?token=[A-Za-z0-9._-]*" /tmp/sangati-web.log | head -1)
if [ -z "$LINK" ]; then echo "no login link; see /tmp/sangati-web.log"; exit 1; fi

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

shot 01-dashboard "$LINK" 1280,1180
shot 02-invoices "http://127.0.0.1:$PORT/invoices?status=all" 1280,1000
shot 03-invoice "http://127.0.0.1:$PORT/invoices/INV-2413" 1280,1000
shot 04-new-invoice "http://127.0.0.1:$PORT/invoices/new" 1280,860
shot 05-customers "http://127.0.0.1:$PORT/customers" 1280,1000
shot 06-stock "http://127.0.0.1:$PORT/stock" 1280,1050
shot 07-suppliers "http://127.0.0.1:$PORT/suppliers" 1280,1100
shot 08-messages "http://127.0.0.1:$PORT/messages" 1280,2600
shot 09-automation "http://127.0.0.1:$PORT/automation" 1280,1400

# The connector layer, as a shop would meet it: a dry run first, then the commit.
echo "== connectors: a dry run, then the commit"
# Start from a shop that has never imported anything, so the dry-run capture shows
# that a dry run leaves the sync time empty.
node --disable-warning=ExperimentalWarning -e "
const { run } = await import('./src/shared/db.mjs');
run('DELETE FROM conn_runs'); run('DELETE FROM conn_sources');
" 2>/dev/null
node --disable-warning=ExperimentalWarning bin/sangati.mjs import vyapar 2>&1 | sed 's/^/   /'
shot 10-connectors-dry "http://127.0.0.1:$PORT/connectors" 1280,1500
node --disable-warning=ExperimentalWarning bin/sangati.mjs import vyapar --commit 2>&1 | sed 's/^/   /'
shot 11-connectors-commit "http://127.0.0.1:$PORT/connectors" 1280,1500
