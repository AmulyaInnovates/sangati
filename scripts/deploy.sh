#!/usr/bin/env bash
# Deploy only a commit whose suite is green. The check runs here as well as in the
# pre-commit hook, because a commit can arrive from somewhere that never had the
# hook installed.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "running the suite before deploying"
npm test > /tmp/sangati-deploy-suite.log 2>&1 || {
  echo "deploy refused: the suite is red. See /tmp/sangati-deploy-suite.log" >&2
  tail -20 /tmp/sangati-deploy-suite.log >&2
  exit 1
}
echo "suite green, deploying"
# The token the wrapper checks: a deploy is only allowed straight after a green run.
date +%s > .vercel-deploy-token
trap 'rm -f .vercel-deploy-token' EXIT
exec "$(dirname "$0")/vercel" --prod --yes
