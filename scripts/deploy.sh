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
  # A killed deploy can leave a zombie behind, and kill -0 succeeds for a zombie, so
  # a dead deploy would look alive and refuse every later deploy. A zombie is not a
  # running deploy: its state is Z, and that is the check that tells them apart.
  STATE_CHAR=$(ps -o stat= -p "$RUNNING" 2>/dev/null | cut -c1 || true)
  if kill -0 "$RUNNING" 2>/dev/null && [ "${STATE_CHAR:-Z}" != "Z" ]; then
    echo "a deploy is already running (pid $RUNNING). Wait for it: npm run deploy:wait" >&2
    exit 1
  fi
  rm -f "$STATE"
fi

# The demo keys on the site are real signed keys, served at /demo-keys.json so the
# preview can walk a purchase. While payments are closed they grant what every
# early account is already given, so they cost nothing. Once payments are open they
# would hand seven areas for a year to anyone who opens that file, so this refuses a
# production deploy that would ship both. The code stops the keys granting too
# (bindKeyAreas); this is the belt to that braces.
guard_demo_keys() {
  [ -f public/demo-keys.json ] || return 0
  LIVE=$(node -e "const f=require('./public/demo-keys.json');const t=Date.now();const k=Object.entries(f.keys||{});const live=k.filter(([,v])=>{try{const p=JSON.parse(Buffer.from(String(v).split('.')[1],'base64url').toString());return !p.exp||Date.parse(p.exp)>t}catch(e){return true}});process.stdout.write(String(live.length))" 2>/dev/null || echo 0)
  [ "${LIVE:-0}" = "0" ] && return 0
  ENVS=$(/tmp/vc/node_modules/.bin/vercel env ls --environment production 2>/dev/null || true)
  if [ -z "${ENVS//[[:space:]]/}" ]; then
    echo "deploy refused: the production environment list could not be read, so whether payments are open is unknown." >&2
    echo "Unknown is treated as open, because the cost of guessing wrong is live demo keys in public/demo-keys.json." >&2
    echo "Run '/tmp/vc/node_modules/.bin/vercel env ls --environment production' by hand; when it answers, deploy again." >&2
    exit 1
  fi
  # The value is only trusted when it is readable. Vercel shows a secret as "Hidden",
  # and a hidden value could be 1, so anything other than an absent line or a literal
  # 0 refuses the deploy. That is the annoying-but-correct direction: it costs a
  # minute the day payments are legitimately turned on, and it costs nothing if wrong.
  OPEN_STATE=$(printf '%s\n' "$ENVS" | awk '$1=="SANGATI_PAYMENTS_OPEN"{print $2; exit}')
  if [ "$OPEN_STATE" = "1" ]; then
    echo "deploy refused: payments are open in production and public/demo-keys.json still holds $LIVE unexpired key(s)." >&2
    echo "Those keys would grant seven areas for a year to anyone who reads /demo-keys.json." >&2
    echo "Remove the file (the page then falls back to the real pay path) or re-sign it expired, commit, then deploy." >&2
    exit 1
  fi
  if [ -n "$OPEN_STATE" ] && [ "$OPEN_STATE" != "0" ]; then
    echo "deploy refused: SANGATI_PAYMENTS_OPEN exists in production but its value reads as '$OPEN_STATE', not 0 or 1." >&2
    echo "An unreadable value could be 1, which would hand seven areas for a year to anyone who opens /demo-keys.json." >&2
    echo "Fix: delete that variable while payments are closed, or remove public/demo-keys.json, then deploy." >&2
    exit 1
  fi
}
guard_demo_keys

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
