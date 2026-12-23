. ./build14375.sh
for i in 1 2 3 4 5 6 7 8 9 10; do one idle-$i A=1; done
t=$SECONDS; "$bin" > logs/full.log 2>&1; echo "FULL exit=$? $((SECONDS-t))s $(grep -m1 -A1 'panicked at' logs/full.log | tr '\n' ' ' | cut -c1-300)"
t=$SECONDS; "$bin" --layout-cycle > logs/layout.log 2>&1; echo "LAYOUT exit=$? $((SECONDS-t))s $(grep -m1 -A1 'panicked at' logs/layout.log | tr '\n' ' ' | cut -c1-300)"
pids=()
for _ in $(seq "$(sysctl -n hw.ncpu)"); do yes >/dev/null & pids+=($!); done
for i in $(seq 40); do one loaded-$i A=1; done
kill "${pids[@]}"
for log in $(grep -l 'panicked at' logs/*.log); do echo "=== $log"; grep -A3 'panicked at' "$log" | cut -c1-1800; done
exit 0
