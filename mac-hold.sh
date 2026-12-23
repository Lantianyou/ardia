#!/usr/bin/env bash
set -euo pipefail
engine="${1:?usage: mac-hold.sh <RUN/engine-dev-mac-arm64>}"
sw_vers -productVersion
export PROOF_SETTLE=1000 QUIT_APPS=n7,patched QUIT_KINDS=empty:10,early:10 QUIT_MEMORY=3
exec bash mac-proof.sh "$engine" "Unloading profile" n7:40:2,resigned:20:2,patched:30
