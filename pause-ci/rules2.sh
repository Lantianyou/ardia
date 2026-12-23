#!/usr/bin/env bash
set -uo pipefail
bad=0
fail() { echo "UNEXPECTED: $*"; bad=1; }
here=$(cd "$(dirname "$0")" && pwd)
logs=$(mktemp -d); saved=$(mktemp -d)
crates=(-p ardia-app)
errors() { grep -E "^(warning|error)" -A12 "$1" | cut -c1-240 | head -120; }
files=(crates/ardia-app/src/sync_engine/ui_bridge.rs crates/ardia-app/src/control_ops/sync.rs crates/ardia-app/src/sync_engine/ui_bridge/own_try.rs crates/ardia-app/src/sync_engine/ui_bridge/paused.rs crates/ardia-app/src/sync_engine/unfinished_loads.rs)
for f in "${files[@]}"; do mkdir -p "$saved/$(dirname "$f")"; cp "$f" "$saved/$f"; done
take_out() {
  local f
  for f in "${files[@]}"; do cmp -s "$f" "$saved/$f" || { cp "$saved/$f" "$f"; touch "$f"; }; done
  python3 "$here/take_out.py" "$1" || { fail "set $1 can't be taken out"; exit 1; }
  cargo test --locked "${crates[@]}" --lib --test integration --no-run > "$logs/build" 2>&1 || { errors "$logs/build"; fail "set $1 doesn't build"; exit 1; }
  echo "set $1 built after $((SECONDS / 60)) min"
}
must_fail() {
  local reason=$1; shift
  if cargo test --locked "${crates[@]}" "$@" > "$logs/one" 2>&1; then
    fail "still passes: $*"
  elif grep -qF -- "$reason" "$logs/one"; then
    echo "ok, fails as expected: ${*: -1}: $reason"
  else
    errors "$logs/one"; grep "panicked at" -A7 "$logs/one" | head -40; fail "fails for another reason: $*"
  fi
}
echo "== H"
take_out H
must_fail "timed out waiting" --test integration the_third_start_gets_sync
must_fail "left: (Allowed, Running)" --lib only_the_two_minutes_of_the_try
echo "== I"
take_out I
must_fail "NotFound" --test integration the_third_start_gets_sync
echo "took $((SECONDS / 60)) min $((SECONDS % 60)) s"
[ "$bad" = 0 ] && echo "ALL AS EXPECTED"
exit "$bad"
