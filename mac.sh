#!/bin/bash
set -euo pipefail
say() { grep -aE "^error|^  *--> crates/|^test .*FAILED|^test result|panicked at|timed out|^  *(left|right):" | cut -c1-300 | head -60; }
source scripts/lib/runtime-shaders.sh
set_shader_flags ardia-app
flags=(${shader_flags[@]+"${shader_flags[@]}"})
echo "== $(sw_vers -productVersion) $(uname -m)"
t() { { cargo test --locked "$@" 2>&1 || true; } | say; }
A=(-p ardia-app ${flags[@]+"${flags[@]}"})
o=$(mktemp -d)
t -p ardia-sync --test early_closes > $o/1 & t -p ardia-sync --lib > $o/2 & wait
echo "-- early_closes"; cat $o/1; echo "-- ardia-sync-lib"; cat $o/2
echo "-- app-sync_engine"; t "${A[@]}" --lib sync_engine
echo "-- sync_pause, 3 times"
for n in 1 2 3; do t "${A[@]}" --test integration sync_pause; done
echo "sources: $(git log -1 --format=%h 2>/dev/null || true)"
echo finished
