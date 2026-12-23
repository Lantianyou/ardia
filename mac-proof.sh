#!/usr/bin/env bash
set -euo pipefail
[ -n "${GITHUB_ACTIONS:-}" ] || { echo "CI only: it installs copies in the home folder"; exit 64; }
engine="${1:?usage: mac-proof.sh <RUN/engine-dev-mac-arm64> <text the engine must hold> <plan>}" needle="${2:?}" plan="${3:?}"
out="$PWD/target/proof"; mkdir -p "$out"; work="$(mktemp -d "$HOME/proof.XXXXXX")"
fetch() {
  mkdir -p "$work/$2"
  curl -fsSL --retry 3 -o "$work/$2.zip" "https://github.com/ardia-browser/ardia/releases/download/$1/Ardia-${1#v}.zip"
  ditto -xk "$work/$2.zip" "$work/$2"
}
fetch v0.2.52 resigned & a=$!
fetch v0.2.53-nightly.7 n7 & b=$!
{ swiftc -O .agents/skills/release/scripts/quit.swift -o "$work/quit" && swiftc -O closeall.swift -o "$work/closeall"; } & c=$!
wait "$a"; wait "$b"; wait "$c"
mkdir -p "$work/patched"; ditto "$work/n7/Ardia.app" "$work/patched/Ardia.app"
python3 -I overlay.py "${AGENT_DOWNLOADS:?}/$engine" "$work/patched" "$work/overlay" "$needle" 2>&1 | tee "$out/overlay.txt"
cat > "$work/copy.entitlements" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.cs.disable-library-validation</key><true/><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/></dict></plist>
P
for name in resigned n7 patched; do
  app="$work/$name/Ardia.app"
  rm -f "$app/Contents/embedded.provisionprofile"
  codesign --force --deep --sign - --entitlements "$work/copy.entitlements" "$app" 2>&1 | tail -1
  codesign --verify --deep "$app" && echo "$name: signed again"
done
. scripts/release/keychains.sh
word="$(openssl rand -hex 16)"; security create-keychain -p "$word" "$work/k.keychain-db"; security set-keychain-settings -lut 7200 "$work/k.keychain-db"; security unlock-keychain -p "$word" "$work/k.keychain-db"; isolate_keychain "$work/k.keychain-db"
status=0
[ "$plan" = none ] || PROOF_PLAN="$plan" node mac-proof.mjs "$work" "$out" 2>&1 | tee "$out/proof.txt" || status=$?
if [ -n "${QUIT_KINDS:-}" ]; then
  node quit-proof.mjs "$work" "$out" 2>&1 | tee "$out/quit.txt" || status=$?
fi
if [ -n "${PROOF_HOLD:-}" ]; then
  HOLD_MS=2500 node hold-proof.mjs patched "$work/patched/Ardia.app" "$out" "$work/quit" 2>&1 | tee "$out/held.txt" || status=$?
fi
echo "ended with $status"
