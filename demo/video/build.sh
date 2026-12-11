#!/usr/bin/env bash
# Build all six videos from nothing: run each story against the real server, render
# the frames, encode the MP4s.
#
#   bash demo/video/build.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

node --disable-warning=ExperimentalWarning demo/video/make.mjs

for domain in business finance everyday people time health; do
  python3 demo/video/render.py "$domain"
  python3 demo/video/encode.py "$domain"
done
