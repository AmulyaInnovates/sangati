#!/usr/bin/env bash
# The same framework from the command line: the registry, the automation lane,
# and the audit log as the owner would see it.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=demo/out/cli.txt
: > "$OUT"

banner() {
  printf '\n\033[36m%s\033[0m\n' "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  printf '\033[36m━\033[0m \033[1m%s\033[0m\n' "$1"
  printf '\033[36m%s\033[0m\n' "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
} >> "$OUT"

banner "The registry: every tool in the business vertical, each with its scope and its build state" >> "$OUT"
node --disable-warning=ExperimentalWarning bin/sangati.mjs registry --vertical business >> "$OUT" 2>&1

banner "The automation lane: the business rules, the ones that may run themselves and the one that always asks" >> "$OUT"
node --disable-warning=ExperimentalWarning bin/sangati.mjs rules list --vertical business >> "$OUT" 2>&1

banner "The audit log: every call, its scope, its decision, its approval and its source" >> "$OUT"
node --disable-warning=ExperimentalWarning bin/sangati.mjs audit --last 8 >> "$OUT" 2>&1

cat "$OUT"
