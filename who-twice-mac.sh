#!/usr/bin/env bash
set -euo pipefail
[ -n "${GITHUB_ACTIONS:-}" ] || { echo "CI only"; exit 64; }
version=0.2.52
out="$PWD/target/twice"; mkdir -p "$out"; work="$(mktemp -d "$HOME/twice.XXXXXX")"
curl -fsSL --retry 3 -o "$work/app.zip" "https://github.com/ardia-browser/ardia/releases/download/v$version/Ardia-$version.zip"
ditto -xk "$work/app.zip" "$work"; app="$work/Ardia.app"
cat > "$work/debug.entitlements" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.get-task-allow</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/></dict></plist>
P
rm -f "$app/Contents/embedded.provisionprofile"
codesign --force --deep --sign - --entitlements "$work/debug.entitlements" "$app" 2>&1 | tail -1
exe="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")"
dwarfdump --uuid "$app/Contents/Frameworks/Chromium Framework.framework/Versions/"*"/Chromium Framework" | cut -c1-50
data="$HOME/Library/Application Support/com.ardia.browser"; mkdir -p "$data"
for key in SUEnableAutomaticChecks SUAutomaticallyUpdate; do defaults write com.ardia.browser "$key" -bool NO; done
printf '{"version":1,"completedAt":1,"introMusicMuted":true}' > "$data/onboarding.json"
swiftc -O .agents/skills/release/scripts/quit.swift -o "$work/quit"
node pages.mjs "$data/session.json" > "$out/pages.txt" 2>&1 & pages=$!
sleep 1
for n in 1 2 3 4 5 6; do
  echo "== start $n" | tee -a "$out/pages.txt"
  ( sleep 22; "$work/quit" "$(pgrep -f "^$app/Contents/MacOS/" | head -1)" >/dev/null 2>&1 || true; sleep 12; pkill -KILL -f "^$app/Contents/MacOS/" || true ) & killer=$!
  began=$(date +%s)
  lldb --batch -o "target create '$exe'" -o "process handle SIGPIPE SIGUSR1 SIGUSR2 SIGTERM -n false -s false -p true" -o "command script import '$PWD/trace_storage.py'" -o "run" > "$out/lldb-$n.txt" 2>&1 || echo "lldb ended with $?"
  wait "$killer" || true
  sw="$data/Chromium/Default/Service Worker/Database"
  both=once; [ "$(stat -f %B "$sw/LOG.old" 2>/dev/null || echo 0)" -ge "$began" ] && both=twice
  echo "debugger start $n: unloads $(grep -c 'Chromium unloads a profile' "$out/lldb-$n.txt" || true), counted $both"
done
kill "$pages" || true
rm -f "$out/pages.txt"
mv "$data" "$work/debug-data"
for tag in v0.2.52=stable v0.2.53-nightly.7=n7; do
  mkdir -p "$work/${tag#*=}"; t="${tag%=*}"
  curl -fsSL --retry 3 -o "$work/$t.zip" "https://github.com/ardia-browser/ardia/releases/download/$t/Ardia-${t#v}.zip"; ditto -xk "$work/$t.zip" "$work/${tag#*=}"
done
. scripts/release/keychains.sh
word="$(openssl rand -hex 16)"; security create-keychain -p "$word" "$work/k.keychain-db"; security set-keychain-settings -lut 7200 "$work/k.keychain-db"; security unlock-keychain -p "$word" "$work/k.keychain-db"; isolate_keychain "$work/k.keychain-db"
node loads.mjs "$work" "$out" 2>&1 | tee "$out/loads.txt"
