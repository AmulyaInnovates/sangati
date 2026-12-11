#!/usr/bin/env bash
# Capture the terminal session for real and render it into PNG frames.
#
#   bash demo/terminal/capture.sh
#
# script(1) records the actual bytes the session wrote to the terminal, so
# demo/terminal/session.raw is the transcript, not a reconstruction. The renderer
# only drops script's own start/done lines and applies colour by line prefix.
set -euo pipefail
cd "$(dirname "$0")/../.."
script -q -e -c "node demo/terminal/session.mjs" demo/terminal/session.raw
sed -e 's/\r$//' demo/terminal/session.raw > demo/terminal/session.txt
python3 demo/terminal/render.py
