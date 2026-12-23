#!/bin/bash
set -uo pipefail
mkdir -p target/exp-out
clang -fobjc-arc -framework AppKit -framework CoreGraphics probe-14626/vdisplay.m -o /tmp/vdisplay || exit 1
cargo test --locked -p gpui_platform --test attached_macos --no-run || exit 1
cargo test -q --locked -p gpui_platform --test attached_macos -- --parked-visible > target/exp-out/today.log 2>&1; echo "today exit $?"
EXP_FIX=1 cargo test -q --locked -p gpui_platform --test attached_macos -- --parked-visible > target/exp-out/fix.log 2>&1; echo "fix exit $?"
grep -E "STALLED|recovery=|woken again|panick|^error" target/exp-out/today.log target/exp-out/fix.log; true
