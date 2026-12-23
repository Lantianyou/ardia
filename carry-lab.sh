#!/bin/bash
set -euo pipefail
[ -n "${GITHUB_ACTIONS:-}" ] || { echo "CI only: it uses the home folder and the default keychain"; exit 64; }
repo=$(pwd -P)
lab=$(mktemp -d "$HOME/carry.XXXXXX")
out="$repo/target/carry"
mkdir -p "$out" "$HOME/Applications"
echo "127.0.0.1 video.test www.video.test" | sudo tee -a /etc/hosts >/dev/null

. scripts/release/keychains.sh
word=$(openssl rand -hex 16)
security create-keychain -p "$word" "$lab/carry.keychain-db"
security set-keychain-settings -lut 21600 "$lab/carry.keychain-db"
security unlock-keychain -p "$word" "$lab/carry.keychain-db"
isolate_keychain "$lab/carry.keychain-db"

fetch() {
  local tag=$1 name=$2
  mkdir -p "$lab/$name"
  curl -fsSL --retry 3 -o "$lab/$name.zip" "https://github.com/ardia-browser/ardia/releases/download/$tag/Ardia-${tag#v}.zip"
  ditto -xk "$lab/$name.zip" "$lab/$name"
}
pids=()
for pair in v0.2.52=stable v0.2.53-nightly.7=n7; do fetch "${pair%=*}" "${pair#*=}" & pids+=($!); done
for p in "${pids[@]}"; do wait "$p" || echo "a download failed"; done
ls "$lab"
swiftc -O .agents/skills/release/scripts/quit.swift -o "$lab/quit"
swiftc -O click.swift -o "$lab/click"
status=0
node carry-record.mjs "$lab" "$out" 2>&1 | tee "$out/record.txt" || status=$?
WIPE_APPS=stable WIPE_STOP=3 WIPE_ROUNDS=40 node carry-wipe-helpers.mjs "$lab" "$out" 2>&1 | tee "$out/helpers.txt" || status=$?
echo "scripts ended with $status"
