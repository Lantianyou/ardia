. ./build14375.sh
for i in 1 2 3; do one plain-$i A=1; done
pids=()
for i in 1 2 3; do one stall-$i STALL14375=1 & pids+=($!); done; wait "${pids[@]}"
pids=()
for i in 1 2 3; do one late-$i LATE14375=1 & pids+=($!); done; wait "${pids[@]}"
exit 0
