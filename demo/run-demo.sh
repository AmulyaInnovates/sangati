#!/bin/bash
# The whole business vertical from a clean database, in one command.
#
#   bash demo/run-demo.sh
#
# It throws away the demo database and the outbox first, so what you see is what
# a shop would see on day one. Nothing here needs a credential: the WhatsApp and
# email sends land in the outbox, and the payment link is the shop's own UPI link.
set -e
cd "$(dirname "$0")/.."

export SANGATI_DB=${SANGATI_DB:-$PWD/data/demo-run.db}
export SANGATI_OUTBOX=${SANGATI_OUTBOX:-$PWD/outbox/demo-run}
export SANGATI_LOG_DIR=${SANGATI_LOG_DIR:-$PWD/logs/demo-run}

rm -f "$SANGATI_DB"
rm -rf "$SANGATI_OUTBOX"
mkdir -p "$SANGATI_OUTBOX" "$SANGATI_LOG_DIR"

node --disable-warning=ExperimentalWarning demo/run-demo.mjs
