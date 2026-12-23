#!/bin/bash
set -u
cd "$(dirname "$0")"
sw_vers; whoami; stat -f %Su /dev/console; which cargo rustc xcodebuild; ls ~/.cargo 2>/dev/null | head -3
system_profiler SPDisplaysDataType | head -30; pmset -g assertions | sed -n 1,20p
clang -fobjc-arc -framework AppKit -framework QuartzCore -framework CoreGraphics occlusion_probe.m -o "$FLEET_JOB_OUT/probe" || exit 1
cycles=${1:-6}; total=$((cycles*7+6))
"$FLEET_JOB_OUT/probe" $total > "$FLEET_JOB_OUT/probe.log" 2>&1 & p=$!
sleep 3
for i in $(seq 1 $cycles); do pmset displaysleepnow; sleep 3; caffeinate -u -t 1; sleep 3; done
wait $p; rm "$FLEET_JOB_OUT/probe"; tail -60 "$FLEET_JOB_OUT/probe.log"
