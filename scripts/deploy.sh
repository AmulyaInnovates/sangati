#!/usr/bin/env bash
# Deploy only a commit whose suite is green — and do not sit inside a caller's
# timeout. The build takes about 105 seconds, which is close to the two-minute
# limit a caller may have, so a deploy run in the foreground gets killed with the
# build half done and nobody knows whether it landed.
#
# The gate still runs here, in full, before anything is sent. The build itself runs
# detached and writes its output to a log, and `npm run deploy:wait` is what says
# whether the deployment is ready. That wait can be re-run as many times as it
# takes; it reads the log, not a promise.
set -euo pipefail
cd "$(dirname "$0")/.."
STATE=/tmp/sangati-deploy.state
LOG=/tmp/sangati-deploy.log

if [ -f "$STATE" ]; then
  RUNNING=$(cut -d' ' -f1 "$STATE")
  if kill -0 "$RUNNING" 2>/dev/null; then
    echo "a deploy is already running (pid $RUNNING). Wait for it: npm run deploy:wait" >&2
    exit 1
  fi
  rm -f "$STATE"
fi

echo "running the suite before deploying"
npm test > /tmp/sangati-deploy-suite.log 2>&1 || {
  echo "deploy refused: the suite is red. See /tmp/sangati-deploy-suite.log" >&2
  tail -20 /tmp/sangati-deploy-suite.log >&2
  exit 1
}

# The token the wrapper checks: a deploy is only allowed straight after a green run.
date +%s > .vercel-deploy-token
: > "$LOG"
setsid nohup scripts/vercel --prod --yes >> "$LOG" 2>&1 < /dev/null &
PID=$!
echo "$PID $(date +%s)" > "$STATE"
# The token stays: the child reads it as it starts. The wrapper refuses a token
# older than 15 minutes on its own, so leaving it behind is not a way in.
echo "suite green. deploy started detached (pid $PID), log $LOG"
echo "say whether it is ready with: npm run deploy:wait"
