#!/usr/bin/env bash
set -euo pipefail
status=0
bash hold-proof.sh v0.2.52 || status=$?
bash carry-lab.sh || status=$?
mkdir -p target/both; cp -R target/hold target/carry target/both/
exit "$status"
