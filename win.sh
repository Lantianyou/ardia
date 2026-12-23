#!/bin/bash
set -euo pipefail
say() { grep -aE "^error|^  *--> crates|^test .*FAILED|^test result|panicked at|timed out|^  *(left|right):" | cut -c1-300 | head -60; }
t() { { cargo test --locked "$@" 2>&1 || true; } | say; }
o=$(mktemp -d)
cargo test --locked -p ardia-sync -p ardia-app --lib --test early_closes --test integration --no-run > "$o/build" 2>&1 || { grep -aE -A12 "^error" "$o/build" | head -90; tail -20 "$o/build"; echo "STOPPED: tests don't build"; exit 1; }
t -p ardia-sync --test early_closes > "$o/1" & t -p ardia-sync --lib > "$o/2" & t -p ardia-app --lib sync_engine > "$o/3" & wait
echo "-- early_closes"; cat "$o/1"; echo "-- ardia-sync-lib"; cat "$o/2"; echo "-- app-sync_engine"; cat "$o/3"
echo "-- sync_pause, 3 times"
for n in 1 2 3; do t -p ardia-app --test integration sync_pause; done
echo "sources: $(git log -1 --format=%h 2>/dev/null || true)"
echo finished
