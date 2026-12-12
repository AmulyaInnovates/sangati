#!/usr/bin/env bash
# Say whether the deploy that `npm run deploy` started is ready.
#
# Safe to run again: it reads the log the detached build writes, so a caller that
# is killed or runs out of time loses nothing. Exit 0 means the deployment reported
# a production URL; exit 1 means it failed or ended without one, with the reason.
set -uo pipefail
cd "$(dirname "$0")/.."
STATE=/tmp/sangati-deploy.state
LOG=/tmp/sangati-deploy.log

if [ ! -f "$STATE" ]; then
  if [ -f "$LOG" ] && grep -qE 'Ready in|Aliased[[:space:]]+https://' "$LOG"; then
    echo "ready: $(grep -oE 'Production[[:space:]]+https://[^ ]+' "$LOG" | head -1 | grep -oE 'https://.*')"
    exit 0
  fi
  echo "no deploy has been started. Start one with: npm run deploy" >&2
  exit 1
fi

PID=$(cut -d' ' -f1 "$STATE")
DEADLINE=$(( $(date +%s) + 600 ))
while :; do
  # The CLI prints the deployment's own URL early, before it has built anything, so
  # that line is not readiness. Ready is the line it prints when the build is done:
  # "✓ Ready in 1m", followed by the alias moving.
  if grep -qE 'Ready in|Aliased[[:space:]]+https://' "$LOG"; then
    URL=$(grep -oE 'Production[[:space:]]+https://[^ ]+' "$LOG" | head -1 | grep -oE 'https://.*')
    rm -f "$STATE"
    echo "ready: $URL"
    exit 0
  fi
  if grep -qiE '^refused:|^Error|Error: ' "$LOG"; then
    echo "deploy failed:" >&2
    tail -30 "$LOG" >&2
    rm -f "$STATE"
    exit 1
  fi
  ZOMBIE=$(ps -o stat= -p "$PID" 2>/dev/null | tr -d ' ' || true)
  if [ -n "$ZOMBIE" ] && [ "${ZOMBIE#Z}" != "$ZOMBIE" ]; then
    echo "the deploy process ended without a production URL:" >&2
    tail -30 "$LOG" >&2
    rm -f "$STATE"
    exit 1
  fi
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "the deploy ended without a production URL:" >&2
    tail -30 "$LOG" >&2
    rm -f "$STATE"
    exit 1
  fi
  if [ "$(date +%s)" -gt "$DEADLINE" ]; then
    echo "still building after 10 minutes (pid $PID). Run npm run deploy:wait again." >&2
    exit 1
  fi
  sleep 5
done
